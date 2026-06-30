// db.js — JSON-file storage for project leads.
//
// Why a JSON file instead of SQLite: it has zero native dependencies, so it installs
// and deploys anywhere Node runs with no build step. Reads/writes are synchronous,
// which is safe here because Node runs this on a single thread and lead-submission
// volume is low. If you outgrow this (hundreds of leads/day, multiple server
// instances), migrate to Postgres/Supabase — keep these same function signatures
// so server.js doesn't need to change.

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'leads.json');

fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(DATA_FILE)) {
  fs.writeFileSync(DATA_FILE, '[]', 'utf8');
}

function readAll() {
  const raw = fs.readFileSync(DATA_FILE, 'utf8');
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function writeAll(leads) {
  // Write to a temp file then rename, so a crash mid-write can't corrupt the data file.
  const tmpFile = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(leads, null, 2), 'utf8');
  fs.renameSync(tmpFile, DATA_FILE);
}

function insertLead(lead) {
  const leads = readAll();
  leads.unshift({ ...lead, created_at: new Date().toISOString(), status: 'new' });
  writeAll(leads);
}

function getAllLeads() {
  return readAll().sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

function updateLeadStatus(id, status) {
  const leads = readAll();
  const lead = leads.find((l) => l.id === id);
  if (lead) {
    lead.status = status;
    writeAll(leads);
  }
}

module.exports = { insertLead, getAllLeads, updateLeadStatus };
