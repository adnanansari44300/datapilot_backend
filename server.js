// server.js — DataPilot lead capture API
//
// Endpoints:
//   POST /api/leads        Submit a new project lead (multipart/form-data, optional file)
//   GET  /api/leads        List all leads (requires x-admin-key header)
//   PATCH /api/leads/:id   Update a lead's status (requires x-admin-key header)
//   GET  /healthz          Health check
//
// See README.md for setup instructions.

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { nanoid } = require('nanoid');
const rateLimit = require('express-rate-limit');

const { insertLead, getAllLeads, updateLeadStatus } = require('./db');

const PORT = process.env.PORT || 4000;
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB || 25); // keep modest by default; raise via env if needed

if (!ADMIN_KEY) {
  console.warn('[warn] ADMIN_KEY is not set in .env — the /api/leads GET/PATCH routes are unprotected.');
}

const app = express();
app.use(cors({ origin: ALLOWED_ORIGIN }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public'))); // serves /admin.html

// ---- Rate limiting: protect the public submission endpoint from abuse ----
const submitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many submissions from this address. Please try again later.' },
});

// ---- File upload config ----
const UPLOAD_DIR = path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const ALLOWED_EXTENSIONS = new Set([
  '.csv', '.xlsx', '.xls', '.json', '.xml', '.sql',
  '.pdf', '.zip', '.png', '.jpg', '.jpeg', '.pbix',
]);

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const safeExt = path.extname(file.originalname).toLowerCase();
    cb(null, `${nanoid(12)}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      return cb(new Error(`File type ${ext} is not allowed.`));
    }
    cb(null, true);
  },
});

function requireAdmin(req, res, next) {
  if (!ADMIN_KEY) return next(); // no key configured -> open (dev only, see warning above)
  const key = req.header('x-admin-key');
  if (key !== ADMIN_KEY) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// ---- Optional email notification via Resend ----
async function notifyNewLead(lead) {
  const apiKey = process.env.RESEND_API_KEY;
  const notifyTo = process.env.NOTIFY_EMAIL;
  if (!apiKey || !notifyTo) return; // notifications are optional

  try {
    const { Resend } = require('resend');
    const resend = new Resend(apiKey);
    await resend.emails.send({
      from: process.env.NOTIFY_FROM || 'DataPilot <leads@yourdomain.com>',
      to: notifyTo,
      subject: `New project lead: ${lead.company_name || lead.contact_person}`,
      text: [
        `Contact: ${lead.contact_person} <${lead.email}>`,
        `Phone: ${lead.phone || '—'}`,
        `Company: ${lead.company_name || '—'}`,
        `Type: ${lead.project_type || '—'}`,
        `Budget: ${lead.budget || '—'}`,
        `Description: ${lead.description || '—'}`,
        `File: ${lead.file_original_name || 'none'}`,
      ].join('\n'),
    });
  } catch (err) {
    console.error('[email] failed to send notification:', err.message);
  }
}

// ---- Routes ----

app.get('/healthz', (req, res) => res.json({ ok: true }));

app.post('/api/leads', submitLimiter, (req, res) => {
  upload.single('file')(req, res, async (err) => {
    if (err) {
      const message = err.code === 'LIMIT_FILE_SIZE'
        ? `File is too large. Maximum size is ${MAX_UPLOAD_MB}MB.`
        : err.message;
      return res.status(400).json({ error: message });
    }

    const {
      company_name = '',
      contact_person = '',
      email = '',
      phone = '',
      project_type = '',
      budget = '',
      description = '',
      website, // honeypot field — real users never fill this in
    } = req.body;

    // Honeypot spam check
    if (website) {
      return res.status(200).json({ ok: true }); // pretend success, drop silently
    }

    if (!contact_person.trim() || !isValidEmail(email)) {
      return res.status(400).json({ error: 'A valid name and email are required.' });
    }

    const lead = {
      id: nanoid(14),
      company_name: company_name.trim(),
      contact_person: contact_person.trim(),
      email: email.trim().toLowerCase(),
      phone: phone.trim(),
      project_type: project_type.trim(),
      budget: budget.trim(),
      description: description.trim().slice(0, 5000),
      file_path: req.file ? path.relative(__dirname, req.file.path) : null,
      file_original_name: req.file ? req.file.originalname : null,
      source_ip: req.ip,
    };

    try {
      insertLead(lead);
      notifyNewLead(lead); // fire-and-forget
      res.status(201).json({ ok: true, id: lead.id });
    } catch (e) {
      console.error('[db] failed to insert lead:', e.message);
      res.status(500).json({ error: 'Something went wrong saving your submission.' });
    }
  });
});

app.get('/api/leads', requireAdmin, (req, res) => {
  res.json(getAllLeads());
});

app.patch('/api/leads/:id', requireAdmin, express.json(), (req, res) => {
  const { status } = req.body;
  const allowed = ['new', 'reviewing', 'quoted', 'accepted', 'rejected', 'delivered'];
  if (!allowed.includes(status)) {
    return res.status(400).json({ error: `Status must be one of: ${allowed.join(', ')}` });
  }
  updateLeadStatus(req.params.id, status);
  res.json({ ok: true });
});

// Serve uploaded files only to admins (basic protection — not a public file server)
app.get('/api/leads/:id/file', requireAdmin, (req, res) => {
  const leads = getAllLeads();
  const lead = leads.find((l) => l.id === req.params.id);
  if (!lead || !lead.file_path) return res.status(404).json({ error: 'No file for this lead.' });
  res.sendFile(path.join(__dirname, lead.file_path));
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Unexpected server error.' });
});

app.listen(PORT, () => {
  console.log(`DataPilot lead API running on http://localhost:${PORT}`);
});
