const B = 'http://localhost:4004';
let pass = 0, fail = 0;
const ok = (n, c, d) => { console.log((c ? 'PASS' : 'FAIL') + ' — ' + n + (d && !c ? '  [' + d + ']' : '')); c ? pass++ : fail++; };
const j = (r) => r.text().then((t) => (t ? JSON.parse(t) : null));
const post = (url, body, headers = {}) => fetch(B + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

(async () => {
    // 1. request a key (validation)
    let r = await post('/api/v1/demo-keys/request', { firstName: 'Ada', email: 'bad' });
    ok('request: missing fields → 400', r.status === 400);
    r = await post('/api/v1/demo-keys/request', { firstName: 'Ada', lastName: 'Lovelace', email: 'not-an-email' });
    ok('request: invalid email → 400', r.status === 400);

    // 2. happy path (DEMO_KEY_DEV_RETURN=true → key in response since no SMTP)
    r = await post('/api/v1/demo-keys/request', { firstName: 'Ada', lastName: 'Lovelace', email: 'Ada@Example.com', company: 'Analytical Engines' });
    let body = await j(r);
    ok('request: 201 + key returned (dev mode)', r.status === 201 && /^pf_demo_[0-9a-f]{36}$/.test(body.apiKey || ''), JSON.stringify(body));
    const KEY = body.apiKey;

    // 3. same email (case-insensitive) → 409
    r = await post('/api/v1/demo-keys/request', { firstName: 'Ada', lastName: 'L', email: 'ada@example.com' });
    ok('request: duplicate email → 409', r.status === 409);

    // 4. invalid key → 401 with code
    r = await fetch(`${B}/api/v1/demo-keys/me`, { headers: { 'x-demo-key': 'pf_demo_wrong' } });
    body = await j(r);
    ok('me: invalid key → 401 INVALID_DEMO_KEY', r.status === 401 && body.error.code === 'INVALID_DEMO_KEY');

    // 5. me with real key → identity + zero usage
    const H = { 'x-demo-key': KEY };
    r = await fetch(`${B}/api/v1/demo-keys/me`, { headers: H });
    body = await j(r);
    ok('me: 0/50 generations, 0/5 templates', r.status === 200 && body.generations.used === 0 && body.generations.max === 50 && body.templates.used === 0 && body.templates.max === 5);

    // 6. demo workspace is pre-seeded with the 3 example templates (system-owned, PUBLISHED)
    r = await fetch(`${B}/odata/v4/template/Templates?$expand=versions($orderby=version desc)&$orderby=name`, { headers: H });
    body = await j(r);
    const exNames = body.value.map((t) => t.name).sort();
    ok('demo workspace seeded with 3 examples', r.status === 200 && body.value.length === 3 &&
        exNames.join('|') === ['Commercial Invoice — Example', 'Delivery Note — Example', 'Purchase Order — Example'].join('|'), exNames.join(', '));
    const examplesPublished = body.value.every((t) => t.versions.some((v) => v.status === 'PUBLISHED'));
    ok('examples are PUBLISHED (previewable)', examplesPublished);
    // preview one example (Purchase Order) directly from its stored data
    const poEx = body.value.find((t) => t.name === 'Purchase Order — Example');
    const poVer = poEx.versions.find((v) => v.status === 'PUBLISHED');
    r = await post(`/api/v1/template-versions/${poVer.ID}/preview`, {}, H);
    const previewPdf = (await j(r)).contentBase64;
    ok('example previews to a real PDF', r.status === 200 && Buffer.from(previewPdf, 'base64').slice(0, 5).toString() === '%PDF-');
    // generate from an example by NAME with a data payload (consumes quota; proves layout resolves)
    const delivExample = require('fs').readFileSync('samples/demo-templates/delivery.data.json', 'utf8');
    r = await post('/api/v1/templates/' + encodeURIComponent('Delivery Note — Example') + '/generate', { data: JSON.parse(delivExample) }, H);
    const genBody = await j(r);
    ok('generate from example → SUCCESS', r.status === 200 && genBody.status === 'SUCCESS', JSON.stringify(genBody.error || genBody).slice(0, 120));

    // 7. create 5 templates → 6th blocked
    const layout = JSON.stringify({ page: { format: 'A4', orientation: 'portrait', margin: { top: 30, right: 30, bottom: 30, left: 30 } }, windows: [{ id: 'A', name: 'H', type: 'HEADER', x: 30, y: 30, width: 535, height: 40, elements: [{ id: 't', type: 'TEXT', x: 0, y: 0, width: 200, text: 'Hello', fontSize: 12 }] }] });
    let firstVersionId = null;
    for (let i = 1; i <= 5; i++) {
        r = await post('/odata/v4/template/Templates', { name: 'demo-t' + i, documentType: 'INVOICE' }, H);
        const t = await j(r);
        if (i === 1) {
            const vr = await post('/odata/v4/template/TemplateVersions', { template_ID: t.ID, layoutJson: layout, sampleDataJson: '{}' }, H);
            firstVersionId = (await j(vr)).ID;
        }
        if (r.status !== 201) { ok('create template ' + i, false, JSON.stringify(t)); }
    }
    r = await post('/odata/v4/template/Templates', { name: 'demo-t6', documentType: 'INVOICE' }, H);
    body = await j(r);
    ok('6th template → 403 TEMPLATE_LIMIT_REACHED', r.status === 403 && body.error.code === 'TEMPLATE_LIMIT_REACHED');
    r = await post('/odata/v4/template/duplicateTemplate', { templateId: (await (await fetch(`${B}/odata/v4/template/Templates`, { headers: H })).json()).value[0].ID }, H);
    body = await j(r);
    ok('duplicate at limit → 403', r.status === 403 && body.error.code === 'TEMPLATE_LIMIT_REACHED');

    // 8. templates counter reflects 5/5
    body = await j(await fetch(`${B}/api/v1/demo-keys/me`, { headers: H }));
    ok('me: templates 5/5', body.templates.used === 5);

    // 9. publish + generate consumes quota; preview does NOT
    await post('/odata/v4/template/publishTemplateVersion', { templateVersionId: firstVersionId }, H);
    const beforePrev = (await j(await fetch(`${B}/api/v1/demo-keys/me`, { headers: H }))).generations.used;
    r = await post(`/api/v1/template-versions/${firstVersionId}/preview`, {}, H);
    ok('preview works under demo key', r.status === 200);
    body = await j(await fetch(`${B}/api/v1/demo-keys/me`, { headers: H }));
    ok('preview did not consume quota', body.generations.used === beforePrev);
    const beforeGen = (await j(await fetch(`${B}/api/v1/demo-keys/me`, { headers: H }))).generations.used;
    r = await post('/api/v1/templates/demo-t1/generate', { data: {} }, H);
    body = await j(r);
    ok('generate under demo key → SUCCESS', r.status === 200 && body.status === 'SUCCESS', JSON.stringify(body.error || body));
    body = await j(await fetch(`${B}/api/v1/demo-keys/me`, { headers: H }));
    ok('generate incremented usage by 1', body.generations.used === beforeGen + 1);

    // 10. quota exhaustion → 403 + notice PDF as the xstring (fast-forward to 50)
    const mysql = require('mysql2/promise');
    const c = await mysql.createConnection({ host: 'localhost', user: 'printflow', password: 'printflow', database: 'printflow' });
    await c.query('UPDATE DemoKeys SET usedGenerations = maxGenerations WHERE apiKey = ?', [KEY]);
    await c.end();
    r = await post('/api/v1/templates/demo-t1/generate', { data: {} }, H);
    body = await j(r);
    const noticePdf = body.contentBase64 && Buffer.from(body.contentBase64, 'base64').slice(0, 5).toString() === '%PDF-';
    ok('quota exhausted → 403 GENERATION_LIMIT_EXCEEDED', r.status === 403 && body.error.code === 'GENERATION_LIMIT_EXCEEDED');
    ok('exhausted response carries the notice PDF (xstring)', body.status === 'FAILED' && noticePdf && body.fileName === 'demo-limit-reached.pdf');

    // 10b. licensedTo present in /me (company set)
    body = await j(await fetch(`${B}/api/v1/demo-keys/me`, { headers: H }));
    ok('me: licensedTo = company', body.licensedTo === 'Analytical Engines');

    // 10c. anonymous access rules (server runs with ANON_MAX_TEMPLATES=1)
    r = await post('/api/v1/templates/whatever/generate', { data: {} });
    body = await j(r);
    ok('anonymous generate → 401 API_KEY_REQUIRED', r.status === 401 && body.error.code === 'API_KEY_REQUIRED');
    r = await post('/odata/v4/template/Templates', { name: 'anon-t1', documentType: 'INVOICE' });
    ok('anonymous: 1st template allowed (seeded sample excluded)', r.status === 201);
    r = await post('/odata/v4/template/Templates', { name: 'anon-t2', documentType: 'INVOICE' });
    body = await j(r);
    ok('anonymous: 2nd template → 403 TEMPLATE_LIMIT_REACHED', r.status === 403 && body.error.code === 'TEMPLATE_LIMIT_REACHED');
    // anonymous preview still allowed (uses the seeded published template version)
    const seededT = (await (await fetch(`${B}/odata/v4/template/Templates?$expand=versions($orderby=version desc)`)).json()).value.find((t) => t.name === 'invoice-standard');
    const seededVer = seededT.versions.find((v) => v.status === 'PUBLISHED');
    r = await post(`/api/v1/template-versions/${seededVer.ID}/preview`, {});
    ok('anonymous preview still works', r.status === 200);

    // 11. default workspace untouched by all of this
    r = await fetch(`${B}/odata/v4/template/Templates`);
    body = await j(r);
    ok('default tenant unaffected (no demo templates)', r.status === 200 && !body.value.some((t) => t.name.startsWith('demo-t')));

    // 12. email HTML renders with the key
    const { demoKeyEmail } = require('./lib/mailer');
    const mail = demoKeyEmail({ firstName: 'Ada', apiKey: KEY, maxGenerations: 50, maxTemplates: 5 });
    ok('email HTML contains key + quotas', mail.html.includes(KEY) && mail.html.includes('50') && mail.subject.length > 0);

    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('DEMO ITEST CRASH:', e); process.exit(1); });