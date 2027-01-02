'use strict';

/**
 * Generation orchestrator (Steps 9–12)
 *
 * Shared by the OData actions (RenderingService) and the runtime REST API
 * (POST /api/v1/templates/{templateId}/generate).
 *
 * - resolves the template (by UUID or by name) and the requested version
 * - validates layout JSON (Step 7) and input data bindings (Steps 6/10)
 * - renders HTML (Step 8) and generates the PDF with Playwright (Step 9)
 * - writes GenerationLogs for every request
 */

const cds = require('./db');
const { randomUUID: uuidv4, createHash } = require('crypto');
const { AppError } = require('./errors');
const { validateLayout } = require('./layout-validator');
const { validateData } = require('./binding-resolver');
const { renderDocument } = require('./html-renderer');
const { renderPdf, renderSvg } = require('./pdfkit-renderer');
const { cleanLayout } = require('./clean-layout');
const { resolvePath, toSourceMap, DEFAULT_SOURCE } = require('./binding-resolver');
const { htmlToPdf } = require('./pdf-generator');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function entities() {
  return cds.entities('pdfforms');
}

function parseJson(value, errorCode, what) {
  if (value === null || value === undefined || value === '') return undefined;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch (err) {
    throw new AppError(errorCode, `${what} is not valid JSON: ${err.message}`);
  }
}

/** Coerces a HANA LOB value (string | Buffer | stream) into a UTF-8 string. */
async function lobToString(v) {
  if (v === null || v === undefined) return v;
  if (typeof v === 'string') return v;
  if (Buffer.isBuffer(v)) return v.toString('utf8');
  if (typeof v.pipe === 'function' || typeof v[Symbol.asyncIterator] === 'function') {
    const chunks = [];
    for await (const c of v) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    return Buffer.concat(chunks).toString('utf8');
  }
  return v;
}

/**
 * Reads a template version's LargeString columns inside one transaction.
 * On @cap-js/hana a LOB locator is only valid while its transaction is open;
 * selecting it on an autocommit connection throws
 * "invalid lob locator id (piecewise lob reading)".
 */
async function readVersionLobs(versionId) {
  const { TemplateVersions } = entities();
  return cds.tx(async (tx) => {
    const row = await tx.run(
      SELECT.one.from(TemplateVersions).columns('layoutJson', 'sampleDataJson').where({ ID: versionId })
    );
    if (!row) return {};
    return {
      layoutJson: await lobToString(row.layoutJson),
      sampleDataJson: await lobToString(row.sampleDataJson)
    };
  });
}

/**
 * Uploaded files (logos, fonts) of the caller's workspace or of the shared samples.
 * They never change after the upload, so the last ones are kept in memory: the live
 * preview asks for them on every edit.
 */
const assetCache = new Map(); // "tenant|id" -> Buffer
const ASSET_CACHE_BYTES = 64 * 1024 * 1024;
async function loadAsset(id, tenantId) {
  const key = `${tenantId}|${id}`;
  let buf = assetCache.get(key);
  if (!buf) {
    const row = await SELECT.one.from(entities().Assets).columns('ID', 'content').where({ ID: id, tenantId: { in: [tenantId, 'default'] } });
    if (!row || row.content == null) return null;
    buf = Buffer.isBuffer(row.content) ? row.content : Buffer.from(String(row.content), 'base64');
  }
  assetCache.delete(key);
  assetCache.set(key, buf); // most recently used last
  let total = 0;
  for (const b of assetCache.values()) total += b.length;
  for (const [k, b] of assetCache) { if (total <= ASSET_CACHE_BYTES) break; assetCache.delete(k); total -= b.length; }
  return buf;
}

/** What both renderers need: language, fonts from layout.fonts ([{ name, assetId }]) and access to pictures. */
async function renderOptions(layout, { locale, tenantId, ...rest }) {
  const customFonts = {};
  for (const f of (Array.isArray(layout.fonts) ? layout.fonts : []).filter((f) => f && f.name && f.assetId).slice(0, 10)) {
    const buf = await loadAsset(f.assetId, tenantId);
    if (buf) customFonts[f.name] = buf;
  }
  return { locale: validLocale(locale), customFonts, loadAsset: (id) => loadAsset(id, tenantId), ...rest };
}

/** Live preview of an unsaved layout. */
async function renderLayout({ layout, data, locale, tenantId = 'default' }) {
  return renderDocument(layout, toSourceMap(data || {}), await renderOptions(layout, { locale, tenantId }));
}

/** First page as SVG, for the template list. Kept in memory until the version changes. */
const thumbnails = new Map(); // key -> svg
async function thumbnail(key, layout, data, { locale, tenantId = 'default' } = {}) {
  let svg = thumbnails.get(key);
  if (!svg) {
    const first = { ...layout, pageCount: undefined, windows: cleanLayout(layout).windows.filter((w) => w.repeatOnEveryPage || (w.page || 1) === 1) };
    const r = await renderSvg(first, toSourceMap(data || {}), await renderOptions(layout, { locale, tenantId, firstPageOnly: true }));
    // several thumbnails share one web page: their clip paths and gradients need different names
    const tag = `t${createHash('md5').update(key).digest('hex').slice(0, 8)}`;
    svg = r.svg[0].replace(/(id="|url\(#)([cg]\d+)/g, `$1${tag}$2`);
  }
  thumbnails.delete(key);
  thumbnails.set(key, svg);
  let size = 0;
  for (const s of thumbnails.values()) size += s.length;
  for (const [k, s] of thumbnails) { if (size <= 32e6) break; thumbnails.delete(k); size -= s.length; }
  return svg;
}
async function versionThumbnail({ templateVersionId, tenantId = 'default' }) {
  const { Templates, TemplateVersions } = entities();
  const version = await SELECT.one.from(TemplateVersions).columns('ID', 'template_ID', 'modifiedAt').where({ ID: templateVersionId });
  const template = version && await SELECT.one.from(Templates).where({ ID: version.template_ID });
  if (!template || template.tenantId !== tenantId) throw new AppError('TEMPLATE_VERSION_NOT_FOUND', 'Template version was not found.');
  const key = `${version.ID}:${new Date(version.modifiedAt || 0).getTime()}:${template.defaultLocale || ''}`;
  if (thumbnails.has(key)) return thumbnail(key);
  const lobs = await readVersionLobs(version.ID);
  const layout = parseJson(lobs.layoutJson, 'INVALID_LAYOUT_JSON', 'layoutJson') || { page: { format: 'A4' }, windows: [] };
  let data = {};
  try { data = JSON.parse(lobs.sampleDataJson || '{}'); } catch { /* the picture shows the layout without data */ }
  return thumbnail(key, layout, data, { locale: template.defaultLocale, tenantId });
}

/** Finds a template by UUID or by name within a tenant. */
async function findTemplate(templateKey, tenantId) {
  const { Templates } = entities();
  let template = null;
  if (UUID_RE.test(String(templateKey))) {
    template = await SELECT.one.from(Templates).where({ ID: templateKey, tenantId });
  }
  if (!template) {
    template = await SELECT.one.from(Templates).where({ name: templateKey, tenantId });
  }
  return template;
}

/**
 * Resolves which template version to use.
 * - 'latest' (default): the active/published version
 * - a number: that specific version (must be PUBLISHED unless allowDraft)
 */
async function resolveVersion(template, version, { allowDraft = false } = {}) {
  const { TemplateVersions } = entities();
  if (!version || version === 'latest') {
    if (template.activeVersion_ID) {
      const active = await SELECT.one.from(TemplateVersions).columns('ID', 'template_ID', 'version', 'status').where({ ID: template.activeVersion_ID });
      if (active && (allowDraft || active.status === 'PUBLISHED')) return active;
    }
    const where = { template_ID: template.ID };
    if (!allowDraft) where.status = 'PUBLISHED';
    return SELECT.one.from(TemplateVersions).columns('ID', 'template_ID', 'version', 'status').where(where).orderBy('version desc');
  }
  const versionNumber = Number(version);
  if (!Number.isInteger(versionNumber)) {
    throw new AppError('INVALID_INPUT_DATA', `Invalid version '${version}'. Use 'latest' or a version number.`);
  }
  const found = await SELECT.one.from(TemplateVersions).columns('ID', 'template_ID', 'version', 'status').where({ template_ID: template.ID, version: versionNumber });
  if (found && !allowDraft && found.status !== 'PUBLISHED') return null;
  return found;
}

async function writeLog({ tenantId, templateId, templateVersionId, requestId, status, durationMs, errorCode, errorMessage, user }) {
  try {
    const { GenerationLogs } = entities();
    await INSERT.into(GenerationLogs).entries({
      ID: uuidv4(),
      tenantId,
      template_ID: templateId || null,
      templateVersion_ID: templateVersionId || null,
      requestId,
      status,
      durationMs,
      errorCode: errorCode || null,
      errorMessage: errorMessage ? String(errorMessage).slice(0, 2000) : null,
      createdAt: new Date().toISOString(),
      createdBy: user || 'anonymous'
    });
  } catch (err) {
    // Logging must never break generation
    // eslint-disable-next-line no-console
    console.error('[printflow] failed to write generation log:', err.message);
  }
}

/**
 * Resolves a fileNamePattern like "invoice-{invoice.number}-{date}.pdf".
 * Placeholders: any data path, plus {date}, {time}, {template}, {version}.
 */
function resolveFileNamePattern(pattern, template, version, payload) {
  const now = new Date();
  const specials = {
    date: now.toISOString().slice(0, 10),
    time: now.toISOString().slice(11, 19).replace(/:/g, '-'),
    template: template.name,
    version: String(version.version)
  };
  let name = String(pattern).replace(/\{([^}]+)\}/g, (_, key) => {
    const k = key.trim();
    if (specials[k] !== undefined) return specials[k];
    const { found, value } = resolvePath(payload || {}, k);
    return found && value !== null ? String(value) : '';
  });
  name = name.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-').replace(/\s+/g, ' ').trim();
  if (!name.toLowerCase().endsWith('.pdf')) name += '.pdf';
  return name || 'document.pdf';
}

/** True when `value` has the same content as the JSON text. */
function sameJson(value, text) {
  try { return require('util').isDeepStrictEqual(value, JSON.parse(text || '{}')); } catch { return false; }
}

/** Returns the locale if the runtime understands it, else undefined (an unknown code would crash the formatting). */
function validLocale(l) {
  if (typeof l !== 'string' || !l.trim()) return undefined;
  try { return Intl.getCanonicalLocales(l.trim())[0]; } catch { return undefined; }
}

/** Simple per-tenant rate limit (requests per minute). 0/unset = unlimited. */
const rateBuckets = new Map();
function checkRateLimit(tenantId) {
  const limit = Number(process.env.PDF_RATE_LIMIT || 0);
  if (!limit) return;
  const now = Date.now();
  const bucket = rateBuckets.get(tenantId) || [];
  const fresh = bucket.filter((t) => now - t < 60000);
  if (fresh.length >= limit) {
    throw new AppError('GENERATION_LIMIT_EXCEEDED', `Rate limit of ${limit} generations per minute exceeded for tenant '${tenantId}'.`);
  }
  fresh.push(now);
  rateBuckets.set(tenantId, fresh);
}


function defaultFileName(template, payload) {
  const docNumber =
    (payload && payload.invoice && payload.invoice.number) ||
    (payload && payload.documentNumber) ||
    new Date().toISOString().slice(0, 10);
  const type = template.documentType && template.documentType !== 'OTHER' ? template.documentType.toLowerCase().replace(/[^a-z0-9-]+/g, '-') : '';
  const name = String(template.name || '').replace(/[^\p{L}\p{N}-]+/gu, '-').replace(/^-+|-+$/g, '');
  return `${type || name || 'document'}-${docNumber}.pdf`.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-');
}

/**
 * Validates input data against the active template version (Step 10).
 * @returns {{valid, missingFields, warnings}}
 */
async function validate({ templateKey, data, tenantId = 'default' }) {
  const template = await findTemplate(templateKey, tenantId);
  if (!template) throw new AppError('TEMPLATE_NOT_FOUND', `Template '${templateKey}' was not found.`);

  const version = await resolveVersion(template, 'latest', { allowDraft: true });
  if (!version) throw new AppError('NO_PUBLISHED_VERSION', `Template '${template.name}' has no version to validate against.`);

  const { layoutJson } = await readVersionLobs(version.ID); // resolveVersion does not load the JSON columns
  const layout = parseJson(layoutJson, 'INVALID_LAYOUT_JSON', 'layoutJson');
  const layoutResult = validateLayout(layout);
  if (!layoutResult.valid) {
    throw new AppError('INVALID_LAYOUT_JSON', layoutResult.errors[0].message, layoutResult.errors);
  }
  const payload = parseJson(data, 'INVALID_INPUT_DATA', 'Input data') || {};
  return validateData(layout, payload);
}

/**
 * Generates (or previews) a PDF.
 *
 * @param {object} args
 * @param {string} [args.templateKey]        template UUID or name (runtime generation)
 * @param {string} [args.templateVersionId]  explicit version UUID (preview)
 * @param {string} [args.version]            'latest' or version number
 * @param {object|string} [args.data]        business payload (object or JSON string)
 * @param {string} [args.returnMode]         'base64'
 * @param {string} [args.fileName]
 * @param {boolean} [args.preview]           preview mode: drafts allowed, sample data fallback,
 *                                           (stateless: nothing persisted)
 * @param {string} [args.user]
 * @param {string} [args.tenantId]
 */
async function generate(args) {
  const {
    templateKey,
    templateVersionId,
    version = 'latest',
    returnMode = 'base64',
    fileName,
    preview = false,
    user = 'anonymous',
    tenantId = 'default',
    cleanSample = false,
    stamp
  } = args;
  let { locale } = args;

  const startedAt = Date.now();
  if (!args.preview) checkRateLimit(tenantId);
  const requestId = uuidv4();
  const { Templates, TemplateVersions } = entities();

  let template = null;
  let templateVersion = null;

  try {
    if (returnMode && returnMode !== 'base64') {
      throw new AppError('INVALID_INPUT_DATA', `Return mode '${returnMode}' is not supported. Possible: base64.`);
    }

    // 1. Resolve template + version
    if (templateVersionId) {
      templateVersion = await SELECT.one.from(TemplateVersions).columns('ID', 'template_ID', 'version', 'status').where({ ID: templateVersionId });
      if (!templateVersion) {
        throw new AppError('TEMPLATE_VERSION_NOT_FOUND', `Template version '${templateVersionId}' was not found.`);
      }
      template = await SELECT.one.from(Templates).where({ ID: templateVersion.template_ID });
      if (!template || template.tenantId !== tenantId) {
        template = null; // never log a foreign template under this tenant
        throw new AppError('TEMPLATE_VERSION_NOT_FOUND', 'Template version was not found.');
      }
    } else {
      template = await findTemplate(templateKey, tenantId);
      const byRule = typeof args._ruleSwitched === 'string' ? `The business rule "${args._ruleSwitched}" chose the template "${templateKey}"` : null;
      if (!template) throw new AppError('TEMPLATE_NOT_FOUND', byRule ? `${byRule}, which does not exist.` : `Template '${templateKey}' was not found.`);
      templateVersion = await resolveVersion(template, version, { allowDraft: preview });
      if (!templateVersion && byRule) throw new AppError('NO_PUBLISHED_VERSION', `${byRule}, which has no published version. Publish it first.`);
      if (!templateVersion) {
        throw new AppError(
          'NO_PUBLISHED_VERSION',
          `Template '${template.name}' has no published version${version !== 'latest' ? ` matching '${version}'` : ''}. Publish a version first.`
        );
      }
    }

    // the request wins, then the language in the template settings
    locale = validLocale(locale) || validLocale(template.defaultLocale);

    // 2. Validate layout (LOBs read in a tx so HANA locators stay valid)
    const versionLobs = await readVersionLobs(templateVersion.ID);
    const layout = parseJson(versionLobs.layoutJson, 'INVALID_LAYOUT_JSON', 'layoutJson');
    if (!layout) throw new AppError('INVALID_LAYOUT_JSON', 'This version has no layout yet.');
    const layoutResult = validateLayout(layout);
    if (!layoutResult.valid) {
      throw new AppError('INVALID_LAYOUT_JSON', layoutResult.errors[0].message, layoutResult.errors);
    }

    // 3. Resolve payload (preview falls back to stored sample data)
    let payload = parseJson(args.data, 'INVALID_INPUT_DATA', 'Input data');
    if (payload === undefined && preview) {
      payload = parseJson(versionLobs.sampleDataJson, 'INVALID_INPUT_DATA', 'sampleDataJson') || {};
    }
    if (payload === undefined) {
      throw new AppError('INVALID_INPUT_DATA', "Request body must contain a 'data' object with the business payload.");
    }

    const isStoredSample = preview && sameJson(payload, versionLobs.sampleDataJson);

    // 3b. Normalize to a multi-source map { default: {...}, orders: {...} }.
    //     A plain payload becomes { default: payload }, so single-source
    //     templates and existing rules keep working unchanged.
    //     `primary` === payloadMap[default] (same ref) for flat access + rules.
    const payloadMap = toSourceMap(payload);
    const primary = payloadMap[DEFAULT_SOURCE] || {};

    // 4. Business rules: another template, logo or value. Before the data is checked: a rule may fill a field or choose a template that needs other ones
    let renderRulesApplied = [];
    if (!args._ruleSwitched) {
      try {
        const rulesLib = require('./rules');
        const allRules = await rulesLib.loadRules(tenantId, template.ID);
        if (allRules.length) {
          const meta = { documentType: template.documentType, templateName: template.name, language: (locale || '').slice(0, 2).toLowerCase() };
          const matched = rulesLib.matchRules(allRules, 'render', primary, meta);
          const rr = rulesLib.applyRenderRules(matched, layout, primary);
          renderRulesApplied = rr.applied;
          if (rr.templateSwitch && rr.templateSwitch !== template.name) {
            return generate({ ...args, templateKey: rr.templateSwitch, templateVersionId: undefined, version: 'latest', _ruleSwitched: rr.switchedBy || true });
          }
        }
      } catch (e) {
        if (e && e.code) throw e; // real app errors propagate
        // rule evaluation must never break generation
      }
    }

    // 4b. Validate data bindings (against the full source map)
    const dataResult = validateData(layout, payloadMap);
    if (!dataResult.valid) {
      const first = dataResult.missingFields[0];
      throw new AppError(
        'MISSING_REQUIRED_FIELD',
        `The field "${first.binding}" is used in the layout but is missing in the data${dataResult.missingFields.length > 1 ? ` (and ${dataResult.missingFields.length - 1} more)` : ''}.`,
        dataResult.missingFields
      );
    }

    // 4c. E-invoice (ZUGFeRD / Factur-X): build the CII XML + preflight report.
    //     Compliance guarantee: a non-preview generate FAILS on preflight
    //     errors instead of emitting a non-conformant e-invoice.
    let einvoice = null;
    const eiCfg = layout.einvoice;
    if (eiCfg && eiCfg.enabled) {
      const zug = require('./zugferd');
      const model = zug.buildModel(eiCfg, payloadMap);
      const report = zug.preflight(model, eiCfg.profile);
      if (!report.ok && !preview) {
        throw new AppError(
          'EINVOICE_PREFLIGHT_FAILED',
          `The e-invoice does not satisfy EN 16931: ${zug.describe(report.errors)}`,
          report.errors
        );
      }
      const xml = zug.buildXml(model, eiCfg.profile);
      einvoice = { zug, xml, report, profile: (eiCfg.profile || 'EN16931') };
    }

    // 5. Render the PDF — Chromium-free pdfkit backend, or the HTML + Chromium pipeline.
    //    An enabled e-invoice always uses pdfkit: only that path emits PDF/A-3.
    const documentId = uuidv4();
    let pdfBuffer;
    const warnings = [];
    const options = await renderOptions(layout, {
      locale, tenantId, warnings,
      metadata: { title: (layout.metadata && layout.metadata.title) || template.name },
      stamp: preview && !(cleanSample && isStoredSample) ? stamp : undefined
    });
    if (einvoice) {
      Object.assign(options, {
        pdfa: true,
        attachments: [einvoice.zug.attachmentFor(einvoice.xml, einvoice.profile)],
        xmp: [einvoice.zug.facturXmp(einvoice.profile)]
      });
    }
    if (einvoice || (process.env.PDF_ENGINE || 'pdfkit').toLowerCase() !== 'chromium') {
      pdfBuffer = await renderPdf(layout, payloadMap, options);
    } else {
      const { html } = await renderDocument(layout, payloadMap, options);
      pdfBuffer = await htmlToPdf(html, { format: layout.page && layout.page.format });
    }

    // 6. Persist results
    const durationMs = Date.now() - startedAt;
    const finalFileName =
      fileName ||
      (template.fileNamePattern
        ? resolveFileNamePattern(template.fileNamePattern, template, templateVersion, payloadMap)
        : defaultFileName(template, primary));

    // Stateless service: the PDF is returned to the caller as base64 (below).
    // Nothing is persisted — no stored bytes, no delivery. `documentId` is a
    // correlation id only (used for logs).

    await writeLog({
      tenantId,
      templateId: template.ID,
      templateVersionId: templateVersion.ID,
      requestId,
      status: 'SUCCESS',
      durationMs,
      user
    });

    return {
      documentId,
      fileName: finalFileName,
      mimeType: 'application/pdf',
      contentBase64: pdfBuffer.toString('base64'),
      status: 'SUCCESS',
      ...(renderRulesApplied.length ? { rulesApplied: renderRulesApplied } : {}),
      ...(warnings.length ? { warnings } : {}),
      ...(einvoice ? {
        einvoice: {
          standard: einvoice.zug.STANDARD,
          profile: einvoice.profile,
          conformance: 'PDF/A-3b',
          xmlFileName: einvoice.zug.xmlFileName(einvoice.profile),
          xmlBase64: Buffer.from(einvoice.xml, 'utf8').toString('base64'),
          preflight: {
            ok: einvoice.report.ok,
            rulesChecked: einvoice.report.rulesChecked,
            errors: einvoice.report.errors,
            warnings: einvoice.report.warnings
          }
        }
      } : {})
    };
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const appError = err instanceof AppError ? err : new AppError('INTERNAL_ERROR', err.message);
    if (!(err instanceof AppError)) console.error('[printflow] generation failed:', err);
    await writeLog({
      tenantId,
      templateId: template && template.ID,
      templateVersionId: templateVersion && templateVersion.ID,
      requestId,
      status: 'ERROR',
      durationMs,
      errorCode: appError.code,
      errorMessage: appError.message,
      user
    });
    throw err instanceof AppError ? err : new AppError('PDF_RENDERING_FAILED', 'The document could not be rendered. The details are in the server log.');
  }
}

/** Renders only the HTML (useful for debugging and tests without Chromium). */
async function renderHtml({ templateKey, templateVersionId, data, tenantId = 'default', locale }) {
  const { Templates, TemplateVersions } = entities();
  let templateVersion, template;
  if (templateVersionId) {
    templateVersion = await SELECT.one.from(TemplateVersions).columns('ID', 'template_ID', 'version', 'status').where({ ID: templateVersionId });
    template = templateVersion && await SELECT.one.from(Templates).where({ ID: templateVersion.template_ID });
    if (!template || template.tenantId !== tenantId) templateVersion = null;
  } else {
    template = await findTemplate(templateKey, tenantId);
    if (!template) throw new AppError('TEMPLATE_NOT_FOUND', `Template '${templateKey}' was not found.`);
    templateVersion = await resolveVersion(template, 'latest', { allowDraft: true });
  }
  if (!templateVersion) throw new AppError('TEMPLATE_VERSION_NOT_FOUND', 'Template version was not found.');
  const versionLobs = await readVersionLobs(templateVersion.ID);
  const layout = parseJson(versionLobs.layoutJson, 'INVALID_LAYOUT_JSON', 'layoutJson');
  const payload = parseJson(data, 'INVALID_INPUT_DATA', 'Input data')
    || parseJson(versionLobs.sampleDataJson, 'INVALID_INPUT_DATA', 'sampleDataJson')
    || {};
  return renderLayout({ layout, data: payload, locale: locale || template.defaultLocale, tenantId });
}

/**
 * Stateless e-invoice compliance check for the Designer's E-Invoice pane:
 * takes the (possibly unsaved) einvoice config + sample data, returns the
 * EN 16931 preflight report, the resolved invoice model and the CII XML.
 */
function einvoiceCheck({ einvoice, data }) {
  const zug = require('./zugferd');
  const cfg = einvoice || {};
  const payload = parseJson(data, 'INVALID_INPUT_DATA', 'Input data') || {};
  const payloadMap = toSourceMap(payload);
  const model = zug.buildModel(cfg, payloadMap);
  const report = zug.preflight(model, cfg.profile);
  const xml = zug.buildXml(model, cfg.profile);
  return {
    standard: zug.STANDARD,
    profile: cfg.profile || 'EN16931',
    conformance: 'PDF/A-3b',
    xmlFileName: zug.xmlFileName(cfg.profile),
    xml,
    model: {
      number: model.number, issueDate: model.issueDate && model.issueDate.iso,
      currency: model.currency, seller: model.seller.name, buyer: model.buyer.name,
      lines: model.lines.length, totals: model.totals, taxBreakdown: model.taxBreakdown
    },
    preflight: report
  };
}

/**
 * Generates ONLY the e-invoice XML (no PDF) for a template with an enabled
 * e-invoice config — for pipelines that transmit the bare EN 16931 CII file
 * (Peppol, email, portal upload) and don't need the PDF/A-3b wrapper.
 *
 * Deliberately skips the layout's data-binding validation: decorative PDF
 * bindings are irrelevant here. The EN 16931 preflight is still enforced —
 * errors fail with EINVOICE_PREFLIGHT_FAILED exactly like generate().
 */
async function generateEInvoiceXml(args) {
  const { templateKey, version = 'latest', user = 'anonymous', tenantId = 'default' } = args;
  const startedAt = Date.now();
  checkRateLimit(tenantId);
  const requestId = uuidv4();

  let template = null;
  let templateVersion = null;
  try {
    template = await findTemplate(templateKey, tenantId);
    if (!template) throw new AppError('TEMPLATE_NOT_FOUND', `Template '${templateKey}' was not found.`);
    templateVersion = await resolveVersion(template, version);
    if (!templateVersion) {
      throw new AppError('NO_PUBLISHED_VERSION', `Template '${template.name}' has no published version${version !== 'latest' ? ` matching '${version}'` : ''}. Publish a version first.`);
    }

    const versionLobs = await readVersionLobs(templateVersion.ID);
    const layout = parseJson(versionLobs.layoutJson, 'INVALID_LAYOUT_JSON', 'layoutJson');
    if (!layout) throw new AppError('INVALID_LAYOUT_JSON', 'This version has no layout yet.');
    const eiCfg = layout.einvoice;
    if (!eiCfg || !eiCfg.enabled) {
      throw new AppError('EINVOICE_NOT_ENABLED', `Template '${template.name}' does not create e-invoices. Switch it on in the designer on the tab "E-invoice" and publish the template.`);
    }

    const payload = parseJson(args.data, 'INVALID_INPUT_DATA', 'Input data');
    if (payload === undefined) {
      throw new AppError('INVALID_INPUT_DATA', "Request body must contain a 'data' object with the business payload.");
    }
    const payloadMap = toSourceMap(payload);

    const zug = require('./zugferd');
    const model = zug.buildModel(eiCfg, payloadMap);
    const report = zug.preflight(model, eiCfg.profile);
    if (!report.ok) {
      throw new AppError(
        'EINVOICE_PREFLIGHT_FAILED',
        `The e-invoice does not satisfy EN 16931: ${zug.describe(report.errors)}`,
        report.errors
      );
    }
    const xml = zug.buildXml(model, eiCfg.profile);

    await writeLog({
      tenantId, templateId: template.ID, templateVersionId: templateVersion.ID,
      requestId, status: 'SUCCESS', durationMs: Date.now() - startedAt, user
    });

    return {
      fileName: zug.xmlFileName(eiCfg.profile),
      mimeType: 'application/xml',
      standard: zug.STANDARD,
      profile: eiCfg.profile || 'EN16931',
      xml,
      preflight: { ok: report.ok, rulesChecked: report.rulesChecked, errors: report.errors, warnings: report.warnings }
    };
  } catch (err) {
    const appError = err instanceof AppError ? err : new AppError('INTERNAL_ERROR', err.message);
    await writeLog({
      tenantId, templateId: template && template.ID, templateVersionId: templateVersion && templateVersion.ID,
      requestId, status: 'ERROR', durationMs: Date.now() - startedAt,
      errorCode: appError.code, errorMessage: appError.message, user
    });
    throw appError;
  }
}

module.exports = { generate, validate, renderHtml, renderLayout, thumbnail, versionThumbnail, findTemplate, resolveVersion, einvoiceCheck, generateEInvoiceXml };
