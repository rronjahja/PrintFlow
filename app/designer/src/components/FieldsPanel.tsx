import { useDraggable } from '@dnd-kit/core';
import { useMemo, useState } from 'react';
import type { Dispatch } from 'react';
import { renamePaths } from '../core/expr';
import { t } from '../core/i18n';
import { notify } from '../core/notify';
import type { EditorAction } from '../core/state';
import type { Layout } from '../core/types';
import { childrenOf } from '../core/types';
import { DOC, elementFields } from '../core/values';
import { labelFor, parseData, previewOf, splitRowPath, tokenFor } from '../utils/fields';
import { textCursor } from './Canvas';
import { Button, Icon, IconButton, SearchInput } from './ui';

/** The data as a tree. Fields are clicked or dragged onto the page; values can be changed in place. */

type Kind = 'value' | 'array' | 'object';
interface Node { path: string; key: string; kind: Kind; value: unknown; depth: number }
const kindOf = (v: unknown): Kind => (Array.isArray(v) ? 'array' : v !== null && typeof v === 'object' ? 'object' : 'value');

function nodesOf(value: unknown, path: string, depth: number): Node[] {
  // the fields of a list are those of its first entry: "items[].name"
  const from = Array.isArray(value) ? value[0] : value, prefix = Array.isArray(value) ? `${path}[].` : path ? `${path}.` : '';
  return from && typeof from === 'object' && !Array.isArray(from) ? Object.entries(from).map(([key, v]) => ({ path: prefix + key, key, kind: kindOf(v), value: v, depth })) : [];
}

/** The fields in the conditions of something, and in the formula it shows. */
function inConditions(x: { binding?: string; visibleIf?: string; rules?: { when?: string }[] }): string[] {
  const out: string[] = [], collect = (s: string | undefined) => { if (s) renamePaths(s, (p) => { out.push(p); return p; }); };
  collect(x.visibleIf); x.rules?.forEach((r) => collect(r.when));
  if (x.binding?.startsWith('=')) collect(x.binding.slice(1));
  return out;
}
/** Every path the layout uses somewhere, written like in the tree. */
export function usedPaths(layout: Layout): Set<string> {
  const used = new Set<string>(), at = (row: string, path: string) => (row && path?.startsWith(DOC) ? path.slice(DOC.length) : row + path);
  for (const w of layout.windows) {
    if ((w.type === 'TABLE' || w.type === 'SUBFORM') && w.binding) used.add(w.binding);
    for (const f of inConditions(w)) used.add(f);
    const row = (w.type === 'TABLE' || w.type === 'SUBFORM') && w.binding ? `${w.binding}[].` : '';
    for (const c of w.type === 'TABLE' ? w.columns ?? [] : []) { used.add(at(row, c.binding)); for (const f of inConditions(c)) used.add(at(row, f)); for (const s of c.subtable?.columns ?? []) used.add(`${row}${c.binding}[].${s.binding}`); }
    for (const f of inConditions({ rules: w.rowRules })) used.add(at(row, f));
    if (w.type !== 'TABLE') for (const e of childrenOf(w)) {
      for (const f of [...elementFields(e).map((x) => x.path), ...inConditions(e)]) used.add(at(row, f));
    }
  }
  return used;
}

/** Keeps the type of the old value: "01067" in a text field stays a text. */
function typed(old: unknown, raw: string): unknown {
  if (typeof old === 'number') { const n = Number(raw.trim().replace(',', '.')); return raw.trim() !== '' && Number.isFinite(n) ? n : raw; }
  if (typeof old === 'boolean') return /^(true|ja|yes|1)$/i.test(raw.trim());
  return raw;
}
function setValue(data: unknown, path: string, raw: string): unknown {
  const copy = JSON.parse(JSON.stringify(data)), parts = path.replace(/\[\]/g, '.0').split('.');
  let cur = copy;
  for (const p of parts.slice(0, -1)) { cur = cur?.[p]; if (cur === undefined || cur === null) return data; }
  cur[parts[parts.length - 1]] = typed(cur[parts[parts.length - 1]], raw);
  return copy;
}

function Row({ n, open, used, readOnly, onToggle, onInsert, onLocate, onChange }: { n: Node; open: boolean; used: boolean; readOnly: boolean; onToggle: () => void; onInsert: () => void; onLocate: () => void; onChange: (raw: string) => void }) {
  const fixed = readOnly || n.kind === 'object', [edit, setEdit] = useState<string | null>(null), { setNodeRef, listeners, isDragging } = useDraggable({ id: `field:${n.kind}:${n.path}`, disabled: fixed || edit !== null });
  const branch = n.kind !== 'value', count = n.kind === 'array' ? (n.value as unknown[]).length : 0;
  return (
    <div ref={setNodeRef} {...listeners} className={`field-row ${n.kind}${fixed ? ' fixed' : ''}${used ? ' used' : ''}${isDragging ? ' dragging' : ''}`} style={{ paddingLeft: 6 + n.depth * 13 }}>
      {branch ? <button type="button" className="twist" aria-label={open ? t('Close') : t('Open')} onClick={onToggle}><Icon name={open ? 'down' : 'right'} size={13} /></button> : <i className="twist" />}
      <button
        type="button" className="name" onMouseDown={(e) => { if (textCursor.insert) e.preventDefault(); }}
        data-tip={n.kind === 'object' ? undefined : readOnly ? n.path : n.kind === 'array' ? t('Click or drag: adds a table for this list') : t('Click or drag: adds this field to the page')}
        onClick={() => (fixed && branch ? onToggle() : readOnly ? onLocate() : onInsert())}
      >{n.kind === 'array' && <Icon name="table" size={13} />}{n.key}</button>
      {n.kind === 'value' ? (edit !== null ? (
        <input className="value-edit" autoFocus value={edit} aria-label={t('Value of {name}', { name: n.key })} onFocus={(e) => e.target.select()} onChange={(e) => setEdit(e.target.value)} onBlur={() => { if (edit !== String(n.value ?? '')) onChange(edit); setEdit(null); }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { e.stopPropagation(); setEdit(null); } }} />
      ) : <button type="button" className="value" disabled={readOnly} data-tip={readOnly ? undefined : t('Click to change the example value')} onClick={() => setEdit(String(n.value ?? ''))}>{typeof n.value === 'string' && n.value.startsWith('data:') ? t('Picture') : previewOf(n.value) || <em>{t('empty')}</em>}</button>) : n.kind === 'array' ? <span className="value">{t(count === 1 ? '{n} entry' : '{n} entries', { n: count })}</span> : <span />}
      {used && <button type="button" className="locate" aria-label={t('Show where it is used')} data-tip={t('Used. Click to show where.')} onClick={onLocate}><Icon name="locate" size={13} /></button>}
    </div>
  );
}

export function FieldsPanel({ layout, sampleData, readOnly, dispatch, onInsert, onLocate, onEditData, onLoadData, datasets, activeDataset, onDataset, writing }: {
  layout: Layout; sampleData: string; readOnly: boolean; dispatch: Dispatch<EditorAction>; onInsert: (id: string) => void; onLocate: (path: string) => void; onEditData: () => void; onLoadData: () => void; datasets: string[]; activeDataset: string; onDataset: (name: string) => void; /** a text is being written on the page */ writing: boolean;
}) {
  const [closed, setClosed] = useState<Set<string>>(new Set()), [q, setQ] = useState(''), used = useMemo(() => usedPaths(layout), [layout]);
  const broken = useMemo(() => { try { JSON.parse(sampleData || '{}'); return false; } catch { return true; } }, [sampleData]);
  const data = parseData(sampleData), s = q.trim().toLowerCase();
  const rows: Node[] = [];
  const has = (n: Node): boolean => n.path.toLowerCase().includes(s) || labelFor(n.path).toLowerCase().includes(s) || (n.kind === 'value' ? previewOf(n.value).toLowerCase().includes(s) : nodesOf(n.value, n.path, 0).some(has));
  const walk = (nodes: Node[]) => { for (const n of nodes) { if (s && !has(n)) continue; rows.push(n); if (n.kind !== 'value' && (s || !closed.has(n.path)) && rows.length < 800) walk(nodesOf(n.value, n.path, n.depth + 1)); } };
  walk(nodesOf(data, '', 0));
  const toggle = (p: string) => setClosed((c) => { const x = new Set(c); if (!x.delete(p)) x.add(p); return x; });
  const insert = (n: Node) => {
    if (!textCursor.insert || n.kind !== 'value') return onInsert(`field:${n.kind}:${n.path}`);
    const { rows: list, field } = splitRowPath(n.path);
    if (list && list !== textCursor.list) return notify('info', t('"{field}" belongs to the list "{list}"', { field, list }), t('Drop it onto a table that shows "{list}", or drag the whole list onto the page.', { list }));
    textCursor.insert(tokenFor(!list && textCursor.list ? DOC + field : field, n.value));
  };
  const empty = !nodesOf(data, '', 0).length;
  return (
    <div className="fields-panel">
      <div className="panel-search">
        {!empty && <SearchInput value={q} onChange={setQ} placeholder={t('Search the fields')} />}
        {!readOnly && !empty && <IconButton icon="download" label={t('Load other data')} onClick={onLoadData} />}
        {!empty && <IconButton icon="json" label={readOnly ? t('Show the data') : t('Edit the data')} onClick={onEditData} />}
      </div>
      {datasets.length > 1 && <div className="dataset"><span>{t('Example')}</span><select value={activeDataset} onChange={(e) => onDataset(e.target.value)}>{datasets.map((d) => <option key={d} value={d}>{d === 'default' ? t('Standard') : d}</option>)}</select></div>}
      {broken && <div className="notice warning"><Icon name="warn" /><div>{t('The data has a typing error and is not used at the moment.')} <button type="button" className="link" onClick={onEditData}>{t('Correct it')}</button></div></div>}
      <div className="panel-scroll">
        {empty ? (
          <div className="panel-note">
            <Icon name="database" size={22} />
            <h3>{t('No data yet')}</h3>
            <p>{t('Load an example of the data your system sends. Its fields then appear here and can be dragged onto the page.')}</p>
            {!readOnly && <><Button kind="primary" onClick={onLoadData}>{t('Load data')}</Button><Button kind="quiet" onClick={onEditData}>{t('Type it in')}</Button></>}
          </div>
        ) : (
          <>
            {!readOnly && <p className={`panel-tip${writing ? ' writing' : ''}`}>{writing ? t('Click a field to insert it into the text you are writing.') : t('Click or drag a field to show it on the page. Click a value to change the example.')}</p>}
            {rows.map((n) => <Row key={n.path} n={n} open={!!s || !closed.has(n.path)} used={used.has(n.path)} readOnly={readOnly} onToggle={() => toggle(n.path)} onInsert={() => insert(n)} onLocate={() => onLocate(n.path)} onChange={(raw) => dispatch({ type: 'set-sample', sampleData: JSON.stringify(setValue(data, n.path, raw), null, 2) })} />)}
            {!rows.length && <p className="panel-tip">{t('No field is called like that.')}</p>}
          </>
        )}
      </div>
    </div>
  );
}
