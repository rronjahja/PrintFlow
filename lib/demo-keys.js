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
const { SELECT, INSERT, UPDATE } = db.ql;
const { sendMail, smtpConfigured, demoKeyEmail } = require('./mailer');
const { ensureDemoExamples } = require('./demo-seed-templates');

const E = db.entities();
const now = () => new Date().toISOString();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const DEFAULT_MAX_GENERATIONS = Number(process.env.DEMO_MAX_GENERATIONS || 50);
const DEFAULT_MAX_TEMPLATES = Number(process.env.DEMO_MAX_TEMPLATES || 5);
const ANON_MAX_TEMPLATES = Number(process.env.ANON_MAX_TEMPLATES ?? 1); // 0 = unlimited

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
  /^\/api\/v1\/template-versions\/[^/]+\/preview$/,        // Preview & check
  /^\/api\/v1\/template-versions\/[^/]+\/preview\.html$/   // Preview & check
];

const READ_ONLY_BODY = {
  error: {
    code: 'API_KEY_REQUIRED',
    message: 'Read-only preview. You can open the example templates, inspect every element and run "Preview & check", but creating, editing, saving, publishing and generating need an API key. Click "Request Demo" in the toolbar to get a free one.'
  }
};

/** No key → look, but change nothing. Mount after middleware() and router(). */
function readOnlyGuard() {
  return (req, res, next) => {
    if (!publicMode()) return next();  // self-hosted install: unrestricted
    if (req.demo) return next();       // valid key: full access to its own tenant
    const m = req.method.toUpperCase();
    if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return next();
    if (ANON_WRITE_ALLOWLIST.some((rx) => rx.test(req.path))) return next();
    return res.status(403).json(READ_ONLY_BODY);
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
        createdAt: now(), lastUsedAt: null
      };
      await INSERT.into(E.DemoKeys).entries(row);
      await ensureExamplesOnce(tenantFor(row)); // plant the example templates into the new workspace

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
        generations: { used: fresh.usedGenerations, max: fresh.maxGenerations },
        templates: { used: own.length, max: fresh.maxTemplates }
      });
    } catch (err) {
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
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