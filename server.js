'use strict';

/**
 * PrintFlow — standalone Node.js + MySQL server.
 *
 * PrintFlow web application server:
 *  - /odata/v4/*  → lib/odata-shim.js (exact surface the designer calls)
 *  - /api/v1/*    → runtime REST API (generate, preview, assets, rules, import)
 *  - /designer    → serves the built Vite app (unchanged frontend)
 *
 * Rendering, binding resolution, validation, rules: the original lib/ modules,
 * unchanged — they talk to MySQL through lib/db.js.
 */

require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');

const db = require('./lib/db');
db.installGlobals(); // SELECT/INSERT/UPDATE/DELETE query-builder globals

const generation = require('./lib/generation');
const { sendError, AppError } = require('./lib/errors');
const { SELECT, INSERT, UPDATE, DELETE } = db.ql;
const E = db.entities();

const app = express();
app.set('trust proxy', 1); // behind a reverse proxy (nginx/Apache): req.ip = real client IP
app.use(express.json({ limit: '10mb' }));

/* ── demo API keys: x-demo-key scopes the request to an isolated tenant ── */
const demoKeys = require('./lib/demo-keys');
app.use(demoKeys.middleware());
app.use(demoKeys.router());
app.use(demoKeys.readOnlyGuard()); // no key → read-only showcase of the 'default' tenant
const T = (req) => req.tenantId || 'default';

/* ── Designer UI (built Vite app) ─────────────────────────────────────── */
const designerCandidates = [
  path.join(__dirname, 'app', 'designer', 'dist'),
  path.join(__dirname, '..', 'app', 'designer', 'dist'),
  path.join(process.cwd(), 'app', 'designer', 'dist')
];
const designerDist = designerCandidates.find((p) => fs.existsSync(p));
if (designerDist) {
  app.use('/designer', express.static(designerDist));
  app.get(/^\/designer\/.*/, (_req, res) => res.sendFile(path.join(designerDist, 'index.html')));
  app.get('/', (_req, res) => res.redirect('/designer/'));
}

/* ── public e-invoice checker (lead magnet, no login) ─────────────────── */
// The checker lives inside the designer SPA (shared design system). These are
// the short, shareable URLs that land on it.
app.get('/e-rechnung-pruefen', (_req, res) => res.redirect(302, '/designer/e-rechnung-pruefen'));
app.get('/pruefen', (_req, res) => res.redirect(301, '/e-rechnung-pruefen'));

/* ── OData surface (templates, versions, blocks, events, assets, logs) ── */
app.use(require('./lib/odata-shim').router());

/* ── Runtime REST API ─────────────────────────────────────────────────── */
const requireApiKey = (req, res, next) => {
  const key = process.env.PDF_API_KEY;
  if (!key) return next();
  if (req.get('x-api-key') === key) return next();
  return sendError(res, new AppError('UNAUTHORIZED', 'Missing or invalid x-api-key header.'));
};
app.use(['/api/v1/templates', '/api/v1/render-html', '/api/v1/documents'], requireApiKey);

app.post('/api/v1/templates/:templateId/generate', async (req, res) => {
  try {
    // public demo mode: the xstring/base64 result requires an API key
    if (!req.demo && demoKeys.publicMode()) {
      return res.status(401).json(demoKeys.apiKeyRequiredBody());
    }
    if (req.demo) {
      const okQuota = await demoKeys.consumeGeneration(req.demo);
      if (!okQuota) {
        // exhausted: 403 + a branded notice PDF in contentBase64, so pipelines
        // that forward the xstring surface the message instead of breaking
        const r = await demoKeys.quotaExceededResponse(req.demo);
        return res.status(r.status).json(r.body);
      }
    }
    const { version = 'latest', returnMode = 'base64', fileName, data } = req.body || {};
    const result = await generation.generate({
      templateKey: req.params.templateId, version, returnMode, fileName, data,
      user: (req.user && req.user.id) || 'api-user', tenantId: T(req)
    });
    if (req.demo) result.demo = await demoKeys.currentUsage(req.demo); // e.g. { used: 1, max: 50, remaining: 49 }
    res.json(result);
  } catch (err) {
    if (req.demo) await demoKeys.refundGeneration(req.demo); // failed run doesn't count
    sendError(res, err);
  }
});

/** E-invoice only: returns the raw factur-x.xml (application/xml) for a
 *  template with an enabled e-invoice config — for Peppol/email/portal
 *  pipelines that don't need the PDF wrapper. Append ?format=json for a JSON
 *  envelope with contentBase64 + the preflight report. Same key + quota
 *  semantics as /generate. */
app.post('/api/v1/templates/:templateId/einvoice.xml', async (req, res) => {
  try {
    if (!req.demo && demoKeys.publicMode()) {
      return res.status(401).json(demoKeys.apiKeyRequiredBody());
    }
    if (req.demo) {
      const okQuota = await demoKeys.consumeGeneration(req.demo);
      if (!okQuota) {
        const r = await demoKeys.quotaExceededResponse(req.demo);
        return res.status(r.status).json(r.body);
      }
    }
    const { version = 'latest', data } = req.body || {};
    const result = await generation.generateEInvoiceXml({
      templateKey: req.params.templateId, version, data,
      user: (req.user && req.user.id) || 'api-user', tenantId: T(req)
    });
    if (String(req.query.format || '').toLowerCase() === 'json') {
      const out = {
        fileName: result.fileName,
        mimeType: result.mimeType,
        contentBase64: Buffer.from(result.xml, 'utf8').toString('base64'),
        standard: result.standard,
        profile: result.profile,
        preflight: result.preflight,
        status: 'SUCCESS'
      };
      if (req.demo) out.demo = await demoKeys.currentUsage(req.demo);
      return res.json(out);
    }
    res.set('Content-Disposition', `inline; filename="${result.fileName}"`);
    res.set('X-EInvoice-Profile', result.profile);
    res.type('application/xml').send(result.xml);
  } catch (err) {
    if (req.demo) await demoKeys.refundGeneration(req.demo); // failed run doesn't count
    sendError(res, err);
  }
});

app.post('/api/v1/templates/:templateId/validate', async (req, res) => {
  try {
    const result = await generation.validate({
      templateKey: req.params.templateId, data: (req.body && req.body.data) || {}, tenantId: T(req)
    });
    res.json(result);
  } catch (err) { sendError(res, err); }
});

app.post('/api/v1/template-versions/:versionId/preview', async (req, res) => {
  try {
    const result = await generation.generate({
      templateVersionId: req.params.versionId,
      data: req.body && req.body.data,
      preview: true,
      locale: req.body && req.body.locale,
      destinations: req.body && req.body.destinations,
      user: (req.user && req.user.id) || 'designer',
      tenantId: T(req)
    });
    res.json(result);
  } catch (err) { sendError(res, err); }
});

/* ── e-invoice (ZUGFeRD / Factur-X) compliance check ──────────────────── */
// Stateless: the Designer sends the current (unsaved) einvoice config + the
// sample data; the response is the EN 16931 preflight report + the CII XML.
app.post('/api/v1/einvoice/check', async (req, res) => {
  try {
    const { einvoice, data } = req.body || {};
    res.json(generation.einvoiceCheck({ einvoice, data }));
  } catch (err) { sendError(res, err); }
});

/* ── e-invoice receiving: parse + audit an incoming invoice ───────────── */
// Accepts a ZUGFeRD/Factur-X PDF or bare XML (CII or UBL, so XRechnung files
// work too). Extracts the embedded factur-x.xml, parses it and audits the
// declared values against the EN 16931 calculation rules. Stateless: the
// file is processed in memory and never stored. Public (it powers the free
// checker page), so writes nothing and is rate limited per client IP.
const parseHits = new Map(); // ip -> [timestamps]
function parseRateLimited(ip) {
  const max = Number(process.env.EINVOICE_PARSE_RATE_MAX || 60);
  const windowMs = Number(process.env.EINVOICE_PARSE_RATE_WINDOW_MS || 60 * 60 * 1000);
  const now = Date.now();
  const hits = (parseHits.get(ip) || []).filter((t) => now - t < windowMs);
  if (hits.length >= max) { parseHits.set(ip, hits); return true; }
  hits.push(now);
  parseHits.set(ip, hits);
  if (parseHits.size > 10000) {
    for (const [k, v] of parseHits) if (!v.length || now - v[v.length - 1] > windowMs) parseHits.delete(k);
  }
  return false;
}

app.post('/api/v1/einvoice/parse',
  express.raw({ type: ['application/pdf', 'application/xml', 'text/xml', 'application/octet-stream'], limit: '15mb' }),
  async (req, res) => {
    try {
      if (parseRateLimited(req.ip)) {
        return res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many checks from this address. Please try again later.' } });
      }
      let buf, name;
      if (Buffer.isBuffer(req.body) && req.body.length) {
        buf = req.body;
        name = req.query.name;
      } else {
        const b = req.body || {};
        if (!b.contentBase64) {
          return res.status(400).json({ error: { code: 'INVALID_INPUT_DATA', message: "Send the file as the request body (Content-Type: application/pdf or application/xml) or as JSON with 'contentBase64'." } });
        }
        buf = Buffer.from(b.contentBase64, 'base64');
        name = b.fileName;
      }
      const { parseEInvoice } = require('./lib/einvoice-parse');
      const result = await parseEInvoice(buf, name);
      res.json(result);
    } catch (err) {
      if (err && err.code && !(err instanceof AppError)) {
        return sendError(res, new AppError(err.code, err.message));
      }
      sendError(res, err);
    }
  });


const previewHtml = async (req, res) => {
  try {
    const { html } = await generation.renderHtml({
      templateVersionId: req.params.versionId, data: req.body && req.body.data, tenantId: T(req)
    });
    res.type('html').send(html);
  } catch (err) { sendError(res, err); }
};
app.get('/api/v1/template-versions/:versionId/preview.html', previewHtml);
app.post('/api/v1/template-versions/:versionId/preview.html', previewHtml);

/* ── health & metrics ─────────────────────────────────────────────────── */
app.get('/api/v1/health', async (_req, res) => {
  const health = { status: 'UP', uptimeSeconds: Math.round(process.uptime()), checks: {} };
  try {
    await SELECT.one.from(E.Templates).columns('ID');
    health.checks.database = 'UP';
  } catch (e) {
    health.checks.database = 'DOWN'; // details go to the log, not the public endpoint
    console.error('[printflow] health: database check failed:', e.message);
    health.status = 'DEGRADED';
  }
  try {
    if ((process.env.PDF_ENGINE || 'pdfkit').toLowerCase() === 'pdfkit') {
      health.checks.pdfRendering = 'UP (pdfkit engine)';
    } else {
      const { chromiumAvailable } = require('./lib/pdf-generator');
      health.checks.pdfRendering = (await chromiumAvailable()) ? 'UP' : 'UNAVAILABLE (HTML preview still works)';
      if (health.checks.pdfRendering !== 'UP' && health.status === 'UP') health.status = 'DEGRADED';
    }
  } catch { health.checks.pdfRendering = 'UNKNOWN'; }
  res.status(health.status === 'UP' ? 200 : 503).json(health);
});

app.get('/api/v1/metrics', async (req, res) => {
  try {
    const logs = await SELECT.from(E.GenerationLogs).columns('status', 'durationMs').where({ tenantId: T(req) });
    const ok = logs.filter((l) => l.status === 'SUCCESS');
    const failed = logs.length - ok.length;
    const avg = ok.length ? Math.round(ok.reduce((a, l) => a + (l.durationMs || 0), 0) / ok.length) : 0;
    res.json({ generations: { total: logs.length, success: ok.length, failed, avgDurationMs: avg } });
  } catch (err) { sendError(res, err); }
});

/* ── business rules API (ported 1:1) ──────────────────────────────────── */
app.get('/api/v1/rules', async (req, res) => {
  try {
    const rows = await SELECT.from(E.RoutingRules)
      .columns('ID', 'name', 'ownerTemplateId', 'priority', 'condition', 'actionType', 'configJson', 'active', 'stopProcessing')
      .where({ tenantId: T(req) }).orderBy('priority asc');
    res.json({ rules: rows || [] });
  } catch (err) { sendError(res, err); }
});

app.get('/api/v1/templates/:tid/rules', async (req, res) => {
  try {
    const links = await SELECT.from(E.TemplateRules)
      .columns('ID', 'rule_ID', 'enabled')
      .where({ tenantId: T(req), template_ID: req.params.tid });
    const ids = links.map((l) => l.rule_ID).filter(Boolean);
    const rules = ids.length ? await SELECT.from(E.RoutingRules)
      .columns('ID', 'name', 'ownerTemplateId', 'priority', 'condition', 'actionType', 'configJson', 'active', 'stopProcessing')
      .where({ ID: { in: ids } }).orderBy('priority asc') : [];
    const enabledById = new Map(links.map((l) => [l.rule_ID, l.enabled !== false]));
    res.json({ rules: rules.map((r) => ({ ...r, appliedEnabled: enabledById.get(r.ID) !== false })) });
  } catch (err) { sendError(res, err); }
});

app.post('/api/v1/templates/:tid/rules', async (req, res) => {
  try {
    const b = req.body || {};
    const { ALL_ACTIONS } = require('./lib/rules');
    if (!b.name || !b.condition || !ALL_ACTIONS.includes(b.actionType)) {
      return res.status(400).json({ error: { code: 'INVALID_INPUT_DATA', message: `Rule needs name, condition and an actionType out of: ${ALL_ACTIONS.join(', ')}.` } });
    }
    try { require('./lib/expr').evaluate(String(b.condition), {}); } catch (e) {
      return res.status(400).json({ error: { code: 'INVALID_INPUT_DATA', message: `Condition does not parse: ${e.message}` } });
    }
    const isEdit = !!b.ID;
    const ID = b.ID || db.utils.uuid();
    const row = {
      ID, tenantId: T(req),
      ownerTemplateId: b.ownerTemplateId || req.params.tid,
      name: String(b.name).slice(0, 100),
      priority: Number.isFinite(Number(b.priority)) ? Number(b.priority) : 100,
      condition: String(b.condition).slice(0, 500),
      actionType: b.actionType,
      configJson: b.config ? JSON.stringify(b.config).slice(0, 2000) : null,
      active: b.active !== false,
      stopProcessing: !!b.stopProcessing
    };
    if (isEdit) {
      const { ID: _s, tenantId: _t, ownerTemplateId: _o, ...patchRow } = row;
      await UPDATE(E.RoutingRules).set(patchRow).where({ ID, tenantId: T(req) });
    } else {
      await INSERT.into(E.RoutingRules).entries(row);
      await INSERT.into(E.TemplateRules).entries({ ID: db.utils.uuid(), tenantId: T(req), template_ID: req.params.tid, rule_ID: ID, enabled: true });
    }
    res.status(isEdit ? 200 : 201).json({ rule: row });
  } catch (err) { sendError(res, err); }
});

app.put('/api/v1/templates/:tid/rules/:rid', async (req, res) => {
  try {
    const existing = await SELECT.one.from(E.TemplateRules).columns('ID').where({ tenantId: T(req), template_ID: req.params.tid, rule_ID: req.params.rid });
    if (!existing) {
      await INSERT.into(E.TemplateRules).entries({ ID: db.utils.uuid(), tenantId: T(req), template_ID: req.params.tid, rule_ID: req.params.rid, enabled: true });
    } else if (typeof req.body?.enabled === 'boolean') {
      await UPDATE(E.TemplateRules).set({ enabled: req.body.enabled }).where({ ID: existing.ID });
    }
    res.json({ applied: req.params.rid, template: req.params.tid });
  } catch (err) { sendError(res, err); }
});

app.delete('/api/v1/templates/:tid/rules/:rid', async (req, res) => {
  try {
    await DELETE.from(E.TemplateRules).where({ tenantId: T(req), template_ID: req.params.tid, rule_ID: req.params.rid });
    res.json({ unlinked: req.params.rid });
  } catch (err) { sendError(res, err); }
});

app.delete('/api/v1/rules/:id', async (req, res) => {
  try {
    await DELETE.from(E.TemplateRules).where({ rule_ID: req.params.id, tenantId: T(req) });
    await DELETE.from(E.RoutingRules).where({ ID: req.params.id, tenantId: T(req) });
    res.json({ deleted: req.params.id });
  } catch (err) { sendError(res, err); }
});

/* ── datasource wizard proxy (ported 1:1) ─────────────────────────────── */
app.post('/api/v1/datasource', async (req, res) => {
  try {
    const { mode, url, entity, username, password } = req.body || {};
    if (!url) return res.status(400).json({ error: { code: 'INVALID_INPUT_DATA', message: "Provide a 'url'." } });
    const ds = require('./lib/datasource');
    if (mode === 'entities') return res.json({ entities: await ds.entities({ url, username, password }) });
    if (mode === 'sample') {
      if (!entity) return res.status(400).json({ error: { code: 'INVALID_INPUT_DATA', message: "Provide an 'entity'." } });
      return res.json({ sample: await ds.sample({ url, entity, username, password }) });
    }
    if (mode === 'fetch') return res.json({ sample: await ds.fetchJson({ url, username, password }) });
    res.status(400).json({ error: { code: 'INVALID_INPUT_DATA', message: "mode must be 'entities', 'sample' or 'fetch'." } });
  } catch (err) {
    res.status(502).json({ error: { code: 'DATASOURCE_ERROR', message: err.message } });
  }
});

/* ── PDF import (ported 1:1) ──────────────────────────────────────────── */
app.post('/api/v1/templates/import',
  express.raw({ type: ['application/pdf', 'application/octet-stream'], limit: '25mb' }),
  async (req, res) => {
    try {
      let buf, name;
      if (Buffer.isBuffer(req.body) && req.body.length) {
        buf = req.body;
        name = req.query.name;
      } else {
        const b = req.body || {};
        if (!b.contentBase64) {
          return res.status(400).json({ error: { code: 'INVALID_INPUT_DATA', message: "Send a PDF body (Content-Type: application/pdf) or JSON with 'contentBase64'." } });
        }
        buf = Buffer.from(b.contentBase64, 'base64');
        name = b.name;
      }
      if (!buf || buf.length < 5 || buf.slice(0, 5).toString() !== '%PDF-') {
        return res.status(400).json({ error: { code: 'INVALID_INPUT_DATA', message: 'The request body is not a PDF.' } });
      }
      const limit = await demoKeys.templateLimitError(req);
      if (limit) return res.status(limit.status).json(limit.body);
      const { importPdf } = require('./lib/pdf-import');
      const { layout, stats } = await importPdf(buf);

      const templateId = db.utils.uuid();
      const versionId = db.utils.uuid();
      const tName = String(name || `imported-${Date.now()}`).toLowerCase().replace(/\.pdf$/i, '').replace(/[^a-z0-9._-]+/g, '-').slice(0, 100) || `imported-${Date.now()}`;
      const nowIso = new Date().toISOString();
      await INSERT.into(E.Templates).entries({ ID: templateId, tenantId: T(req), name: tName, description: 'Imported from PDF — auto-detected elements, review before publishing.', status: 'DRAFT', createdAt: nowIso, modifiedAt: nowIso });
      await INSERT.into(E.TemplateVersions).entries({
        ID: versionId, template_ID: templateId, version: 1, status: 'DRAFT',
        layoutJson: JSON.stringify(layout), sampleDataJson: '{}',
        createdAt: nowIso, modifiedAt: nowIso
      });
      res.status(201).json({ templateId, versionId, name: tName, stats });
    } catch (err) { sendError(res, err); }
  });

/* ── live render-html + assets (ported 1:1) ───────────────────────────── */
app.post('/api/v1/render-html', async (req, res) => {
  try {
    const { layout, data, locale } = req.body || {};
    if (!layout || typeof layout !== 'object') {
      return sendError(res, new AppError('INVALID_LAYOUT_JSON', "Body must contain a 'layout' object."));
    }
    const { renderDocument } = require('./lib/html-renderer');
    const out = await renderDocument(layout, data || {}, {
      locale, resolveAssetUrl: (id) => `/api/v1/assets/${id}`
    });
    res.json({ html: out.html, pages: out.pages });
  } catch (err) { sendError(res, err); }
});

app.post('/api/v1/assets', async (req, res) => {
  try {
    const { fileName, mimeType, contentBase64 } = req.body || {};
    if (!fileName || !contentBase64) {
      return sendError(res, new AppError('INVALID_INPUT_DATA', "Body must contain 'fileName' and 'contentBase64'."));
    }
    const buf = Buffer.from(contentBase64, 'base64');
    if (buf.length > 5 * 1024 * 1024) {
      return sendError(res, new AppError('INVALID_INPUT_DATA', 'Assets are limited to 5 MB.'));
    }
    const ID = db.utils.uuid();
    await INSERT.into(E.Assets).entries({
      ID, tenantId: T(req), fileName,
      mimeType: mimeType || 'application/octet-stream',
      content: buf, size: buf.length, createdAt: new Date().toISOString(), createdBy: 'designer'
    });
    res.status(201).json({ ID, fileName, mimeType, size: buf.length, url: `/api/v1/assets/${ID}` });
  } catch (err) { sendError(res, err); }
});

app.get('/api/v1/assets/:id', async (req, res) => {
  try {
    // LOB discipline: request the binary column explicitly, never via SELECT *
    const asset = await SELECT.one.from(E.Assets).columns('ID', 'mimeType', 'content').where({ ID: req.params.id });
    if (!asset || asset.content == null) return res.status(404).end();
    let buf = asset.content;
    if (typeof buf === 'string') buf = Buffer.from(buf, 'base64');
    res.set('Content-Type', asset.mimeType || 'application/octet-stream');
    res.set('Cache-Control', 'public, max-age=3600');
    res.send(buf);
  } catch (err) { sendError(res, err); }
});

/* ── boot ─────────────────────────────────────────────────────────────── */
const PORT = Number(process.env.PORT || 4004);
(async () => {
  try {
    await db.ping();
    console.log('[printflow] MySQL connection OK');
  } catch (e) {
    console.error('[printflow] MySQL connection FAILED:', e.message);
    console.error('           Check MYSQL_HOST/PORT/USER/PASSWORD/DATABASE and that db/schema.sql was applied.');
    process.exit(1);
  }
  if (process.env.SEED !== 'false') {
    try { await require('./lib/seed')(); } catch (err) {
      console.error('[printflow] seeding failed:', err.message);
    }
  }
  // anonymous visitors browse the 'default' tenant: give it the three examples
  try {
    await require('./lib/demo-seed-templates').ensureDemoExamples('default');
  } catch (err) {
    console.error('[printflow] default example seeding failed:', err.message);
  }
  app.listen(PORT, () => {
    console.log(`[printflow] Node.js + MySQL server on http://localhost:${PORT}`);
    console.log(`[printflow] Designer UI: http://localhost:${PORT}/designer/ ${designerDist ? '' : '(build the frontend first: cd app/designer && npm run build)'}`);
  });
})();