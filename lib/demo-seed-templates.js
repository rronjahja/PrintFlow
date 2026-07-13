'use strict';

/**
 * demo-seed-templates.js — plants ready-made example templates into a demo
 * workspace so every demo user starts with something to explore.
 *
 * The examples are marked createdBy 'system', so (like the anonymous sample)
 * they do NOT count against the demo key's template limit — a demo user gets
 * these examples PLUS their own quota of templates.
 *
 * Idempotent: only inserts an example that isn't already present in the tenant
 * (matched by name), so it's safe to call repeatedly.
 */

const fs = require('fs');
const path = require('path');
const db = require('./db');
const { SELECT, INSERT, UPDATE } = db.ql;

const E = db.entities();
const DIR = path.join(__dirname, '..', 'samples', 'demo-templates');

/** name + documentType + which files back each example. */
const EXAMPLES = [
    { name: 'Purchase Order — Example', documentType: 'PURCHASE_ORDER', layout: 'purchase-order.layout.json', data: 'purchase-order.data.json' },
    { name: 'Delivery Note — Example', documentType: 'DELIVERY_NOTE', layout: 'delivery.layout.json', data: 'delivery.data.json' },
    { name: 'Commercial Invoice — Example', documentType: 'INVOICE', layout: 'invoice.layout.json', data: 'invoice.data.json' },
    {
        name: 'E-Invoice (ZUGFeRD) — Example', documentType: 'INVOICE',
        layout: 'einvoice.layout.json', data: 'einvoice.data.json',
        description: 'ZUGFeRD 2.3 / Factur-X e-invoice — PDF/A-3b with an embedded EN 16931 XML. Open the E-Invoice tab to run the compliance check.'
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
 * Ensures the example templates exist in `tenantId`. Each is created as a
 * PUBLISHED v1 so it can be previewed and generated immediately.
 * Returns the number of examples newly inserted.
 */
async function ensureDemoExamples(tenantId) {
    const examples = load();
    const existing = await SELECT.from(E.Templates).columns('name').where({ tenantId });
    const have = new Set(existing.map((t) => t.name));
    const nowIso = new Date().toISOString();
    let inserted = 0;

    for (const ex of examples) {
        if (have.has(ex.name)) continue;
        const templateId = db.utils.uuid();
        const versionId = db.utils.uuid();
        await INSERT.into(E.Templates).entries({
            ID: templateId, tenantId,
            name: ex.name, description: ex.description || 'Example template — explore, duplicate or edit it.',
            documentType: ex.documentType, status: 'ACTIVE',
            activeVersion_ID: versionId, createdBy: 'system',
            createdAt: nowIso, modifiedAt: nowIso
        });
        await INSERT.into(E.TemplateVersions).entries({
            ID: versionId, template_ID: templateId, version: 1, status: 'PUBLISHED',
            layoutJson: ex.layoutJson, sampleDataJson: ex.sampleDataJson,
            createdBy: 'system', createdAt: nowIso, modifiedAt: nowIso
        });
        inserted++;
    }
    return inserted;
}

module.exports = { ensureDemoExamples, EXAMPLES };