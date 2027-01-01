import type { Layout, LayoutElement } from '../core/types';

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

/** Moves a value from one path to another (used when a binding is renamed). */
export function renamePath(data: Obj, oldPath: string, newPath: string): void {
  if (!oldPath || !newPath || oldPath === newPath) return;
  const v = getPath(data, oldPath);
  if (v === undefined) return;
  deletePath(data, oldPath);
  setPath(data, newPath, v);
}

/** Renames a key inside every row of an array at tablePath (table column rename). */
export function renameRowKey(data: Obj, tablePath: string, oldKey: string, newKey: string): void {
  if (!oldKey || !newKey || oldKey === newKey) return;
  const rows = getPath(data, tablePath);
  if (!Array.isArray(rows)) return;
  for (const row of rows) {
    if (isObj(row) && oldKey in row && !(newKey in row)) {
      row[newKey] = row[oldKey];
      delete row[oldKey];
    }
  }
}

/** A sensible placeholder for a binding, by display format. */
export function sampleValue(format?: string, hint?: string): unknown {
  switch (format) {
    case 'date': return new Date().toISOString().slice(0, 10);
    case 'currency': return 100;
    case 'number': return 1;
    case 'percentage': return 0.15;
    default: return hint ?? 'Sample text';
  }
}

/** All bindings used anywhere in the layout, with the format and table context. */
type SubCol = { key: string; format?: string };
type TableInfo = { rows: string; cols: { key: string; format?: string; sub?: SubCol[] }[] };
type SubformInfo = { rows: string; fields: SubCol[] };
type Binding = { path: string; format?: string; table?: TableInfo; subform?: SubformInfo };

export function collectBindings(layout: Layout): Binding[] {
  const out: Binding[] = [];
  for (const w of layout.windows) {
    if (w.type === 'TABLE' && w.binding) {
      out.push({
        path: w.binding,
        table: {
          rows: w.binding,
          cols: (w.columns ?? []).map((c) => ({
            key: c.binding,
            format: c.format,
            // nested column → carry its sub-columns so the row cell becomes an array
            sub: c.subtable && Array.isArray(c.subtable.columns) && c.subtable.columns.length
              ? c.subtable.columns.map((sc) => ({ key: sc.binding, format: sc.format }))
              : undefined
          }))
        }
      });
    } else if (w.type === 'SUBFORM' && w.binding) {
      out.push({
        path: w.binding,
        subform: {
          rows: w.binding,
          fields: (w.template ?? []).filter((el) => el.binding).map((el) => ({ key: el.binding as string, format: el.format }))
        }
      });
    }
    for (const el of w.elements ?? []) {
      if (el.binding) out.push({ path: el.binding, format: el.format });
    }
  }
  return out;
}

/** Adds every layout binding that is missing from the data. Returns the count added. */
/** Builds one sub-row object from sub-column defs. */
function buildSub(cols: SubCol[]): Obj {
  const s: Obj = {};
  for (const c of cols) if (c.key) s[c.key] = sampleValue(c.format, '…');
  return s;
}

/** Builds one table row; a nested column's cell is an array of sub-rows. */
function buildRow(cols: TableInfo['cols']): Obj {
  const row: Obj = {};
  for (const c of cols) {
    if (!c.key) continue;
    row[c.key] = c.sub ? [buildSub(c.sub), buildSub(c.sub)] : sampleValue(c.format, '…');
  }
  return row;
}

/**
 * Adds an entry to the sample JSON for every binding that has no value yet, and
 * FIXES the shape of existing entries so they match the layout:
 *  • table rows gain any missing columns,
 *  • a nested column becomes an array of sub-rows (repaired if it was a scalar),
 *  • a subform binding becomes a list of item objects.
 * Returns the number of additions/repairs made.
 */
export function ensureBindings(data: Obj, layout: Layout): number {
  let changed = 0;
  for (const b of collectBindings(layout)) {
    if (b.table) {
      const table = b.table;
      const existing = getPath(data, table.rows);
      if (existing === undefined) {
        setPath(data, table.rows, [buildRow(table.cols), buildRow(table.cols)]);
        changed++;
      } else if (Array.isArray(existing)) {
        const rows = (existing.length ? existing : [{}]) as Obj[];
        let touched = false;
        const fixed = rows.map((r) => {
          const row: Obj = isObj(r) ? { ...r } : {};
          for (const c of table.cols) {
            if (!c.key) continue;
            const cur = getPath(row, c.key);
            if (c.sub) {
              const sub = c.sub;
              // nested column must hold an array of sub-rows
              if (Array.isArray(cur) && cur.length) {
                forceSetPath(row, c.key, (cur as Obj[]).map((sr) => {
                  const s: Obj = isObj(sr) ? { ...sr } : {};
                  for (const sc of sub) if (sc.key && s[sc.key] === undefined) { s[sc.key] = sampleValue(sc.format, '…'); touched = true; }
                  return s;
                }));
              } else {
                forceSetPath(row, c.key, [buildSub(sub), buildSub(sub)]);
                touched = true;
              }
            } else if (cur === undefined || Array.isArray(cur) || isObj(cur)) {
              // plain column: fill if missing, or repair if it was wrongly an array/object
              forceSetPath(row, c.key, sampleValue(c.format, '…'));
              touched = true;
            }
          }
          return row;
        });
        if (touched) { forceSetPath(data, table.rows, fixed); changed++; }
      } else {
        // was the wrong type entirely (e.g. a string) → reset to proper rows
        forceSetPath(data, table.rows, [buildRow(table.cols), buildRow(table.cols)]);
        changed++;
      }
    } else if (b.subform) {
      const subform = b.subform;
      const existing = getPath(data, subform.rows);
      if (existing === undefined) {
        const item = buildSub(subform.fields);
        setPath(data, subform.rows, [item, { ...item }]);
        changed++;
      } else if (!Array.isArray(existing)) {
        const item = buildSub(subform.fields);
        forceSetPath(data, subform.rows, [item, { ...item }]);
        changed++;
      } else {
        const items = (existing.length ? existing : [{}]) as Obj[];
        let touched = false;
        const fixed = items.map((it) => {
          const o: Obj = isObj(it) ? { ...it } : {};
          for (const f of subform.fields) if (f.key && getPath(o, f.key) === undefined) { forceSetPath(o, f.key, sampleValue(f.format, '…')); touched = true; }
          return o;
        });
        if (touched) { forceSetPath(data, subform.rows, fixed); changed++; }
      }
    } else if (getPath(data, b.path) === undefined) {
      setPath(data, b.path, sampleValue(b.format));
      changed++;
    }
  }
  return changed;
}

/** Auto-assigned binding names: text1, text2, image1, qr1 … unique across the layout. */
export function nextBinding(layout: Layout, el: Pick<LayoutElement, 'type'>): string {
  const prefix = ({ TEXT: 'text', IMAGE: 'image', QR_CODE: 'qr', BARCODE: 'barcode', LINE: 'line', PAGE_NUMBER: 'page', RECTANGLE: 'rect', CURRENT_DATE: 'date', CALLOUT: 'note', WATERMARK: 'mark' } as Partial<Record<LayoutElement['type'], string>>)[el.type] ?? 'field';
  const used = new Set(collectBindings(layout).map((b) => b.path));
  let i = 1;
  while (used.has(`${prefix}${i}`)) i += 1;
  return `${prefix}${i}`;
}

export function nextTableBinding(layout: Layout): string {
  const used = new Set(collectBindings(layout).map((b) => b.path));
  let i = 1;
  while (used.has(`table${i}`)) i += 1;
  return `table${i}`;
}