'use strict';

/**
 * odata-shim.js — the OData-style JSON API consumed by the designer, covering
 * exact request shapes the designer frontend (core/api.ts) sends. The UI is
 * unchanged; responses match CAP's serialisation ({ value: [...] } for
 * collections, plain entity JSON for singles, { error: { code, message } }).
 *
 * Business rules ported 1:1 from srv/handlers/template-service.js:
 *  - creates default tenantId/status; new versions always start as DRAFT with
 *    version = latest + 1
 *  - PUBLISHED versions are locked (403 on PATCH/DELETE; status changes only
 *    through the publish action)
 *  - publishTemplateVersion: validates layout, archives previously published,
 *    sets the active version, writes a VersionEvents audit row
 *  - createNewDraftVersion / duplicateTemplate: copy semantics identical
 */

const express = require('express');
const cds = require('./db');
const { SELECT, INSERT, UPDATE, DELETE } = cds.ql;
const { validateLayout } = require('./layout-validator');
const { AppError, sendError } = require('./errors');

const E = cds.entities();
const { templateLimitError } = require('./demo-keys');
const T = (req) => req.tenantId || 'default';
const VERSION_LIST_COLS = ['ID', 'template_ID', 'version', 'status', 'createdAt', 'createdBy', 'modifiedAt', 'modifiedBy'];
const UUID_RE = /^[0-9a-f-]{36}$/i;
const now = () => new Date().toISOString();
const userOf = (req) => (req.user && req.user.id) || 'designer';

/** Extracts the key from "Entity(<uuid>)" path segments. */
function keyParam(req) {
  const m = String(req.params.key || '').match(/^\(?'?([0-9a-fA-F-]{36})'?\)?$/);
  return m ? m[1] : null;
}

async function expandVersions(templates) {
  const list = Array.isArray(templates) ? templates : [templates];
  for (const t of list) {
    // LOB discipline preserved from CAP: never return layoutJson etc. in lists/expands
    t.versions = await SELECT.from(E.TemplateVersions)
      .columns(...VERSION_LIST_COLS)
      .where({ template_ID: t.ID })
      .orderBy('version desc');
  }
  return templates;
}

function router() {
  const r = express.Router();
  r.use(express.json({ limit: '20mb' }));

  /* ── /odata/v4/template ────────────────────────────────────────────── */

  // GET Templates (list; $expand=versions supported, $orderby=name)
  r.get('/odata/v4/template/Templates', async (req, res) => {
    try {
      const rows = await SELECT.from(E.Templates).where({ tenantId: T(req) }).orderBy('name asc');
      if (String(req.query.$expand || '').includes('versions')) await expandVersions(rows);
      res.json({ value: rows });
    } catch (err) { sendError(res, err); }
  });

  // GET Templates(<id>)
  r.get('/odata/v4/template/Templates:key', async (req, res) => {
    try {
      const id = keyParam(req);
      const t = await SELECT.one.from(E.Templates).where({ ID: id, tenantId: T(req) });
      if (!t) return res.status(404).json({ error: { code: 'TEMPLATE_NOT_FOUND', message: 'Template not found.' } });
      if (String(req.query.$expand || '').includes('versions')) await expandVersions(t);
      res.json(t);
    } catch (err) { sendError(res, err); }
  });

  // POST Templates
  r.post('/odata/v4/template/Templates', async (req, res) => {
    try {
      const b = req.body || {};
      if (!b.name) return res.status(400).json({ error: { code: 'INVALID_INPUT_DATA', message: "Template needs a 'name'." } });
      const limit = await templateLimitError(req);
      if (limit) return res.status(limit.status).json(limit.body);
      const t = {
        ID: b.ID || cds.utils.uuid(),
        tenantId: T(req),
        name: String(b.name).slice(0, 100),
        description: b.description || null,
        documentType: b.documentType || null,
        status: b.status || 'DRAFT',
        activeVersion_ID: null,
        fileNamePattern: b.fileNamePattern || null,
        defaultLocale: b.defaultLocale || null,
        createdAt: now(), createdBy: userOf(req),
        modifiedAt: now(), modifiedBy: userOf(req)
      };
      await INSERT.into(E.Templates).entries(t);
      res.status(201).json(t);
    } catch (err) { sendError(res, err); }
  });

  // PATCH Templates(<id>) — rename / settings
  r.patch('/odata/v4/template/Templates:key', async (req, res) => {
    try {
      const id = keyParam(req);
      const allowed = ['name', 'description', 'documentType', 'fileNamePattern', 'defaultLocale'];
      const patch = {};
      for (const k of allowed) if (k in (req.body || {})) patch[k] = req.body[k];
      if (!Object.keys(patch).length) return res.status(400).json({ error: { code: 'INVALID_INPUT_DATA', message: 'Nothing to update.' } });
      patch.modifiedAt = now(); patch.modifiedBy = userOf(req);
      const n = await UPDATE(E.Templates).set(patch).where({ ID: id, tenantId: T(req) });
      if (!n) return res.status(404).json({ error: { code: 'TEMPLATE_NOT_FOUND', message: 'Template not found.' } });
      res.json(await SELECT.one.from(E.Templates).where({ ID: id }));
    } catch (err) { sendError(res, err); }
  });

  // DELETE Templates(<id>) — versions cascade via FK
  r.delete('/odata/v4/template/Templates:key', async (req, res) => {
    try {
      const id = keyParam(req);
      await DELETE.from(E.Templates).where({ ID: id, tenantId: T(req) });
      res.status(204).end();
    } catch (err) { sendError(res, err); }
  });

  // POST TemplateVersions — always DRAFT, version = latest + 1
  r.post('/odata/v4/template/TemplateVersions', async (req, res) => {
    try {
      const b = req.body || {};
      if (!b.template_ID) return res.status(400).json({ error: { code: 'INVALID_INPUT_DATA', message: "Version needs 'template_ID'." } });
      const latest = await SELECT.one.from(E.TemplateVersions).where({ template_ID: b.template_ID }).orderBy('version desc');
      const v = {
        ID: b.ID || cds.utils.uuid(),
        template_ID: b.template_ID,
        version: b.version || (latest ? latest.version + 1 : 1),
        status: 'DRAFT',
        layoutJson: b.layoutJson || null,
        sampleDataJson: b.sampleDataJson || null,
        sampleDatasets: b.sampleDatasets || null,
        createdAt: now(), createdBy: userOf(req),
        modifiedAt: now(), modifiedBy: userOf(req)
      };
      await INSERT.into(E.TemplateVersions).entries(v);
      res.status(201).json(v);
    } catch (err) { sendError(res, err); }
  });

  // GET TemplateVersions(<id>) — honours $select (edit reads request the LOBs explicitly)
  r.get('/odata/v4/template/TemplateVersions:key', async (req, res) => {
    try {
      const id = keyParam(req);
      const sel = String(req.query.$select || '').split(',').map((s) => s.trim()).filter(Boolean);
      const cols = sel.length ? sel : VERSION_LIST_COLS;
      const v = await SELECT.one.from(E.TemplateVersions).columns(...cols).where({ ID: id });
      if (!v) return res.status(404).json({ error: { code: 'TEMPLATE_VERSION_NOT_FOUND', message: 'Template version not found.' } });
      res.json(v);
    } catch (err) { sendError(res, err); }
  });

  // PATCH TemplateVersions(<id>) — published versions are locked
  r.patch('/odata/v4/template/TemplateVersions:key', async (req, res) => {
    try {
      const id = keyParam(req);
      const existing = await SELECT.one.from(E.TemplateVersions).columns('ID', 'status').where({ ID: id });
      if (!existing) return res.status(404).json({ error: { code: 'TEMPLATE_VERSION_NOT_FOUND', message: 'Template version not found.' } });
      if (existing.status === 'PUBLISHED') {
        return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Published template versions must not be changed. Use action createNewDraftVersion to create an editable draft.' } });
      }
      const b = req.body || {};
      if (b.status && b.status !== existing.status) {
        return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'The version status can only be changed through publishTemplateVersion.' } });
      }
      const patch = {};
      for (const k of ['layoutJson', 'sampleDataJson', 'sampleDatasets']) if (k in b) patch[k] = b[k];
      patch.modifiedAt = now(); patch.modifiedBy = userOf(req);
      await UPDATE(E.TemplateVersions).set(patch).where({ ID: id });
      res.status(200).json({ ID: id });
    } catch (err) { sendError(res, err); }
  });

  // DELETE TemplateVersions(<id>) — published lock
  r.delete('/odata/v4/template/TemplateVersions:key', async (req, res) => {
    try {
      const id = keyParam(req);
      const existing = await SELECT.one.from(E.TemplateVersions).columns('ID', 'status').where({ ID: id });
      if (existing && existing.status === 'PUBLISHED') {
        return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Published template versions must not be changed.' } });
      }
      await DELETE.from(E.TemplateVersions).where({ ID: id });
      res.status(204).end();
    } catch (err) { sendError(res, err); }
  });

  /* ── actions ───────────────────────────────────────────────────────── */

  const logEvent = async (versionId, action, comment, user, tenant) => {
    try {
      await INSERT.into(E.VersionEvents).entries({
        ID: cds.utils.uuid(), tenantId: tenant || 'default',
        templateVersion_ID: versionId, action, comment: comment || null,
        createdAt: now(), createdBy: user || 'anonymous'
      });
    } catch (e) { console.error('[printflow] audit event failed:', e.message); }
  };

  r.post('/odata/v4/template/publishTemplateVersion', async (req, res) => {
    try {
      const { templateVersionId } = req.body || {};
      const version = await SELECT.one.from(E.TemplateVersions).where({ ID: templateVersionId });
      if (!version) throw new AppError('TEMPLATE_VERSION_NOT_FOUND', `Template version '${templateVersionId}' was not found.`);
      if (version.status === 'PUBLISHED') return res.json(version); // idempotent

      let layout;
      try { layout = JSON.parse(version.layoutJson); }
      catch (err) { throw new AppError('INVALID_LAYOUT_JSON', `layoutJson is not valid JSON: ${err.message}`); }
      const result = validateLayout(layout);
      if (!result.valid) throw new AppError('INVALID_LAYOUT_JSON', 'The layout is invalid and cannot be published.', result.errors);

      await UPDATE(E.TemplateVersions).set({ status: 'ARCHIVED', modifiedAt: now() })
        .where({ template_ID: version.template_ID, status: 'PUBLISHED' });
      await UPDATE(E.TemplateVersions).set({ status: 'PUBLISHED', modifiedAt: now(), modifiedBy: userOf(req) })
        .where({ ID: version.ID });
      await UPDATE(E.Templates).set({ activeVersion_ID: version.ID, status: 'ACTIVE', modifiedAt: now() })
        .where({ ID: version.template_ID });

      const published = await SELECT.one.from(E.TemplateVersions).where({ ID: version.ID });
      await logEvent(published.ID, 'PUBLISHED', null, userOf(req), T(req));
      res.json(published);
    } catch (err) { sendError(res, err); }
  });

  r.post('/odata/v4/template/createNewDraftVersion', async (req, res) => {
    try {
      const { templateId } = req.body || {};
      const template = await SELECT.one.from(E.Templates).where({ ID: templateId });
      if (!template) throw new AppError('TEMPLATE_NOT_FOUND', `Template '${templateId}' was not found.`);
      const latest = await SELECT.one.from(E.TemplateVersions).where({ template_ID: templateId }).orderBy('version desc');
      const source = template.activeVersion_ID
        ? await SELECT.one.from(E.TemplateVersions).where({ ID: template.activeVersion_ID })
        : latest;
      if (!source) throw new AppError('TEMPLATE_VERSION_NOT_FOUND', `Template '${template.name}' has no version to copy from.`);
      const nv = {
        ID: cds.utils.uuid(), template_ID: templateId,
        version: (latest ? latest.version : 0) + 1, status: 'DRAFT',
        layoutJson: source.layoutJson, sampleDataJson: source.sampleDataJson,
        createdAt: now(), createdBy: userOf(req), modifiedAt: now(), modifiedBy: userOf(req)
      };
      await INSERT.into(E.TemplateVersions).entries(nv);
      res.json(await SELECT.one.from(E.TemplateVersions).where({ ID: nv.ID }));
    } catch (err) { sendError(res, err); }
  });

  r.post('/odata/v4/template/duplicateTemplate', async (req, res) => {
    try {
      const { templateId } = req.body || {};
      const template = await SELECT.one.from(E.Templates).where({ ID: templateId, tenantId: T(req) });
      if (!template) throw new AppError('TEMPLATE_NOT_FOUND', `Template '${templateId}' was not found.`);
      const limit = await templateLimitError(req);
      if (limit) return res.status(limit.status).json(limit.body);
      const latest = await SELECT.one.from(E.TemplateVersions).where({ template_ID: templateId }).orderBy('version desc');
      const source = template.activeVersion_ID
        ? await SELECT.one.from(E.TemplateVersions).where({ ID: template.activeVersion_ID })
        : latest;
      const newTemplateId = cds.utils.uuid();
      await INSERT.into(E.Templates).entries({
        ID: newTemplateId, tenantId: template.tenantId,
        name: `${template.name}-copy`, description: template.description,
        documentType: template.documentType, status: 'DRAFT', activeVersion_ID: null,
        fileNamePattern: template.fileNamePattern, defaultLocale: template.defaultLocale,
        createdAt: now(), createdBy: userOf(req), modifiedAt: now(), modifiedBy: userOf(req)
      });
      if (source) {
        await INSERT.into(E.TemplateVersions).entries({
          ID: cds.utils.uuid(), template_ID: newTemplateId, version: 1, status: 'DRAFT',
          layoutJson: source.layoutJson, sampleDataJson: source.sampleDataJson,
          createdAt: now(), createdBy: userOf(req), modifiedAt: now(), modifiedBy: userOf(req)
        });
      }
      res.json(await SELECT.one.from(E.Templates).where({ ID: newTemplateId }));
    } catch (err) { sendError(res, err); }
  });

  /* ── Blocks & VersionEvents ────────────────────────────────────────── */

  r.get('/odata/v4/template/Blocks', async (req, res) => {
    try { res.json({ value: await SELECT.from(E.Blocks).where({ tenantId: T(req) }).orderBy('name asc') }); }
    catch (err) { sendError(res, err); }
  });
  r.post('/odata/v4/template/Blocks', async (req, res) => {
    try {
      const b = req.body || {};
      const row = { ID: cds.utils.uuid(), tenantId: T(req), name: String(b.name || 'block').slice(0, 100), windowJson: b.windowJson || null, createdAt: now(), createdBy: userOf(req) };
      await INSERT.into(E.Blocks).entries(row);
      res.status(201).json(row);
    } catch (err) { sendError(res, err); }
  });
  r.delete('/odata/v4/template/Blocks:key', async (req, res) => {
    try { await DELETE.from(E.Blocks).where({ ID: keyParam(req) }); res.status(204).end(); }
    catch (err) { sendError(res, err); }
  });

  r.get('/odata/v4/template/VersionEvents', async (req, res) => {
    try {
      const m = String(req.query.$filter || '').match(/templateVersion_ID eq '?([0-9a-fA-F-]{36})'?/);
      const where = m ? { templateVersion_ID: m[1] } : {};
      const rows = await SELECT.from(E.VersionEvents).where(where).orderBy('createdAt desc');
      res.json({ value: rows });
    } catch (err) { sendError(res, err); }
  });

  /* ── /odata/v4/asset & /odata/v4/log ───────────────────────────────── */

  r.get('/odata/v4/asset/Assets', async (req, res) => {
    try {
      // LOB discipline: never return `content` on list reads
      const sel = String(req.query.$select || '').split(',').map((s) => s.trim()).filter(Boolean);
      const cols = (sel.length ? sel : ['ID', 'fileName', 'mimeType', 'size']).filter((c) => c !== 'content');
      res.json({ value: await SELECT.from(E.Assets).columns(...cols).where({ tenantId: T(req) }).orderBy('fileName asc') });
    } catch (err) { sendError(res, err); }
  });

  r.get('/odata/v4/log/GenerationLogs', async (req, res) => {
    try {
      const sel = String(req.query.$select || '').split(',').map((s) => s.trim()).filter(Boolean);
      const cols = sel.length ? sel : ['ID', 'status', 'durationMs', 'createdAt', 'errorCode'];
      const top = Math.min(Number(req.query.$top || 500) || 500, 2000);
      const rows = await SELECT.from(E.GenerationLogs).columns(...cols).where({ tenantId: T(req) }).orderBy('createdAt desc').limit(top);
      res.json({ value: rows });
    } catch (err) { sendError(res, err); }
  });

  return r;
}

module.exports = { router };
