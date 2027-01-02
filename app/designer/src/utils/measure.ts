import LineBreaker from 'linebreak';
import type { LayoutElement } from '../core/types';
import { isBoxed } from '../core/types';
import { buildOf, textWidth, type Face } from './geometry';

/**
 * Line breaks, font sizes and heights exactly as lib/pdfkit-renderer.js chooses them.
 * Everything in points.
 */

type Lines = Face & Pick<LayoutElement, 'lineHeight'>;
/** Distance of two lines. */
export const lineStep = (fs: number, el: Lines): number => fs * (el.lineHeight && el.lineHeight > 0 ? el.lineHeight : buildOf(el).line + 0.35);
/** From the top of the first line to the lowest letter of the last one. */
export const inkHeight = (lines: number, fs: number, el: Lines): number => (lines - 1) * lineStep(fs, el) + fs * (buildOf(el).line - 0.231);

const known = new Map<string, string[]>();
/** The parts of a line between which it may break, found by the same library as in the PDF. The space belongs to the word before it. */
function pieces(line: string): string[] {
  let out = known.get(line);
  if (out) return out;
  const breaker = new LineBreaker(line);
  let from = 0;
  out = [];
  for (let b = breaker.nextBreak(); b; b = breaker.nextBreak()) if (b.position > from) { out.push(line.slice(from, b.position)); from = b.position; }
  if (known.size > 5000) known.clear();
  known.set(line, out);
  return out;
}

/** A line that fills its width exactly fits, here as in the PDF, however the widths of its words were added up. */
export const TIE = 0.0003;
/** A place where a word may break. Only the one at the end of a line is printed. */
const SHY = '\u00ad';

export interface Line { text: string; /** last line of its paragraph: not stretched when justified */ last: boolean }
export function breakLines(text: string, el: Face, fs: number, room: number): Line[] {
  const width = room + TIE, out: Line[] = [], after = el.letterSpacing ?? 0; // the PDF counts the space behind the last letter of a word, too
  for (const para of text.split('\n')) {
    let line = '', used = 0;
    for (let word of pieces(para)) {
      let w = textWidth(word, el, fs) + after;
      // wider than a whole line: it is cut, beginning in the space that is left on this one
      while (w > width) {
        let n = 0;
        for (let hi = word.length - 1; n < hi;) { const mid = (n + hi + 1) >> 1; if (textWidth(word.slice(0, mid), el, fs) + after <= width - used) n = mid; else hi = mid - 1; }
        if (!n && !used) n = 1;
        out.push({ text: line + word.slice(0, n), last: true });
        line = ''; used = 0;
        word = word.slice(n);
        w = textWidth(word, el, fs) + after;
        if (word.length < 2) break;
      }
      if (line && used + w + (word.endsWith(SHY) ? textWidth('-', el, fs) + after : 0) > width) { out.push({ text: line, last: false }); line = ''; used = 0; }
      line += word;
      used += w;
    }
    out.push({ text: line, last: true });
  }
  return out.map((l, i) => ({ ...l, text: (i < out.length - 1 ? l.text.replace(/\u00ad$/, '-') : l.text).replace(/\u00ad/g, '').trimEnd() })); // at the end of a text nothing breaks
}

/** One line, cut with "…" when it is too long. */
export function oneLine(text: string, el: Face, fs: number, width: number): string {
  const str = text.replace(/\s*\n\s*/g, ' ').replace(/\u00ad/g, '');
  if (!str || textWidth(str, el, fs) <= width + 0.1) return str;
  let lo = 0, hi = str.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (textWidth(`${str.slice(0, mid).trimEnd()}…`, el, fs) <= width + TIE) lo = mid; else hi = mid - 1;
  }
  return `${str.slice(0, lo).trimEnd()}…`;
}

const MAX_SHRINK = 4, MIN_FONT = 6, STEP = 0.5;
export interface Fitted { fontSize: number; lines: Line[]; /** how much taller the text is than the layout expects */ extra: number; height: number }

/** Up to 4 pt smaller, otherwise several lines in the original size. */
export function fitText(el: LayoutElement, text: string): Fitted {
  const fs0 = el.fontSize ?? 10, boxed = isBoxed(el), pad = boxed ? el.padding ?? 0 : 0;
  const planned = el.binding ? 1 : (el.text ?? '').split('\n').length;
  if (!el.width) { // only the line breaks in the text count
    const lines = text.split('\n').map((x) => ({ text: x, last: true })), need = inkHeight(lines.length, fs0, el) + 2 * pad;
    return { fontSize: fs0, lines, extra: Math.max(0, need - ((boxed && el.height) || inkHeight(planned, fs0, el) + 2 * pad)), height: Math.max((boxed && el.height) || 0, need) };
  }
  const width = Math.max(1, el.width - 2 * pad), line1 = width - 1 + TIE;
  const fittable = (el.type === 'TEXT' || el.type === 'CURRENT_DATE') && el.label === undefined;
  let fs = fs0;
  if (fittable && el.overflow !== 'cut' && textWidth(text, el, fs0) > line1) {
    const floor = Math.max(MIN_FONT, fs0 - MAX_SHRINK);
    if (el.overflow !== 'wrap') while (fs - STEP >= floor && textWidth(text, el, fs) > line1) fs -= STEP;
    if (textWidth(text, el, fs) > line1) {
      // it has to wrap: back to the readable size, but a single long word still gets smaller instead of being broken apart
      const words = text.split(/[\s-]+/).join('\n');
      for (fs = fs0; fs > MIN_FONT && textWidth(words, el, fs) > line1;) fs -= STEP;
    }
  }
  let lines = breakLines(text, el, fs, width);
  const ink = inkHeight(lines.length, fs, el);
  if (boxed && el.overflow === 'cut') {
    const room = Math.max(fs, (el.height ?? 0) - 2 * pad), max = 1 + Math.max(0, Math.floor((room - inkHeight(1, fs, el)) / lineStep(fs, el) + 0.001));
    if (lines.length > max) {
      let end = lines[max - 1].text;
      while (end && textWidth(`${end}…`, el, fs) + (el.letterSpacing ?? 0) > width + TIE) end = end.slice(0, -1).trimEnd();
      lines = [...lines.slice(0, max - 1), { text: `${end}…`, last: true }];
    }
    return { fontSize: fs, lines, extra: 0, height: Math.max(el.height ?? 0, 2 * pad + fs) };
  }
  if (!fittable) return { fontSize: fs, lines, extra: 0, height: ink };
  if (!boxed) return { fontSize: fs, lines, extra: Math.max(0, (lines.length - planned) * lineStep(fs, el)), height: ink };
  const need = ink + 2 * pad;
  return { fontSize: fs, lines, extra: Math.max(0, need - (el.height || inkHeight(planned, fs, el) + 2 * pad)), height: Math.max(el.height ?? 0, need) };
}

/** How high a text is without the lines that only these data need. */
export function plannedHeight(el: LayoutElement): number {
  const boxed = isBoxed(el), lines = el.binding ? 1 : (el.text ?? '').split('\n').length;
  return (boxed && el.height) || inkHeight(lines, el.fontSize ?? 10, el) + (boxed ? 2 * (el.padding ?? 0) : 0);
}

/** A note box becomes as tall as its text needs. */
export function fitNote(el: LayoutElement, text: string): Fitted {
  const fs = el.fontSize ?? 10, pad = el.padding ?? 8, accent = el.accentWidth ?? 3, before = el.height || 40;
  const lines = breakLines(text, { ...el, letterSpacing: undefined }, fs, Math.max(1, (el.width || 120) - 2 * pad - accent)); // a note has no letter spacing of its own
  const needed = lines.length * fs * buildOf(el).line;
  const height = needed + pad <= before ? before : needed + 2 * pad;
  return { fontSize: fs, lines, extra: height - before, height };
}

/** Elements below a text that became taller move down by the same amount. Returns the shift of every element. */
export function pushDown(items: { el: LayoutElement; extra: number }[]): number[] {
  const y = items.map((i) => i.el.y ?? 0);
  const order = items.map((_, i) => i).filter((i) => items[i].extra > 0.01).sort((a, b) => y[a] - y[b]);
  for (const g of order) {
    const at = y[g], x0 = items[g].el.x ?? 0, x1 = x0 + (items[g].el.width ?? 0);
    items.forEach((it, i) => {
      if (i === g || y[i] <= at + 1.5) return;
      const a = it.el.x ?? 0, b = a + (it.el.width ?? 0);
      if (a < x1 && x0 < b) y[i] += items[g].extra;
    });
  }
  return y.map((v, i) => v - (items[i].el.y ?? 0));
}

/**
 * The same in a section with `flow`: what stands below something that got taller gives way, and keeps its distance to it up to 12 pt.
 * A rectangle (or a vertical line) grows with the texts in it. It ends below the last one, with up to 8 pt of the space that was there,
 * and the ones beside it with the same height stay as high as it is. The same rules as spread() in lib/pdfkit-renderer.js.
 * `height` is the height as planned. Returns how far each element moves and how much higher it gets.
 */
export function spread(items: { el: LayoutElement; extra: number; width: number; height: number }[]): { dy: number; grow: number }[] {
  interface Item { box: boolean; top: number; bottom: number; x0: number; x1: number; extra: number; shift?: number; low?: number }
  const all: Item[] = items.map(({ el, extra, width, height }) => {
    const box = (el.type === 'RECTANGLE' || (el.type === 'LINE' && el.orientation === 'vertical')) && !el.rotation && (el.height ?? 0) > 0, x0 = el.x ?? 0, top = el.y ?? 0;
    return { box, top, bottom: top + height, x0, x1: x0 + (el.width || (box ? 1 : width)), extra };
  });
  if (!all.some((i) => i.extra > 0.01)) return all.map(() => ({ dy: 0, grow: 0 }));
  const twin = (a: Item, b: Item) => b.box && Math.abs(a.top - b.top) < 1 && Math.abs(a.bottom - b.bottom) < 1;
  const inside = (i: Item, a: Item) => i.top >= a.top - 1 && i.bottom <= a.bottom + 1 && (i.x0 + i.x1) / 2 > a.x0 && (i.x0 + i.x1) / 2 < a.x1 && !twin(a, i);
  const boxesOf = new Map(all.map((i) => [i, all.filter((a) => a.box && a !== i && inside(i, a))]));
  // what stands below a box only looks at the box, not at the texts in it
  const above = (a: Item, b: Item) => a !== b && a.x0 < b.x1 && b.x0 < a.x1 && (a.box ? b.top >= a.bottom - 1.5 && b.top > a.top : b.top > a.top + 1.5) && !boxesOf.get(a)!.some((r) => b.top >= r.bottom - 1.5);
  const shift = (b: Item): number => {
    if (b.shift === undefined) { b.shift = 0; b.shift = Math.max(0, ...all.filter((a) => above(a, b)).map((a) => low(a) + Math.min(12, b.top - a.bottom) - b.top)); }
    return b.shift;
  };
  const low = (a: Item): number => { // where it ends now
    if (a.low !== undefined) return a.low;
    a.low = a.bottom;
    if (!a.box) return (a.low = a.bottom + shift(a) + a.extra);
    const same = all.filter((b) => twin(a, b)), ends = same.flatMap((r) => {
      const list = all.filter((i) => boxesOf.get(i)!.includes(r)), space = Math.max(0, Math.min(8, r.bottom - Math.max(...list.map((i) => i.bottom))));
      return [r.bottom + shift(r), ...(list.length ? list.map((i) => low(i) + space) : [])];
    });
    for (const r of same) r.low = Math.max(...ends);
    return a.low;
  };
  return all.map((a) => { const dy = shift(a), more = low(a) - a.bottom - dy; return { dy, grow: a.box && more > 0.01 ? more : 0 }; });
}
