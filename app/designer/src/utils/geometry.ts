import type { Layout, LayoutElement, LayoutWindow } from '../core/types';
import { childrenOf, elementSize } from '../core/types';

/** Snapping and text fitting for the canvas. Everything is in page points. */

export interface Box { x: number; y: number; w: number; h: number }
/** Alignment lines: edges line up with edges (v, h), centers with centers (cv, ch). */
export interface Lines { v: number[]; h: number[]; cv: number[]; ch: number[] }

const GRID = 5;
export const toGrid = (v: number, grid: boolean, origin = 0): number =>
  grid ? Math.round((v - origin) / GRID) * GRID + origin : Math.round(v);

export const onPage = (w: LayoutWindow, page: number): boolean => !!w.repeatOnEveryPage || (w.page || 1) === page;

const addBox = (l: Lines, b: Box) => {
  l.v.push(b.x, b.x + b.w);
  l.h.push(b.y, b.y + b.h);
  l.cv.push(b.x + b.w / 2);
  l.ch.push(b.y + b.h / 2);
};
const withGuides = (layout: Layout, l: Lines): Lines => {
  const { v = [], h = [] } = layout.page.guides ?? {};
  l.v.push(...v);
  l.h.push(...h);
  l.cv.push(...v);
  l.ch.push(...h);
  return l;
};

/** Lines a window can align with: page edges and center, other windows, ruler guides. */
export function windowLines(layout: Layout, dims: { width: number; height: number }, page: number, except: Set<string>): Lines {
  const l: Lines = { v: [dims.width / 2], h: [dims.height / 2], cv: [], ch: [] }; // two columns meet in the middle of the page
  addBox(l, { x: 0, y: 0, w: dims.width, h: dims.height });
  for (const w of layout.windows) if (!except.has(w.id) && onPage(w, page)) addBox(l, { x: w.x, y: w.y, w: w.width, h: w.height });
  return withGuides(layout, l);
}

/** Lines an element can align with: its window, the other elements in it, ruler guides. */
export function elementLines(layout: Layout, win: LayoutWindow, height: number, except: Set<string>): Lines {
  const l: Lines = { v: [], h: [], cv: [], ch: [] };
  addBox(l, { x: win.x, y: win.y, w: win.width, h: height });
  for (const e of childrenOf(win)) {
    if (except.has(e.id) || typeof e.x !== 'number' || typeof e.y !== 'number') continue;
    const s = elementSize(e);
    addBox(l, { x: win.x + e.x, y: win.y + e.y, w: s.w, h: s.h });
  }
  return withGuides(layout, l);
}

/** The line within `tol` that is closest to one of the edges. */
function nearest(edges: number[], lines: number[], tol: number): { line: number; d: number } | null {
  let best: { line: number; d: number } | null = null;
  for (const line of lines) for (const e of edges) {
    const d = line - e;
    if (Math.abs(d) <= tol && (!best || Math.abs(d) < Math.abs(best.d))) best = { line, d };
  }
  return best;
}

/** Moved boxes: the closest match of an edge or the center. At the same distance the edge wins. */
function nearestOfBox(start: number, size: number, edges: number[], centers: number[], tol: number) {
  const e = nearest([start, start + size], edges, tol);
  const c = nearest([start + size / 2], centers, tol);
  return !e || (c && Math.abs(c.d) < Math.abs(e.d)) ? c : e;
}

/** `lines` are the alignment lines that were hit (v = vertical, h = horizontal). */
export interface Snapped { x: number; y: number; lines: { v?: number; h?: number } }

/** Position of a moved box: a nearby line wins, otherwise the grid (counted from `origin`). */
export function snapBox(b: Box, lines: Lines, tol: number, grid: boolean, origin = { x: 0, y: 0 }): Snapped {
  const nx = nearestOfBox(b.x, b.w, lines.v, lines.cv, tol);
  const ny = nearestOfBox(b.y, b.h, lines.h, lines.ch, tol);
  return {
    x: nx ? b.x + nx.d : toGrid(b.x, grid, origin.x),
    y: ny ? b.y + ny.d : toGrid(b.y, grid, origin.y),
    lines: { v: nx?.line, h: ny?.line }
  };
}

/** One dragged edge (resizing). */
export function snapEdge(pos: number, lines: number[], tol: number, grid: boolean, origin: number): { pos: number; line?: number } {
  const n = nearest([pos], lines, tol);
  return n ? { pos: pos + n.d, line: n.line } : { pos: toGrid(pos, grid, origin) };
}

/** Keeps a box inside an area; an oversized box starts at its edge. */
export const clampInto = (b: Box, area: Box): { x: number; y: number } => ({
  x: Math.max(area.x, Math.min(b.x, area.x + area.w - b.w)),
  y: Math.max(area.y, Math.min(b.y, area.y + area.h - b.h))
});

export function boundsOf(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

/* ── text, measured like the PDF ───────────────────────────────────────── */

const FAMILIES: Record<string, string> = {
  Helvetica: "Helvetica, Arial, 'Liberation Sans', sans-serif",
  Georgia: "'Times New Roman', Times, 'Liberation Serif', serif", // the PDF prints Georgia as Times
  'Times New Roman': "'Times New Roman', Times, 'Liberation Serif', serif",
  'Courier New': "'Courier New', Courier, 'Liberation Mono', monospace"
};
export const fontStack = (family?: string): string => FAMILIES[family ?? 'Helvetica'] ?? `'${family}', ${FAMILIES.Helvetica}`;

let ctx: CanvasRenderingContext2D | null = null;
export function textWidth(text: string, el: Pick<LayoutElement, 'bold' | 'italic' | 'fontFamily'>, fontSize: number): number {
  ctx = ctx ?? document.createElement('canvas').getContext('2d');
  if (!ctx) return text.length * fontSize * 0.5;
  ctx.font = `${el.italic ? 'italic ' : ''}${el.bold ? 'bold ' : ''}100px ${fontStack(el.fontFamily)}`;
  return Math.max(...text.split('\n').map((t) => ctx!.measureText(t).width)) * fontSize / 100;
}

/** Same rule as fitAndReflowAbsolute in lib/pdfkit-renderer.js: up to 4 pt smaller, otherwise wrap in the original size. */
export function fitText(text: string, el: LayoutElement): { fontSize: number; wrap: boolean } {
  const fs0 = el.fontSize ?? 10;
  if (!el.width || textWidth(text, el, fs0) <= el.width - 1) return { fontSize: fs0, wrap: false };
  for (let fs = fs0 - 0.5; fs >= Math.max(6, fs0 - 4); fs -= 0.5) {
    if (textWidth(text, el, fs) <= el.width - 1) return { fontSize: fs, wrap: false };
  }
  return { fontSize: fs0, wrap: true };
}
