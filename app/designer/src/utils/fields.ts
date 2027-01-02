import { t } from '../core/i18n';
import type { LayoutElement, LayoutWindow, TableColumn } from '../core/types';
import { DOC, formatValue, isMap, mainSource } from '../core/values';
import { textWidth } from './geometry';

/** Turning fields of the data tree into elements, columns and tables. */

/** Tree paths mark array rows with "[]": "items[].name" is the field "name" in the rows of "items". */
export const splitRowPath = (path: string): { rows: string | null; field: string } => {
  const i = path.indexOf('[].');
  return i < 0 ? { rows: null, field: path } : { rows: path.slice(0, i), field: path.slice(i + 3) };
};

const ABBREVIATIONS = /\b(id|sku|vat|iban|bic|ean|gtin|uom|url|po|hs|qr|eori|duns)\b/gi;

/** "unitPrice", "unit_price", "customer.unitPrice" -> "Unit price" or "Einzelpreis"; "vatId" -> "VAT ID" */
export function labelFor(path: string): string {
  const leaf = path.split('.').pop() ?? path;
  if (!leaf) return '';
  const key = `field:${leaf.toLowerCase().replace(/[^a-z\d]/g, '')}`, own = t(key);
  if (own !== key) return own;
  const words = leaf.replace(/[_-]+/g, ' ').replace(/([a-z\d])([A-Z])/g, '$1 $2').trim().toLowerCase();
  return (words.charAt(0).toUpperCase() + words.slice(1)).replace(ABBREVIATIONS, (w) => w.toUpperCase());
}

const MONEY = /price|amount|total|cost|fee|net|gross|balance|paid|discount|revenue|sum|preis|betrag|kosten|netto|brutto|saldo|umsatz|rabatt/i;
const MEASURE = /percent|prozent|pct|rate|weight|gewicht|quantity|qty|menge|count|anzahl|items|days|hours|pieces|volume/i;
/** Numbers that are names, not amounts: nobody writes the year 2.027. */
const CODE = /(number|nummer|nr|no|id|code|zip|plz|postcode|year|jahr|sku|phone|pos|position)$/i;
const PICTURE = /^(data:image\/|https?:\/\/\S+\.(png|jpe?g)(\?|$))/i;
export const isPicture = (v: unknown): boolean => typeof v === 'string' && PICTURE.test(v);

/** Display format that suits a field. `values` are examples of what it contains, one for each row. */
export function formatFor(path: string, ...values: unknown[]): { format?: string; decimals?: number; alignment?: 'right' } {
  const name = path.split('.').pop() ?? path, money = MONEY.test(name) && !MEASURE.test(name), seen = values.filter((v) => v !== null && v !== undefined && v !== ''), value = seen[0];
  if (typeof value === 'boolean') return { format: 'yes_no' };
  // SAP sends amounts as texts: "1038.00"
  const numbers = seen.filter((v) => typeof v === 'number' || (money && typeof v === 'string' && /^-?\d+\.\d{2,4}$/.test(v.trim())));
  if (numbers.length && numbers.length === seen.length) {
    const places = Math.min(4, Math.max(...numbers.map((v) => (String(v).trim().split('.')[1] ?? '').length)));
    if (!places && CODE.test(name)) return {};
    if (money && places < 3) return { ...(currencyOf(lastData) ? { format: 'currency' } : { format: 'number', decimals: 2 }), alignment: 'right' };
    return { format: 'number', decimals: places === 1 && !MEASURE.test(name) ? 2 : places, alignment: 'right' };
  }
  if (typeof value === 'string' && (/^\d{4}-\d{2}-\d{2}(T|$)/.test(value) || /^\/Date\(/.test(value))) return { format: 'date' };
  return {};
}
/** A field inside a text with the format that suits it: {{invoice.date | date}} */
export function tokenFor(path: string, ...values: unknown[]): string {
  const { format, decimals } = formatFor(path, ...values), plain = format === 'number' && !decimals && values.every((v) => Math.abs(Number(v)) < 1000);
  return `{{${path}${format && !plain ? ` | ${format}${decimals === undefined ? '' : `:${decimals}`}` : ''}}}`;
}
/** The currency the data names. Without one amounts are printed without a symbol, so that no euro sign stands behind dollars. */
function currencyOf(data: unknown): string | undefined {
  const own = (d: unknown) => (isRow(d) ? (isRow(d.invoice) ? d.invoice.currency : undefined) ?? d.currency : undefined), c = own(data) ?? (isRow(data) ? own(data.default) : undefined);
  return typeof c === 'string' && /^[A-Z]{3}$/.test(c) ? c : undefined;
}

const isRow = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Shares a width out: narrow columns get what their content needs, the wide ones share the rest; together they fill it exactly. */
function shareWidth(wants: number[], width: number): number[] {
  const sum = (l: number[]) => l.reduce((a, b) => a + b, 0), total = sum(wants), widest = wants.indexOf(Math.max(...wants));
  let out = wants;
  if (total <= width) { const k = Math.min(1.35, width / (total || 1)); out = wants.map((w) => Math.floor(w * k)); } else {
    // the widest ones are cut down to the same size until everything fits
    let low = 0, high = Math.max(...wants);
    for (let i = 0; i < 30; i++) { const cap = (low + high) / 2; if (sum(wants.map((w) => Math.min(w, cap))) > width) high = cap; else low = cap; }
    out = wants.map((w) => Math.floor(Math.min(w, low)));
  }
  if (widest >= 0) out[widest] = Math.round((out[widest] + width - sum(out)) * 100) / 100;
  return out;
}

/** One column per field of the rows, as wide as the sample rows suggest; an array inside a row becomes a nested table. */
export function columnsFor(rows: unknown, width: number, nested = true): TableColumn[] {
  const list = (Array.isArray(rows) ? rows : []).filter(isRow).slice(0, 20);
  const row: Record<string, unknown> = Object.assign({}, ...list.slice().reverse());
  const keys = [...new Set(list.flatMap((r) => Object.keys(r)))].filter((k) => !isRow(row[k]) && (nested || !Array.isArray(row[k]))).slice(0, 10);
  const wants = keys.map((k) => {
    if (Array.isArray(row[k])) return 200;
    const format = formatFor(k, ...list.map((r) => r[k])), shown = (v: unknown) => (v === undefined || v === null ? '' : formatValue(v, format, { locale: 'de-DE', currency: currencyOf(lastData) ?? 'EUR' }));
    const widest = Math.max(textWidth(labelFor(k), { bold: true }, 9.5), ...list.map((r) => textWidth(shown(r[k]), {}, 9.5)));
    return Math.min(200, Math.max(36, widest + 14)); // 14: cell padding, long texts wrap
  });
  const widths = shareWidth(wants, width);
  return keys.map((k, i) => {
    const v = row[k];
    if (Array.isArray(v)) return { label: labelFor(k), binding: k, width: widths[i], subtable: { repeatHeader: true, rowHeight: 14, columns: columnsFor(v, widths[i], false) } };
    const { alignment, ...format } = formatFor(k, ...list.map((r) => r[k]));
    return { label: labelFor(k), binding: k, width: widths[i], ...format, ...(alignment ? { align: alignment } : {}) };
  });
}

/** The design of one entry of a repeating list: picture, title, text, and on the right the amount and another value. */
export function entryFor(rows: Record<string, unknown>[], width: number): LayoutElement[] {
  const mm = (v: number) => Math.round(v * 7200 / 25.4) / 100, row = rows[0] ?? {}, keys = Object.keys(row).filter((k) => !isRow(row[k]) && !Array.isArray(row[k])), out: LayoutElement[] = [];
  const format = new Map(keys.map((k) => [k, formatFor(k, ...rows.slice(0, 20).map((r) => r[k]))])), picture = keys.find((k) => isPicture(row[k]));
  const best = (list: string[], ...order: RegExp[]) => list.slice().sort((a, b) => [a, b].map((k) => order.findIndex((o) => o.test(k))).map((n) => (n < 0 ? 99 : n)).reduce((x, y) => x - y));
  const values = keys.filter((k) => k !== picture && (typeof row[k] === 'number' || !!format.get(k)!.format)), words = keys.filter((k) => k !== picture && !values.includes(k));
  const right = best(values.filter((k) => !CODE.test(k)), /^(total|amount|gesamt|betrag|sum|summe)$/i, /amount|total|betrag/i, /price|preis/i, /quantity|qty|menge/i).slice(0, 2), left = best(words, /^(name|title|description|product|bezeichnung|titel|beschreibung|text)$/i, /name|title|text|description/i).slice(0, 2);
  const from = picture ? mm(18) : 0, side = right.length ? mm(40) : 0;
  if (picture) out.push({ id: 'image1', type: 'IMAGE', x: 0, y: mm(2), width: mm(14), height: mm(14), binding: picture, fit: 'contain' });
  left.forEach((k, i) => out.push({ id: `text${i + 1}`, type: 'TEXT', x: from, y: mm(i ? 8 : 2), width: Math.round((width - from - side - (side ? mm(4) : 0)) * 100) / 100, binding: k, ...(i ? { fontSize: 9.5 } : { fontSize: 11, bold: true }) }));
  right.forEach((k, i) => out.push({ id: `text${left.length + i + 1}`, type: 'TEXT', x: Math.round((width - side) * 100) / 100, y: mm(i ? 8 : 2), width: side, binding: k, ...format.get(k)!, alignment: 'right', ...(i ? { fontSize: 9.5 } : { fontSize: 11 }) }));
  return out;
}
/** The list a new table shows: one that no other table shows yet, otherwise the first one. */
export function listForTable(sampleData: string, used: Set<string | undefined>): { path: string; rows: Record<string, unknown>[] } | null {
  const lists = listFields(sampleData, undefined, 'list').filter((l) => Array.isArray(l.value) && isRow(l.value[0])), f = lists.find((l) => !used.has(l.path)) ?? lists[0];
  return f ? { path: f.path, rows: f.value as Record<string, unknown>[] } : null;
}

/** A field of the data with an example of what it contains. */
export interface FieldInfo { path: string; preview: string; value: unknown; kind: 'value' | 'list'; /** a field of the document, offered within a list */ doc?: boolean }

export const previewOf = (v: unknown): string => (v === null || v === undefined ? '' : Array.isArray(v) ? '' : typeof v === 'string' && v.startsWith('data:') ? '' : String(v).replace(/\s+/g, ' ').slice(0, 60));

let lastText = '', lastData: unknown = {};
/** The sample data as an object; the same text is read only once. */
export function parseData(sampleData: string): unknown {
  if (sampleData !== lastText) { try { lastData = JSON.parse(sampleData || '{}'); lastText = sampleData; } catch { return lastData; } }
  return lastData;
}

/** The fields that can be shown in a section: of the whole data, or of one row of a table or list. */
export function listFields(sampleData: string, win?: Pick<LayoutWindow, 'type' | 'binding'>, want: 'value' | 'list' = 'value'): FieldInfo[] {
  let data = parseData(sampleData);
  if (win && (win.type === 'SUBFORM' || win.type === 'TABLE')) {
    for (const part of (win.binding ?? '').split('.')) data = isRow(data) ? data[part] : undefined;
    data = Array.isArray(data) ? data[0] : undefined;
  }
  const out: FieldInfo[] = [];
  const walk = (v: unknown, p: string, depth: number) => {
    if (depth > 6 || out.length > 400) return;
    if (Array.isArray(v)) { if (want === 'list' && p) out.push({ path: p, preview: '', value: v, kind: 'list' }); }
    else if (isRow(v)) for (const [k, x] of Object.entries(v)) walk(x, p ? `${p}.${k}` : k, depth + 1);
    else if (p && want === 'value') out.push({ path: p, preview: previewOf(v), value: v, kind: 'value' });
  };
  walk(data, '', 0);
  return out;
}

/** What an entry of a list or a row of a table can show: its own fields, then those of the document. */
export function rowFields(sampleData: string, win: LayoutWindow): FieldInfo[] {
  const own = listFields(sampleData, win);
  if (win.type !== 'SUBFORM' && win.type !== 'TABLE') return own;
  const data = parseData(sampleData), doc = isRow(data) && isMap(data) ? JSON.stringify(mainSource(data)) : sampleData;
  return [...own, ...listFields(doc).map((f) => ({ ...f, path: DOC + f.path, doc: true }))];
}

/** "Did you mean ...?": the existing field whose name is closest. */
export function closestField(path: string, fields: string[]): string | null {
  const distance = (a: string, b: string) => {
    a = a.toLowerCase(); b = b.toLowerCase();
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    return row[b.length];
  };
  const leaf = (p: string) => p.split('.').pop() ?? p;
  let best: string | null = null, least = 4;
  for (const f of fields) {
    // the same name in another place counts as close
    const d = Math.min(distance(f, path), distance(leaf(f), leaf(path)) + (leaf(path).length < 4 ? 2 : 0.5));
    if (d < least && f !== path) { least = d; best = f; }
  }
  return best;
}

/** What a field contains; 'items[].price' gives one value for each of the first rows. */
export function valuesAt(sampleData: string, path: string): unknown[] {
  const i = path.indexOf(DOC), data = parseData(sampleData);
  let now: unknown[] = [i >= 0 && isRow(data) ? mainSource(data) : data];
  if (i >= 0) path = path.slice(i + DOC.length);
  for (const part of path.replace(/\[\]/g, '.[]').split('.')) now = part === '[]' ? now.flatMap((v) => (Array.isArray(v) ? v.slice(0, 50) : [])) : now.map((v) => (isRow(v) ? v[part] : undefined));
  return now;
}
export const valueAt = (sampleData: string, path: string): unknown => valuesAt(sampleData, path)[0];
