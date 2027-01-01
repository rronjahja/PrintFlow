'use strict';

/**
 * demo-seed-templates.js: the example templates every demo workspace starts with.
 *
 * They are planted when a demo key is created and into the 'default' workspace at
 * server start. They belong to 'system', which also keeps them out of the template
 * limit of a demo key.
 *
 * A new example: put layout + data into samples/demo-templates and add a line here
 * with today's date. Existing workspaces get it on their next visit.
 */

const fs = require('fs');
const path = require('path');
const db = require('./db');
const { SELECT, INSERT } = db.ql;
const E = db.entities();

const DIR = path.join(__dirname, '..', 'samples', 'demo-templates');

/** formerName: what older versions called the example, so nobody gets it twice. */
const EXAMPLES = [
  { name: 'Purchase_Order_Example_Template', formerName: 'Purchase Order \u2014 Example', documentType: 'PURCHASE_ORDER', layout: 'purchase-order.layout.json', data: 'purchase-order.data.json', added: '2026-07-01' },
  { name: 'Delivery_Example_Template', formerName: 'Delivery Note \u2014 Example', documentType: 'DELIVERY_NOTE', layout: 'delivery.layout.json', data: 'delivery.data.json', added: '2026-07-01' },
  { name: 'Invoice_Example_Template', formerName: 'Commercial Invoice \u2014 Example', documentType: 'INVOICE', layout: 'invoice.layout.json', data: 'invoice.data.json', added: '2026-07-01' },
  {
    name: 'E_Invoice_Example_Template', formerName: 'E-Invoice (ZUGFeRD) \u2014 Example', documentType: 'INVOICE',
    layout: 'einvoice.layout.json', data: 'einvoice.data.json', added: '2026-07-14',
    description: 'ZUGFeRD 2.3 / Factur-X e-invoice: PDF/A-3b with an embedded EN 16931 XML. Open the E-Invoice tab to run the compliance check.'
  }
];

let cache = null;
function load() {
  if (cache) return cache;
  cache = EXAMPLES.map((ex) => ({
    ...ex,
    layoutJson: fs.readFileSync(path.join(DIR, ex.layout), 'utf8'),
    sampleDataJson: fs.readFileSync(path.join(DIR, ex.data), 'utf8')
  }));
  return cache;
}

/**
 * Adds the examples a workspace does not have yet. With `since` (the last visit) only
 * those released after it, because an older one that is missing was deleted on purpose.
 * Returns the number of examples added.
 */
async function ensureDemoExamples(tenantId, since) {
  const examples = load().filter((ex) => !since || new Date(ex.added) > new Date(since));
  if (!examples.length) return 0;
  const existing = await SELECT.from(E.Templates).columns('name').where({ tenantId });
  const have = new Set(existing.map((t) => t.name));
  const nowIso = new Date().toISOString();
  let inserted = 0;

  for (const ex of examples) {
    if (have.has(ex.name) || have.has(ex.formerName)) continue;
    const templateId = db.utils.uuid();
    const versionId = db.utils.uuid();
    await db.tx(async (tx) => {
      await tx.run(INSERT.into(E.Templates).entries({
        ID: templateId, tenantId,
        name: ex.name, description: ex.description || 'Example template. Explore, duplicate or edit it.',
        documentType: ex.documentType, status: 'ACTIVE',
        activeVersion_ID: versionId, createdBy: 'system',
        createdAt: nowIso, modifiedAt: nowIso
      }));
      await tx.run(INSERT.into(E.TemplateVersions).entries({
        ID: versionId, template_ID: templateId, version: 1, status: 'PUBLISHED',
        layoutJson: ex.layoutJson, sampleDataJson: ex.sampleDataJson,
        createdBy: 'system', createdAt: nowIso, modifiedAt: nowIso
      }));
    });
    inserted++;
  }
  return inserted;
}

module.exports = { ensureDemoExamples, EXAMPLES };
