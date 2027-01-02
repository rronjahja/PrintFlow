'use strict';

/**
 * seed.js: a new database starts with one template, "invoice-standard", so that the first request
 * to the API works right away. Runs when the server starts and only when there is no template yet.
 * The design is samples/starters/invoice-modern.json.
 */

const db = require('./db');
const starters = require('./starters');

module.exports = async function seed() {
  const { Templates, TemplateVersions } = db.entities('pdfforms'), { SELECT, INSERT } = db.ql;
  if (await SELECT.one.from(Templates)) return;
  const s = starters.get('invoice-modern', 'de');
  if (!s) return;

  const templateId = db.utils.uuid(), versionId = db.utils.uuid(), now = new Date().toISOString();
  const by = { createdAt: now, createdBy: 'system', modifiedAt: now, modifiedBy: 'system' };
  await db.tx(async (tx) => {
    await tx.run(INSERT.into(Templates).entries({
      ID: templateId, tenantId: 'default', name: 'invoice-standard', description: s.description, documentType: s.documentType,
      fileNamePattern: s.fileNamePattern, defaultLocale: 'de-DE', status: 'ACTIVE', activeVersion_ID: versionId, ...by
    }));
    await tx.run(INSERT.into(TemplateVersions).entries({
      ID: versionId, template_ID: templateId, version: 1, status: 'PUBLISHED', layoutJson: JSON.stringify(s.layout), sampleDataJson: JSON.stringify(s.data, null, 2), ...by
    }));
  });
  console.log('[printflow] the first template "invoice-standard" was created and published');
};
