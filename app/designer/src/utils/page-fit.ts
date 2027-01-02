import { rowsHeight } from '../core/rows';
import { artSize, ready, type SheetData } from '../core/sheet';
import type { Layout, LayoutElement, LayoutWindow } from '../core/types';
import { childrenOf, contentWidth, elementSize, isList, isTextual, layoutPages, pageDims, pageMargin, pageSize, perRow, withChildren } from '../core/types';
import { round2 } from '../core/units';
import { textWidth } from './geometry';

/**
 * A finished design on another paper size, or in a section of another width. What stood at the
 * margins stands at them again, what reached the edge of the page still does. Lists, empty space
 * and gaps give way in height; when that is not enough everything gets a little smaller.
 */

const MM = 72 / 25.4;
interface Box { l: number; t: number; r: number; b: number }
type Map1 = (v: number) => number;
interface Edges { left: number[]; right: number[] }

const boxOf = (e: LayoutElement): Box => { const { w, h } = elementSize(e), x = e.x ?? 0, y = e.y ?? 0; return { l: x, t: y, r: x + w, b: y + h }; };
const union = (a: Box, b: Box): Box => ({ l: Math.min(a.l, b.l), t: Math.min(a.t, b.t), r: Math.max(a.r, b.r), b: Math.max(a.b, b.b) });
const meets = (a: Box, b: Box) => a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5;
const within = (a: Box, b: Box) => a.l > b.l - 1 && a.r < b.r + 1 && a.t > b.t - 1 && a.b < b.b + 1;
/** A table that is as high as its rows. */
const asRows = (w: LayoutWindow) => isList(w) && !!w.flow;
const half = (fs: number) => Math.round(fs * 2) / 2;

/** Straight between the stops: [before, after]. */
const along = (stops: [number, number][]): Map1 => (v) => {
  for (let i = 1; i < stops.length; i++) {
    const [a, x] = stops[i - 1], [b, y] = stops[i];
    if (v <= b || i === stops.length - 1) return b - a > 0.01 ? x + ((v - a) * (y - x)) / (b - a) : y;
  }
  return v;
};

/* ── across ── */

/** The size of a type when everything gets narrower: headings follow, the text only half as much. */
const typeSize = (size: number, scale: number): number => (scale >= 0.95 ? size : half(Math.min(size, size > 12 ? Math.max(11, size * scale) : Math.max(6.5, size * (0.5 + scale / 2)))));

const SHAPES = new Set(['IMAGE', 'QR_CODE', 'BARCODE', 'ICON', 'ELLIPSE', 'POLYGON', 'TRIANGLE']);
/** Pictures, codes, symbols and square frames. Something that is as wide as a banner is stretched like a text. */
function keepsShape(e: LayoutElement, room: number): boolean {
  const { w, h } = elementSize(e);
  return w < room * 0.6 && (SHAPES.has(e.type) || (e.type === 'RECTANGLE' && w / h > 0.8 && w / h < 1.25));
}

/** Moves the elements of a section sideways. `across` maps x, `edges` are the lines things stand at, `scale` (1 or less) is for shapes and types. */
function moveElements(list: LayoutElement[], across: Map1, edges: Edges, scale: number, room: number): LayoutElement[] {
  const placed = list.filter((e) => typeof e.x === 'number');
  // a logo and its frame, a symbol and its circle: what overlaps moves as one
  let groups: { box: Box; items: Set<LayoutElement> }[] = [];
  for (const e of placed.filter((x) => keepsShape(x, room))) {
    const hit = groups.filter((g) => meets(g.box, boxOf(e))), one = { box: hit.reduce((b, g) => union(b, g.box), boxOf(e)), items: new Set([...hit.flatMap((g) => [...g.items]), e]) };
    groups = [...groups.filter((g) => !hit.includes(g)), one];
  }
  for (const e of placed) { const g = groups.find((x) => !x.items.has(e) && within(boxOf(e), x.box)); if (g) g.items.add(e); }
  const near = (v: number, lines: number[]) => lines.some((x) => Math.abs(x - v) < 2);
  return list.map((e) => {
    if (typeof e.x !== 'number') return e;
    const b = boxOf(e), g = groups.find((x) => x.items.has(e));
    if (g) {
      const width = (g.box.r - g.box.l) * scale, left = near(g.box.l, edges.left) ? across(g.box.l) : near(g.box.r, edges.right) ? across(g.box.r) - width : across((g.box.l + g.box.r) / 2) - width / 2;
      const top = g.box.t + ((g.box.b - g.box.t) * (1 - scale)) / 2;
      return {
        ...e, x: round2(left + (b.l - g.box.l) * scale), ...(typeof e.y === 'number' ? { y: round2(top + (b.t - g.box.t) * scale) } : {}),
        ...(e.width === undefined ? {} : { width: round2(e.width * scale) }), ...(e.height === undefined ? {} : { height: round2(e.height * scale) }), ...(e.fontSize && scale < 1 ? { fontSize: Math.max(4, half(e.fontSize * scale)) } : {})
      };
    }
    if (e.type === 'LINE' && (e.orientation === 'vertical' || b.r - b.l < 4)) return { ...e, x: round2(across((b.l + b.r) / 2) - (b.r - b.l) / 2) };
    const left = across(b.l);
    return { ...e, x: round2(left), ...(e.width === undefined ? {} : { width: round2(Math.max(2, across(b.r) - left)) }), ...(scale < 0.95 && (e.fontSize || isTextual(e.type)) ? { fontSize: typeSize(e.fontSize ?? 10, scale) } : {}) };
  });
}

/** The elements of a section that gets wider or narrower by the factor k. */
export const scaleAcross = (w: LayoutWindow, k: number): LayoutElement[] =>
  moveElements(childrenOf(w), (x) => x * k, { left: [0], right: [contentWidth(w)] }, Math.min(1, k), contentWidth(w));

/** Columns for another width of the table. In a narrower one the titles stay readable, the widest column gives way. */
function fitColumns(w: LayoutWindow, width: number, scale: number): LayoutWindow['columns'] {
  const cols = w.columns;
  if (!cols?.length) return cols;
  const style = w.tableStyle ?? {}, sum = cols.reduce((a, c) => a + (c.width || 0), 0) || 1, size = typeSize(style.headerSize ?? style.fontSize ?? 9, scale), pad = style.padding ?? 4;
  const widths = cols.map((c) => ((c.width || 0) * width) / sum), widest = widths.indexOf(Math.max(...widths));
  if (width < w.width) {
    cols.forEach((c, i) => {
      const need = Math.min(((c.width || 0) * w.width) / sum, textWidth(c.label ?? '', { fontFamily: style.fontFamily, bold: style.headerBold !== false }, size) + 2 * pad + 1), more = Math.min(need - widths[i], widths[widest] - width * 0.25);
      if (i !== widest && more > 0) { widths[i] += more; widths[widest] -= more; }
    });
  }
  return cols.map((c, i) => ({ ...c, width: round2(widths[i]) }));
}

/** A section from a larger page: as wide as there is room here, with everything in it. */
export function fitWidth(w: LayoutWindow, page: { width: number; height: number }, room: number): LayoutWindow {
  const next: LayoutWindow = { ...w, height: Math.min(w.height, page.height) };
  if (w.width <= page.width + 0.5) return next;
  next.width = round2(room);
  if (w.columnGap) next.columnGap = round2((w.columnGap * room) / w.width);
  return w.type === 'TABLE' ? { ...next, columns: fitColumns(w, room, room / w.width) } : withChildren(next, scaleAcross(w, contentWidth(next) / contentWidth(w)));
}

/* ── down ── */

/** Something with a place on the page; `give` is how much lower it may become (less than 0: how much it must grow), a list may also become higher. */
interface Block { id: number; y: number; h: number; give: number; list?: boolean }
interface Places { at: Map<number, { y: number; h: number }>; /** what did not find room */ over: number }
/** New places when the room gets shorter or longer. `head` and `tail` stay free: the header, the footer, the margins. `stay`: more room stays empty at the end. */
function downwards(blocks: Block[], from: number, to: number, head: number, tail: number, stay = false): Places {
  const at: Places['at'] = new Map(), less = stay ? Math.max(0, from - to) : from - to;
  const rows: { items: Block[]; top: number; bottom: number; give: number; list: boolean; take: number }[] = [];
  for (const b of blocks.slice().sort((a, c) => a.y - c.y)) {
    const last = rows[rows.length - 1];
    if (last && b.y < last.bottom - 2) { last.items.push(b); last.bottom = Math.max(last.bottom, b.y + b.h); } else rows.push({ items: [b], top: b.y, bottom: b.y + b.h, give: 0, list: false, take: 0 });
  }
  if (!rows.length) return { at, over: 0 };
  let rest = less;
  for (const r of rows) {
    r.give = Math.min(...r.items.map((b) => b.give + r.bottom - b.y - b.h)); r.list = r.items.some((b) => b.list);
    if (r.give < 0) { r.take = r.give; rest -= r.give; r.give = 0; }
  }
  if (rest > 0) for (const r of [...rows.filter((x) => x.list), ...rows.filter((x) => !x.list)]) { const more = Math.min(rest, r.give); r.take += more; rest -= more; }
  else { const r = rows.filter((x) => x.list).pop(); if (r) { r.take += rest; rest = 0; } }
  const end = rows[rows.length - 1].bottom, free = Math.max(0, from - tail - end);
  const gaps = rows.map((r, i) => Math.max(0, r.top - (i ? rows[i - 1].bottom : Math.min(r.top, head)))), room = gaps.reduce((a, g) => a + g, 0), fromGaps = Math.max(0, rest - free), part = room > 0 ? Math.min(1, fromGaps / room) : 0;
  let up = 0;
  rows.forEach((r, i) => {
    up += gaps[i] * part;
    const bottom = r.bottom - r.take;
    for (const b of r.items) {
      const h = r.take > 0 ? b.h - Math.max(0, b.y + b.h - bottom) : r.take < 0 && (b.list || b.give < 0) ? b.h + Math.max(0, bottom - b.y - b.h) : b.h;
      // a longer page without a list: what stood at the end stands there again
      at.set(b.id, { y: rest < 0 && b.y > from / 2 && end > from * 0.8 && r.bottom > from * 0.7 ? b.y - rest : b.y - up, h });
    }
    up += r.take;
  });
  return { at, over: Math.max(0, fromGaps - room) };
}

/** Everything in a section lower by the factor k: types, shapes, distances. */
function lower(w: LayoutWindow, k: number, edges: Edges): LayoutWindow {
  const next: LayoutWindow = { ...w, y: w.y * k, height: w.height * k, ...(w.continueY === undefined ? {} : { continueY: w.continueY * k }), ...(w.itemHeight ? { itemHeight: round2(w.itemHeight * k) } : {}), ...(w.rowHeight ? { rowHeight: round2(Math.max(10, w.rowHeight * k)) } : {}) };
  const small = (fs: number) => Math.max(4.5, half(fs * k));
  if (w.type === 'TABLE') return { ...next, tableStyle: { ...w.tableStyle, fontSize: small(w.tableStyle?.fontSize ?? 9), ...(w.tableStyle?.headerSize ? { headerSize: small(w.tableStyle.headerSize) } : {}), ...(w.tableStyle?.headerHeight ? { headerHeight: round2(w.tableStyle.headerHeight * k) } : {}) } };
  const list = childrenOf(w), moved = moveElements(list, (x) => x, edges, k, contentWidth(w));
  return withChildren(next, list.map((e, i) => (typeof e.y !== 'number' ? e : {
    ...moved[i], y: round2(e.y * k), ...(e.height === undefined ? {} : { height: e.type === 'LINE' || e.type === 'DIVIDER' ? e.height : round2(e.height * k) }), ...(e.fontSize || isTextual(e.type) ? { fontSize: small(e.fontSize ?? 10) } : {})
  })));
}

/* ── the page ── */

export function adaptToPage(layout: Layout, page: Layout['page'], data: unknown = {}): Layout {
  const from = pageDims(layout), to = pageSize(page), old = pageMargin(layout), shrink = Math.min(1, Math.min(to.width, to.height) / Math.min(from.width, from.height));
  // a small page needs narrower margins
  const less = (v: number) => (shrink > 0.85 ? v : Math.min(v, round2(Math.max(3, Math.round((v * shrink * 2) / MM) / 2) * MM)));
  const margin = { top: less(old.top), right: less(old.right), bottom: less(old.bottom), left: less(old.left) };
  const across = along([[0, 0], [old.left, margin.left], [from.width - old.right, to.width - margin.right], [from.width, to.width]]);
  const scale = Math.min(1, (to.width - margin.left - margin.right) / Math.max(1, from.width - old.left - old.right));
  const edges = (w: LayoutWindow, m: typeof margin, width: number): Edges => ({ left: [0, m.left - w.x, -w.x], right: [w.width, width - m.right - w.x, width - w.x] });

  const wide = layout.windows.map((w) => {
    const x = Math.max(0, across(w.x)), width = Math.min(to.width - x, Math.max(4, across(w.x + w.width) - across(w.x))), next: LayoutWindow = { ...w, x: round2(x), width: round2(width) };
    if (w.type === 'TABLE') return { ...next, columns: fitColumns(w, width, scale), ...(scale < 0.95 ? { tableStyle: { ...w.tableStyle, fontSize: typeSize(w.tableStyle?.fontSize ?? 9, scale), ...(w.tableStyle?.headerSize ? { headerSize: typeSize(w.tableStyle.headerSize, scale) } : {}) } } : {}) };
    if (w.columnGap) next.columnGap = round2(w.columnGap * (width / w.width));
    if (w.type === 'SUBFORM' || perRow(w) > 1) return withChildren(next, scaleAcross(w, contentWidth(next) / contentWidth(w)));
    return withChildren(next, moveElements(childrenOf(w), (v) => across(w.x + v) - across(w.x), edges(w, old, from.width), scale, from.width));
  });

  const sheet: SheetData = { data, locale: 'de-DE', currency: 'EUR', names: false, page: 1, pages: 1, fonts: 0, theme: layout.theme };
  /** Where the content of a section ends, with the sample data. */
  const needs = (w: LayoutWindow): number => {
    const list = ready(w, data, sheet);
    return list.some((r) => r.stacked) ? w.height : Math.max(4 * MM, ...list.filter((r) => typeof r.el.y === 'number').map((r) => r.el.y! + r.dy + artSize(r).h + 1));
  };
  const before = new Map(layout.windows.map((w) => [w.id, isList(w) ? 0 : needs(w)]));
  /** How much lower a section may become. Less than 0 when its texts need more lines than before; what was too long already stays so. */
  const give = (w: LayoutWindow, k: number, whole: boolean): number => {
    if (asRows(w) && whole) return w.height - rowsHeight(w, sheet, to.height);
    if (isList(w)) return w.height - Math.min(w.height, Math.max(w.height * 0.25, 25 * MM * k));
    const now = needs(w);
    return now <= w.height ? w.height - now : -Math.max(0, now - Math.max(w.height, (before.get(w.id) ?? 0) * k));
  };
  /** `whole`: tables that are as high as their rows keep all of them on the page */
  const place = (k: number, whole: boolean): { windows: LayoutWindow[]; over: number } => {
    const list = k === 1 ? wide : wide.map((w) => lower(w, k, edges(w, margin, to.width))), high = from.height * k, places = new Map<LayoutWindow, { y: number; h: number }>();
    const tall = (w: LayoutWindow) => !isList(w) && w.height > high * 0.6, low = (w: LayoutWindow) => w.y + w.height / 2 > high / 2, always = list.filter((w) => w.repeatOnEveryPage && !tall(w));
    const head = Math.max(margin.top * k, ...always.filter((w) => !low(w)).map((w) => w.y + w.height)), tail = Math.max(margin.bottom * k, ...always.filter(low).map((w) => high - w.y));
    let over = 0;
    for (const w of always) { const h = w.height + Math.min(w.height * 0.5, Math.max(0, -give(w, k, whole))); places.set(w, { y: low(w) ? to.height - (high - w.y - w.height) - h : w.y, h }); }
    for (const w of list.filter(tall)) places.set(w, { y: (w.y * to.height) / high, h: (w.height * to.height) / high });
    for (let p = 1; p <= layoutPages(layout); p++) {
      const own = list.filter((w) => !places.has(w) && (w.page ?? 1) === p), r = downwards(own.map((w, id) => ({ id, y: w.y, h: w.height, give: give(w, k, whole), list: isList(w) && !(asRows(w) && whole) })), high, to.height, head, tail, own.some(asRows));
      for (const [i, v] of r.at) places.set(own[i], v);
      over = Math.max(over, r.over);
    }
    const windows = list.map((w) => {
      const at = places.get(w) ?? { y: w.y, h: w.height }, height = Math.min(to.height, at.h), next: LayoutWindow = { ...w, y: round2(Math.max(0, Math.min(at.y, to.height - height))), height: round2(height) };
      if (w.continueY !== undefined) next.continueY = round2(Math.min(w.continueY, to.height / 2));
      if (!tall(w)) return next;
      // a band from top to bottom: what is in it moves together
      const inside = childrenOf(w).map((e, id) => ({ id, y: e.y ?? 0, h: elementSize(e).h, give: 0, own: typeof e.y === 'number' })).filter((b) => b.own && b.h < w.height * 0.6), r = downwards(inside, w.height, height, Math.min(6 * MM, ...inside.map((b) => b.y)), 3 * MM);
      over = Math.max(over, r.over);
      return withChildren(next, childrenOf(w).map((e, i) => (r.at.has(i) ? { ...e, y: round2(r.at.get(i)!.y) } : typeof e.y === 'number' && e.height !== undefined ? { ...e, y: round2((e.y * height) / w.height), height: round2((e.height * height) / w.height) } : e)));
    });
    return { windows, over };
  };
  // the largest size in which everything finds room
  const largest = (min: number, whole: boolean) => { let found = place(1, whole); for (let k = 0.95; found.over > 1 && k > min; k -= 0.05) { const next = place(k, whole); if (next.over < found.over) found = next; } return found; };
  let found = largest(0.74, layout.windows.some(asRows));
  if (found.over > 1) found = largest(0.54, false);

  const guides = layout.page.guides && { ...(layout.page.guides.v ? { v: layout.page.guides.v.map((v) => round2(across(v))) } : {}), ...(layout.page.guides.h ? { h: layout.page.guides.h.map((v) => round2((v * to.height) / from.height)) } : {}) };
  return { ...layout, page: { ...page, margin, ...(guides ? { guides } : {}) }, windows: found.windows };
}
