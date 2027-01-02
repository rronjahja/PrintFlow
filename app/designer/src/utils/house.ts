import { hexToRgb } from '../core/theme';
import type { Layout, LayoutElement, LayoutWindow, TableStyle } from '../core/types';
import { childrenOf, elementSize, isTextual, withChildren } from '../core/types';
import { round2 } from '../core/units';

const MM = 72 / 25.4;

/** The look the texts of a template have in common: what is added later starts with it. */
export interface House { font?: string; color?: string }

const hasFont = (e: LayoutElement) => isTextual(e.type) || ['CALLOUT', 'DIVIDER', 'SIGNATURE', 'WATERMARK'].includes(e.type);

export function houseOf(layout: Layout): House {
  const fonts = new Map<string, number>();
  let texts = 0, themed = 0;
  for (const w of layout.windows) {
    const add = (f: string | undefined, n: number) => fonts.set(f ?? '', (fonts.get(f ?? '') ?? 0) + n);
    if (w.type === 'TABLE') add(w.tableStyle?.fontFamily, 3);
    else for (const e of childrenOf(w)) if (hasFont(e)) { add(e.fontFamily, 1); texts += 1; if (e.color === '@text') themed += 1; }
  }
  const font = [...fonts].sort((a, b) => b[1] - a[1])[0]?.[0];
  return { ...(font ? { font } : {}), ...(layout.theme?.colors?.text && (!texts || themed > texts / 5) ? { color: '@text' } : {}) };
}
export const inHouse = (e: LayoutElement, h: House): LayoutElement => ({
  ...e,
  ...(h.font && !e.fontFamily && hasFont(e) ? { fontFamily: h.font } : {}), ...(h.color && !e.color && (e.type === 'TEXT' || e.type === 'CURRENT_DATE') ? { color: h.color } : {})
});
export const windowInHouse = <T extends Partial<LayoutWindow>>(w: T, h: House): T => (w.type === 'TABLE'
  ? { ...w, tableStyle: { ...w.tableStyle, ...(h.font && !w.tableStyle?.fontFamily ? { fontFamily: h.font } : {}), ...(h.color && !w.tableStyle?.color ? { color: h.color } : {}) } }
  : withChildren(w as unknown as LayoutWindow, childrenOf(w as unknown as LayoutWindow).map((e) => inHouse(e, h))) as unknown as T);

/** Looks of a table to choose from; `row` is the height of a row in millimetres. */
export const TABLE_LOOKS: { name: string; style: TableStyle; row: number }[] = [
  { name: 'Colored title', row: 8, style: { headerFill: '@primary', headerColor: '#ffffff', lineColor: '@line', valign: 'middle', padding: 7 } },
  { name: 'Striped', row: 8, style: { headerFill: '@primary', headerColor: '#ffffff', stripe: '@surface', lines: 'none', valign: 'middle', padding: 7 } },
  { name: 'Simple lines', row: 8, style: { headerLineColor: '@primary', headerLineWidth: 1, lineColor: '@line', valign: 'middle', padding: 4 } },
  { name: 'Light title', row: 8, style: { headerFill: '@surface', headerLineWidth: 0, lineColor: '@line', valign: 'middle', padding: 7 } },
  { name: 'Grid', row: 7, style: { headerFill: '@surface', headerLineWidth: 0, lines: 'grid', lineColor: '@line', valign: 'middle', padding: 6 } },
  { name: 'Airy', row: 10, style: { headerLineWidth: 0, headerColor: '@muted', headerBold: false, lines: 'none', valign: 'middle', padding: 2 } }
];
/** A new table looks like the other tables of the template. The first one starts with a light title. */
export function tableLook(layout: Layout): Pick<LayoutWindow, 'tableStyle' | 'rowHeight'> {
  const other = layout.windows.find((w) => w.type === 'TABLE' && w.tableStyle);
  if (other) return { tableStyle: { ...other.tableStyle }, rowHeight: other.rowHeight };
  const light = TABLE_LOOKS[3], colors = layout.theme?.colors ?? {};
  return { rowHeight: round2(light.row * MM), tableStyle: { ...light.style, ...(colors.surface ? {} : { headerFill: '#f2f5fa' }), ...(colors.line ? {} : { lineColor: '#d0d5dd' }) } };
}

/* ── theme colours for a template that has none, e.g. one made from a PDF ── */

type Role = 'text' | 'line' | 'fill';
/** Sends every fixed colour of a layout through `f`; the weight is about the coloured area. */
function mapColors(layout: Layout, f: (color: string, role: Role, weight: number) => string): Layout {
  const one = <T,>(c: T, role: Role, weight = 1): T => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? f(c.toLowerCase(), role, weight) as T : c);
  const fill = (v: LayoutElement['fill'], weight: number): LayoutElement['fill'] => (v && typeof v === 'object' ? { ...v, stops: v.stops.map((s) => ({ ...s, color: one(s.color, 'fill', weight / 2) })) } : one(v, 'fill', weight));
  const only = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
  const element = (e: LayoutElement): LayoutElement => { const s = elementSize(e), lines = ['LINE', 'DIVIDER', 'ARROW'].includes(e.type); return only({ ...e, color: one(e.color, lines ? 'line' : 'text'), fill: fill(e.fill, (s.w * s.h) / 2000), borderColor: one(e.borderColor, 'line'), accentColor: one(e.accentColor, 'fill'), labelColor: one(e.labelColor, 'text'), labelBackground: one(e.labelBackground, 'fill') }); };
  const table = (x: TableStyle, width: number): TableStyle => only({ ...x, headerFill: one(x.headerFill, 'fill', width / 90), stripe: one(x.stripe, 'fill', 2), totalFill: one(x.totalFill, 'fill', 2), headerColor: one(x.headerColor, 'text'), color: one(x.color, 'text', 3), totalColor: one(x.totalColor, 'text'), lineColor: one(x.lineColor, 'line', 3), headerLineColor: one(x.headerLineColor, 'line') });
  const windows = layout.windows.map((w) => withChildren(only({
    ...w, background: one(w.background, 'fill', (w.width * w.height) / 2000), borderColor: one(w.borderColor, 'line'), itemSeparator: one(w.itemSeparator, 'line'),
    ...(w.tableStyle ? { tableStyle: table(w.tableStyle, w.width) } : {}), ...(w.columns ? { columns: w.columns.map((c) => only({ ...c, color: one(c.color, 'text') })) } : {})
  }), childrenOf(w).map(element)));
  return { ...layout, windows, page: only({ ...layout.page, background: fill(layout.page.background, 1), ...(layout.page.border ? { border: only({ ...layout.page.border, borderColor: one(layout.page.border.borderColor, 'line') }) } : {}) }) };
}

/** Turns the colours that are used into theme colours: from then on one change is enough for the whole document. */
export function withTheme(layout: Layout, standard: Record<string, string>): Layout {
  const sums = new Map<string, Record<Role, number>>();
  mapColors(layout, (c, role, weight) => { const x = sums.get(c) ?? { text: 0, line: 0, fill: 0 }; x[role] += weight; sums.set(c, x); return c; });
  const all = [...sums].map(([c, n]) => { const { r, g, b } = hexToRgb(c)!, max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, hue = d === 0 ? 0 : 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4); return { c, n, light: (0.299 * r + 0.587 * g + 0.114 * b) / 255, strong: d >= 32 && d / max >= 0.3, hue }; });
  const top = (role: Role | null, ok: (x: (typeof all)[number]) => boolean) => all.filter((x) => ok(x) && (role ? x.n[role] > 0 : true)).sort((a, b) => (role ? b.n[role] - a.n[role] : b.n.text + b.n.line + b.n.fill - a.n.text - a.n.line - a.n.fill))[0]?.c;
  const primary = top(null, (x) => x.strong), hue = all.find((x) => x.c === primary)?.hue ?? 0;
  const found: Record<string, string | undefined> = {
    primary, accent: top(null, (x) => x.strong && x.c !== primary && Math.min(Math.abs(x.hue - hue), 360 - Math.abs(x.hue - hue)) > 20), text: top('text', (x) => !x.strong && x.light < 0.28), muted: top('text', (x) => !x.strong && x.light >= 0.28 && x.light < 0.65),
    line: top('line', (x) => !x.strong && x.light >= 0.5 && x.light < 0.97), surface: top('fill', (x) => !x.strong && x.light > 0.85 && x.c !== '#ffffff')
  };
  const names = new Map(Object.entries(found).filter(([, c]) => c).map(([name, c]) => [c!, `@${name}`]));
  return { ...mapColors(layout, (c) => names.get(c) ?? c), theme: { ...layout.theme, colors: { ...standard, ...Object.fromEntries(Object.entries(found).filter(([, c]) => c)) as Record<string, string> } } };
}
