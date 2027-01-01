import type { LayoutElement, LayoutWindow, TableColumn } from '../core/types';
import { textWidth } from './geometry';

/** Turning fields of the data tree into elements, columns and tables. */

/** Tree paths mark array rows with "[]": "items[].name" is the field "name" in the rows of "items". */
export const splitRowPath = (path: string): { rows: string | null; field: string } => {
  const i = path.indexOf('[].');
  return i < 0 ? { rows: null, field: path } : { rows: path.slice(0, i), field: path.slice(i + 3) };
};

const ABBREVIATIONS = /\b(id|sku|vat|iban|bic|ean|gtin|uom|url|po|hs|qr|eori|duns)\b/gi;

/** "unitPrice", "unit_price", "customer.unitPrice" -> "Unit price"; "vatId" -> "VAT ID" */
export function labelFor(path: string): string {
  const leaf = path.split('.').pop() ?? path;
  const words = leaf.replace(/[_-]+/g, ' ').replace(/([a-z\d])([A-Z])/g, '$1 $2').trim().toLowerCase();
  return (words.charAt(0).toUpperCase() + words.slice(1)).replace(ABBREVIATIONS, (w) => w.toUpperCase());
}

/** Display format that suits a value. */
export function formatFor(value: unknown): Partial<Pick<LayoutElement, 'format' | 'decimals' | 'alignment'>> {
  if (typeof value === 'number') return { format: 'number', decimals: Number.isInteger(value) ? 0 : 2, alignment: 'right' };
  if (typeof value === 'string' && (/^\d{4}-\d{2}-\d{2}(T|$)/.test(value) || /^\/Date\(/.test(value))) return { format: 'date' };
  return {};
}

const isRow = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Shares a width out so that every column gets what its content needs, and together they fill it exactly. */
function shareWidth(wants: number[], width: number): number[] {
  const total = wants.reduce((a, b) => a + b, 0) || 1;
  const out = wants.map((w) => Math.floor((w / total) * width));
  const widest = wants.indexOf(Math.max(...wants));
  if (widest >= 0) out[widest] += width - out.reduce((a, b) => a + b, 0);
  return out;
}

/** One column per field of the first row, as wide as the sample rows suggest; an array inside a row becomes a nested table. */
export function columnsFor(rows: unknown, width: number, nested = true): TableColumn[] {
  const list = (Array.isArray(rows) ? rows : []).filter(isRow).slice(0, 20);
  const row = list[0] ?? {};
  const keys = Object.keys(row).filter((k) => !isRow(row[k]) && (nested || !Array.isArray(row[k]))).slice(0, 10);
  const wants = keys.map((k) => {
    if (Array.isArray(row[k])) return 200;
    const widest = Math.max(textWidth(labelFor(k), { bold: true }, 9), ...list.map((r) => textWidth(String(r[k] ?? ''), {}, 9)));
    return Math.min(200, Math.max(36, widest + 14)); // 14: cell padding, long texts wrap
  });
  const widths = shareWidth(wants, width);
  return keys.map((k, i) => {
    const v = row[k];
    if (Array.isArray(v)) return { label: labelFor(k), binding: k, width: widths[i], subtable: { repeatHeader: true, rowHeight: 14, columns: columnsFor(v, widths[i], false) } };
    const { alignment, ...format } = formatFor(v);
    return { label: labelFor(k), binding: k, width: widths[i], ...format, ...(alignment ? { align: alignment } : {}) };
  });
}

/** Every path that can be typed as a binding in this window, for the suggestions list. */
export function bindablePaths(sampleData: string, win: LayoutWindow, want: 'value' | 'array' = 'value'): string[] {
  let data: unknown;
  try { data = JSON.parse(sampleData || '{}'); } catch { return []; }
  if (win.type === 'SUBFORM' && want === 'value') {
    for (const part of (win.binding ?? '').split('.')) data = isRow(data) ? data[part] : undefined;
    data = Array.isArray(data) ? data[0] : undefined;
  }
  const out: string[] = [];
  const walk = (v: unknown, p: string, depth: number) => {
    if (depth > 6 || out.length > 300) return;
    if (Array.isArray(v)) { if (want === 'array') out.push(p); }
    else if (isRow(v)) for (const [k, x] of Object.entries(v)) walk(x, p ? `${p}.${k}` : k, depth + 1);
    else if (p && want === 'value') out.push(p);
  };
  walk(data, '', 0);
  return out;
}

export const valueAt = (sampleData: string, path: string): unknown => {
  let cur: unknown;
  try { cur = JSON.parse(sampleData || '{}'); } catch { return undefined; }
  for (const part of path.replace(/\[\]/g, '.[]').split('.')) {
    if (part === '[]') cur = Array.isArray(cur) ? cur[0] : undefined;
    else cur = isRow(cur) ? cur[part] : undefined;
  }
  return cur;
};
