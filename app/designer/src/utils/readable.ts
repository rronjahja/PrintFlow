/**
 * A layout that was written by hand or by a program may have anything in it. After this everything in it has the kind the designer
 * counts on: sizes and places are numbers ("12" and "12pt" become 12), texts are texts, lists are lists, and every section and element
 * has a type and an ID of its own. What cannot be read counts as not given. The PDF treats sizes, places and lists the same way: lib/clean-layout.js.
 */

import { CUSTOM_PAGE, PAGE_FORMATS } from '../core/types';

const NUMBERS = [
  'x', 'y', 'width', 'height', 'rotation', 'opacity', 'thickness', 'padding', 'margin', 'inset', 'angle', 'sides', 'headSize', 'accentWidth',
  'fontSize', 'lineHeight', 'letterSpacing', 'decimals', 'borderWidth', 'cornerRadius',
  'rowHeight', 'headerHeight', 'headerSize', 'headerLineWidth', 'lineWidth', 'itemHeight', 'itemGap', 'itemsPerRow', 'columnGap', 'continueY', 'spacingX', 'spacingY'
];
const MOST = 100000, BIGGEST = 1000; // points, and the largest text
const BELOW_ZERO = ['x', 'y', 'rotation', 'angle', 'letterSpacing'];
const TEXTS = [
  'id', 'name', 'type', 'text', 'binding', 'label', 'format', 'visibleIf', 'when', 'groupId', 'color', 'fontFamily', 'alignment', 'align', 'valign', 'overflow', 'locale', 'currency',
  'thousandsSep', 'decimalSep', 'currencySymbol', 'symbolPos', 'borderStyle', 'borderColor', 'lineStyle', 'orientation', 'direction', 'icon', 'labelBackground', 'labelColor', 'accentColor',
  'dateLabel', 'assetId', 'url', 'fit', 'symbology', 'qrVariant', 'ecLevel', 'total', 'header', 'picture',
  'stripe', 'headerFill', 'headerColor', 'headerCase', 'headerLineColor', 'lines', 'lineColor', 'totalLabel', 'totalFill', 'totalColor'
];

type Loose = Record<string, unknown>;
const isObject = (v: unknown): v is Loose => !!v && typeof v === 'object' && !Array.isArray(v);
/** The objects of a list. */
const objects = (list: unknown): Loose[] => (Array.isArray(list) ? list.filter(isObject) : []);

function sorted(o: Loose, sizes = NUMBERS): Loose {
  for (const k of sizes) {
    const v = o[k], type = k === 'fontSize' || k === 'headerSize', least = type ? 1 : BELOW_ZERO.includes(k) ? -MOST : 0, most = type ? BIGGEST : MOST;
    if (v === undefined || (typeof v === 'number' && v >= least && v <= most) || (k === 'margin' && isObject(v))) continue;
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(/\s*p[tx]\s*$/i, '')) : NaN;
    if (Number.isFinite(n) && n >= least) o[k] = Math.min(most, n); else delete o[k];
  }
  for (const k of TEXTS) if (o[k] !== undefined && typeof o[k] !== 'string') { if (typeof o[k] === 'number') o[k] = String(o[k]); else delete o[k]; }
  for (const k of ['fill', 'background']) {
    const v = o[k];
    if (isObject(v) && objects(v.stops).length > 1) v.stops = objects(v.stops).map((g) => ({ ...g, at: Number(g.at) || 0, color: String(g.color ?? '#000000') }));
    else if (v !== undefined && typeof v !== 'string') delete o[k];
  }
  if (o.rules !== undefined) o.rules = objects(o.rules).filter((r) => isObject(r.set)).map((r) => sorted(r));
  return o;
}

const column = (c: Loose): Loose => ({ label: '', binding: '', width: 80, ...sorted(c) });

/** Gives everything in a list an ID of its own. */
function named(list: Loose[], name: (o: Loose) => string): void {
  const taken = new Set<unknown>(list.map((o) => o.id)), seen = new Set<unknown>();
  for (const o of list) {
    if (!o.id || seen.has(o.id)) { let n = 1; while (taken.has(`${name(o)}${n}`)) n += 1; o.id = `${name(o)}${n}`; taken.add(o.id); }
    seen.add(o.id);
  }
}

export function readable(l: Loose): void {
  const page = sorted(l.page as Loose), format = String(page.format ?? 'A4').toUpperCase();
  page.format = format === 'CUSTOM' || format in PAGE_FORMATS ? format : 'A4';
  if (format === 'CUSTOM') for (const k of ['width', 'height']) page[k] = Math.max(CUSTOM_PAGE.min, Math.min(CUSTOM_PAGE.max, (page[k] as number) || 595));
  if (isObject(page.margin)) sorted(page.margin, ['top', 'right', 'bottom', 'left']); else delete page.margin;
  for (const k of ['watermark', 'border']) if (isObject(page[k])) sorted(page[k] as Loose); else delete page[k];
  if (isObject(page.guides)) for (const k of ['v', 'h']) page.guides[k] = Array.isArray(page.guides[k]) ? (page.guides[k] as unknown[]).filter((n) => Number.isFinite(n)) : []; else delete page.guides;
  if (l.theme !== undefined) { const colors = isObject(l.theme) && isObject(l.theme.colors) ? l.theme.colors : {}; l.theme = { ...(isObject(l.theme) && l.theme), colors: Object.fromEntries(Object.entries(colors).filter(([, c]) => typeof c === 'string')) }; }
  if (l.fonts !== undefined) l.fonts = objects(l.fonts).filter((f) => typeof f.name === 'string' && typeof f.assetId === 'string');
  for (const k of ['metadata', 'output', 'einvoice', 'i18n']) if (l[k] !== undefined && !isObject(l[k])) delete l[k];

  const windows = l.windows = objects(l.windows).map((w): Loose => {
    sorted(w);
    for (const k of ['elements', 'template', 'rowRules']) if (w[k] !== undefined) w[k] = objects(w[k]).map((o) => sorted(o));
    if (w.columns !== undefined) w.columns = objects(w.columns).map(column);
    for (const c of objects(w.columns)) if (isObject(c.subtable)) c.subtable = { ...sorted(c.subtable), columns: objects(c.subtable.columns).map(column) }; else delete c.subtable;
    for (const list of [objects(w.elements), objects(w.template)]) {
      for (const e of list) { e.type = e.type ?? 'TEXT'; if (e.giro !== undefined) { if (isObject(e.giro)) e.giro = Object.fromEntries(Object.entries(e.giro).map(([k, v]) => [k, typeof v === 'number' ? String(v) : typeof v === 'string' ? v : ''])); else delete e.giro; } }
      named(list, (e) => String(e.type).toLowerCase());
    }
    if (isObject(w.tableStyle)) sorted(w.tableStyle); else delete w.tableStyle;
    if (!Number.isInteger(w.page) || (w.page as number) < 1) delete w.page;
    delete w.own;
    return { type: w.columns ? 'TABLE' : w.template ? 'SUBFORM' : 'FREE_SECTION', x: 0, y: 0, width: 200, height: 40, ...w };
  });
  named(windows, () => 'section');
  // every section stands on a page that exists
  const pages = Math.max(Number.isInteger(l.pageCount) ? (l.pageCount as number) : 1, ...windows.map((w) => (w.page as number) ?? 1));
  if (pages > 1) l.pageCount = Math.min(20, pages); else if (l.pageCount !== 1) delete l.pageCount;
  for (const w of windows) if ((w.page as number) > 20) w.page = 20;
}
