import { useMemo, useState } from 'react';
import type { Dispatch } from 'react';
import { datasource } from '../core/api';
import { t, tm } from '../core/i18n';
import { messageOf, notify } from '../core/notify';
import type { EditorAction } from '../core/state';
import { nodesPreview } from '../utils/data-utils';
import { Button, confirmDialog, Dialog, Field, FileDrop, Icon, IconButton, inputDialog, SearchInput, Segmented } from './ui';

/** The sample data as text, several examples of it, and loading it from elsewhere. */

/** "line 3, column 14" of a JSON error, for every browser. */
function whereInJson(text: string, message: string): string {
  const lc = /line (\d+) column (\d+)/.exec(message), pos = /position (\d+)/.exec(message);
  if (lc) return t('Line {line}, character {column}', { line: lc[1], column: lc[2] });
  if (!pos) return '';
  const before = text.slice(0, Number(pos[1])).split('\n');
  return t('Line {line}, character {column}', { line: before.length, column: before[before.length - 1].length + 1 });
}
export const jsonProblem = (text: string): string | null => { try { JSON.parse(text.trim() || '{}'); return null; } catch (e) { return whereInJson(text, messageOf(e)) || messageOf(e); } };

export function DataDialog({ sampleData, readOnly, dispatch, datasets, active, onDataset, onDatasets, onLoad, onClose }: {
  sampleData: string; readOnly: boolean; dispatch: Dispatch<EditorAction>; datasets: Record<string, string>; active: string; onDataset: (name: string) => void; onDatasets: (next: Record<string, string>, active: string) => void; onLoad: () => void; onClose: () => void;
}) {
  const problem = useMemo(() => jsonProblem(sampleData), [sampleData]), names = Object.keys({ default: '', ...datasets });
  const label = (n: string) => (n === 'default' ? t('Standard') : n);
  const taken = (v: string) => (names.some((n) => label(n).toLowerCase() === v.toLowerCase()) ? t('This name exists already.') : null);
  const add = async () => {
    const name = await inputDialog({ title: t('New example'), text: t('Starts as a copy of the current one. Useful for a long document, another language or a special case.'), label: t('Name'), yes: t('Create'), placeholder: t('e.g. many items'), check: taken });
    if (name) onDatasets({ ...datasets, [active]: sampleData, [name]: sampleData }, name);
  };
  const rename = async (n: string) => {
    const name = await inputDialog({ title: t('Rename the example'), label: t('Name'), yes: t('Rename'), value: n, check: (v) => (v === n ? null : taken(v)) });
    if (name && name !== n) { const { [n]: text, ...rest } = { ...datasets, [active]: sampleData }; onDatasets({ ...rest, [name]: text }, active === n ? name : active); }
  };
  const remove = async (n: string) => {
    if (!(await confirmDialog({ title: t('Delete the example "{name}"?', { name: n }), yes: t('Delete'), danger: true }))) return;
    const { [n]: _gone, ...rest } = { ...datasets, [active]: sampleData };
    onDatasets(rest, active === n ? 'default' : active);
  };
  return (
    <Dialog size="large" title={t('Sample data')} sub={t('What the page and the preview show. The API later sends real data with the same structure.')} onClose={onClose} className="data-dialog" footer={
      <><span className={`left json-state${problem ? ' bad' : ''}`}><Icon name={problem ? 'warn' : 'ok'} size={15} />{problem ? t('Typing error: {where}', { where: problem }) : t('The data is valid')}</span><Button kind="primary" onClick={onClose}>{t('Done')}</Button></>
    }>
      <div className="data-columns">
        <aside>
          <h4>{t('Examples')}</h4>
          {names.map((n) => (
            <div key={n} className={`dataset-row${n === active ? ' on' : ''}`}>
              <button type="button" onClick={() => n !== active && onDataset(n)}>{label(n)}</button>
              {!readOnly && n !== 'default' && <><IconButton icon="pencil" size={13} label={t('Rename')} onClick={() => void rename(n)} /><IconButton icon="trash" size={13} danger label={t('Delete')} onClick={() => void remove(n)} /></>}
            </div>
          ))}
          {!readOnly && <Button icon="plus" size="small" kind="quiet" onClick={() => void add()}>{t('New example')}</Button>}
          <p className="muted small-note">{t('Keep several examples, for instance a short and a long document, and look at each of them in the preview.')}</p>
        </aside>
        <div className="json-box">
          {!readOnly && (
            <div className="json-tools">
              <Button icon="download" size="small" onClick={onLoad}>{t('Load other data')}</Button>
              <Button icon="magic" size="small" disabled={!!problem} tip={t('Adds an example value for every field that the page shows and the data does not have')} onClick={() => dispatch({ type: 'sync-data' })}>{t('Add missing fields')}</Button>
              <span className="spacer" />
              <Button size="small" kind="quiet" disabled={!!problem} onClick={() => dispatch({ type: 'set-sample', sampleData: JSON.stringify(JSON.parse(sampleData || '{}'), null, 2) })}>{t('Tidy up')}</Button>
            </div>
          )}
          <textarea
            className={`mono${problem ? ' bad' : ''}`} aria-label={t('Sample data as JSON')} spellCheck={false} value={sampleData} readOnly={readOnly}
            onChange={(e) => dispatch({ type: 'set-sample', sampleData: e.target.value })}
            onKeyDown={(e) => {
              if (e.key !== 'Tab' || e.shiftKey || readOnly) return;
              e.preventDefault(); e.stopPropagation(); // Tab indents instead of leaving the field
              const n = e.currentTarget, a = n.selectionStart, b = n.selectionEnd;
              dispatch({ type: 'set-sample', sampleData: `${sampleData.slice(0, a)}  ${sampleData.slice(b)}` });
              requestAnimationFrame(() => n.setSelectionRange(a + 2, a + 2));
            }}
          />
        </div>
      </div>
    </Dialog>
  );
}

/* ── loading ────────────────────────────────────────────────────────────── */

/** Removes what OData adds to the payload: envelopes, types, links. */
function clean(raw: unknown): unknown {
  const strip = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(strip);
    if (!v || typeof v !== 'object') return v;
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.results) && Object.keys(o).length <= 2) return strip(o.results); // OData 2 lists
    return Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('@') && !k.includes('@odata.') && k !== '__metadata' && k !== '__deferred').map(([k, x]) => [k, strip(x)]));
  };
  let data = raw;
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const o = data as Record<string, unknown>;
    if (o.d && typeof o.d === 'object') data = Array.isArray((o.d as { results?: unknown }).results) ? (o.d as { results: unknown[] }).results : o.d;
    else if (Array.isArray(o.value) && Object.keys(o).every((k) => k === 'value' || k.startsWith('@'))) data = o.value;
  }
  return strip(data);
}
/** A document shows one thing: of a list of documents the first one is the example. */
const toSample = (raw: unknown): Record<string, unknown> | null => { const c = clean(raw), one = Array.isArray(c) ? (c.length && typeof c[0] === 'object' ? c[0] : { items: c }) : c; return one && typeof one === 'object' ? one as Record<string, unknown> : null; };

interface Entity { name: string; fields: number; fieldNames?: string[]; collections: { name: string; target: string; fields: number; fieldNames: string[] }[] }
type Source = 'file' | 'web' | 'odata';

export function LoadDataDialog({ hasData, onApply, onClose }: { hasData: boolean; onApply: (data: Record<string, unknown>, mode: 'replace' | 'merge') => void; onClose: () => void }) {
  const [source, setSource] = useState<Source>('file'), [text, setText] = useState(''), [url, setUrl] = useState(''), [user, setUser] = useState(''), [password, setPassword] = useState('');
  const [entities, setEntities] = useState<Entity[] | null>(null), [q, setQ] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [found, setFound] = useState<Record<string, unknown> | null>(null), [mode, setMode] = useState<'replace' | 'merge'>('replace');
  // the beginning may be left out, as in a browser
  const login = { url: /^[a-z][\w+.-]*:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`, username: user || undefined, password: password || undefined };
  const take = (raw: unknown) => { const data = toSample(raw); if (!data || !Object.keys(data).length) return setError(t('There is no data in it.')); setError(null); setFound(data); };
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError(messageOf(e)); } setBusy(false); };
  const read = (s: string) => { setText(s); setFound(null); if (!s.trim()) return setError(null); const p = jsonProblem(s); if (p) setError(/^\s*</.test(s) ? t('This is XML. Please convert it to JSON first.') : t('Typing error: {where}', { where: p })); else take(JSON.parse(s)); };
  const list = (entities ?? []).filter((e) => e.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Dialog size="medium" title={t('Load data')} sub={t('One example of what your system will send, as JSON')} onClose={onClose} className="load-dialog" footer={<><Button onClick={onClose}>{t('Cancel')}</Button><Button kind="primary" disabled={!found} onClick={() => found && onApply(found, mode)}>{t('Use this data')}</Button></>}>
      <Segmented value={source} onChange={(s) => { setSource(s); setFound(null); setError(null); }} options={[{ value: 'file', label: t('File or text'), icon: 'json' }, { value: 'web', label: t('Web address (API)'), icon: 'external' }, { value: 'odata', label: t('SAP OData / CDS'), icon: 'database' }]} />
      {source === 'file' ? (
        <>
          <FileDrop accept=".json,application/json,.txt" onFiles={async ([f]) => read(await f.text())}>{t('Drop a JSON file here or click to choose it')}</FileDrop>
          <label className="stacked-field"><span>{t('or paste the text')}</span><textarea className="mono" rows={9} spellCheck={false} value={text} placeholder={'{\n  "invoice": { "number": "4711", "date": "2027-01-14" },\n  "items": [ { "description": "…", "quantity": 2 } ]\n}'} onChange={(e) => read(e.target.value)} /></label>
        </>
      ) : (
        <form className="load-form" onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            if (source === 'odata') { setFound(null); setEntities((await datasource<{ entities: Entity[] }>({ mode: 'entities', ...login })).entities ?? []); } else take((await datasource<{ sample: unknown }>({ mode: 'fetch', ...login })).sample);
          });
        }}>
          <Field label={t('Address')}><input className="mono" autoFocus value={url} placeholder={source === 'odata' ? 'https://…/sap/opu/odata/sap/API_SALES_ORDER_SRV' : 'https://api.example.com/orders/4711'} onChange={(e) => { setUrl(e.target.value); setEntities(null); setFound(null); }} /></Field>
          <Field label={t('Login')} hint={t('Only used for this request. It is not stored.')}><input placeholder={t('User (if needed)')} value={user} autoComplete="off" onChange={(e) => setUser(e.target.value)} /><input type="password" placeholder={t('Password')} aria-label={t('Password')} value={password} autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} /></Field>
          <Button type="submit" busy={busy} disabled={!url.trim()} icon={source === 'odata' ? 'search' : 'download'}>{source === 'odata' ? t('Read the service') : t('Fetch the data')}</Button>
        </form>
      )}
      {source === 'odata' && entities && (
        <div className="entities">
          <h4>{t('Which of them does the document show?')}</h4>
          {entities.length > 8 && <SearchInput value={q} onChange={setQ} placeholder={t('Search')} />}
          <div>{list.map((e) => <button key={e.name} type="button" disabled={busy} onClick={() => void run(async () => { setFound(null); take((await datasource<{ sample: unknown }>({ mode: 'sample', entity: e.name, ...login })).sample); })}><b>{e.name}</b><small>{t('{n} fields', { n: e.fields })}{e.collections.length > 0 && `, ${t('with')} ${e.collections.map((c) => c.name).join(', ')}`}</small></button>)}{!list.length && <p className="muted">{t('Nothing found.')}</p>}</div>
        </div>
      )}
      {error && <div className="notice error"><Icon name="error" /><div>{tm(error)}</div></div>}
      {found && (
        <div className="found">
          <div className="notice ok"><Icon name="ok" /><div>{t('Found: {fields}', { fields: nodesPreview(found) })}</div></div>
          {hasData && <Field label={t('Existing data')} plain><Segmented value={mode} onChange={setMode} options={[{ value: 'replace', label: t('Replace it') }, { value: 'merge', label: t('Keep it and add this') }]} /></Field>}
        </div>
      )}
    </Dialog>
  );
}
export const loadedMessage = (): void => notify('success', t('Data loaded'), t('The fields are on the left. Drag them onto the page.'));
