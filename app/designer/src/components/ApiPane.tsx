import { useState } from 'react';
import * as api from '../core/api';
import { t, tm } from '../core/i18n';
import { createStore } from '../core/store';
import { fileSize } from '../core/units';
import { parseData } from '../utils/fields';
import { readUsage, useUsage } from './Access';
import { Button, CopyButton, Field, Icon, Segmented, saveFile } from './ui';

/** How other systems ask for this document: a complete request with the sample data, ready to copy, and to try out. */

type Lang = 'curl' | 'abap' | 'js' | 'ps';
const LANGS: { value: Lang; label: string }[] = [{ value: 'curl', label: 'Postman' }, { value: 'abap', label: 'ABAP' }, { value: 'js', label: 'JavaScript' }, { value: 'ps', label: 'PowerShell' }];
const chosen = createStore<Lang>('curl', 'printflow-api-lang', (v) => LANGS.some((l) => l.value === v));

const SHELL = (s: string) => s.replace(/'/g, "'\\''"); // an apostrophe in the data would end the text early
/** ABAP string literals are at most 255 characters long: the JSON goes into several of them. */
const abapString = (s: string): string => (s.match(/[\s\S]{1,90}/g) ?? ['']).map((x) => `\`${x.replace(/`/g, '``')}\``).join(' &&\n    ');

function code(lang: Lang, url: string, header: [string, string] | null, body: string, xml: boolean): string {
  const compact = JSON.stringify(JSON.parse(body));
  if (lang === 'curl') return [`curl -X POST '${url}'`, `-H 'Content-Type: application/json'`, ...(header ? [`-H '${header[0]}: ${header[1]}'`] : []), `-d '${SHELL(compact)}'`].join(' \\\n  ');
  if (lang === 'js') return `const answer = await fetch(${JSON.stringify(url)}, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json'${header ? `, '${header[0]}': '${header[1]}'` : ''} },
  body: JSON.stringify(${body.replace(/\n/g, '\n  ')})
});
${xml ? 'const xml = await answer.text();' : `const { fileName, contentBase64, error } = await answer.json();
if (error) throw new Error(error.message);
const pdf = Buffer.from(contentBase64, 'base64');`}`;
  if (lang === 'ps') return `$body = @'
${body}
'@
$answer = Invoke-RestMethod -Method Post -Uri '${url}' \`
  -ContentType 'application/json; charset=utf-8'${header ? ` -Headers @{ '${header[0]}' = '${header[1]}' }` : ''} \`
  -Body ([Text.Encoding]::UTF8.GetBytes($body))
${xml ? '$answer.OuterXml | Set-Content -Encoding utf8 "$HOME\\Downloads\\factur-x.xml"' : '[IO.File]::WriteAllBytes("$HOME\\Downloads\\$($answer.fileName)", [Convert]::FromBase64String($answer.contentBase64))'}`;
  return `DATA(lv_json) = ${abapString(compact)}.

cl_http_client=>create_by_url(
  EXPORTING url    = \`${url}\`
  IMPORTING client = DATA(lo_client) ).
lo_client->request->set_method( if_http_request=>co_request_method_post ).
lo_client->request->set_header_field( name = 'Content-Type' value = 'application/json; charset=utf-8' ).
${header ? `lo_client->request->set_header_field( name = '${header[0]}' value = '${header[1]}' ).\n` : ''}lo_client->request->set_cdata( lv_json ).
lo_client->send( ).
lo_client->receive( ).
DATA(lv_answer) = lo_client->response->get_cdata( ).
lo_client->close( ).
${xml ? '" lv_answer is the XML of the e-invoice' : `
DATA: BEGIN OF ls_result,
        file_name      TYPE string,
        content_base64 TYPE string,
      END OF ls_result.
/ui2/cl_json=>deserialize(
  EXPORTING json        = lv_answer
            pretty_name = /ui2/cl_json=>pretty_mode-camel_case
  CHANGING  data        = ls_result ).
" the PDF as xstring
DATA(lv_pdf) = cl_http_utility=>decode_x_base64( ls_result-content_base64 ).`}`;
}

export function ApiPane({ templateName, sampleData, hasPublished, einvoiceEnabled, onPublish }: { templateName: string; sampleData: string; hasPublished: boolean; einvoiceEnabled: boolean; onPublish: () => void }) {
  const open = api.isPublicDemo(), needed = api.isKeyNeeded(), [own, setOwn] = useState(''); // a private installation has one key of its own, or none
  const lang = chosen.use(), key = open ? api.getDemoKey() : own.trim() || null, usage = useUsage(), [want, setWant] = useState<'pdf' | 'xml'>('pdf'), [reveal, setReveal] = useState(false), [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<{ ok: boolean; status: number; ms: number; text: string; file?: { name: string; url: string } } | null>(null);
  const xml = want === 'xml' && einvoiceEnabled, url = `${window.location.origin}/api/v1/templates/${encodeURIComponent(templateName)}/${xml ? 'einvoice.xml' : 'generate'}`;
  const data = parseData(sampleData), body = JSON.stringify({ version: 'latest', ...(xml ? {} : { returnMode: 'base64' }), data }, null, 2);
  const header: [string, string] | null = needed ? [open ? 'x-demo-key' : 'x-api-key', key ?? t('YOUR-KEY')] : null, text = code(lang, url, header, body, xml), shown = key && !reveal ? text.split(key).join(`${key.slice(0, 10)}${'•'.repeat(10)}`) : text;
  const left = usage && !usage.unlimited ? Math.max(0, usage.generations.max - usage.generations.used) : null;
  const send = async () => {
    setBusy(true); setAnswer(null);
    const start = performance.now();
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(header && key ? { [header[0]]: key } : {}) }, body }), ms = Math.round(performance.now() - start), raw = await res.text();
      if (xml && res.ok) setAnswer({ ok: true, status: res.status, ms, text: t('The XML of the e-invoice, {n} characters', { n: raw.length }), file: { name: 'factur-x.xml', url: URL.createObjectURL(new Blob([raw], { type: 'application/xml' })) } });
      else {
        const j = JSON.parse(raw), bytes = j.contentBase64 && Uint8Array.from(atob(j.contentBase64), (c) => c.charCodeAt(0));
        setAnswer({ ok: res.ok, status: res.status, ms, text: res.ok ? `${j.fileName}, ${fileSize(bytes.length)}` : tm(j.error?.message ?? ''), ...(res.ok ? { file: { name: j.fileName, url: URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })) } } : {}) });
      }
    } catch { setAnswer({ ok: false, status: 0, ms: Math.round(performance.now() - start), text: t('No answer from the server.') }); }
    setBusy(false);
    void readUsage();
  };
  return (
    <div className="api-pane">
      <p>{t('Your system sends its data to this address and gets the finished document back. Here is a complete request with your sample data.')}</p>
      {!hasPublished && <div className="notice warning"><Icon name="warn" /><div>{t('Nothing is published yet, so this address still answers with an error.')}<br /><button type="button" className="link" onClick={onPublish}>{t('Publish this version')}</button></div></div>}
      {einvoiceEnabled && <Segmented value={want} label={t('What comes back')} options={[{ value: 'pdf', label: t('PDF with e-invoice') }, { value: 'xml', label: t('Only the XML') }]} onChange={(v) => { setWant(v); setAnswer(null); }} />}
      <h4>{t('Address')}</h4>
      <div className="address"><span className="mono">POST {url}</span><CopyButton text={url} /></div>
      <h4>{t('Complete request')}</h4>
      <Segmented value={lang} label={t('Language')} options={LANGS} onChange={chosen.set} />
      <div className="code-box">
        <div>{key && <button type="button" className="link small" onClick={() => setReveal(!reveal)}>{reveal ? t('Hide my key') : t('Show my key')}</button>}<span className="spacer" /><CopyButton text={text} label={t('Copy')} kind="primary" /></div>
        <pre className="mono">{shown}</pre>
      </div>
      <p className="muted small-note">{lang === 'curl' ? t('In Postman: "Import", paste, done. In the Windows command line use PowerShell instead.') : lang === 'abap' ? t('For the address a certificate must be known in STRUST. In productive code use a destination (SM59) and handle the exceptions of send and receive.') : lang === 'js' ? t('For Node.js 18 or later. Keep the key on your server, never in a web page.') : t('Saves the document in the folder Downloads.')}</p>
      <h4>{t('Try it here')}</h4>
      {needed && !open && <Field label={t('Key')} hint={t('This server asks other systems for its own key: the value of PDF_API_KEY in its settings.')}><input className="mono" type="password" value={own} autoComplete="off" onChange={(e) => setOwn(e.target.value)} /></Field>}
      <div className="try-it"><Button icon="send" busy={busy} disabled={!hasPublished || left === 0 || (needed && !open && !key)} onClick={() => void send()}>{t('Send the request')}</Button>{left !== null && <small>{left ? t('Uses 1 of your {n} remaining PDFs.', { n: left }) : t('All PDFs of your key are used.')}</small>}</div>
      {answer && <div className={`notice ${answer.ok ? 'ok' : 'error'}`}><Icon name={answer.ok ? 'ok' : 'error'} /><div><b>{answer.status ? `HTTP ${answer.status}` : ''} {t('after {n} ms', { n: answer.ms })}</b><br />{answer.text}{answer.file && <><br /><button type="button" className="link" onClick={() => window.open(answer.file!.url, '_blank')}>{t('Open')}</button><button type="button" className="link" onClick={async () => saveFile(answer.file!.name, await (await fetch(answer.file!.url)).blob(), '')}>{t('Save')}</button></>}</div></div>}
      <h4>{t('Good to know')}</h4>
      <dl className="api-facts">
        <div><dt className="mono">version</dt><dd>{t('"latest" is the published version. A number such as 2 stays with that version, whatever you publish later.')}</dd></div>
        <div><dt className="mono">data</dt><dd>{t('Has the same structure as the sample data. What is missing stays empty, unless a field is required.')}</dd></div>
        <div><dt className="mono">locale</dt><dd>{t('Optional, for example "en-US": language of numbers and dates of this document.')}</dd></div>
        <div><dt className="mono">fileName</dt><dd>{t('Optional: a file name for this document only.')}</dd></div>
        {!xml && <div><dt className="mono">contentBase64</dt><dd>{t('The PDF in the answer, encoded as Base64.')}{einvoiceEnabled && ` ${t('The XML is in einvoice.xmlBase64 as well.')}`}</dd></div>}
      </dl>
    </div>
  );
}
