import { t } from '../core/i18n';
import { childrenOf, DEFAULT_SOURCE, splitBinding, type Layout, type LayoutElement, type LayoutWindow, type TableColumn } from '../core/types';
import { DOC, isMap, neededFields } from '../core/values';

/** Utilities that keep the sample data JSON in sync with layout bindings. */

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function getPath(data: unknown, path: string): unknown {
  let cur: unknown = data;
  for (const part of path.replace(/\[\]/g, '').split('.')) {
    if (!isObj(cur)) return undefined;
    cur = cur[part];
  }
  return cur;
}

/** Sets a value at a dotted path, creating intermediate objects. No-op on conflicts. */
export function setPath(data: Obj, path: string, value: unknown): void {
  const parts = path.replace(/\[\]/g, '').split('.');
  let cur: Obj = data;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (cur[k] === undefined) cur[k] = {};
    if (!isObj(cur[k])) return; // an existing scalar blocks the path — leave user data alone
    cur = cur[k] as Obj;
  }
  if (cur[parts[parts.length - 1]] === undefined) cur[parts[parts.length - 1]] = value;
}

/** Like setPath but OVERWRITES an existing value — used to repair a wrong-shaped entry. */
export function forceSetPath(data: Obj, path: string, value: unknown): void {
  const parts = path.replace(/\[\]/g, '').split('.');
  let cur: Obj = data;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (!isObj(cur[k])) cur[k] = {};
    cur = cur[k] as Obj;
  }
  cur[parts[parts.length - 1]] = value;
}

/** Deletes a path and prunes now-empty parent objects. */
export function deletePath(data: Obj, path: string): void {
  const parts = path.replace(/\[\]/g, '').split('.');
  const stack: { obj: Obj; key: string }[] = [];
  let cur: Obj = data;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!isObj(cur[parts[i]])) return;
    stack.push({ obj: cur, key: parts[i] });
    cur = cur[parts[i]] as Obj;
  }
  delete cur[parts[parts.length - 1]];
  for (let i = stack.length - 1; i >= 0; i--) {
    const { obj, key } = stack[i];
    if (isObj(obj[key]) && Object.keys(obj[key] as Obj).length === 0) delete obj[key];
    else break;
  }
}

/** An example for a new field, fitting to how it is shown. */
export function sampleValue(format?: string, text = t('Sample text')): unknown {
  const f = format ?? '';
  if (/^(date|time|iso|year|month|weekday)/.test(f)) return new Date().toISOString().slice(0, 10);
  if (/^percent/.test(f)) return 0.15;
  if (/^(currency|accounting)/.test(f)) return 100;
  if (/^(number|decimal|integer|scientific)/.test(f)) return 1;
  return /^(yes|bool)/.test(f) ? true : text;
}
const MADE_UP = ['…', 'Sample text', 'Beispieltext'];
/** Entries the designer made up itself (text1, table2, "Sample text"). Only these may disappear together with their element; the user's own data is never removed. */
export const isMadeUp = (path: string, value: unknown): boolean => /^(text|image|qr|barcode|field|date|note|mark|table|col)\d+$/.test(path.split('.').pop() ?? '') || MADE_UP.includes(value as string);

/** Where a field lies in the sample data. `several`: data of several sources; a source of its own is an object of the data otherwise, as on the server. */
export function dataPath(binding: string, several: boolean): string {
  const { source, path } = splitBinding(binding);
  return several || source !== DEFAULT_SOURCE ? `${source}.${path}` : path;
}

/** A field that is shown; `rows`: a list within the row. */
interface Shown { path: string; format?: string; rows?: Shown[] }
const isField = (b: string | undefined): b is string => !!b && !b.startsWith('=');
const columnFields = (cols: { binding?: string; format?: string; subtable?: { columns?: TableColumn[] } }[] | undefined): Shown[] => (cols ?? []).filter((c) => isField(c.binding)).map((c) => ({ path: c.binding!, format: c.format, ...(c.subtable?.columns?.length ? { rows: columnFields(c.subtable.columns) } : {}) }));
/** What a section shows. `texts`: with the fields inside texts, otherwise only the ones elements are bound to. */
const shownFields = (w: LayoutWindow, texts: boolean): Shown[] => (w.type === 'TABLE' ? columnFields(w.columns) : childrenOf(w).flatMap((e): Shown[] => (texts ? neededFields(e) : isField(e.binding) ? [{ path: e.binding, format: e.format }] : [])));
/** Do both show the same fields? */
export const sameFields = (a: LayoutWindow, b: LayoutWindow): boolean => a.binding === b.binding && JSON.stringify(shownFields(a, false)) === JSON.stringify(shownFields(b, false));

function fillRow(row: Obj, fields: Shown[]): Obj {
  for (const f of fields) {
    const now = getPath(row, f.path);
    if (f.rows && Array.isArray(now)) { for (const r of now) if (isObj(r)) fillRow(r, f.rows); }
    else if (now === undefined) setPath(row, f.path, f.rows ? [fillRow({}, f.rows), fillRow({}, f.rows)] : sampleValue(f.format, '…'));
  }
  return row;
}
/**
 * Adds an example value for every field that these sections show and the data does not have. What is there stays as it is.
 * `all`: also the fields inside texts, and a first row for an empty list; only when somebody asks for it, because a field
 * that was misspelled in a text should be noticed.
 */
export function addMissing(data: Obj, windows: LayoutWindow[], all = false): void {
  const several = isMap(data);
  for (const w of windows) {
    const list = w.type === 'TABLE' || w.type === 'SUBFORM', shown = shownFields(w, all), fields = shown.filter((f) => !f.path.startsWith(DOC));
    for (const f of list ? shown.filter((x) => x.path.startsWith(DOC)) : fields) setPath(data, dataPath(list ? f.path.slice(DOC.length) : f.path, several), sampleValue(f.format));
    if (!list) continue;
    if (!isField(w.binding)) continue;
    const at = dataPath(w.binding, several), rows = getPath(data, at);
    if (rows === undefined) setPath(data, at, [fillRow({}, fields), fillRow({}, fields)]);
    else if (Array.isArray(rows)) { if (all && !rows.length) rows.push({}); for (const r of rows) if (isObj(r)) fillRow(r, fields); }
  }
}

/** Sample data for a layout that comes without any: a value for every field it shows. */
export const exampleData = (layout: Layout): Obj => { const data: Obj = {}; addMissing(data, layout.windows, true); return data; };

const usedFields = (layout: Layout): Set<string> => new Set(layout.windows.flatMap((w) => [w.binding, ...(w.type === 'SUBFORM' || w.type === 'TABLE' ? [] : childrenOf(w).map((e) => e.binding))]).filter((b): b is string => !!b));
/** Auto-assigned binding names: text1, text2, image1, qr1 … unique across the layout. */
export function nextBinding(layout: Layout, el: Pick<LayoutElement, 'type'>): string {
  const prefix = ({ TEXT: 'text', IMAGE: 'image', QR_CODE: 'qr', BARCODE: 'barcode', LINE: 'line', PAGE_NUMBER: 'page', RECTANGLE: 'rect', CURRENT_DATE: 'date', CALLOUT: 'note', WATERMARK: 'mark' } as Partial<Record<LayoutElement['type'], string>>)[el.type] ?? 'field';
  const used = usedFields(layout);
  let i = 1;
  while (used.has(`${prefix}${i}`)) i += 1;
  return `${prefix}${i}`;
}

export function nextTableBinding(layout: Layout): string {
  const used = usedFields(layout);
  let i = 1;
  while (used.has(`table${i}`)) i += 1;
  return `table${i}`;
}

/** The first levels of an object in one line: "invoice (number, date, …), items (12 entries)". */
export function nodesPreview(data: Record<string, unknown>): string {
  const keys = Object.keys(data), part = (k: string) => {
    const v = data[k];
    return Array.isArray(v) ? `${k} [${v.length}]` : isObj(v) ? `${k} (${Object.keys(v).slice(0, 3).join(', ')}${Object.keys(v).length > 3 ? ', …' : ''})` : k;
  };
  return keys.slice(0, 8).map(part).join(', ') + (keys.length > 8 ? ', …' : '');
}
