'use strict';

/**
 * odata-shim.js: the OData-style JSON API the designer calls (core/api.ts).
 * Collections answer { value: [...] }, singles the plain entity, errors
 * { error: { code, message } }.
 *
 * Access rule: every template, version, event and block is looked up through the
 * caller's workspace (req.tenantId). A foreign or unknown ID always answers 404,
 * so IDs reveal nothing. Writes by visitors without a key never get here, the
 * read-only guard in lib/demo-keys.js refuses them.
 *
 * Business rules
 *  - new versions always start as DRAFT with version = latest + 1
 *  - PUBLISHED versions are locked (403); status changes only through publish
 *  - publishing validates the layout, archives the previous version, sets the active
 *    version and writes an audit row, all in one transaction
 */

const express = require('express');
const db = require('./db');
const { SELECT, INSERT, UPDATE, DELETE } = db.ql;
const { validateLayout } = require('./layout-validator');
const { AppError, sendError } = require('./errors');
const { withTemplateSlot } = require('./demo-keys');

const E = db.entities();
const T = (req) => req.tenantId || 'default';
const VERSION_LIST_COLS = ['ID', 'template_ID', 'version', 'status', 'createdAt', 'createdBy', 'modifiedAt', 'modifiedBy'];
const VERSION_COLS = [...VERSION_LIST_COLS, 'layoutJson', 'sampleDataJson', 'sampleDatasets'];
const ASSET_COLS = ['ID', 'fileName', 'mimeType', 'size', 'createdAt', 'createdBy'];
const LOG_COLS = ['ID', 'template_ID', 'templateVersion_ID', 'requestId', 'status', 'durationMs', 'errorCode', 'errorMessage', 'createdAt', 'createdBy'];
const now = () => new Date().toISOString();
const userOf = (req) => (req.user && req.user.id) || 'designer';

const notFound = (code, message) => Object.assign(new AppError(code, message), { status: 404 });
const noTemplate = () => notFound('TEMPLATE_NOT_FOUND', 'Template not found.');
const noVersion = () => notFound('TEMPLATE_VERSION_NOT_FOUND', 'Template version not found.');
const str = (v, max) => (v === undefined || v === null || v === '' ? null : String(v).slice(0, max));

/** Extracts the key from "Entity(<uuid>)" path segments. */
function keyParam(req) {
  const m = String(req.params.key || '').match(/^\(?'?([0-9a-fA-F-]{36})'?\)?$/);
  return m ? m[1] : null;
}

/** $select, reduced to known columns. */
function pickCols(req, allowed, fallback) {
  const wanted = String(req.query.$select || '').split(',').map((s) => s.trim()).filter((c) => allowed.includes(c));
  return wanted.length ? wanted : fallback;
}

/* ── ownership ────────────────────────────────────────────────────────── */

/** Loads a template of the caller's workspace. Throws 404 otherwise. */
async function ownTemplate(req, id) {
  if (typeof id !== 'string' || !id) throw noTemplate();
  const t = await SELECT.one.from(E.Templates).where({ ID: id, tenantId: T(req) });
  if (!t) throw noTemplate();
  return t;
}

/** Loads a version through its template's ownership. */
async function ownVersion(req, id, columns = VERSION_LIST_COLS) {
  if (typeof id !== 'string' || !id) throw noVersion();
  const v = await SELECT.one.from(E.TemplateVersions).columns(...new Set([...columns, 'template_ID', 'status'])).where({ ID: id });
  if (!v) throw noVersion();
  const t = await SELECT.one.from(E.Templates).columns('ID').where({ ID: v.template_ID, tenantId: T(req) });
  if (!t) throw noVersion();
  return v;
}

/** Adds the versions. Heavy JSON columns are never part of a list. */
async function expandVersions(templates) {
  for (const t of templates) {
    t.versions = await SELECT.from(E.TemplateVersions).columns(...VERSION_LIST_COLS).where({ template_ID: t.ID }).orderBy('version desc');
  }
}

/** "Invoice-copy", "Invoice-copy-2", ... : names are API keys for /generate, so they must be unique. */
async function freeName(tenantId, base) {
  const rows = await SELECT.from(E.Templates).columns('name').where({ tenantId });
  const taken = new Set(rows.map((r) => r.name.toLowerCase()));
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? '' : `-${i}`;
    const name = base.slice(0, 100 - suffix.length) + suffix;
    if (!taken.has(name.toLowerCase())) return name;
  }
}
async function assertNameFree(tenantId, name, exceptId) {
  const clash = await SELECT.from(E.Templates).columns('ID').where({ tenantId, name });
  if (clash.some((t) => t.ID !== exceptId)) {
    throw new AppError('CONFLICT', `A template named "${name}" already exists. Names are used to address templates in the API, so they must be unique.`);
  }
}

async function logEvent(req, versionId, action, comment) {
  try {
    await INSERT.into(E.VersionEvents).entries({
      ID: db.utils.uuid(), tenantId: T(req),
      templateVersion_ID: versionId, action, comment: comment || null,
      createdAt: now(), createdBy: userOf(req)
    });
  } catch (e) { console.error('[printflow] audit event failed:', e.message); }
}

/** The version new drafts and copies start from: the active one, else the latest. */
async function sourceVersion(template, latest) {
  const active = template.activeVersion_ID
    ? await SELECT.one.from(E.TemplateVersions).where({ ID: template.activeVersion_ID, template_ID: template.ID })
    : null;
  return active || latest;
}
const latestVersion = (templateId) => SELECT.one.from(E.TemplateVersions).where({ template_ID: templateId }).orderBy('version desc');

/* ── routes ───────────────────────────────────────────────────────────── */

const handle = (fn) => async (req, res) => { try { await fn(req, res); } catch (err) { sendError(res, err); } };

function router() {
  const r = express.Router();

  /* Templates */

  r.get('/odata/v4/template/Templates', handle(async (req, res) => {
    const rows = await SELECT.from(E.Templates).where({ tenantId: T(req) }).orderBy('name asc');
    if (String(req.query.$expand || '').includes('versions')) await expandVersions(rows);
    res.json({ value: rows });
  }));

  r.get('/odata/v4/template/Templates:key', handle(async (req, res) => {
    const t = await ownTemplate(req, keyParam(req));
    if (String(req.query.$expand || '').includes('versions')) await expandVersions([t]);
    res.json(t);
  }));

  r.post('/odata/v4/template/Templates', handle(async (req, res) => {
    const b = req.body || {};
    const name = typeof b.name === 'string' ? b.name.trim().slice(0, 100) : '';
    if (!name) throw new AppError('INVALID_INPUT_DATA', "Template needs a 'name'.");
    const { limit, value } = await withTemplateSlot(req, async () => {
      await assertNameFree(T(req), name);
      const t = {
        ID: db.utils.uuid(), tenantId: T(req), name,
        description: str(b.description, 500), documentType: str(b.documentType, 50),
        status: 'DRAFT', activeVersion_ID: null,
        fileNamePattern: str(b.fileNamePattern, 200), defaultLocale: str(b.defaultLocale, 20),
        createdAt: now(), createdBy: userOf(req), modifiedAt: now(), modifiedBy: userOf(req)
      };
      await INSERT.into(E.Templates).entries(t);
      return t;
    });
    if (limit) return res.status(limit.status).json(limit.body);
    return res.status(201).json(value);
  }));

  // rename and settings
  r.patch('/odata/v4/template/Templates:key', handle(async (req, res) => {
    const t = await ownTemplate(req, keyParam(req));
    const b = req.body || {};
    const sizes = { name: 100, description: 500, documentType: 50, fileNamePattern: 200, defaultLocale: 20 };
    const patch = {};
    for (const [k, max] of Object.entries(sizes)) if (k in b) patch[k] = str(b[k], max);
    if (!Object.keys(patch).length) throw new AppError('INVALID_INPUT_DATA', 'Nothing to update.');
    if ('name' in patch) {
      patch.name = (patch.name || '').trim();
      if (!patch.name) throw new AppError('INVALID_INPUT_DATA', 'The name must not be empty.');
      if (patch.name !== t.name) await assertNameFree(T(req), patch.name, t.ID);
    }
    if (patch.defaultLocale) {
      try { Intl.getCanonicalLocales(patch.defaultLocale); }
      catch { throw new AppError('INVALID_INPUT_DATA', `'${patch.defaultLocale}' is not a valid locale. Use a code such as de-DE or en-GB.`); }
    }
    patch.modifiedAt = now(); patch.modifiedBy = userOf(req);
    await UPDATE(E.Templates).set(patch).where({ ID: t.ID });
    if (patch.name && patch.name !== t.name) {
      // business rules name the template they switch to: they follow the new name
      for (const rule of await SELECT.from(E.RoutingRules).columns('ID', 'configJson').where({ tenantId: T(req), actionType: 'use-template' })) {
        let config = null;
        try { config = JSON.parse(rule.configJson || '{}'); } catch { /* damaged, the rules dialog shows it */ }
        if (config && config.template === t.name) await UPDATE(E.RoutingRules).set({ configJson: JSON.stringify({ ...config, template: patch.name }) }).where({ ID: rule.ID });
      }
    }
    res.json({ ...t, ...patch });
  }));

  // versions cascade through the foreign key; audit rows are kept on purpose
  r.delete('/odata/v4/template/Templates:key', handle(async (req, res) => {
    const t = await ownTemplate(req, keyParam(req));
    await db.tx(async (tx) => {
      await tx.run(DELETE.from(E.TemplateRules).where({ template_ID: t.ID }));
      await tx.run(DELETE.from(E.Templates).where({ ID: t.ID }));
    });
    res.status(204).end();
  }));

  /* TemplateVersions */

  r.post('/odata/v4/template/TemplateVersions', handle(async (req, res) => {
    const b = req.body || {};
    if (!b.template_ID) throw new AppError('INVALID_INPUT_DATA', "Version needs 'template_ID'.");
    const t = await ownTemplate(req, b.template_ID);
    const v = await db.withLock(t.ID, async () => {
      const latest = await latestVersion(t.ID);
      const row = {
        ID: db.utils.uuid(), template_ID: t.ID, version: latest ? latest.version + 1 : 1, status: 'DRAFT',
        layoutJson: b.layoutJson || null, sampleDataJson: b.sampleDataJson || null, sampleDatasets: b.sampleDatasets || null,
        createdAt: now(), createdBy: userOf(req), modifiedAt: now(), modifiedBy: userOf(req)
      };
      await INSERT.into(E.TemplateVersions).entries(row);
      return row;
    });
    res.status(201).json(v);
  }));

  // honours $select: the designer asks for the heavy JSON columns explicitly
  r.get('/odata/v4/template/TemplateVersions:key', handle(async (req, res) => {
    res.json(await ownVersion(req, keyParam(req), pickCols(req, VERSION_COLS, VERSION_LIST_COLS)));
  }));

  r.patch('/odata/v4/template/TemplateVersions:key', handle(async (req, res) => {
    const v = await ownVersion(req, keyParam(req));
    if (v.status !== 'DRAFT') {
      throw new AppError('FORBIDDEN', 'Published template versions must not be changed. Create a new draft version to edit.');
    }
    const b = req.body || {};
    if (b.status && b.status !== v.status) throw new AppError('FORBIDDEN', 'The version status can only be changed by publishing.');
    // the designer saves by itself: a second window must not silently overwrite the first one
    if (b.baseModifiedAt && v.modifiedAt && new Date(v.modifiedAt).getTime() !== new Date(b.baseModifiedAt).getTime()) {
      throw new AppError('CONFLICT', 'This version was changed in another window in the meantime.');
    }
    const patch = {};
    for (const k of ['layoutJson', 'sampleDataJson', 'sampleDatasets']) if (k in b) patch[k] = b[k];
    patch.modifiedAt = now(); patch.modifiedBy = userOf(req);
    await UPDATE(E.TemplateVersions).set(patch).where({ ID: v.ID });
    await UPDATE(E.Templates).set({ modifiedAt: patch.modifiedAt, modifiedBy: patch.modifiedBy }).where({ ID: v.template_ID });
    res.status(200).json({ ID: v.ID, modifiedAt: patch.modifiedAt });
  }));

  r.delete('/odata/v4/template/TemplateVersions:key', handle(async (req, res) => {
    const v = await ownVersion(req, keyParam(req));
    if (v.status === 'PUBLISHED') throw new AppError('FORBIDDEN', 'Published template versions must not be deleted.');
    await DELETE.from(E.TemplateVersions).where({ ID: v.ID });
    res.status(204).end();
  }));

  /* Actions */

  r.post('/odata/v4/template/publishTemplateVersion', handle(async (req, res) => {
    const { templateVersionId } = req.body || {};
    const version = await ownVersion(req, templateVersionId, VERSION_COLS);
    if (version.status === 'PUBLISHED') return res.json(version); // idempotent

    let layout;
    try { layout = JSON.parse(version.layoutJson); }
    catch (err) { throw new AppError('INVALID_LAYOUT_JSON', `layoutJson is not valid JSON: ${err.message}`); }
    const result = validateLayout(layout);
    if (!result.valid) throw new AppError('INVALID_LAYOUT_JSON', result.errors[0].message, result.errors);

    // one transaction: a crash in between must not leave a template with no active version
    await db.tx(async (tx) => {
      await tx.run(UPDATE(E.TemplateVersions).set({ status: 'ARCHIVED', modifiedAt: now() }).where({ template_ID: version.template_ID, status: 'PUBLISHED' }));
      await tx.run(UPDATE(E.TemplateVersions).set({ status: 'PUBLISHED', modifiedAt: now(), modifiedBy: userOf(req) }).where({ ID: version.ID }));
      await tx.run(UPDATE(E.Templates).set({ activeVersion_ID: version.ID, status: 'ACTIVE', modifiedAt: now() }).where({ ID: version.template_ID }));
    });
    await logEvent(req, version.ID, 'PUBLISHED');
    return res.json(await SELECT.one.from(E.TemplateVersions).where({ ID: version.ID }));
  }));

  r.post('/odata/v4/template/createNewDraftVersion', handle(async (req, res) => {
    const template = await ownTemplate(req, (req.body || {}).templateId);
    const nv = await db.withLock(template.ID, async () => {
      const latest = await latestVersion(template.ID);
      const source = await sourceVersion(template, latest);
      if (!source) throw noVersion();
      const row = {
        ID: db.utils.uuid(), template_ID: template.ID, version: latest.version + 1, status: 'DRAFT',
        layoutJson: source.layoutJson, sampleDataJson: source.sampleDataJson, sampleDatasets: source.sampleDatasets,
        createdAt: now(), createdBy: userOf(req), modifiedAt: now(), modifiedBy: userOf(req)
      };
      await INSERT.into(E.TemplateVersions).entries(row);
      return row;
    });
    res.json(nv);
  }));

  r.post('/odata/v4/template/duplicateTemplate', handle(async (req, res) => {
    const template = await ownTemplate(req, (req.body || {}).templateId);
    const source = await sourceVersion(template, await latestVersion(template.ID));
    const { limit, value } = await withTemplateSlot(req, async () => {
      const t = {
        ID: db.utils.uuid(), tenantId: T(req), name: await freeName(T(req), `${template.name}-copy`.slice(0, 100)),
        description: template.description, documentType: template.documentType, status: 'DRAFT', activeVersion_ID: null,
        fileNamePattern: template.fileNamePattern, defaultLocale: template.defaultLocale,
        createdAt: now(), createdBy: userOf(req), modifiedAt: now(), modifiedBy: userOf(req)
      };
      await INSERT.into(E.Templates).entries(t);
      if (source) {
        await INSERT.into(E.TemplateVersions).entries({
          ID: db.utils.uuid(), template_ID: t.ID, version: 1, status: 'DRAFT',
          layoutJson: source.layoutJson, sampleDataJson: source.sampleDataJson, sampleDatasets: source.sampleDatasets,
          createdAt: now(), createdBy: userOf(req), modifiedAt: now(), modifiedBy: userOf(req)
        });
      }
      return t;
    });
    if (limit) return res.status(limit.status).json(limit.body);
    return res.json(value);
  }));

  /* Blocks and audit events */

  r.get('/odata/v4/template/Blocks', handle(async (req, res) => {
    res.json({ value: await SELECT.from(E.Blocks).where({ tenantId: T(req) }).orderBy('name asc') });
  }));
  r.post('/odata/v4/template/Blocks', handle(async (req, res) => {
    const b = req.body || {};
    const row = { ID: db.utils.uuid(), tenantId: T(req), name: str(b.name, 100) || 'block', windowJson: b.windowJson || null, createdAt: now(), createdBy: userOf(req) };
    await INSERT.into(E.Blocks).entries(row);
    res.status(201).json(row);
  }));
  r.delete('/odata/v4/template/Blocks:key', handle(async (req, res) => {
    await DELETE.from(E.Blocks).where({ ID: keyParam(req), tenantId: T(req) });
    res.status(204).end();
  }));

  r.get('/odata/v4/template/VersionEvents', handle(async (req, res) => {
    const m = String(req.query.$filter || '').match(/templateVersion_ID eq '?([0-9a-fA-F-]{36})'?/);
    const where = { tenantId: T(req), ...(m ? { templateVersion_ID: m[1] } : {}) };
    res.json({ value: await SELECT.from(E.VersionEvents).where(where).orderBy('createdAt desc').limit(500) });
  }));

  /* Assets and logs (binary content is never part of a list) */

  r.get('/odata/v4/asset/Assets', handle(async (req, res) => {
    const cols = pickCols(req, ASSET_COLS, ['ID', 'fileName', 'mimeType', 'size']);
    res.json({ value: await SELECT.from(E.Assets).columns(...cols).where({ tenantId: T(req) }).orderBy('fileName asc') });
  }));

  // a file that a template still prints stays; templates keep the ID in their layout
  r.delete('/odata/v4/asset/Assets:key', handle(async (req, res) => {
    const id = keyParam(req);
    const asset = id && await SELECT.one.from(E.Assets).columns('ID', 'fileName').where({ ID: id, tenantId: T(req) });
    if (!asset) throw notFound('INVALID_INPUT_DATA', 'File not found.');
    const templates = await SELECT.from(E.Templates).columns('ID', 'name').where({ tenantId: T(req) });
    const used = [];
    for (const t of templates) {
      const versions = await SELECT.from(E.TemplateVersions).columns('layoutJson').where({ template_ID: t.ID });
      if (versions.some((v) => String(v.layoutJson || '').includes(id))) used.push(t.name);
    }
    if (used.length) throw new AppError('CONFLICT', `This file is used in ${used.slice(0, 3).map((n) => `"${n}"`).join(', ')}${used.length > 3 ? ` and ${used.length - 3} more` : ''}. Remove it there first.`);
    await DELETE.from(E.Assets).where({ ID: id, tenantId: T(req) });
    res.status(204).end();
  }));

  r.get('/odata/v4/log/GenerationLogs', handle(async (req, res) => {
    if (req.visitor) return res.json({ value: [] }); // your own statistics are not part of the showcase
    const cols = pickCols(req, LOG_COLS, ['ID', 'status', 'durationMs', 'createdAt', 'errorCode']);
    const top = Math.min(Math.max(Number(req.query.$top) || 500, 1), 2000);
    return res.json({ value: await SELECT.from(E.GenerationLogs).columns(...cols).where({ tenantId: T(req) }).orderBy('createdAt desc').limit(top) });
  }));

  return r;
}

module.exports = { router, freeName };
