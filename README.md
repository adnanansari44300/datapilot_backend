# DataPilot — Lead Capture Backend

A small Node/Express API that powers the project submission form on the DataPilot
landing page. Stores leads in SQLite, accepts a file upload per submission, and
optionally emails you when a new lead comes in.

## What this does

- `POST /api/leads` — accepts the landing page form (multipart, with an optional file)
- `GET /api/leads` — list all leads (admin only, via `x-admin-key` header)
- `PATCH /api/leads/:id` — update a lead's status (admin only)
- `GET /api/leads/:id/file` — download an uploaded file (admin only)
- `public/admin.html` — a bare-bones page to view and triage leads without building a full dashboard yet

This is intentionally minimal: enough to stop losing leads and start responding to them.
It is **not** the full client/admin platform described in the original brief — treat it
as the foundation that platform would sit on top of later (e.g. swap SQLite for
Postgres/Supabase when you build real auth and client accounts).

## Setup

```bash
npm install
cp .env.example .env
# edit .env — at minimum, set ADMIN_KEY to a long random string
npm start
```

The API runs on `http://localhost:4000` by default. SQLite data lives in
`data/leads.db` (created automatically) and uploaded files in `uploads/`.

To view submissions, open `http://localhost:4000/admin.html`, enter the `ADMIN_KEY`
from your `.env`, and click Load.

## Connecting the landing page form

The landing page (`datapilot-landing.html`) posts to `API_BASE + "/api/leads"` as
`multipart/form-data`. Update the `API_BASE` constant near the top of that file's
`<script>` block to point at wherever this server is deployed (e.g.
`https://api.datapilot.io`).

## Email notifications (optional)

Set `RESEND_API_KEY` and `NOTIFY_EMAIL` in `.env` to get an email every time someone
submits the form, via [Resend](https://resend.com). Leave them blank to skip this —
submissions still save to the database either way.

## Deploying

Any Node host works (Render, Railway, Fly.io, a small VPS, etc.). Three things matter:

1. **Persistent disk** — `data/leads.db` and `uploads/` must survive restarts/redeploys.
   Most "ephemeral filesystem" platforms (e.g. default Vercel/Netlify functions) will
   silently lose this data — pick a host with a persistent volume, or migrate to
   Postgres/S3 before going live.
2. **Set `ADMIN_KEY`** to something long and random — this is the only thing protecting
   the leads inbox and uploaded files.
3. **Set `ALLOWED_ORIGIN`** to your real domain once the landing page is live, instead
   of `*`.

## Security notes for whoever picks this up

- Uploaded file types are restricted by extension (`server.js` → `ALLOWED_EXTENSIONS`).
  This is a basic check, not virus scanning — for production at scale, consider running
  uploads through a malware scanner before they're accessible to staff.
- The submit endpoint is rate-limited (20 requests / 15 min / IP) to reduce spam and
  abuse. A honeypot field (`website`) is also wired into the form to catch basic bots.
- `MAX_UPLOAD_MB` defaults to 25MB, not the 500MB mentioned in the original brief —
  most hosts choke on very large uploads through a single Node process. For genuinely
  large files (e.g. full databases), route uploads directly to S3/Cloudinary with a
  pre-signed URL instead of through this server.
- This stores leads in SQLite, which is fine for a single server but won't work if you
  later scale to multiple instances — migrate to Postgres/Supabase at that point.
