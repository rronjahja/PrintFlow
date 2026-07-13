'use strict';
/* E2E: template + einvoice config in MySQL → generation.generate() → PDF + XML on disk. */
process.env.MYSQL_HOST = '127.0.0.1';
process.env.MYSQL_PORT = '3306';
process.env.MYSQL_USER = 'pf';
process.env.MYSQL_PASSWORD = 'pf';
process.env.MYSQL_DATABASE = 'printflow';
process.env.PDF_ENGINE = 'pdfkit';

const fs = require('fs');
const db = require('./lib/db');
db.installGlobals();
const { INSERT } = db.ql;
const E = db.entities();
const generation = require('./lib/generation');

const layout = JSON.parse(fs.readFileSync('samples/demo-templates/invoice.layout.json', 'utf8'));
layout.einvoice = { enabled: true, profile: 'EN16931' };

const payload = JSON.parse(fs.readFileSync('/tmp/e2e-payload.json', 'utf8'));

(async () => {
  const tId = db.utils.uuid(); const vId = db.utils.uuid();
  const now = new Date().toISOString();
  await INSERT.into(E.Templates).entries({
    ID: tId, tenantId: 'default', name: `e2e-einvoice-${Date.now()}`,
    description: 'e2e', status: 'ACTIVE', activeVersion_ID: vId, createdAt: now, modifiedAt: now
  });
  await INSERT.into(E.TemplateVersions).entries({
    ID: vId, template_ID: tId, version: 1, status: 'PUBLISHED',
    layoutJson: JSON.stringify(layout), sampleDataJson: '{}', createdAt: now, modifiedAt: now
  });

  // 1. happy path
  const res = await generation.generate({ templateKey: tId, data: payload, tenantId: 'default', user: 'e2e' });
  if (!res.einvoice) throw new Error('einvoice block missing from response');
  console.log('generate OK:', res.fileName, '| einvoice:', res.einvoice.standard, res.einvoice.profile,
    res.einvoice.conformance, '| preflight ok:', res.einvoice.preflight.ok, `(${res.einvoice.preflight.rulesChecked} rules)`);
  fs.writeFileSync('/tmp/e2e-einvoice.pdf', Buffer.from(res.contentBase64, 'base64'));
  fs.writeFileSync('/tmp/e2e-factur-x.xml', Buffer.from(res.einvoice.xmlBase64, 'base64'));

  // 2. compliance guarantee: bad data must FAIL generation
  const bad = JSON.parse(JSON.stringify(payload));
  delete bad.seller.vatId; // not a layout binding — reaches the einvoice preflight
  try {
    await generation.generate({ templateKey: tId, data: bad, tenantId: 'default', user: 'e2e' });
    throw new Error('generation with invalid data should have failed');
  } catch (e) {
    if (e.code !== 'EINVOICE_PREFLIGHT_FAILED') throw e;
    console.log('compliance guard OK:', e.code, '—', (e.details || []).map((d) => d.rule).join(', '));
  }

  // 3. stateless designer check
  const chk = generation.einvoiceCheck({ einvoice: { enabled: true, profile: 'EN16931' }, data: payload });
  console.log('einvoiceCheck OK:', chk.preflight.ok, '| lines:', chk.model.lines, '| gross:', chk.model.totals.grandTotal);
  process.exit(0);
})().catch((e) => { console.error('E2E FAILED:', e.message, e.details || ''); process.exit(1); });
