'use strict';

/**
 * PrintFlow web application server:
 *  - /odata/v4/*  lib/odata-shim.js  (the API the designer calls)
 *  - /api/v1/*    runtime REST API   (generate, preview, assets, rules, import)
 *  - /designer    the built designer UI
 */

require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');

const db = require('./lib/db');
db.installGlobals(); // SELECT/INSERT/UPDATE/DELETE query-builder globals

const generation = require('./lib/generation');
const { sendError, AppError } = require('./lib/errors');
const { rateLimit } = require('./lib/rate-limit');
const { SELECT, INSERT, UPDATE, DELETE } = db.ql;
const E = db.entities();

const app = express();
app.disable('x-powered-by');
// behind a reverse proxy on the same machine req.ip is the visitor, not the proxy
const hops = process.env.TRUST_PROXY || '1';
app.set('trust proxy', /^\d+$/.test(hops) ? Number(hops) : hops);

// a typo here would otherwise fail every document that contains a date
if (process.env.PDF_TIMEZONE) {
  try { new Intl.DateTimeFormat('en', { timeZone: process.env.PDF_TIMEZONE }); } catch {
    console.error(`[printflow] PDF_TIMEZONE "${process.env.PDF_TIMEZONE}" is not a valid time zone (example: Europe/Berlin). Using the server's.`);
    delete process.env.PDF_TIMEZONE;
  }
}

app.use((_req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.set('X-Frame-Options', 'SAMEORIGIN');
  next();
});
app.use(express.json({ limit: '10mb' }));

/* ── who is calling: owner, demo key or visitor (sets req.tenantId) ───── */
const demoKeys = require('./lib/demo-keys');
app.use(demoKeys.middleware());
app.use(demoKeys.router());
app.use(demoKeys.readOnlyGuard()); // no key → read-only showcase of the 'default' tenant
const T = (req) => req.tenantId || 'default';
const limited = (req) => !!req.demo || !!req.visitor;

/* ── rate limits for the expensive public endpoints ───────────────────── */
const perMinute = (name, fallback) => rateLimit({ windowMs: 60000, max: Number(process.env[name] || fallback) });
const renderLimit = perMinute('RATE_RENDER_PER_MINUTE', 240);   // live preview while editing
const previewLimit = perMinute('RATE_PREVIEW_PER_MINUTE', 60);  // PDF previews, imports, uploads
const fetchLimit = perMinute('RATE_FETCH_PER_MINUTE', 30);      // data source wizard
const onlyLimited = (limiter) => (req, res, next) => (limited(req) ? limiter(req, res, next) : next());

/* ── Designer UI (built Vite app) ─────────────────────────────────────── */
const designerDist = [
  path.join(__dirname, 'app', 'designer', 'dist'),
  path.join(process.cwd(), 'app', 'designer', 'dist')
].find((p) => fs.existsSync(p));
if (designerDist) {
  const csp = [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:", "font-src 'self' data:", "connect-src 'self'",
    "frame-src 'self' blob:", "object-src 'none'", "base-uri 'self'", "frame-ancestors 'self'"
  ].join('; ');
  app.use('/designer', (_req, res, next) => { res.set('Content-Security-Policy', csp); next(); });
  // file names in /assets carry a content hash: cache forever; index.html must always be fresh
  app.use('/designer/assets', express.static(path.join(designerDist, 'assets'), { immutable: true, maxAge: '1y' }));
  // a missing bundle after a deployment must be a 404, not index.html served as JavaScript
  app.use('/designer/assets', (_req, res) => res.status(404).end());
  app.use('/designer', express.static(designerDist, { setHeaders: (res, f) => { if (f.endsWith('.html')) res.set('Cache-Control', 'no-cache'); } }));
  app.get(/^\/designer\/.*/, (_req, res) => { res.set('Cache-Control', 'no-cache'); res.sendFile(path.join(designerDist, 'index.html')); });
  app.get('/', (_req, res) => res.redirect('/designer/'));
}

/* ── public e-invoice checker (lead magnet, no login) ─────────────────── */
// The checker lives inside the designer SPA (shared design system). These are
// the short, shareable URLs that land on it.
app.get('/e-rechnung-pruefen', (_req, res) => res.redirect(302, '/designer/e-rechnung-pruefen'));
app.get('/pruefen', (_req, res) => res.redirect(301, '/e-rechnung-pruefen'));

/* ── designer API (templates, versions, blocks, events, assets, logs) ── */
app.use(require('./lib/odata-shim').router());

/* ── Runtime REST API ─────────────────────────────────────────────────── */

// Private installation with PDF_API_KEY: other systems need that key to get documents. The designer
// has none there; who may open it is decided in front of this server (network, login of the proxy).
// In public mode visitors and free keys have their own limits, enforced per route.
const requireApiKey = (req, res, next) => {
  if (!process.env.PDF_API_KEY || req.owner || req.demo || demoKeys.publicMode()) return next();
  return sendError(res, new AppError('UNAUTHORIZED', 'Missing or invalid x-api-key header.'));
};
app.use(/^\/api\/v1\/templates\/[^/]+\/(generate|validate|einvoice\.xml)\/?$/i, requireApiKey);

const handle = (fn) => async (req, res) => { try { await fn(req, res); } catch (err) { sendError(res, err); } };

app.post('/api/v1/templates/:templateId/generate', async (req, res) => {
  let consumed = false;
  try {
    // public mode: the xstring/base64 result requires an API key
    if (!req.demo && !req.owner && demoKeys.publicMode()) {
      return res.status(401).json(demoKeys.apiKeyRequiredBody());
    }
    if (req.demo) {
      consumed = await demoKeys.consumeGeneration(req.demo);
      if (!consumed) {
        // exhausted: 403 + a branded notice PDF in contentBase64, so pipelines
        // that forward the xstring surface the message instead of breaking
        const r = await demoKeys.quotaExceededResponse(req.demo);
        return res.status(r.status).json(r.body);
      }
    }
    const { version = 'latest', returnMode = 'base64', fileName, data, locale } = req.body || {};
    const result = await generation.generate({
      templateKey: req.params.templateId, version, returnMode, fileName, data, locale,
      user: req.demo ? 'demo-key' : 'api-user', tenantId: T(req)
    });
    if (req.demo) result.demo = await demoKeys.currentUsage(req.demo); // e.g. { used: 1, max: 50, remaining: 49 }
    return res.json(result);
  } catch (err) {
    if (consumed) await demoKeys.refundGeneration(req.demo); // a failed run doesn't count
    return sendError(res, err);
  }
});

/** E-invoice only: returns the raw factur-x.xml (application/xml) for a
 *  template with an enabled e-invoice config — for Peppol/email/portal
 *  pipelines that don't need the PDF wrapper. Append ?format=json for a JSON
 *  envelope with contentBase64 + the preflight report. Same key + quota
 *  semantics as /generate. */
app.post('/api/v1/templates/:templateId/einvoice.xml', async (req, res) => {
  let consumed = false;
  try {
    if (!req.demo && !req.owner && demoKeys.publicMode()) {
      return res.status(401).json(demoKeys.apiKeyRequiredBody());
    }
    if (req.demo) {
      consumed = await demoKeys.consumeGeneration(req.demo);
      if (!consumed) {
        const r = await demoKeys.quotaExceededResponse(req.demo);
        return res.status(r.status).json(r.body);
      }
    }
    const { version = 'latest', data } = req.body || {};
    const result = await generation.generateEInvoiceXml({
      templateKey: req.params.templateId, version, data,
      user: req.demo ? 'demo-key' : 'api-user', tenantId: T(req)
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
    // plain letters for old programs, the real name for all others
    const plain = result.fileName.replace(/[^\x20-\x7e]|["\\]/g, '_'), exact = encodeURIComponent(result.fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    res.set('Content-Disposition', `inline; filename="${plain}"; filename*=UTF-8''${exact}`);
    res.set('X-EInvoice-Profile', result.profile);
    res.type('application/xml').send(result.xml);
  } catch (err) {
    if (consumed) await demoKeys.refundGeneration(req.demo); // a failed run doesn't count
    sendError(res, err);
  }
});

app.post('/api/v1/templates/:templateId/validate', handle(async (req, res) => {
  res.json(await generation.validate({
    templateKey: req.params.templateId, data: (req.body && req.body.data) || {}, tenantId: T(req)
  }));
}));

app.post('/api/v1/template-versions/:versionId/preview', onlyLimited(previewLimit), handle(async (req, res) => {
  const b = req.body || {};
  res.json(await generation.generate({
    templateVersionId: req.params.versionId, data: b.data, locale: b.locale, preview: true,
    // Previews are free, so trial previews carry a stamp. Otherwise this endpoint
    // would hand out finished documents without a key or quota.
    stamp: limited(req) ? (process.env.PREVIEW_STAMP ?? 'PREVIEW') : undefined,
    // visitors cannot change the examples, so those come out clean
    cleanSample: !!req.visitor,
    user: 'designer', tenantId: T(req)
  }));
}));

/* ── e-invoice (ZUGFeRD / Factur-X) compliance check ──────────────────── */
// Stateless: the Designer sends the current (unsaved) einvoice config + the
// sample data; the response is the EN 16931 preflight report + the CII XML.
app.post('/api/v1/einvoice/check', onlyLimited(renderLimit), handle(async (req, res) => {
  const { einvoice, data } = req.body || {};
  res.json(generation.einvoiceCheck({ einvoice, data }));
}));

/* ── e-invoice receiving: parse + audit an incoming invoice ───────────── */
// Accepts a ZUGFeRD/Factur-X PDF or bare XML (CII or UBL, so XRechnung files
// work too). Extracts the embedded factur-x.xml, parses it and audits the
// declared values against the EN 16931 calculation rules. Stateless: the
// file is processed in memory and never stored. Public (it powers the free
// checker page), so writes nothing and is rate limited per client IP.
const parseLimit = rateLimit({
  windowMs: Number(process.env.EINVOICE_PARSE_RATE_WINDOW_MS || 60 * 60 * 1000),
  max: Number(process.env.EINVOICE_PARSE_RATE_MAX || 60),
  message: 'Too many checks from this address. Please try again later.'
});

app.post('/api/v1/einvoice/parse', parseLimit,
  express.raw({ type: ['application/pdf', 'application/xml', 'text/xml', 'application/octet-stream'], limit: '15mb' }),
  async (req, res) => {
    try {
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
      // the checker page is German, API clients read the English text
      if (err && err.messageDe) {
        return res.status(err.code === 'INVALID_INPUT_DATA' ? 400 : 422).json({ error: { code: err.code, message: err.message, messageDe: err.messageDe } });
      }
      sendError(res, err);
    }
  });

const previewHtml = handle(async (req, res) => {
  const { html } = await generation.renderHtml({
    templateVersionId: req.params.versionId, data: req.body && req.body.data, tenantId: T(req)
  });
  // user content on our origin: no scripts, no access to the designer's storage
  res.set('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data: https:");
  res.type('html').send(html);
});
app.get('/api/v1/template-versions/:versionId/preview.html', onlyLimited(renderLimit), previewHtml);
app.post('/api/v1/template-versions/:versionId/preview.html', onlyLimited(renderLimit), previewHtml);

/* ── health & metrics ─────────────────────────────────────────────────── */
app.get('/api/v1/health', async (_req, res) => {
  const health = { status: 'UP', uptimeSeconds: Math.round(process.uptime()), checks: {} };
  try {
    await db.ping();
    health.checks.database = 'UP';
  } catch (e) {
    console.error('[printflow] health check: database down:', e.message);
    health.checks.database = 'DOWN';
    health.status = 'DEGRADED';
  }
  if ((process.env.PDF_ENGINE || 'pdfkit').toLowerCase() !== 'chromium') health.checks.pdfRendering = 'UP (pdfkit engine)';
  else {
    const ok = await require('./lib/pdf-generator').chromiumAvailable().catch(() => false);
    health.checks.pdfRendering = ok ? 'UP' : 'UNAVAILABLE (HTML preview still works)';
    if (!ok) health.status = 'DEGRADED';
  }
  res.status(health.status === 'UP' ? 200 : 503).json(health);
});

app.get('/api/v1/metrics', handle(async (req, res) => {
  const [[m]] = await db.getPool().query(
    "SELECT COUNT(*) AS total, COALESCE(SUM(`status` = 'SUCCESS'), 0) AS ok, AVG(CASE WHEN `status` = 'SUCCESS' THEN `durationMs` END) AS avgMs FROM `GenerationLogs` WHERE `tenantId` = ?",
    [T(req)]
  );
  const total = Number(m.total), success = Number(m.ok);
  res.json({ generations: { total, success, failed: total - success, avgDurationMs: Math.round(Number(m.avgMs) || 0) } });
}));

/* ── business rules API ───────────────────────────────────────────────── */
const RULE_COLS = ['ID', 'name', 'ownerTemplateId', 'priority', 'condition', 'actionType', 'configJson', 'active', 'stopProcessing'];

/** 404 unless the template belongs to the caller's workspace. */
async function requireTemplate(req) {
  const t = await SELECT.one.from(E.Templates).columns('ID').where({ ID: req.params.tid, tenantId: T(req) });
  if (!t) throw new AppError('TEMPLATE_NOT_FOUND', 'Template not found.');
}

app.get('/api/v1/rules', handle(async (req, res) => {
  res.json({ rules: await SELECT.from(E.RoutingRules).columns(...RULE_COLS).where({ tenantId: T(req) }).orderBy('priority asc') });
}));

app.get('/api/v1/templates/:tid/rules', handle(async (req, res) => {
  const links = await SELECT.from(E.TemplateRules).columns('ID', 'rule_ID', 'enabled').where({ tenantId: T(req), template_ID: req.params.tid });
  const ids = links.map((l) => l.rule_ID).filter(Boolean);
  const rules = ids.length
    ? await SELECT.from(E.RoutingRules).columns(...RULE_COLS).where({ ID: { in: ids }, tenantId: T(req) }).orderBy('priority asc') : [];
  const enabledById = new Map(links.map((l) => [l.rule_ID, l.enabled !== false]));
  res.json({ rules: rules.map((r) => ({ ...r, appliedEnabled: enabledById.get(r.ID) !== false })) });
}));

app.post('/api/v1/templates/:tid/rules', handle(async (req, res) => {
  const b = req.body || {};
  const { ALL_ACTIONS } = require('./lib/rules');
  if (!b.name || !b.condition || !ALL_ACTIONS.includes(b.actionType)) {
    throw new AppError('INVALID_INPUT_DATA', `Rule needs name, condition and an actionType out of: ${ALL_ACTIONS.join(', ')}.`);
  }
  if (String(b.condition).length > 500) throw new AppError('INVALID_INPUT_DATA', 'The condition is too long (500 characters at most).');
  try { require('./lib/expr').evaluate(String(b.condition), {}); } catch (e) {
    throw new AppError('INVALID_INPUT_DATA', `Condition does not parse: ${e.message}`);
  }
  const configJson = b.config ? JSON.stringify(b.config) : null;
  // cutting JSON in half would store a rule that silently never works
  if (configJson && configJson.length > 2000) throw new AppError('INVALID_INPUT_DATA', 'The rule configuration is too long (2000 characters at most).');
  await requireTemplate(req);
  const isEdit = !!b.ID;
  const row = {
    ID: isEdit ? String(b.ID) : db.utils.uuid(), tenantId: T(req), ownerTemplateId: req.params.tid,
    name: String(b.name).slice(0, 100),
    priority: Number.isFinite(Number(b.priority)) ? Number(b.priority) : 100,
    condition: String(b.condition), actionType: b.actionType, configJson,
    active: b.active !== false, stopProcessing: !!b.stopProcessing
  };
  if (isEdit) {
    const { ID, tenantId, ownerTemplateId: _o, ...patchRow } = row;
    const n = await UPDATE(E.RoutingRules).set(patchRow).where({ ID, tenantId });
    if (!n) throw Object.assign(new AppError('INVALID_INPUT_DATA', 'Rule not found.'), { status: 404 });
  } else {
    await db.tx(async (tx) => {
      await tx.run(INSERT.into(E.RoutingRules).entries(row));
      await tx.run(INSERT.into(E.TemplateRules).entries({ ID: db.utils.uuid(), tenantId: T(req), template_ID: req.params.tid, rule_ID: row.ID, enabled: true }));
    });
  }
  res.status(isEdit ? 200 : 201).json({ rule: row });
}));

app.put('/api/v1/templates/:tid/rules/:rid', handle(async (req, res) => {
  await requireTemplate(req);
  const rule = await SELECT.one.from(E.RoutingRules).columns('ID').where({ ID: req.params.rid, tenantId: T(req) });
  if (!rule) throw Object.assign(new AppError('INVALID_INPUT_DATA', 'Rule not found.'), { status: 404 });
  const link = { tenantId: T(req), template_ID: req.params.tid, rule_ID: req.params.rid };
  const enabled = typeof (req.body || {}).enabled === 'boolean' ? req.body.enabled : undefined;
  const existing = await SELECT.one.from(E.TemplateRules).columns('ID').where(link);
  if (!existing) await INSERT.into(E.TemplateRules).entries({ ID: db.utils.uuid(), ...link, enabled: enabled !== false });
  else if (enabled !== undefined) await UPDATE(E.TemplateRules).set({ enabled }).where({ ID: existing.ID });
  res.json({ applied: req.params.rid, template: req.params.tid });
}));

app.delete('/api/v1/templates/:tid/rules/:rid', handle(async (req, res) => {
  await DELETE.from(E.TemplateRules).where({ tenantId: T(req), template_ID: req.params.tid, rule_ID: req.params.rid });
  res.json({ unlinked: req.params.rid });
}));

app.delete('/api/v1/rules/:id', handle(async (req, res) => {
  await DELETE.from(E.TemplateRules).where({ rule_ID: req.params.id, tenantId: T(req) });
  await DELETE.from(E.RoutingRules).where({ ID: req.params.id, tenantId: T(req) });
  res.json({ deleted: req.params.id });
}));

/* ── data source wizard ───────────────────────────────────────────────── */
app.post('/api/v1/datasource', onlyLimited(fetchLimit), async (req, res) => {
  const bad = (message) => res.status(400).json({ error: { code: 'INVALID_INPUT_DATA', message } });
  try {
    const { mode, url, entity, username, password } = req.body || {};
    if (!url) return bad('Please enter an address.');
    const ds = require('./lib/datasource');
    if (mode === 'entities') return res.json({ entities: await ds.entities({ url, username, password }) });
    if (mode === 'sample') {
      if (!entity) return bad("Provide an 'entity'.");
      return res.json({ sample: await ds.sample({ url, entity, username, password }) });
    }
    if (mode === 'fetch') return res.json({ sample: await ds.fetchJson({ url, username, password }) });
    return bad("mode must be 'entities', 'sample' or 'fetch'.");
  } catch (err) {
    return res.status(502).json({ error: { code: 'DATASOURCE_ERROR', message: err.message } });
  }
});

/* ── PDF import ───────────────────────────────────────────────────────── */
app.post('/api/v1/templates/import', onlyLimited(previewLimit),
  express.raw({ type: ['application/pdf', 'application/octet-stream'], limit: '25mb' }),
  handle(async (req, res) => {
    let buf, name;
    if (Buffer.isBuffer(req.body) && req.body.length) {
      buf = req.body;
      name = req.query.name;
    } else {
      const b = req.body || {};
      if (typeof b.contentBase64 !== 'string') {
        throw new AppError('INVALID_INPUT_DATA', "Send a PDF body (Content-Type: application/pdf) or JSON with 'contentBase64'.");
      }
      buf = Buffer.from(b.contentBase64, 'base64');
      name = b.name;
    }
    if (buf.length < 5 || buf.subarray(0, 5).toString() !== '%PDF-') throw new AppError('INVALID_INPUT_DATA', 'The request body is not a PDF.');
    const early = await demoKeys.templateLimitError(req); // do not parse a PDF that cannot be stored
    if (early) return res.status(early.status).json(early.body);

    const base = String(name || '').replace(/\.pdf$/i, '').replace(/\s+/g, ' ').trim().slice(0, 90) || 'PDF', pictures = [];
    let imported;
    try {
      imported = await require('./lib/pdf-import').importPdf(buf, (_kind, png) => {
        const ID = db.utils.uuid();
        pictures.push({ ID, tenantId: T(req), fileName: `${base} ${pictures.length + 1}.png`, mimeType: 'image/png', content: png, size: png.length, createdAt: new Date().toISOString(), createdBy: 'designer' });
        return ID;
      });
    } catch (e) {
      console.error('[printflow] PDF import failed:', e.message);
      throw new AppError('INVALID_INPUT_DATA', e.name === 'PasswordException' ? 'This PDF is protected with a password. Save it without one and try again.' : e.name === 'EmptyPdf' ? 'Nothing was found on the pages of this PDF.' : 'This PDF could not be read. It may be damaged.');
    }
    const { layout, data, locale, documentType, fileNamePattern, stats } = imported;
    if (pictures.length) await roomForFiles(req, pictures.length);
    const { limit, value } = await demoKeys.withTemplateSlot(req, async () => {
      const templateId = db.utils.uuid(), versionId = db.utils.uuid(), at = new Date().toISOString();
      const tName = await require('./lib/odata-shim').freeName(T(req), base);
      for (const p of pictures) await INSERT.into(E.Assets).entries(p);
      await INSERT.into(E.Templates).entries({ ID: templateId, tenantId: T(req), name: tName, documentType, fileNamePattern, defaultLocale: locale, status: 'DRAFT', createdAt: at, createdBy: 'designer', modifiedAt: at });
      await INSERT.into(E.TemplateVersions).entries({
        ID: versionId, template_ID: templateId, version: 1, status: 'DRAFT',
        layoutJson: JSON.stringify(layout), sampleDataJson: JSON.stringify(data, null, 2), createdAt: at, createdBy: 'designer', modifiedAt: at
      });
      return { templateId, versionId, name: tName };
    });
    if (limit) return res.status(limit.status).json(limit.body);
    return res.status(201).json({ ...value, stats });
  }));

/* ── design kit: fonts, icons, ready-made designs, thumbnails ─────────── */
const fonts = require('./lib/fonts');
const starters = require('./lib/starters');

app.get('/api/v1/design-kit', handle(async (req, res) => {
  res.set('Cache-Control', 'private, max-age=300');
  res.json({ fonts: fonts.list(), icons: require('./lib/icons.json').groups, starters: starters.list(req.query.lang) });
}));

app.get('/api/v1/fonts.css', (_req, res) => { res.set('Cache-Control', 'public, max-age=3600'); res.type('css').send(fonts.css()); });
app.get('/api/v1/fonts/metrics.json', (_req, res) => { res.set('Cache-Control', 'public, max-age=86400'); res.json(fonts.metrics()); });
app.get('/api/v1/fonts/:family/:style.ttf', (req, res) => {
  const file = fonts.file(req.params.family, req.params.style);
  if (!file) return res.status(404).end();
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  return res.type('font/ttf').send(file);
});

const starterOr404 = (req) => {
  const s = starters.get(req.params.key, req.query.lang);
  if (!s) throw Object.assign(new AppError('INVALID_INPUT_DATA', 'This design does not exist.'), { status: 404 });
  return s;
};
app.get('/api/v1/starters/:key', handle(async (req, res) => { res.json(starterOr404(req)); }));
/** SVG as text: the page places it itself, so it can use the fonts that are already loaded. */
const sendThumbnail = (res, svg) => { res.set('Cache-Control', 'private, max-age=60'); res.json({ svg }); };
app.get('/api/v1/starters/:key/thumbnail', onlyLimited(renderLimit), handle(async (req, res) => {
  const s = starterOr404(req);
  const lang = req.query.lang === 'de' ? 'de' : 'en';
  sendThumbnail(res, await generation.thumbnail(`starter:${lang}:${s.key}`, s.layout, s.data, { locale: lang === 'de' ? 'de-DE' : 'en-GB' }));
}));
app.get('/api/v1/template-versions/:versionId/thumbnail', onlyLimited(renderLimit), handle(async (req, res) => {
  sendThumbnail(res, await generation.versionThumbnail({ templateVersionId: req.params.versionId, tenantId: T(req) }));
}));

/* ── live HTML preview ────────────────────────────────────────────────── */
app.post('/api/v1/render-html', onlyLimited(renderLimit), handle(async (req, res) => {
  const { layout, data, locale } = req.body || {};
  if (!layout || typeof layout !== 'object') throw new AppError('INVALID_LAYOUT_JSON', "Body must contain a 'layout' object.");
  if (!layout.page || !Array.isArray(layout.windows)) throw new AppError('INVALID_LAYOUT_JSON', "The layout needs 'page' and 'windows'.");
  res.json(await generation.renderLayout({ layout, data, locale, tenantId: T(req) })); // { html, pages, warnings }
}));

/* ── assets (logos, fonts) ────────────────────────────────────────────── */
const INLINE_TYPES = /^(image\/(png|jpe?g|gif|webp|svg\+xml)|font\/(ttf|otf|woff2?)|application\/(x-)?font-[a-z0-9-]+)$/;
const MAX_ASSETS = Number(process.env.MAX_ASSETS || 50); // per trial workspace

/** With a free key the number of files is limited. */
async function roomForFiles(req, more) {
  if (!limited(req)) return;
  const mine = await SELECT.from(E.Assets).columns('ID').where({ tenantId: T(req) });
  if (mine.length + more > MAX_ASSETS) throw new AppError('FORBIDDEN', `With a free key you can keep up to ${MAX_ASSETS} files. Delete one you no longer need.`);
}

app.post('/api/v1/assets', onlyLimited(previewLimit), handle(async (req, res) => {
  const { fileName, mimeType, contentBase64 } = req.body || {};
  if (!fileName || typeof contentBase64 !== 'string' || !contentBase64) {
    throw new AppError('INVALID_INPUT_DATA', "Body must contain 'fileName' and 'contentBase64'.");
  }
  const type = String(mimeType || 'application/octet-stream').toLowerCase().split(';')[0].trim();
  if (type !== 'application/octet-stream' && !INLINE_TYPES.test(type)) {
    throw new AppError('INVALID_INPUT_DATA', 'Only images (PNG, JPEG, GIF, WebP, SVG) and fonts can be uploaded.');
  }
  const buf = Buffer.from(contentBase64, 'base64');
  if (buf.length > 5 * 1024 * 1024) throw new AppError('INVALID_INPUT_DATA', 'A file can have up to 5 MB.');
  await roomForFiles(req, 1);
  const ID = db.utils.uuid();
  await INSERT.into(E.Assets).entries({
    ID, tenantId: T(req), fileName: String(fileName).slice(0, 255), mimeType: type,
    content: buf, size: buf.length, createdAt: new Date().toISOString(), createdBy: 'designer'
  });
  res.status(201).json({ ID, fileName, mimeType: type, size: buf.length, url: `/api/v1/assets/${ID}` });
}));

// <img> tags cannot send a key, so the random ID is the permission to read
app.get('/api/v1/assets/:id', handle(async (req, res) => {
  const asset = await SELECT.one.from(E.Assets).columns('ID', 'mimeType', 'content').where({ ID: req.params.id });
  if (!asset || asset.content == null) return res.status(404).end();
  const safe = INLINE_TYPES.test(asset.mimeType || '');
  res.set('Content-Type', safe ? asset.mimeType : 'application/octet-stream');
  if (!safe) res.set('Content-Disposition', 'attachment');
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox"); // SVG can carry scripts
  res.set('Cache-Control', 'private, max-age=3600');
  return res.send(asset.content);
}));

/* ── unknown API routes and body errors answer JSON, never a stack trace ─ */
app.use(['/api', '/odata'], (_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Unknown API endpoint.' } }));
app.use((err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'INVALID_INPUT_DATA', message: 'The request body is not valid JSON.' } });
  if (err instanceof URIError) return res.status(400).json({ error: { code: 'INVALID_INPUT_DATA', message: 'The address of the request cannot be read.' } });
  if (err.type && err.status >= 400 && err.status < 500 && err.type !== 'entity.too.large') return res.status(err.status).json({ error: { code: 'INVALID_INPUT_DATA', message: 'The request cannot be read.' } });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'The request is too large.' } });
  return sendError(res, err);
});

/* ── boot ─────────────────────────────────────────────────────────────── */
const PORT = process.env.PORT || 4004;
(async () => {
  try {
    await db.ping();
    console.log('[printflow] MySQL connection OK');
  } catch (e) {
    console.error('[printflow] MySQL connection FAILED:', e.message);
    console.error('           Check MYSQL_HOST/PORT/USER/PASSWORD/DATABASE and that db/schema.sql was applied.');
    process.exit(1);
  }
  // after an update the new version may need a table, column or index
  try { await require('./scripts/init-db')(); }
  catch (err) { console.error('[printflow] database update failed:', err.message, '(run "npm run db:init" with a user that may create tables)'); }
  if (process.env.SEED !== 'false') {
    try { await require('./lib/seed')(); } catch (err) { console.error('[printflow] seeding failed:', err.message); }
  }
  // visitors without a key look at the 'default' workspace
  if (demoKeys.publicMode()) {
    try { await require('./lib/demo-seed-templates').ensureDemoExamples('default'); }
    catch (err) { console.error('[printflow] example seeding failed:', err.message); }
  }

  const server = app.listen(PORT, () => {
    console.log(`[printflow] server on http://localhost:${PORT}`);
    console.log(`[printflow] designer: http://localhost:${PORT}/designer/ ${designerDist ? '' : '(build the frontend first: cd app/designer && npm run build)'}`);
  });
  // finish running requests before the process ends
  const stop = () => { server.close(() => db.close().finally(() => process.exit(0))); setTimeout(() => process.exit(0), 10000).unref(); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
})();
