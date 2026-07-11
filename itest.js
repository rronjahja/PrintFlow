const fs = require('fs');
const B = 'http://localhost:4004';
let pass = 0, fail = 0;
const ok = (name, cond, detail) => { console.log((cond ? 'PASS' : 'FAIL') + ' — ' + name + (detail && !cond ? '  [' + detail + ']' : '')); cond ? pass++ : fail++; };
const j = (r) => r.text().then((t) => (t ? JSON.parse(t) : null));

(async () => {
  // 1. list templates ($expand) — seeded template visible, LOBs deferred
  let r = await fetch(`${B}/odata/v4/template/Templates?$expand=versions($orderby=version desc)&$orderby=name`);
  let body = await j(r);
  ok('GET Templates list 200 + {value}', r.status === 200 && Array.isArray(body.value));
  const seeded = body.value.find((t) => t.name === 'invoice-standard');
  ok('seeded template present with versions[]', !!seeded && Array.isArray(seeded.versions) && seeded.versions.length >= 1);
  ok('LOBs deferred in list (no layoutJson)', seeded && seeded.versions.every((v) => !('layoutJson' in v)));

  // 2. create template (exact api.ts flow)
  r = await fetch(`${B}/odata/v4/template/Templates`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'po-demo', documentType: 'PURCHASE_ORDER' }) });
  const tpl = await j(r);
  ok('POST Templates 201 + entity', r.status === 201 && !!tpl.ID);
  r = await fetch(`${B}/odata/v4/template/TemplateVersions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ template_ID: tpl.ID, layoutJson: JSON.stringify({ page: { format: 'A4', orientation: 'portrait', margin: { top: 30, right: 30, bottom: 30, left: 30 } }, windows: [] }), sampleDataJson: '{}' }) });
  const ver = await j(r);
  ok('POST TemplateVersions 201, version=1 DRAFT', r.status === 201 && ver.version === 1 && ver.status === 'DRAFT');

  // 3. read version content ($select LOBs) — the designer's edit read
  r = await fetch(`${B}/odata/v4/template/TemplateVersions(${ver.ID})?$select=ID,layoutJson,sampleDataJson,sampleDatasets`);
  body = await j(r);
  ok('GET version $select LOBs', r.status === 200 && typeof body.layoutJson === 'string');

  // 4. save the real delivery-note layout + data (saveVersion PATCH)
  const layout = fs.readFileSync('/home/claude/final/dn_layout.json', 'utf8');
  const data = fs.readFileSync('/home/claude/final/dn_data.json', 'utf8');
  r = await fetch(`${B}/odata/v4/template/TemplateVersions(${ver.ID})`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ layoutJson: layout, sampleDataJson: data }) });
  ok('PATCH version (save layout) 200', r.status === 200);

  // 5. publish
  r = await fetch(`${B}/odata/v4/template/publishTemplateVersion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ templateVersionId: ver.ID }) });
  body = await j(r);
  ok('publish action → PUBLISHED', r.status === 200 && body.status === 'PUBLISHED');

  // 5b. published lock
  r = await fetch(`${B}/odata/v4/template/TemplateVersions(${ver.ID})`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ layoutJson: '{}' }) });
  ok('PATCH published version → 403', r.status === 403);

  // 6. preview PDF (pdfkit engine, uses stored sampleDataJson)
  r = await fetch(`${B}/api/v1/template-versions/${ver.ID}/preview`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  body = await j(r);
  const pdfOk = r.status === 200 && body.contentBase64 && Buffer.from(body.contentBase64, 'base64').slice(0, 5).toString() === '%PDF-';
  ok('preview → real PDF from MySQL-stored layout', pdfOk, JSON.stringify(body && body.error));

  // 7. new draft + duplicate
  r = await fetch(`${B}/odata/v4/template/createNewDraftVersion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ templateId: tpl.ID }) });
  body = await j(r);
  ok('createNewDraftVersion → v2 DRAFT', r.status === 200 && body.version === 2 && body.status === 'DRAFT');
  r = await fetch(`${B}/odata/v4/template/duplicateTemplate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ templateId: tpl.ID }) });
  const dup = await j(r);
  ok('duplicateTemplate → -copy', r.status === 200 && dup.name === 'po-demo-copy');

  // 8. rename + settings + delete duplicate
  r = await fetch(`${B}/odata/v4/template/Templates(${dup.ID})`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'po-demo-renamed' }) });
  ok('rename PATCH 200', r.status === 200);
  r = await fetch(`${B}/odata/v4/template/Templates(${tpl.ID})`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileNamePattern: 'po-{po.number}-{date}.pdf', defaultLocale: 'de-DE' }) });
  ok('settings PATCH 200', r.status === 200);
  r = await fetch(`${B}/odata/v4/template/Templates(${dup.ID})`, { method: 'DELETE' });
  ok('DELETE template 204 (cascade)', r.status === 204);

  // 9. version events (audit from publish)
  r = await fetch(`${B}/odata/v4/template/VersionEvents?$filter=templateVersion_ID eq ${ver.ID}&$orderby=createdAt desc`);
  body = await j(r);
  ok('VersionEvents shows PUBLISHED', r.status === 200 && body.value.some((e) => e.action === 'PUBLISHED'));

  // 10. blocks
  r = await fetch(`${B}/odata/v4/template/Blocks`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'header-block', windowJson: '{"id":"A"}', tenantId: 'default' }) });
  const blk = await j(r);
  ok('POST Blocks 201', r.status === 201 && !!blk.ID);
  r = await fetch(`${B}/odata/v4/template/Blocks?$orderby=name`); body = await j(r);
  ok('GET Blocks list', r.status === 200 && body.value.some((b) => b.ID === blk.ID));
  r = await fetch(`${B}/odata/v4/template/Blocks(${blk.ID})`, { method: 'DELETE' });
  ok('DELETE Blocks 204', r.status === 204);

  // 11. assets: upload + binary download + odata list
  const png1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  r = await fetch(`${B}/api/v1/assets`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileName: 'logo.png', mimeType: 'image/png', contentBase64: png1x1 }) });
  const asset = await j(r);
  ok('POST asset 201', r.status === 201 && !!asset.ID);
  r = await fetch(`${B}/api/v1/assets/${asset.ID}`);
  const bin = Buffer.from(await r.arrayBuffer());
  ok('GET asset binary (LONGBLOB round-trip)', r.status === 200 && bin.equals(Buffer.from(png1x1, 'base64')));
  r = await fetch(`${B}/odata/v4/asset/Assets?$select=ID,fileName,mimeType,size&$orderby=fileName`); body = await j(r);
  ok('OData Assets list (no content col)', r.status === 200 && body.value.some((a) => a.ID === asset.ID) && !('content' in body.value[0]));

  // 12. stats (StatsView query) + metrics + health
  r = await fetch(`${B}/odata/v4/log/GenerationLogs?$select=ID,status,durationMs,createdAt,errorCode&$orderby=createdAt desc&$top=500`); body = await j(r);
  ok('GenerationLogs (StatsView) has SUCCESS row', r.status === 200 && body.value.some((l) => l.status === 'SUCCESS'));
  r = await fetch(`${B}/api/v1/metrics`); body = await j(r);
  ok('metrics totals', r.status === 200 && body.generations.total >= 1);
  r = await fetch(`${B}/api/v1/health`); body = await j(r);
  ok('health UP (db + pdfkit)', r.status === 200 && body.checks.database === 'UP');

  // 13. runtime generate by template NAME with explicit data
  r = await fetch(`${B}/api/v1/templates/po-demo/generate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: JSON.parse(data) }) });
  body = await j(r);
  ok('runtime generate by name → PDF + fileNamePattern', r.status === 200 && body.status === 'SUCCESS' && /^po-DN|^po-/.test(body.fileName), JSON.stringify(body && body.error));

  // 14. live render-html (designer preview pane)
  r = await fetch(`${B}/api/v1/render-html`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ layout: JSON.parse(layout), data: JSON.parse(data) }) });
  body = await j(r);
  ok('render-html returns pages', r.status === 200 && typeof body.html === 'string' && body.pages >= 1);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('ITEST CRASH:', e); process.exit(1); });
