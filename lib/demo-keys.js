'use strict';

/**
 * demo-keys.js — API-key access tiers.
 *
 *  Anonymous (no x-demo-key header)
 *      · may create ANON_MAX_TEMPLATES templates (default 1; 0 = unlimited,
 *        for private self-hosted installs). The seeded sample template
 *        (createdBy 'system') never counts against the limit.
 *      · may use the designer preview freely
 *      · may NOT call the generate endpoint (the xstring/base64 PDF result)
 *        → 401 API_KEY_REQUIRED
 *
 *  Demo key (x-demo-key: pf_demo_…)
 *      · isolated workspace (own templates, assets, blocks, stats)
 *      · up to maxTemplates templates (default 5) — create/duplicate/import
 *      · up to maxGenerations generate calls (default 50); previews are free
 *      · when the quota is exhausted, the generate endpoint returns 403 AND
 *        a branded "demo limit reached" PDF in contentBase64, so pipelines
 *        that blindly forward the xstring print the notice instead of
 *        silently breaking.
 *
 *  Endpoints
 *      POST /api/v1/demo-keys/request  { firstName, lastName, email, company? }
 *      GET  /api/v1/demo-keys/me       (header: x-demo-key)
 */

const express = require('express');
const crypto = require('crypto');
const db = require('./db');
const { SELECT, INSERT, UPDATE, DELETE } = db.ql;
const { sendMail, smtpConfigured, demoKeyEmail, adminRequestEmail } = require('./mailer');
const { ensureDemoExamples } = require('./demo-seed-templates');

const E = db.entities();
const now = () => new Date().toISOString();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const DEFAULT_MAX_GENERATIONS = Number(process.env.DEMO_MAX_GENERATIONS || 50);
const DEFAULT_MAX_TEMPLATES = Number(process.env.DEMO_MAX_TEMPLATES || 5);
const ANON_MAX_TEMPLATES = Number(process.env.ANON_MAX_TEMPLATES ?? 1); // 0 = unlimited

/* approval workflow */
const REQUIRE_APPROVAL = String(process.env.DEMO_REQUIRE_APPROVAL ?? 'false').toLowerCase() === 'true';
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').trim();
const ADMIN_TOKEN = (process.env.ADMIN_TOKEN || '').trim();
const PUBLIC_URL = (process.env.PUBLIC_URL || 'https://printflow.invasoft.io').replace(/\/+$/, '');

/** A key whose generations are spent behaves like an anonymous visitor: read-only. */
function isExhausted(row) {
  return !!row && Number(row.usedGenerations) >= Number(row.maxGenerations);
}

/** Public demo posture: anonymous visitors get a READ-ONLY showcase of the
 *  'default' tenant. They may open every example template, inspect the sheet and
 *  its elements, and run "Preview & check" against the stored sample data.
 *  They may not create, edit, save, publish, duplicate, delete, import or generate.
 *  PUBLIC_DEMO=false = private self-hosted install → no anonymous restrictions. */
const PUBLIC_DEMO = String(process.env.PUBLIC_DEMO ?? 'true').toLowerCase() !== 'false';
function publicMode() { return PUBLIC_DEMO; }

/* ── read-only guard ────────────────────────────────────────── */
/** The only non-GET calls an anonymous visitor may make. */
const ANON_WRITE_ALLOWLIST = [
  /^\/api\/v1\/demo-keys\/request$/,                       // ask for a key
  /^\/api\/v1\/render-html$/,                              // live preview pane
  /^\/api\/v1\/templates\/[^/]+\/validate$/,               // Preview & check
  /^\/api\/v1\/einvoice\/check$/,                          // e-invoice preflight (stateless, writes nothing)
  /^\/api\/v1\/einvoice\/parse$/,                          // e-invoice checker (stateless, rate limited)
  /^\/api\/v1\/template-versions\/[^/]+\/preview$/,        // Preview & check
  /^\/api\/v1\/template-versions\/[^/]+\/preview\.html$/,  // Preview & check
  /^\/api\/v1\/templates\/[^/]+\/generate$/,              // handler answers: 401, or the branded quota PDF
  /^\/api\/v1\/templates\/[^/]+\/einvoice\.xml$/           // handler answers: 401 / quota body
];

const READ_ONLY_BODY = {
  error: {
    code: 'API_KEY_REQUIRED',
    message: 'Read-only preview. You can open the example templates, inspect every element and run "Preview & check", but creating, editing, saving, publishing and generating need an API key. Click "Request Demo" in the toolbar to get a free one.'
  }
};

const EXHAUSTED_BODY = {
  error: {
    code: 'DEMO_QUOTA_SPENT',
    message: 'Your demo key has used all of its included PDF outputs, so the workspace is now read-only. Request a new demo key to keep building.'
  }
};

/** No key (or a spent key) → look, but change nothing. Mount after middleware() and router(). */
function readOnlyGuard() {
  return (req, res, next) => {
    if (!publicMode()) return next();               // self-hosted install: unrestricted
    const spent = req.demo && isExhausted(req.demo);
    if (req.demo && !spent) return next();          // live key: full access to its own tenant
    const m = req.method.toUpperCase();
    if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return next();
    if (ANON_WRITE_ALLOWLIST.some((rx) => rx.test(req.path))) return next();
    return res.status(403).json(spent ? EXHAUSTED_BODY : READ_ONLY_BODY);
  };
}

function newKey() {
  return 'pf_demo_' + crypto.randomBytes(18).toString('hex');
}

/* ── rate limit for the public request endpoint (per client IP) ───────── */
const RATE_MAX = Number(process.env.DEMO_REQUEST_RATE_MAX || 5);
const RATE_WINDOW_MS = Number(process.env.DEMO_REQUEST_RATE_WINDOW_MS || 60 * 60 * 1000); // 1 h
const rateHits = new Map(); // ip -> [timestamps]
function rateLimited(ip) {
  const t = Date.now();
  const hits = (rateHits.get(ip) || []).filter((x) => t - x < RATE_WINDOW_MS);
  if (hits.length >= RATE_MAX) { rateHits.set(ip, hits); return true; }
  hits.push(t);
  rateHits.set(ip, hits);
  if (rateHits.size > 10000) { // bound memory
    for (const [k, v] of rateHits) if (!v.length || t - v[v.length - 1] > RATE_WINDOW_MS) rateHits.delete(k);
  }
  return false;
}

/** The tenant a demo key operates in. */
function tenantFor(row) { return 'demo-' + row.ID; }

/** Tenants whose examples we've already ensured this process lifetime. */
const seededTenants = new Set();
async function ensureExamplesOnce(tenantId) {
  if (seededTenants.has(tenantId)) return;
  seededTenants.add(tenantId);
  try { await ensureDemoExamples(tenantId); }
  catch (e) { seededTenants.delete(tenantId); console.error('[printflow] demo example seeding failed:', e.message); }
}

/* ── middleware: x-demo-key → req.demo + req.tenantId ─────────────────── */
/** The demo key may arrive as `x-demo-key: pf_…` or `Authorization: Bearer pf_…`. */
function readKey(req) {
  const h = req.get('x-demo-key');
  if (h && h.trim()) return h.trim();
  const m = (req.get('authorization') || '').match(/^Bearer\s+(pf_[A-Za-z0-9_]+)\s*$/i);
  return m ? m[1] : null;
}

function middleware() {
  return async (req, res, next) => {
    const key = readKey(req);
    if (!key) { req.tenantId = 'default'; return next(); }
    try {
      const row = await SELECT.one.from(E.DemoKeys).where({ apiKey: String(key).trim() });
      if (row && row.status && row.status !== 'APPROVED') {
        return res.status(403).json({ error: { code: 'KEY_NOT_APPROVED', message: 'This demo key is awaiting approval. You will receive an email as soon as it is activated.' } });
      }
      if (!row || row.active === false) {
        return res.status(401).json({ error: { code: 'INVALID_DEMO_KEY', message: 'This API key is not valid or no longer active. Request a demo key via "Request Demo" in the designer.' } });
      }
      req.demo = row;
      req.tenantId = tenantFor(row);
      UPDATE(E.DemoKeys).set({ lastUsedAt: now() }).where({ ID: row.ID }).then(() => { }, () => { });
      ensureExamplesOnce(req.tenantId).finally(() => next());
    } catch (err) { next(err); }
  };
}

/* ── template limits (demo AND anonymous) ─────────────────────────────── */

/**
 * Returns null if a template may be created, or { status, body } to reject.
 * Applies to create, duplicate and PDF import (all three call this).
 */
async function templateLimitError(req) {
  if (req.demo) {
    const rows = await SELECT.from(E.Templates).columns('ID', 'createdBy').where({ tenantId: req.tenantId });
    const own = rows.filter((r) => r.createdBy !== 'system'); // example templates don't count
    if (own.length >= (req.demo.maxTemplates || DEFAULT_MAX_TEMPLATES)) {
      return {
        status: 403,
        body: { error: { code: 'TEMPLATE_LIMIT_REACHED', message: `Demo keys can create up to ${req.demo.maxTemplates} templates. Delete one to make room, or contact us for a full licence.` } }
      };
    }
    return null;
  }
  // anonymous: the seeded sample (createdBy 'system') is a showcase, not the user's slot
  if (ANON_MAX_TEMPLATES > 0) {
    const rows = await SELECT.from(E.Templates).columns('ID', 'createdBy').where({ tenantId: 'default' });
    const own = rows.filter((r) => r.createdBy !== 'system');
    if (own.length >= ANON_MAX_TEMPLATES) {
      return {
        status: 403,
        body: { error: { code: 'TEMPLATE_LIMIT_REACHED', message: `Without an API key you can create ${ANON_MAX_TEMPLATES} template${ANON_MAX_TEMPLATES === 1 ? '' : 's'}. Request a free demo key ("Request Demo" in the toolbar) for up to ${DEFAULT_MAX_TEMPLATES} templates and ${DEFAULT_MAX_GENERATIONS} PDF generations.` } }
      };
    }
  }
  return null;
}

/* ── generation quota ─────────────────────────────────────────────────── */

/** 401 body for anonymous calls to the generate endpoint. */
function apiKeyRequiredBody() {
  return { error: { code: 'API_KEY_REQUIRED', message: 'Generating documents requires an API key. Request a free demo key via "Request Demo" in the designer, then send it in the x-demo-key header.' } };
}

/**
 * Atomically consumes one generation. True if consumed, false if exhausted.
 */
async function consumeGeneration(demoRow) {
  const pool = db.getPool();
  const [r] = await pool.query(
    'UPDATE `DemoKeys` SET `usedGenerations` = `usedGenerations` + 1 WHERE `ID` = ? AND `usedGenerations` < `maxGenerations`',
    [demoRow.ID]
  );
  return r.affectedRows > 0;
}

/** Best-effort refund when generation itself failed after consuming. */
async function refundGeneration(demoRow) {
  try {
    await db.getPool().query(
      'UPDATE `DemoKeys` SET `usedGenerations` = GREATEST(`usedGenerations` - 1, 0) WHERE `ID` = ?',
      [demoRow.ID]
    );
  } catch { /* ignore */ }
}

/* ── the "demo limit reached" PDF ─────────────────────────────────────── */
const quotaPdfCache = new Map(); // maxGenerations -> Buffer (the number is printed in the PDF)
function buildQuotaPdf(demoRow) {
  return new Promise((resolve, reject) => {
    const PDFDocument = require('pdfkit');
    const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: 'Demo limit reached', Author: 'PrintFlow' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // header band
    doc.rect(0, 0, 595, 96).fill('#2456c4');
    doc.fill('#ffffff').font('Helvetica-Bold').fontSize(22).text('PrintFlow', 48, 34);
    doc.font('Helvetica').fontSize(10).fill('#c9d8f5').text('Design layouts, connect data, generate PDFs.', 48, 62);

    // notice card
    doc.roundedRect(48, 150, 499, 250, 12).lineWidth(1).stroke('#d8dbe1');
    doc.fill('#b3372b').font('Helvetica-Bold').fontSize(20)
      .text('Demo limit reached', 48, 186, { width: 499, align: 'center' });
    doc.fill('#181a1e').font('Helvetica').fontSize(12)
      .text(
        `This document could not be generated because your demo API key has used all ${demoRow.maxGenerations} included PDF generations. ` +
        'The key is no longer valid for document generation.',
        88, 226, { width: 419, align: 'center', lineGap: 4 }
      );
    doc.fill('#69707c').fontSize(11)
      .text('To keep generating documents, upgrade to a full licence.', 88, 296, { width: 419, align: 'center' });
    doc.fill('#2456c4').font('Helvetica-Bold').fontSize(12)
      .text('invasoft.io', 88, 322, { width: 419, align: 'center', link: 'https://invasoft.io' });

    // footer
    doc.fill('#9aa3b0').font('Helvetica').fontSize(8)
      .text('PrintFlow · a product of Invasoft', 48, 806, { width: 499, align: 'center' });
    doc.end();
  });
}

/**
 * The full 403 response for an exhausted key. Includes the notice as a PDF
 * in contentBase64, so xstring consumers surface the message instead of
 * breaking silently.
 */
async function currentUsage(demoRow) {
  const fresh = await SELECT.one.from(E.DemoKeys).columns('usedGenerations', 'maxGenerations').where({ ID: demoRow.ID });
  const used = fresh ? fresh.usedGenerations : demoRow.usedGenerations;
  const max = fresh ? fresh.maxGenerations : demoRow.maxGenerations;
  return { used, max, remaining: Math.max(0, max - used) };
}

async function quotaExceededResponse(demoRow) {
  let pdf = quotaPdfCache.get(demoRow.maxGenerations);
  if (!pdf) { pdf = await buildQuotaPdf(demoRow); quotaPdfCache.set(demoRow.maxGenerations, pdf); }
  return {
    status: 403,
    body: {
      status: 'FAILED',
      error: { code: 'GENERATION_LIMIT_EXCEEDED', message: `Your demo API key has used all ${demoRow.maxGenerations} included generations and is no longer valid for document generation. Contact us for a full licence.` },
      fileName: 'demo-limit-reached.pdf',
      mimeType: 'application/pdf',
      contentBase64: pdf.toString('base64')
    }
  };
}

/* ── routes ───────────────────────────────────────────────────────────── */
function router() {
  const r = express.Router();

  r.post('/api/v1/demo-keys/request', async (req, res) => {
    try {
      if (rateLimited(req.ip || req.socket.remoteAddress || '?')) {
        return res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many demo key requests from this address — please try again later.' } });
      }
      const b = req.body || {};
      const firstName = String(b.firstName || '').trim();
      const lastName = String(b.lastName || '').trim();
      const email = String(b.email || '').trim().toLowerCase();
      const company = String(b.company || '').trim() || null;
      if (!firstName || !lastName || !email) {
        return res.status(400).json({ error: { code: 'INVALID_INPUT_DATA', message: 'First name, last name and email are required.' } });
      }
      if (!EMAIL_RE.test(email)) {
        return res.status(400).json({ error: { code: 'INVALID_INPUT_DATA', message: 'Please enter a valid email address.' } });
      }

      const blocked = await SELECT.one.from(E.DemoBlocklist).columns('email').where({ email });
      if (blocked) {
        return res.status(403).json({ error: { code: 'EMAIL_BLOCKED', message: 'Demo keys are not available for this email address. Please contact us directly.' } });
      }

      const existing = await SELECT.one.from(E.DemoKeys).columns('ID').where({ email });
      if (existing) {
        return res.status(409).json({ error: { code: 'EMAIL_ALREADY_REGISTERED', message: 'This email already received a demo key — check your inbox (and spam folder). If you have the key, use "Insert API Key".' } });
      }

      const row = {
        ID: db.utils.uuid(),
        email, firstName: firstName.slice(0, 100), lastName: lastName.slice(0, 100),
        company: company ? company.slice(0, 150) : null,
        apiKey: newKey(),
        usedGenerations: 0,
        maxGenerations: DEFAULT_MAX_GENERATIONS,
        maxTemplates: DEFAULT_MAX_TEMPLATES,
        active: true,
        status: REQUIRE_APPROVAL ? 'PENDING' : 'APPROVED',
        approvalToken: crypto.randomBytes(24).toString('hex'),
        approvedAt: REQUIRE_APPROVAL ? null : now(),
        requestIp: String(req.ip || req.socket.remoteAddress || '').slice(0, 64),
        createdAt: now(), lastUsedAt: null
      };
      await INSERT.into(E.DemoKeys).entries(row);
      await ensureExamplesOnce(tenantFor(row)); // plant the example templates into the new workspace

      /* ── tell the admin, every time, approval gate or not ── */
      if (ADMIN_EMAIL) {
        const note = adminRequestEmail({
          firstName: row.firstName, lastName: row.lastName, email: row.email,
          company: row.company, requestIp: row.requestIp, requestedAt: row.createdAt,
          pending: REQUIRE_APPROVAL,
          approveUrl: `${PUBLIC_URL}/api/v1/demo-keys/approve?token=${row.approvalToken}`,
          rejectUrl: `${PUBLIC_URL}/api/v1/demo-keys/reject?token=${row.approvalToken}`,
          dashboardUrl: ADMIN_TOKEN ? `${PUBLIC_URL}/api/v1/admin/demo-keys?token=${ADMIN_TOKEN}` : null
        });
        sendMail({ to: ADMIN_EMAIL, subject: note.subject, html: note.html, text: note.text })
          .catch((e) => console.error('[printflow] admin notification failed:', e.message));
      } else {
        console.warn('[printflow] ADMIN_EMAIL is not set — nobody was notified of the demo request from ' + email);
      }

      /* ── approval gate on: hold the key back until it is approved ── */
      if (REQUIRE_APPROVAL) {
        return res.status(201).json({
          requested: true, pending: true, email,
          note: 'Your request is in. We review each one by hand, and your API key will arrive by email shortly.'
        });
      }

      /* ── open mode: send the key straight away ── */
      const mail = demoKeyEmail({
        firstName: row.firstName, apiKey: row.apiKey,
        maxGenerations: row.maxGenerations, maxTemplates: row.maxTemplates
      });
      const sent = await sendMail({ to: email, subject: mail.subject, html: mail.html, text: mail.text });

      const payload = { requested: true, email, delivered: sent.delivered };
      if (!sent.delivered) {
        if (String(process.env.DEMO_KEY_DEV_RETURN || 'false') === 'true') {
          payload.apiKey = row.apiKey;
          payload.note = 'SMTP is not configured (DEMO_KEY_DEV_RETURN=true) — key returned in the response for development.';
        } else {
          payload.note = 'The key was created but the email could not be sent because SMTP is not configured on the server.';
        }
      }
      res.status(201).json(payload);
    } catch (err) {
      if (err && /Duplicate entry/i.test(err.message || '')) {
        return res.status(409).json({ error: { code: 'EMAIL_ALREADY_REGISTERED', message: 'This email already received a demo key — check your inbox.' } });
      }
      console.error('[printflow] demo-key request failed:', err);
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Could not create the demo key.' } });
    }
  });

  r.get('/api/v1/demo-keys/me', async (req, res) => {
    if (!req.demo) {
      return res.status(401).json({ error: { code: 'INVALID_DEMO_KEY', message: 'Send your key in the x-demo-key header.' } });
    }
    try {
      const fresh = await SELECT.one.from(E.DemoKeys).where({ ID: req.demo.ID });
      const templates = await SELECT.from(E.Templates).columns('ID', 'createdBy').where({ tenantId: req.tenantId });
      const own = templates.filter((t) => t.createdBy !== 'system'); // examples excluded from the meter
      res.json({
        firstName: fresh.firstName, lastName: fresh.lastName,
        email: fresh.email, company: fresh.company,
        licensedTo: fresh.company || (fresh.firstName + ' ' + fresh.lastName),
        status: fresh.status || 'APPROVED',
        exhausted: isExhausted(fresh),
        generations: { used: fresh.usedGenerations, max: fresh.maxGenerations },
        templates: { used: own.length, max: fresh.maxTemplates }
      });
    } catch (err) {
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
    }
  });

  /* ── one-click approval straight from the notification email ───────── */
  const page = (title, body, tone) => `<!doctype html><html><head><meta charset="utf-8">
<title>PrintFlow</title><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{margin:0;font:16px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f5f6f8;color:#2A2927;
display:flex;align-items:center;justify-content:center;min-height:100vh}
.card{background:#fff;border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.10);padding:40px 44px;max-width:520px;text-align:center}
h1{margin:0 0 10px;font-size:22px;color:${tone}}p{margin:0 0 6px;color:#5a5a5a}b{color:#2A2927}
a{display:inline-block;margin-top:22px;padding:11px 26px;border-radius:50px;background:#DAA33C;color:#fff;text-decoration:none;font-weight:600}
</style></head><body><div class="card"><h1>${title}</h1>${body}</div></body></html>`;

  r.get('/api/v1/demo-keys/approve', async (req, res) => {
    try {
      const token = String(req.query.token || '').trim();
      if (!token) return res.status(400).type('html').send(page('Missing token', '<p>No approval token supplied.</p>', '#b3261e'));

      const row = await SELECT.one.from(E.DemoKeys).where({ approvalToken: token });
      if (!row) return res.status(404).type('html').send(page('Unknown token', '<p>This approval link is not valid.</p>', '#b3261e'));

      if (row.status === 'APPROVED') {
        return res.type('html').send(page('Already approved',
          `<p><b>${row.firstName} ${row.lastName}</b> (${row.email}) was already approved and has their key.</p>`, '#2e9e57'));
      }

      await UPDATE(E.DemoKeys).set({ status: 'APPROVED', active: true, approvedAt: now() }).where({ ID: row.ID });

      const mail = demoKeyEmail({
        firstName: row.firstName, apiKey: row.apiKey,
        maxGenerations: row.maxGenerations, maxTemplates: row.maxTemplates
      });
      const sent = await sendMail({ to: row.email, subject: mail.subject, html: mail.html, text: mail.text });

      return res.type('html').send(page('Access granted',
        `<p>The demo key has been ${sent.delivered ? 'emailed to' : 'activated for'} <b>${row.firstName} ${row.lastName}</b>.</p>
         <p>${row.email}${row.company ? ' &middot; ' + row.company : ''}</p>
         ${sent.delivered ? '' : '<p style="color:#b3261e">The email could not be sent. Check SMTP settings.</p>'}
         ${ADMIN_TOKEN ? `<a href="${PUBLIC_URL}/api/v1/admin/demo-keys?token=${ADMIN_TOKEN}">Open the demo dashboard</a>` : ''}`, '#2e9e57'));
    } catch (err) {
      console.error('[printflow] approve failed:', err);
      res.status(500).type('html').send(page('Something went wrong', `<p>${err.message}</p>`, '#b3261e'));
    }
  });

  r.get('/api/v1/demo-keys/reject', async (req, res) => {
    try {
      const token = String(req.query.token || '').trim();
      const row = token ? await SELECT.one.from(E.DemoKeys).where({ approvalToken: token }) : null;
      if (!row) return res.status(404).type('html').send(page('Unknown token', '<p>This link is not valid.</p>', '#b3261e'));
      await UPDATE(E.DemoKeys).set({ status: 'REJECTED', active: false }).where({ ID: row.ID });
      return res.type('html').send(page('Request declined',
        `<p><b>${row.firstName} ${row.lastName}</b> (${row.email}) was declined. No email was sent to them.</p>`, '#b3261e'));
    } catch (err) {
      res.status(500).type('html').send(page('Something went wrong', `<p>${err.message}</p>`, '#b3261e'));
    }
  });

  /* ── admin console ─────────────────────────────────────────────────── */
  const adminOk = (req) => ADMIN_TOKEN && String(req.query.token || req.get('x-admin-token') || '') === ADMIN_TOKEN;

  /** Wipe a demo tenant's own work. Example templates go too; they reseed on demand. */
  async function purgeTenant(tenantId) {
    const tpls = await SELECT.from(E.Templates).columns('ID').where({ tenantId });
    for (const t of tpls) {
      await DELETE.from(E.TemplateVersions).where({ template_ID: t.ID });
      await DELETE.from(E.TemplateRules).where({ template_ID: t.ID });
    }
    await DELETE.from(E.Templates).where({ tenantId });
    await DELETE.from(E.Blocks).where({ tenantId });
    await DELETE.from(E.Assets).where({ tenantId });
    await DELETE.from(E.GenerationLogs).where({ tenantId });
    await DELETE.from(E.RoutingRules).where({ tenantId });
    seededTenants.delete(tenantId);
  }

  r.post('/api/v1/admin/keys/:id/:action', async (req, res) => {
    if (!adminOk(req)) return res.status(404).end();
    try {
      const row = await SELECT.one.from(E.DemoKeys).where({ ID: req.params.id });
      if (!row) return res.status(404).json({ error: 'Key not found.' });
      const act = req.params.action;

      switch (act) {
        case 'revoke':
          await UPDATE(E.DemoKeys).set({ active: false, status: 'REVOKED' }).where({ ID: row.ID });
          return res.json({ ok: true, message: `Key revoked. ${row.email} is now read-only.` });

        case 'restore':
          await UPDATE(E.DemoKeys).set({ active: true, status: 'APPROVED' }).where({ ID: row.ID });
          return res.json({ ok: true, message: `Key restored for ${row.email}.` });

        case 'reset':
          await UPDATE(E.DemoKeys).set({ usedGenerations: 0 }).where({ ID: row.ID });
          return res.json({ ok: true, message: `Counter reset. ${row.email} has ${row.maxGenerations} outputs again.` });

        case 'topup': {
          const add = Math.max(1, Math.min(1000, Number(req.query.n) || 50));
          await UPDATE(E.DemoKeys).set({ maxGenerations: Number(row.maxGenerations) + add }).where({ ID: row.ID });
          return res.json({ ok: true, message: `+${add} outputs for ${row.email}.` });
        }

        case 'resend': {
          const mail = demoKeyEmail({
            firstName: row.firstName, apiKey: row.apiKey,
            maxGenerations: row.maxGenerations, maxTemplates: row.maxTemplates
          });
          const sent = await sendMail({ to: row.email, subject: mail.subject, html: mail.html, text: mail.text });
          return res.json({ ok: sent.delivered, message: sent.delivered ? `Key re-sent to ${row.email}.` : 'SMTP is not configured, nothing was sent.' });
        }

        /* Free the address so it can request a fresh key, and bin the old workspace. */
        case 'delete':
          await purgeTenant(tenantFor(row));
          await DELETE.from(E.DemoKeys).where({ ID: row.ID });
          return res.json({ ok: true, message: `${row.email} deleted. They may request a new key.` });

        case 'block':
          await purgeTenant(tenantFor(row));
          await DELETE.from(E.DemoKeys).where({ ID: row.ID });
          await INSERT.into(E.DemoBlocklist).entries({
            email: row.email,
            reason: String(req.query.reason || 'Blocked from the admin console').slice(0, 255),
            createdAt: now()
          });
          return res.json({ ok: true, message: `${row.email} blocked. Further requests will be refused.` });

        default:
          return res.status(400).json({ error: 'Unknown action.' });
      }
    } catch (err) {
      console.error('[printflow] admin action failed:', err);
      res.status(500).json({ error: err.message });
    }
  });

  r.post('/api/v1/admin/blocklist/:email/unblock', async (req, res) => {
    if (!adminOk(req)) return res.status(404).end();
    try {
      const email = String(req.params.email || '').toLowerCase();
      await DELETE.from(E.DemoBlocklist).where({ email });
      res.json({ ok: true, message: `${email} unblocked. They may request a key again.` });
    } catch (err) { res.status(500).json({ error: err.message }); }
  });

  /* ── the console itself ────────────────────────────────────────────── */
  r.get('/api/v1/admin/demo-keys', async (req, res) => {
    if (!adminOk(req)) return res.status(404).end();
    try {
      const rows = await SELECT.from(E.DemoKeys).orderBy('createdAt desc');
      const blocks = await SELECT.from(E.DemoBlocklist).orderBy('createdAt desc');

      const esc = (v) => String(v ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));
      const fmt = (d) => (d ? String(d).replace('T', ' ').slice(0, 16) : '\u2014');

      const total = rows.length;
      const live = rows.filter((x) => x.active !== false && x.status !== 'REVOKED' && !isExhausted(x)).length;
      const revoked = rows.filter((x) => x.status === 'REVOKED' || x.active === false).length;
      const pending = rows.filter((x) => x.status === 'PENDING').length;
      const used = rows.filter((x) => x.lastUsedAt).length;
      const spent = rows.filter(isExhausted).length;
      const pdfs = rows.reduce((a, x) => a + Number(x.usedGenerations || 0), 0);

      const stat = (n, label) => `<div class="s"><b>${n}</b><span>${label}</span></div>`;

      const body = rows.map((x) => {
        const pct = Math.min(100, Math.round((x.usedGenerations / Math.max(1, x.maxGenerations)) * 100));
        const dead = x.status === 'REVOKED' || x.active === false;
        const state = x.status === 'PENDING' ? 'PENDING' : dead ? 'REVOKED' : isExhausted(x) ? 'SPENT' : 'LIVE';
        const b = (act, label, cls, confirm) =>
          `<button class="${cls}" data-id="${x.ID}" data-act="${act}" data-who="${esc(x.email)}"${confirm ? ' data-confirm="1"' : ''}>${label}</button>`;
        return `<tr data-search="${esc((x.firstName + ' ' + x.lastName + ' ' + x.email + ' ' + (x.company || '')).toLowerCase())}">
          <td><b>${esc(x.firstName)} ${esc(x.lastName)}</b><br><span class="dim">${esc(x.email)}</span></td>
          <td>${esc(x.company) || '<span class="dim">\u2014</span>'}</td>
          <td><span class="chip ${state}">${state}</span></td>
          <td class="mono">${x.usedGenerations}/${x.maxGenerations}<i class="bar"><i style="width:${pct}%"></i></i></td>
          <td><code class="key" title="click to copy" data-key="${esc(x.apiKey)}">${esc(x.apiKey).slice(0, 16)}\u2026</code></td>
          <td class="mono dim">${fmt(x.createdAt)}<br>${fmt(x.lastUsedAt)}</td>
          <td class="act">
            ${x.status === 'PENDING' ? b('restore', 'Approve', 'ok') : ''}
            ${dead ? b('restore', 'Restore', 'ok') : b('revoke', 'Revoke', 'warn')}
            ${b('reset', 'Reset 0', 'plain')}
            ${b('topup', '+50', 'plain')}
            ${b('resend', 'Resend', 'plain')}
            ${b('delete', 'Delete', 'no', true)}
            ${b('block', 'Block', 'no', true)}
          </td>
        </tr>`;
      }).join('');

      const blockRows = blocks.map((x) => `<tr>
        <td>${esc(x.email)}</td>
        <td class="dim">${esc(x.reason)}</td>
        <td class="mono dim">${fmt(x.createdAt)}</td>
        <td class="act"><button class="ok" data-unblock="${esc(x.email)}">Unblock</button></td>
      </tr>`).join('');

      res.type('html').send(`<!doctype html><html><head><meta charset="utf-8"><title>PrintFlow demo keys</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
body{margin:0;padding:32px;font:14px/1.5 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;background:#f5f6f8;color:#2A2927}
h1{margin:0 0 2px;font-size:22px}h2{font-size:15px;margin:34px 0 10px;color:#666}
.sub{color:#888;margin:0 0 22px}
.stats{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:20px}
.s{background:#fff;border-radius:10px;padding:13px 18px;min-width:96px;box-shadow:0 2px 10px rgba(0,0,0,.05)}
.s b{display:block;font-size:24px;line-height:1.2}.s span{color:#999;font-size:11.5px}
.tools{display:flex;gap:10px;margin-bottom:14px}
#q{flex:1;max-width:340px;padding:9px 14px;border:1px solid #e2e2e2;border-radius:8px;font-size:14px}
#csv{padding:9px 16px;border:1px solid #e2e2e2;background:#fff;border-radius:8px;cursor:pointer}
table{width:100%;border-collapse:collapse;background:#fff;border-radius:10px;overflow:hidden;box-shadow:0 2px 10px rgba(0,0,0,.05)}
th{text-align:left;padding:11px 13px;background:#fafafa;font-size:11px;text-transform:uppercase;letter-spacing:.6px;color:#999}
td{padding:11px 13px;border-top:1px solid #f1f1f1;vertical-align:top}
.dim{color:#a0a0a0}.mono,code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}
.key{cursor:pointer;background:#f6f6f6;padding:2px 7px;border-radius:5px}
.chip{padding:3px 9px;border-radius:50px;font-size:10.5px;font-weight:700;letter-spacing:.3px}
.chip.LIVE{background:#e2f5e9;color:#1f7a45}.chip.SPENT{background:#fdf1d8;color:#8a6413}
.chip.REVOKED{background:#fbe4e2;color:#a5271c}.chip.PENDING{background:#e6eefc;color:#28508f}
.bar{display:block;height:4px;width:72px;background:#eee;border-radius:4px;margin-top:5px}
.bar i{display:block;height:100%;background:#DAA33C;border-radius:4px}
.act{white-space:nowrap}
.act button{margin:0 3px 3px 0;padding:5px 10px;border:0;border-radius:50px;font-size:11.5px;font-weight:600;cursor:pointer}
.act .ok{background:#2e9e57;color:#fff}.act .warn{background:#fdf1d8;color:#8a6413}
.act .plain{background:#f1f1f1;color:#555}.act .no{background:#fbe4e2;color:#a5271c}
#toast{position:fixed;left:50%;bottom:28px;transform:translateX(-50%) translateY(80px);background:#2A2927;color:#fff;
padding:12px 24px;border-radius:50px;font-size:13.5px;opacity:0;transition:.3s;pointer-events:none}
#toast.on{opacity:1;transform:translateX(-50%) translateY(0)}
</style></head><body>
<h1>PrintFlow demo keys</h1><p class="sub">Newest first. Every action takes effect immediately.</p>
<div class="stats">
  ${stat(total, 'requests')}${stat(live, 'live')}${stat(spent, 'quota spent')}${stat(revoked, 'revoked')}
  ${stat(pending, 'pending')}${stat(used, 'actually used')}${stat(pdfs, 'PDFs made')}${stat(blocks.length, 'blocked')}
</div>
<div class="tools">
  <input id="q" placeholder="Filter by name, email or company\u2026">
  <button id="csv">Export CSV</button>
</div>
<table id="keys"><tr><th>Person</th><th>Company</th><th>State</th><th>Outputs</th><th>Key</th><th>Requested / last used</th><th>Actions</th></tr>
${body || '<tr><td colspan="7" class="dim">No demo requests yet.</td></tr>'}</table>

<h2>Blocked addresses</h2>
<table><tr><th>Email</th><th>Reason</th><th>Blocked</th><th></th></tr>
${blockRows || '<tr><td colspan="4" class="dim">Nobody is blocked.</td></tr>'}</table>

<div id="toast"></div>
<script>
const TOKEN = ${JSON.stringify(ADMIN_TOKEN)};
const toast = (m) => { const t = document.getElementById('toast'); t.textContent = m; t.classList.add('on');
  setTimeout(() => t.classList.remove('on'), 2600); };

async function call(url, msg) {
  const r = await fetch(url, { method: 'POST' });
  const j = await r.json().catch(() => ({}));
  toast(j.message || j.error || msg || 'Done');
  setTimeout(() => location.reload(), 900);
}

document.querySelectorAll('.act button[data-act]').forEach((b) => b.onclick = () => {
  const { id, act, who, confirm: needs } = b.dataset;
  const words = { delete: 'Delete ' + who + '? Their workspace is wiped and the address can request a new key.',
                  block: 'Block ' + who + '? Their workspace is wiped and future requests are refused.' };
  if (needs && !confirm(words[act])) return;
  call('/api/v1/admin/keys/' + id + '/' + act + '?token=' + encodeURIComponent(TOKEN));
});

document.querySelectorAll('button[data-unblock]').forEach((b) => b.onclick = () =>
  call('/api/v1/admin/blocklist/' + encodeURIComponent(b.dataset.unblock) + '/unblock?token=' + encodeURIComponent(TOKEN)));

document.querySelectorAll('.key').forEach((k) => k.onclick = () => {
  navigator.clipboard.writeText(k.dataset.key).then(() => toast('Key copied'));
});

document.getElementById('q').oninput = (e) => {
  const q = e.target.value.toLowerCase().trim();
  document.querySelectorAll('#keys tr[data-search]').forEach((tr) => {
    tr.style.display = !q || tr.dataset.search.includes(q) ? '' : 'none';
  });
};

document.getElementById('csv').onclick = () => {
  const rows = [['first','last','email','company','state','used','max','requested','lastUsed']];
  document.querySelectorAll('#keys tr[data-search]').forEach((tr) => {
    const c = tr.children;
    const nm = c[0].querySelector('b').textContent.trim().split(' ');
    rows.push([nm[0], nm.slice(1).join(' '), c[0].querySelector('.dim').textContent.trim(),
      c[1].textContent.trim(), c[2].textContent.trim(),
      ...c[3].textContent.trim().split('/'), ...c[5].innerText.split('\\n')]);
  });
  const csv = rows.map((r) => r.map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = 'printflow-demo-keys.csv';
  a.click();
};
</script></body></html>`);
    } catch (err) {
      console.error('[printflow] admin console failed:', err);
      res.status(500).send(err.message);
    }
  });

  return r;
}

module.exports = {
  router, middleware, publicMode, readOnlyGuard,
  templateLimitError,
  consumeGeneration, refundGeneration, currentUsage,
  apiKeyRequiredBody, quotaExceededResponse,
  smtpConfigured
};