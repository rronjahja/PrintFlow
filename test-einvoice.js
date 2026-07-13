'use strict';
/* Renders a full ZUGFeRD e-invoice from the seeded invoice layout, no DB needed. */
const fs = require('fs');
const zug = require('./lib/zugferd');
const { renderPdf } = require('./lib/pdfkit-renderer');
const { toSourceMap } = require('./lib/binding-resolver');

const layout = JSON.parse(fs.readFileSync('samples/demo-templates/invoice.layout.json', 'utf8'));

const payload = {
  company: { name: 'Invasoft GmbH', footerText: 'Invasoft GmbH · Musterstraße 12, 77652 Offenburg' },
  invoice: {
    kind: 'INVOICE', number: 'INV-2026-00042', date: '2026-07-13', dueDate: '2026-08-12', deliveryDate: '2026-07-10',
    currency: 'EUR', poNumber: 'PO-9911', buyerReference: '04011000-1234-56'
  },
  seller: {
    name: 'Invasoft GmbH', street: 'Musterstraße 12', zip: '77652', city: 'Offenburg',
    country: 'DE', vatId: 'DE123456789', email: 'info@invasoft.io',
    contactName: 'Rron Berisha', phone: '+49 781 123456'
  },
  buyer: {
    name: 'Nordwind Logistik AG', street: 'Hafenweg 88', zip: '20457', city: 'Hamburg', country: 'DE',
    email: 'invoices@nordwind.example'
  },
  payment: { iban: 'DE02120300000000202051', bic: 'BYLADEM1001', terms: 'Payable within 30 days net.' },
  items: [
    { description: 'PrintFlow licence (annual)', quantity: 1, unitPrice: 4800, amount: 4800, taxPercent: 19 },
    { description: 'Template design service', quantity: 12, unitPrice: 95, amount: 1140, taxPercent: 19 },
    { description: 'Training (remote, per hour)', quantity: 4, unitPrice: 120, amount: 480, taxPercent: 19 }
  ],
  totals: { net: 6420, vat: 1219.8, gross: 7639.8 },
  shipments: [], clearance: [], shipFrom: {}, shipTo: {}, barcode1: '501234567890'
};

const cfg = { enabled: true, profile: 'EN16931' };

(async () => {
  const payloadMap = toSourceMap(payload);
  const model = zug.buildModel(cfg, payloadMap);
  const report = zug.preflight(model, cfg.profile);
  console.log('preflight ok:', report.ok, '| rules:', report.rulesChecked,
    '| errors:', report.errors.length, '| warnings:', report.warnings.length);
  for (const e of report.errors) console.log('  ERR', e.rule, e.message);
  for (const w of report.warnings) console.log('  WARN', w.rule, w.message);
  console.log('totals:', model.totals);

  const xml = zug.buildXml(model, cfg.profile);
  fs.writeFileSync('/tmp/factur-x.xml', xml);

  const pdf = await renderPdf(layout, payloadMap, {
    locale: 'de-DE',
    metadata: { title: 'Invoice INV-2026-00042' },
    pdfa: true,
    attachments: [zug.attachmentFor(xml)],
    xmp: [zug.facturXmp(cfg.profile)]
  });
  fs.writeFileSync('/tmp/einvoice.pdf', pdf);
  console.log('PDF bytes:', pdf.length, '→ /tmp/einvoice.pdf, XML → /tmp/factur-x.xml');
})().catch((e) => { console.error(e); process.exit(1); });
