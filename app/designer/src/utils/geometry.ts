import type { Layout, LayoutElement, LayoutWindow } from '../core/types';
import { childrenOf, contentWidth, elementSize, pageMargin } from '../core/types';
import { gridStep, round2, tidy } from '../core/units';

/** Snapping and text fitting for the canvas. Everything is in page points. */

export interface Box { x: number; y: number; w: number; h: number }
/** Alignment lines: edges line up with edges (v, h), centers with centers (cv, ch). */
export interface Lines { v: number[]; h: number[]; cv: number[]; ch: number[] }

export const toGrid = (v: number, grid: boolean, origin = 0): number =>
  grid ? round2(Math.round((v - origin) / gridStep()) * gridStep() + origin) : round2(tidy(v - origin) + origin);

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
  const m = pageMargin(layout);
  const l: Lines = { v: [dims.width / 2, m.left, dims.width - m.right], h: [dims.height / 2, m.top, dims.height - m.bottom], cv: [], ch: [] }; // two columns meet in the middle of the page
  addBox(l, { x: 0, y: 0, w: dims.width, h: dims.height });
  for (const w of layout.windows) if (!except.has(w.id) && onPage(w, page)) addBox(l, { x: w.x, y: w.y, w: w.width, h: w.height });
  return withGuides(layout, l);
}

/** Lines an element can align with: its window, the other elements in it, ruler guides. */
export function elementLines(layout: Layout, win: LayoutWindow, height: number, except: Set<string>): Lines {
  const l: Lines = { v: [], h: [], cv: [], ch: [] };
  addBox(l, { x: win.x, y: win.y, w: contentWidth(win), h: height });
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

export const fits = (b: Box, room: Box): boolean => b.x >= room.x - 0.5 && b.y >= room.y - 0.5 && b.x + b.w <= room.x + room.w + 0.5 && b.y + b.h <= room.y + room.h + 0.5;
export function boundsOf(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

/* ── text, measured like the PDF ───────────────────────────────────────── */

/* 'PrintFlow Symbols' has the characters that the others lack, as in the PDF: runs() in lib/pdf-doc.js */
const FAMILIES: Record<string, string> = {
  Helvetica: "Helvetica, Arial, 'Liberation Sans', 'PrintFlow Symbols', sans-serif",
  Georgia: "'Times New Roman', Times, 'Liberation Serif', 'PrintFlow Symbols', serif", // the PDF prints Georgia as Times
  'Times New Roman': "'Times New Roman', Times, 'Liberation Serif', 'PrintFlow Symbols', serif",
  'Courier New': "'Courier New', Courier, 'Liberation Mono', 'PrintFlow Symbols', monospace"
};
const own = new Map<string, Build>(); // the fonts of the user
let offered: Set<string> | null = null;
/** The fonts that come with PrintFlow. */
export const knowFonts = (names: string[]): void => { offered = new Set(names); forgetWidths(); };
/** The family a text is printed with: one that PrintFlow does not know becomes Helvetica. */
const familyOf = (name = 'Helvetica'): string => (name in FAMILIES || own.has(name) || !offered || offered.has(name) ? name : 'Helvetica');
export const fontStack = (family?: string): string => { const f = familyOf(family); return FAMILIES[f] ?? `'${f}', ${FAMILIES.Helvetica}`; };

let ctx: CanvasRenderingContext2D | null = null;
const context = () => { ctx = ctx ?? document.createElement('canvas').getContext('2d'); return ctx; };
export type Face = Pick<LayoutElement, 'bold' | 'italic' | 'fontFamily' | 'letterSpacing'>;
const cssFont = (el: Face) => `${el.italic ? 'italic ' : ''}${el.bold ? 'bold ' : ''}100px ${fontStack(el.fontFamily)}`;

/** Where the PDF puts the letters of a font, in multiples of the font size: the first baseline below the top of a text, the height of a line without and with the space it has by itself. */
export interface Build { rise: number; high: number; line: number }
const HOUSE: Build = { rise: 0.718, high: 0.925, line: 1.156 }; // Helvetica, and every font that comes with PrintFlow
/** Widths, kerning and heights of Helvetica, Times and Courier, see metrics() in lib/fonts.js. */
const standard = new Map<string, { build: Build; w: Record<string, number>; k: Map<string, number> }>();
let asked: Promise<boolean> | null = null;
/** With them a line breaks where it does in the PDF, whatever fonts this computer has. Without them the browser measures. */
export const loadMetrics = (): Promise<boolean> => (asked ??= fetch('/api/v1/fonts/metrics.json').then(async (r) => {
  if (!r.ok) return false;
  const all = await r.json() as Record<string, Build & { as?: string; w?: Record<string, number>; k?: Record<string, Record<string, string>> }>;
  for (const [name, { rise, high, line, as, w, k: pairs }] of Object.entries(all)) {
    const same = as && standard.get(as), k = new Map<string, number>();
    for (const [a, moves] of Object.entries(pairs ?? {})) for (const [by, letters] of Object.entries(moves)) for (const b of letters) k.set(a + b, Number(by));
    standard.set(name, { build: { rise, high, line }, w: same ? same.w : w ?? {}, k: same ? same.k : k });
  }
  forgetWidths();
  return true;
}).catch(() => { asked = null; return false; }));
const TIMES = ['Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic'];
const STANDARD: Record<string, string[]> = {
  Helvetica: ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique'], 'Times New Roman': TIMES, Georgia: TIMES, 'Courier New': ['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique']
};
/** The standard font the PDF prints this face with; others come with PrintFlow or from the user, and the browser has the same file. */
const standardOf = (el: Face) => (el.fontFamily && own.has(el.fontFamily) ? undefined : standard.get(STANDARD[familyOf(el.fontFamily)]?.[(el.bold ? 1 : 0) + (el.italic ? 2 : 0)] ?? ''));
export const buildOf = (el: Face): Build => (el.fontFamily && own.get(el.fontFamily)) || standardOf(el)?.build || HOUSE;
/** The heights of a font file (TTF, OTF), which the PDF uses as they are. */
export function learnFont(name: string, file: ArrayBuffer): void {
  const d = new DataView(file), at = new Map<string, number>();
  for (let i = 0; i < d.getUint16(4); i++) { const p = 12 + i * 16; at.set(String.fromCharCode(d.getUint8(p), d.getUint8(p + 1), d.getUint8(p + 2), d.getUint8(p + 3)), d.getUint32(p + 8)); }
  const head = at.get('head'), hhea = at.get('hhea');
  if (head === undefined || hhea === undefined) return;
  const em = d.getUint16(head + 18), rise = d.getInt16(hhea + 4) / em, high = rise - d.getInt16(hhea + 6) / em;
  own.set(name, { rise, high, line: high + d.getInt16(hhea + 8) / em });
  forgetWidths();
}
export const forgetFont = (name: string): void => { own.delete(name); forgetWidths(); };

const widths = new Map<string, number>(); // font and text -> width at 100 px
export const forgetWidths = (): void => { widths.clear(); baselines.clear(); }; // a font finished loading
function rawWidth(text: string, font: string, el: Face): number {
  const key = `${font}|${text}`;
  let w = widths.get(key);
  if (w === undefined) {
    const m = standardOf(el), c = context();
    if (m) { let sum = 0; for (let i = 0; i < text.length; i++) sum += m.w[text[i]] + (m.k.get(text.slice(i, i + 2)) ?? 0); if (!Number.isNaN(sum)) w = sum / 10; } // a letter it does not have: not a number
    if (w === undefined) {
      if (!c) return text.length * 50;
      c.font = font;
      if ('fontKerning' in c) c.fontKerning = 'normal'; // also between a letter and the space behind it
      w = 0;
      for (const word of text.match(/[^ ]* ?/g)!) if (word) w += c.measureText(word).width; // word by word, like the PDF: no kerning across a space
    }
    if (widths.size > 20000) widths.clear();
    widths.set(key, w);
  }
  return w;
}
/** Width of the widest line in points. */
export function textWidth(text: string, el: Face, fontSize: number): number {
  const font = cssFont(el), space = el.letterSpacing ?? 0;
  let max = 0;
  for (const line of text.replace(/\u00ad/g, '').split('\n')) max = Math.max(max, rawWidth(line, font, el) * fontSize / 100 + space * Math.max(0, line.length - 1));
  return max;
}

/**
 * Makes a line of SVG text as long as it is in the PDF: every computer spaces the letters a little differently, and letter-spacing
 * would leave a gap behind the last one. `width`: of a justified line.
 */
export const printedLength = (text: string, el: Face, fontSize: number, width?: number): { textLength?: number; lengthAdjust?: 'spacing' | 'spacingAndGlyphs' } =>
  (text.length > 1 ? { textLength: width ?? textWidth(text, el, fontSize), lengthAdjust: width || el.letterSpacing ? 'spacing' : 'spacingAndGlyphs' } : {});

const baselines = new Map<string, number>();
/**
 * The browser centres each line by the metrics of the font. This is the margin (in em) that
 * moves the text of an HTML field to where the PDF has it.
 */
export function topShift(el: Face, lineHeight: number): number {
  const key = `${el.fontFamily}|${!!el.bold}|${!!el.italic}`;
  let centre = baselines.get(key);
  if (centre === undefined) {
    const c = context();
    if (!c) return -0.38;
    c.font = cssFont(el);
    const m = c.measureText('Hg');
    centre = ((m.fontBoundingBoxAscent ?? 90) - (m.fontBoundingBoxDescent ?? 21)) / 200;
    baselines.set(key, centre);
  }
  return buildOf(el).rise - (lineHeight / 2 + centre);
}
