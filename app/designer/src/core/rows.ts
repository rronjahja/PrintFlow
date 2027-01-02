import { formatValue, printable, resolveValue, withoutDoc } from './values';
import { evaluate, truthy } from './expr';
import { artSize, ready, rowsOf, type Ready, type SheetData } from './sheet';
import { isTextual, perRow, subformItemHeight, type LayoutElement, type LayoutWindow, type RowRule, type TableColumn } from './types';
import { textWidth, type Face } from '../utils/geometry';
import { breakLines, lineStep, oneLine, TIE, type Line } from '../utils/measure';

/** How high the rows of a table are: measureRow of lib/pdfkit-renderer.js and lib/table-layout.js, in points. */

const NUMERIC = new Set(['currency', 'number', 'percentage']);
export const alignOf = (c: TableColumn) => c.align ?? (NUMERIC.has(c.format ?? '') ? 'right' : 'left');
const fitting = (fs: number) => (fs > 9 ? fs * 1.156 + 5.6 : 0);

export function tableLook(win: LayoutWindow) {
  const s = win.tableStyle ?? {}, fs = (s.fontSize ?? 0) > 0 ? s.fontSize! : 9;
  const look = { ...s, fs, headSize: (s.headerSize ?? 0) > 0 ? s.headerSize! : fs, pad: (s.padding ?? -1) >= 0 ? s.padding! : 4 };
  const base = Math.max((win.rowHeight ?? 0) > 4 ? win.rowHeight! : 16, fitting(fs));
  const mode = win.header ?? (win.repeatHeader === false ? 'none' : 'every');
  const head = mode === 'none' ? 0 : Math.max((s.headerHeight ?? 0) > 4 ? s.headerHeight! : base, fitting(look.headSize));
  return { look, base, head };
}
export const columnWidths = (win: LayoutWindow): number[] => {
  const w = (win.columns ?? []).map((c) => c.width || 60), k = win.width / (w.reduce((a, b) => a + b, 0) || win.width);
  return w.map((x) => x * k);
};

export interface Cell { text: string; fs: number; face: Face; lines: Line[]; extra: number; sub?: unknown[]; state?: 'missing' | 'name' }
export interface Row { cells: Cell[]; mark: Partial<RowRule>; height: number }

const nestedHeight = (sub: NonNullable<TableColumn['subtable']>, rows: unknown[]) => { const h = (sub.rowHeight ?? 0) > 4 ? sub.rowHeight! : 16; return (sub.repeatHeader === false ? 0 : h) + Math.max(rows.length, 1) * h; };
const holds = (when: string, row: unknown) => { try { return truthy(evaluate(when, row)); } catch { return false; } };

function measureRow(win: LayoutWindow, row: unknown, widths: number[], s: SheetData): Row {
  const { look, base } = tableLook(win), wrap = win.wrap !== false;
  const mark: Partial<RowRule> = s.names ? {} : (win.rowRules ?? []).find((r) => r.when && holds(r.when, row)) ?? {};
  let nested = 0, extra = 0;
  const cells = (win.columns ?? []).map((c, i): Cell => {
    const face: Face = { fontFamily: look.fontFamily, bold: c.bold || mark.bold, italic: c.italic };
    const value = c.binding ? resolveValue(row, c.binding) : undefined;
    if (c.subtable?.columns) {
      const sub = Array.isArray(value) ? value : [];
      nested = Math.max(nested, nestedHeight(c.subtable, sub) + 4);
      return { text: '', fs: 8, face, lines: [], extra: 0, sub };
    }
    const width = Math.max(1, widths[i] - 2 * look.pad), name = s.names || (c.binding && value === undefined);
    const text = name ? (c.binding ? `{${withoutDoc(c.binding)}}` : '') : printable(formatValue(value, c, s));
    let fs = look.fs;
    if (!wrap) return { text: oneLine(text, face, fs, width), fs, face, lines: [], extra: 0, state: s.names ? 'name' : name ? 'missing' : undefined };
    const words = text.split(/[ \n-]/).join('\n');
    while (fs > 6 && textWidth(words, face, fs) > width + TIE) fs -= 0.5;
    const lines = breakLines(text, face, fs, width), more = (lines.length - 1) * lineStep(fs, face);
    extra = Math.max(extra, more);
    return { text, fs, face, lines, extra: more, state: s.names ? 'name' : name ? 'missing' : undefined };
  });
  return { cells, mark, height: Math.max(base, nested) + extra };
}

/** The rows that fit into the table, and how many follow on the next pages. */
export function tableRows(win: LayoutWindow, s: SheetData) {
  const all = rowsOf(win, s), widths = columnWidths(win), { head, base } = tableLook(win), totals = (win.columns ?? []).some((c) => c.total);
  // without data the designer still shows what a row will look like
  const source = s.names || !all.length ? [all[0] ?? {}] : all;
  const rows: Row[] = [];
  let used = 0, hidden = 0;
  const fixed = !win.grow, room = Math.max(1, win.height - head) + (fixed ? 1 : 0.5); // a frame that does not go on on the next page cuts through the row at its edge
  for (let i = 0; i < source.length; i++) {
    const r = measureRow(win, source[i], widths, s.names || !all.length ? { ...s, names: true } : s);
    if (rows.length && used + r.height > room) { if (!fixed || used > room) { hidden += source.length - i; break; } hidden += 1; }
    rows.push(r);
    used += r.height;
  }
  if (totals && !hidden && win.grow && rows.length > 1 && used + base > room) { hidden = 1; rows.pop(); } // the totals stay with the last row
  const sums = totals && (fixed ? used < room : !hidden);
  if (totals && fixed && used + base > room) hidden += 1;
  return { rows, all, widths, head, base, hidden, totals: sums, end: head + rows.reduce((a, r) => a + r.height, 0) + (sums ? base : 0) };
}

/** How high an area of this `height` that grows has to be, so that nothing in it is cut off; highEnough() of lib/pdfkit-renderer.js. */
function highEnough(items: Ready[], height: number, space: number): number {
  const ends = items.filter((r) => !r.faded && !r.stacked && typeof r.el.y === 'number').map((r) => { const more = (r.fit?.extra ?? 0) + (r.grow ?? 0) + r.dy, now = r.el.y! + r.dy + artSize(r).h; return { now: more > 0.5 || now > height + 0.5 ? now : 0, planned: now - more }; });
  return Math.max(height, Math.max(0, ...ends.map((e) => e.now)) + Math.max(0, Math.min(space, height - Math.max(0, ...ends.map((e) => e.planned)))));
}
/** Texts that are cut off or lie on the next entry, because their section or the entries of the list are not high enough. */
export function cutTexts(win: LayoutWindow, s: SheetData): LayoutElement[] {
  const data = s.names ? { ...s, names: false } : s, list = win.type === 'SUBFORM', out = new Map<string, LayoutElement>();
  if (win.type === 'TABLE' || (list && win.flow)) return [];
  for (const scope of list ? rowsOf(win, data).slice(0, 50) : [data.data]) {
    for (const r of ready(win, scope, data)) {
      // texts, and what longer texts have pushed out
      if (r.faded || (r.stacked && win.type === 'FOOTER') || !(isTextual(r.el.type) || r.el.type === 'CALLOUT' || (r.dy > 0.5 && r.el.type !== 'RECTANGLE'))) continue;
      if ((r.el.y ?? 0) + r.dy + artSize(r).h > (list ? subformItemHeight(win) : win.height) + 3) out.set(r.el.id, r.el);
    }
  }
  return [...out.values()];
}
/** The height of a section that grows with its texts. */
export function sectionHeight(win: LayoutWindow, s: SheetData, items = ready(win, s.data, s)): number {
  const stacked = items.filter((r) => r.stacked && !r.faded).map((r) => (r.el.y ?? 0) + artSize(r).h + 1);
  return Math.max(0, ...stacked, highEnough(items, win.height, win.background || (win.borderWidth ?? 0) > 0 ? 8 : 2));
}

/** Where the last thing in a section ends. `calm`: with the lines that are planned. */
export function contentEnd(win: LayoutWindow, s: SheetData, calm = false): number {
  return Math.max(0, ...ready(win, s.data, s).filter((r) => !r.faded).map((r) => (r.el.y ?? 0) + artSize(r).h + (calm ? -(r.fit?.extra ?? 0) - (r.grow ?? 0) : r.dy)));
}

/** The lines of a list, each with one or more entries side by side: how high they are and where they begin. Only those that fit into `room`, at least one. */
export function listLines(win: LayoutWindow, s: SheetData, room: number): { top: number; height: number }[] {
  const entries = rowsOf(win, s), one = subformItemHeight(win), side = perRow(win), out: { top: number; height: number }[] = [];
  let top = 0;
  for (let i = 0; i < Math.max(1, entries.length); i += side) {
    const height = win.flow ? Math.max(one, ...entries.slice(i, i + side).map((e) => highEnough(ready(win, e, s), one, Infinity))) : one;
    // like the PDF, a list with a fixed frame shows a line that reaches a few points over the edge
    if (out.length && top + height > room + 0.5) break;
    out.push({ top, height });
    top += height;
  }
  return out;
}

/** What a table needs at least: its titles and the first row, or the first line of a list. */
export function firstRow(win: LayoutWindow, s: SheetData): number {
  const rows = rowsOf(win, s), first = rows[0], table = win.type === 'TABLE';
  if (first === undefined) return table ? tableLook(win).head : 0;
  const { head, base } = tableLook(win), sums = rows.length === 1 && (win.columns ?? []).some((c) => c.total) ? base : 0; // they stay with the last row
  return table ? head + sums + measureRow(win, first, columnWidths(win), s).height : listLines(win, s, 0)[0].height;
}

/** The height that the rows of a table or the entries of a list take, at most about `room`. One row is always there. */
export function rowsHeight(win: LayoutWindow, s: SheetData, room: number): number {
  const data = s.names ? { ...s, names: false } : s;
  if (win.type === 'TABLE') return tableRows({ ...win, height: room, grow: true }, data).end;
  const last = listLines(win, data, room).pop()!;
  return last.top + last.height;
}
