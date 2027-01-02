import type { Layout, LayoutWindow, WindowType } from '../core/types';
import { childrenOf, contentHeight, contentWidth, elementSize, nextWindowId, pageDims, pageMargin, roomBetweenMargins, withChildren } from '../core/types';
import { round2 } from '../core/units';
import type { Box } from './geometry';
import { pageTop } from './flow';
import { boundsOf, clampInto, onPage } from './geometry';
import type { EditorAction } from '../core/state';

/** Where new things go. Everything in page points. */

const MM = 72 / 25.4;
const overlap = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 - 0.5 && b0 < a1 - 0.5;
/** Sections that stand in the way. Locked ones are backgrounds and frames: things may lie on top of them. */
const obstacles = (layout: Layout, page: number, ignore?: string | Set<string>) => layout.windows.filter((w) => onPage(w, page) && !w.locked && !(typeof ignore === 'string' ? w.id === ignore : ignore?.has(w.id)) && !isBackdrop(layout, w));
/** A section as large as (almost) the whole page serves as a background, too. */
export const isBackdrop = (layout: Layout, w: LayoutWindow): boolean => {
  const d = pageDims(layout);
  return w.type === 'FREE_SECTION' && w.width * w.height > d.width * d.height * 0.8;
};

/**
 * A section for something that was dropped on the empty page: a strip between the
 * neighbours, so that the next things dropped beside it land in the same section.
 */
export function sectionAround(layout: Layout, page: number, b: Box, ignore?: string | Set<string>): LayoutWindow {
  const d = pageDims(layout), m = pageMargin(layout);
  const inside = b.x >= m.left - 0.5 && b.x + b.w <= d.width - m.right + 0.5;
  let left = inside ? m.left : 0, right = inside ? d.width - m.right : d.width;
  let top = Math.max(0, b.y - 5 * MM), bottom = Math.min(d.height, b.y + b.h + 15 * MM);
  const others = obstacles(layout, page, ignore);
  for (const w of others) {
    // beside it: the strip ends at the neighbour
    if (overlap(w.y, w.y + w.height, b.y, b.y + b.h)) {
      if (w.x + w.width <= b.x + 0.5) left = Math.max(left, w.x + w.width);
      else if (w.x >= b.x + b.w - 0.5) right = Math.min(right, w.x);
    }
  }
  for (const w of others) {
    if (!overlap(w.x, w.x + w.width, left, right)) continue;
    if (w.y + w.height <= b.y + 0.5) top = Math.max(top, w.y + w.height);
    else if (w.y >= b.y + b.h - 0.5) bottom = Math.min(bottom, w.y);
  }
  return {
    id: nextWindowId(layout), type: 'FREE_SECTION', auto: true, elements: [],
    x: round2(Math.min(left, b.x)), y: round2(Math.min(top, b.y)),
    width: round2(Math.max(right, b.x + b.w) - Math.min(left, b.x)), height: round2(Math.max(bottom, b.y + b.h) - Math.min(top, b.y)),
    ...(page > 1 ? { page } : {})
  };
}

/**
 * Where something in a section can be. An automatic section, which nobody sees, grows with what is in it: up to the edges of the page,
 * or to what stands beside, above and below it.
 */
export function reach(layout: Layout, page: number, w: LayoutWindow): Box {
  const own = { x: w.x, y: w.y, w: contentWidth(w), h: contentHeight(w) };
  if (!w.auto) return own;
  const d = pageDims(layout), first = pageTop(w, d.height), x1 = own.x + own.w, y1 = own.y + own.h;
  let left = 0, right = Math.max(d.width, x1), top = first, bottom = Math.max(first + d.height, y1);
  for (const o of obstacles(layout, page, w.id)) {
    if (overlap(o.y, o.y + o.height, own.y, y1)) { if (o.x + o.width <= own.x + 0.5) left = Math.max(left, o.x + o.width); else if (o.x >= x1 - 0.5) right = Math.min(right, o.x); }
    if (overlap(o.x, o.x + o.width, own.x, x1)) { if (o.y + o.height <= own.y + 0.5) top = Math.max(top, o.y + o.height); else if (o.y >= y1 - 0.5) bottom = Math.min(bottom, o.y); }
  }
  left = Math.min(left, own.x); top = Math.min(top, own.y); right = Math.max(right, x1); bottom = Math.max(bottom, y1);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** End of the content of a page, without the footer. */
function contentEnd(layout: Layout, page: number): number {
  const d = pageDims(layout);
  return Math.max(0, ...obstacles(layout, page).filter((w) => w.type !== 'FOOTER' && !(w.y > d.height * 0.8)).map((w) => w.y + (w.type === 'TABLE' || w.type === 'SUBFORM' || w.background || w.borderWidth ? w.height : Math.max(usedHeight(w), w.auto ? 0 : w.height - 4 * MM))));
}
export const usedHeight = (w: LayoutWindow): number => Math.max(0, ...childrenOf(w).map((e) => (e.y ?? 0) + elementSize(e).h));

/** The area a section really takes: an automatic one is only as large as what is in it. */
export function occupied(w: LayoutWindow): Box {
  const list = w.auto ? childrenOf(w).filter((e) => typeof e.x === 'number') : [];
  return list.length ? boundsOf(list.map((e) => { const s = elementSize(e); return { x: w.x + e.x!, y: w.y + (e.y ?? 0), w: s.w, h: s.h }; })) : { x: w.x, y: w.y, w: w.width, h: w.height };
}
export const isFree = (layout: Layout, page: number, b: Box, gap = 0): boolean => obstacles(layout, page).every((w) => { const o = occupied(w); return !overlap(o.x - gap, o.x + o.w + gap, b.x, b.x + b.w) || !overlap(o.y, o.y + o.h, b.y, b.y + b.h); });

/** The next free place for something that was clicked, not dragged. `full`: there is none, it lies on top of others. */
export function freeSpot(layout: Layout, page: number, size: { w: number; h: number }, type?: WindowType, rowsEnd?: (w: LayoutWindow) => number): { x: number; y: number; full?: boolean } {
  const d = pageDims(layout), m = pageMargin(layout), right = round2(m.left + roomBetweenMargins(layout)); // whole millimetres
  const x = type === 'TOTALS' ? right - size.w : m.left;
  if (type === 'FOOTER') return { x, y: round2(d.height - m.bottom - size.h) };
  const top = obstacles(layout, page).filter((w) => w.y < m.top + size.h && w.y + w.height > m.top);
  if (type === 'HEADER' && !top.length) return { x, y: m.top };
  const end = contentEnd(layout, page);
  const footer = Math.min(d.height - m.bottom, ...obstacles(layout, page).filter((w) => w.type === 'FOOTER' || w.y > d.height * 0.8).map((w) => w.y));
  if (type && end) {
    // beside the last section when there is room, e.g. the payment next to the totals
    const last = obstacles(layout, page).filter((w) => w.type !== 'TABLE' && w.type !== 'HEADER' && w.y < footer).sort((a, b) => occupied(b).y + occupied(b).h - occupied(a).y - occupied(a).h)[0];
    for (const at of last ? [m.left, right - size.w] : []) if (occupied(last).y + size.h <= footer + 0.5 && isFree(layout, page, { x: at, y: occupied(last).y, ...size }, 3 * MM)) return { x: round2(at), y: round2(occupied(last).y) };
  }
  const y = end ? end + 5 * MM : m.top, middle = Math.max(m.top, (d.height - size.h) / 2);
  if (y + size.h <= footer + 0.5) return { x, y: round2(y) };
  // no room left below the content: the gap closest to the middle of the page, otherwise below the rows of a table
  for (const rows of rowsEnd ? [undefined, rowsEnd] : [undefined]) {
    const boxes = obstacles(layout, page).map((w) => { const o = occupied(w); return rows && w.type === 'TABLE' ? { ...o, h: rows(w) + 3 * MM - o.y } : o; }), spots: { x: number; y: number }[] = [];
    for (const sx of [x, (d.width - size.w) / 2, right - size.w]) for (let sy = m.top; sy + size.h <= footer + 0.5; sy += 2.5 * MM) if (sx >= 0 && boxes.every((o) => !overlap(o.x - 2 * MM, o.x + o.w + 2 * MM, sx, sx + size.w) || !overlap(o.y - MM, o.y + o.h + MM, sy, sy + size.h))) spots.push({ x: round2(sx), y: round2(sy) });
    if (spots.length) return spots.sort((a, b) => Math.abs(a.y - middle) - Math.abs(b.y - middle))[0];
  }
  return { x, y: round2(middle), full: true };
}

/** Headers and footers jump to the edge of the page they belong to. */
export function pullToEdge(layout: Layout, page: number, type: WindowType | undefined, b: Box): { x: number; y: number } | null {
  const d = pageDims(layout), m = pageMargin(layout);
  if (type === 'FOOTER' && b.y > d.height / 2) return { x: b.x, y: round2(d.height - m.bottom - b.h) };
  if (type === 'HEADER' && b.y < d.height / 4 && !obstacles(layout, page).some((w) => overlap(w.y, w.y + w.height, m.top, m.top + b.h))) return { x: b.x, y: m.top };
  return null;
}

/** Room for an element below the others in a section; null when it is full. */
export function roomIn(w: LayoutWindow, size: { w: number; h: number }): { x: number; y: number } | null {
  const y = childrenOf(w).length ? usedHeight(w) + 2 * MM : 0;
  return y + size.h <= contentHeight(w) + 0.5 && size.w <= contentWidth(w) + 0.5 ? { x: round2(w.padding ?? 0), y: round2(y) } : null;
}

/** Moves an element to a place on the page (typed coordinates, arrow keys, alignment). */
export function moveTo(layout: Layout, page: number, windowId: string, elementId: string, x: number, y: number): EditorAction | null {
  const w = layout.windows.find((i) => i.id === windowId), el = w && childrenOf(w).find((e) => e.id === elementId);
  if (!w || !el) return null;
  const d = pageDims(layout), s = elementSize(el), top = pageTop(w, d.height), box = { ...clampInto({ x, y, ...s }, { x: 0, y: top, w: d.width, h: d.height }), ...s };
  const inside = box.x >= w.x - 0.5 && box.y >= w.y - 0.5 && box.x + box.w <= w.x + contentWidth(w) + 0.5 && box.y + box.h <= w.y + contentHeight(w) + 0.5;
  if (!w.auto || inside || w.repeatOnEveryPage || top) {
    const at = w.auto ? box : clampInto(box, { x: w.x, y: w.y, w: contentWidth(w), h: contentHeight(w) });
    return { type: 'update-element', windowId, elementId, patch: { x: round2(at.x - w.x), y: round2(at.y - w.y) } };
  }
  // out of an automatic section: a new one at the new place
  const next = sectionAround(layout, page, box, childrenOf(w).length === 1 ? w.id : undefined);
  return { type: 'update-items', add: [next], elements: [{ windowId, id: elementId, to: next.id, patch: { x: round2(box.x - next.x), y: round2(box.y - next.y) } }] };
}

/** An automatic section that holds only this element, so that it can have settings of its own. */
export function ownSection(layout: Layout, page: number, windowId: string, elementId: string, patch: Partial<LayoutWindow>): EditorAction | null {
  const w = layout.windows.find((i) => i.id === windowId), el = w && childrenOf(w).find((e) => e.id === elementId);
  if (!w || !el) return null;
  if (childrenOf(w).length === 1 || !w.auto) return { type: 'update-window', id: w.id, patch };
  const s = elementSize(el), x = w.x + (el.x ?? 0), y = (w.own && pageTop(w, pageDims(layout).height) ? w.own.y : w.y) + (el.y ?? 0);
  const next = withChildren({ id: nextWindowId(layout), type: 'FREE_SECTION', auto: true, x: round2(x), y: round2(y), width: round2(Math.max(5, s.w)), height: round2(Math.max(5, s.h)), ...(page > 1 ? { page } : {}), ...patch }, []);
  return { type: 'update-items', add: [next], elements: [{ windowId, id: elementId, to: next.id, patch: { x: 0, y: 0 } }] };
}
