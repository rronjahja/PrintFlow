import { createContext, useContext } from 'react';
import { buildOf, textWidth } from '../utils/geometry';
import { breakLines, fitNote, fitText, inkHeight, lineStep, oneLine, pushDown, spread, type Fitted } from '../utils/measure';
import { evaluate, truthy } from './expr';
import { t } from './i18n';
import type { Theme } from './theme';
import type { LayoutElement, LayoutWindow } from './types';
import { childrenOf, contentWidth, isBoxed, isTextual } from './types';
import { changeCase, entryScope, fillText, formatValue, mainSource, printable, resolveValue, todayIso, withNames, withoutDoc } from './values';

/** What the sheet needs to show the document with the sample data. */
export interface SheetData {
  data: unknown;
  locale: string;
  currency: string;
  theme?: Theme;
  /** show {field.names} instead of their values */
  names: boolean;
  page: number;
  pages: number;
  /** changes when a font has finished loading: everything is measured again */
  fonts: number;
}
export const SheetContext = createContext<SheetData>({ data: {}, locale: 'de-DE', currency: 'EUR', names: false, page: 1, pages: 1, fonts: 0 });
export const useSheet = (): SheetData => useContext(SheetContext);

/** value: from the data. name: a field name. missing: the data has no such field. empty: nothing to show yet. */
export interface Shown { text: string; state: 'text' | 'value' | 'name' | 'missing' | 'empty' }

/** Texts with {{fields}}, letter for letter; for codes. */
export const content = (text: string | undefined, scope: unknown, s: SheetData): string =>
  (!text ? '' : s.names ? withNames(text) : fillText(text, scope, s));
/** The same as it is printed; for labels and titles, too. */
export const filled = (text: string | undefined, scope: unknown, s: SheetData): string => printable(content(text, scope, s));

/** The text an element shows; the same rules as resolveText in lib/pdfkit-renderer.js. */
export function shownText(el: LayoutElement, scope: unknown, s: SheetData): Shown {
  if (el.type === 'PAGE_NUMBER') return { text: filled(el.text || 'Page {{page}} of {{pages}}', scope, s), state: 'text' };
  if (el.type === 'CURRENT_DATE') return { text: printable(formatValue(todayIso(), { ...el, format: el.format || 'date' }, s)), state: 'value' };
  if (el.binding) {
    if (s.names) return { text: `{${withoutDoc(el.binding)}}`, state: 'name' };
    const v = resolveValue(scope, el.binding);
    if (v === undefined) return { text: `{${withoutDoc(el.binding)}}`, state: 'missing' };
    const text = printable(formatValue(v, el, s));
    return text ? { text, state: 'value' } : { text: `{${withoutDoc(el.binding)}}`, state: 'empty' };
  }
  const text = filled(el.text, scope, s);
  return text ? { text: changeCase(text, el.format), state: 'text' } : { text: el.type === 'WATERMARK' ? 'DRAFT' : t('Double-click to write'), state: el.type === 'WATERMARK' ? 'text' : 'empty' };
}

const LOOKS = new Set(['fontSize', 'bold', 'italic', 'underline', 'strike', 'color', 'fontFamily', 'fill', 'opacity', 'borderColor', 'borderWidth', 'cornerRadius', 'background', 'text', 'label', 'format', 'icon', 'alignment', 'lineStyle', 'thickness']);
const holds = (when: string | undefined, data: unknown): boolean => { if (!when?.trim()) return true; try { return truthy(evaluate(when, data)); } catch { return false; } };

/**
 * Conditions as the sheet shows them: changed colours and texts are visible, and something the
 * sample data hides is only faded, so it can still be edited. Positions stay where they are.
 */
export function withRules<T extends { visibleIf?: string; rules?: LayoutElement['rules'] }>(item: T, scope: unknown, s: SheetData): { item: T; faded: boolean } {
  if (s.names || (!item.visibleIf && !item.rules?.length)) return { item, faded: false };
  const base = scope && typeof scope === 'object' && 'default' in scope ? (scope as { default: unknown }).default : scope;
  let visible = holds(item.visibleIf, base), next = item;
  for (const r of item.rules ?? []) {
    if (!holds(r.when, base)) continue;
    for (const [k, raw] of Object.entries(r.set ?? {})) {
      let v: unknown = raw;
      if (typeof raw === 'string' && raw.startsWith('=')) { try { v = evaluate(raw.slice(1), base); } catch { continue; } }
      if (k === 'visible') visible = truthy(v);
      else if (LOOKS.has(k)) next = { ...next, [k]: v };
    }
  }
  return { item: next, faded: !visible };
}

/** An element ready to be drawn. */
export interface Ready { el: LayoutElement; shown: Shown; fit?: Fitted; /** moved down by a text above it */ dy: number; /** a box that got higher with the text in it */ grow?: number; faded: boolean; /** has no position in the layout; x, y and width come from its place in the stack */ stacked?: boolean }
export function ready(win: LayoutWindow, scope: unknown, s: SheetData): Ready[] {
  const list = childrenOf(win).map((orig): Ready => {
    const { item, faded } = withRules(orig, scope, s), el = item.type === 'DIVIDER' && !item.width ? { ...item, width: contentWidth(win) } : item;
    const shown = isTextual(el.type) || el.type === 'CALLOUT' || el.type === 'WATERMARK' ? shownText(el, scope, s) : { text: '', state: 'text' as const };
    const fit = isTextual(el.type) ? (el.label === undefined ? fitText(el, shown.text) : undefined) : el.type === 'CALLOUT' ? fitNote(el, shown.text) : undefined;
    return { el, shown, fit, dy: 0, faded };
  });
  const placed = list.filter((r) => typeof r.el.x === 'number' && typeof r.el.y === 'number');
  if (placed.length < list.length) stack(win, list.filter((r) => !placed.includes(r) && !['BACKGROUND', 'PAGE_BORDER'].includes(r.el.type)), scope, s);
  // the ones with a position push each other down
  if (win.flow || win.auto) {
    const there = placed.filter((r) => !r.faded), moves = spread(there.map((r) => ({ el: r.el, extra: r.fit?.extra ?? 0, width: isTextual(r.el.type) ? textWidth(r.shown.text.split('\n')[0], r.el, r.el.fontSize ?? 10) : 0, height: artSize(r).h - (r.fit?.extra ?? 0) })));
    there.forEach((r, i) => { r.dy = moves[i].dy; r.grow = moves[i].grow; if (r.grow) r.el = { ...r.el, height: (r.el.height ?? 0) + r.grow }; });
  } else {
    const moves = pushDown(placed.map((r) => ({ el: r.el, extra: r.faded || (isTextual(r.el.type) && !r.el.width) ? 0 : r.fit?.extra ?? 0 })));
    placed.forEach((r, i) => { r.dy = moves[i]; });
  }
  return list;
}

/** Entries side by side: a box is as high as the highest one in the line, unless something stands below it. Returns where the boxes end, by element. */
export function boxEnds(line: Ready[][]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of line.flat()) if (r.el.type === 'RECTANGLE' && !r.el.rotation && !r.faded) out[r.el.id] = Math.max(out[r.el.id] ?? 0, (r.el.y ?? 0) + r.dy + (r.el.height ?? 0));
  return out;
}
export const withEnds = (items: Ready[], ends: Record<string, number> | undefined): Ready[] => (!ends ? items : items.map((r) => {
  const own = (r.el.height ?? 0) - (r.grow ?? 0), now = (r.el.y ?? 0) + r.dy + (r.el.height ?? 0), more = (ends[r.el.id] ?? 0) - now;
  return r.el.type !== 'RECTANGLE' || r.el.rotation || more < 0.01 || items.some((o) => !o.faded && (o.el.y ?? 0) >= (r.el.y ?? 0) + own - 1.5) ? r : { ...r, el: { ...r.el, height: (r.el.height ?? 0) + more } };
}));

/** Size of the drawing of an element, in points. */
export function artSize(r: Ready): { w: number; h: number } {
  const { el, fit, shown } = r;
  if (isTextual(el.type)) {
    if (el.label !== undefined) return { w: el.width ?? 120, h: (el.fontSize ?? 10) * 0.925 };
    return { w: el.width || Math.max(4, textWidth(shown.text, el, fit?.fontSize ?? el.fontSize ?? 10)) + (isBoxed(el) ? 2 * (el.padding ?? 0) : 0), h: fit?.height ?? (el.fontSize ?? 10) * 0.925 };
  }
  switch (el.type) {
    case 'CALLOUT': return { w: el.width ?? 120, h: fit?.height ?? el.height ?? 40 };
    case 'LINE': return el.orientation === 'vertical' ? { w: 0, h: el.height ?? 40 } : { w: el.width ?? 100, h: 0 };
    case 'DIVIDER': return { w: el.width ?? 100, h: el.height ?? 0 };
    case 'QR_CODE': case 'BARCODE': return { w: el.width ?? el.height ?? 60, h: el.height ?? el.width ?? 60 };
    case 'ICON': return { w: el.width ?? 24, h: el.height ?? el.width ?? 24 };
    case 'SIGNATURE': return { w: el.width ?? 160, h: el.height ?? 40 };
    case 'WATERMARK': return { w: el.width ?? 200, h: el.height ?? 60 };
    default: return { w: el.width ?? 60, h: el.height ?? 30 };
  }
}

/** Older templates: elements without a position stand one below the other, as drawFlowElements() and drawFooterLine() in lib/pdfkit-renderer.js print them. */
function stack(win: LayoutWindow, list: Ready[], scope: unknown, s: SheetData): void {
  const pad = win.padding ?? 0, inner = win.width - 2 * pad;
  const put = (r: Ready, at: Partial<LayoutElement>) => { r.el = { ...r.el, ...at }; r.stacked = true; };
  if (win.type === 'FOOTER') {
    const number = list.find((r) => r.el.type === 'PAGE_NUMBER'), y = pad + 4;
    let x = pad, end = pad + inner;
    if (number) {
      const fs = number.el.fontSize ?? 8, w = textWidth(number.shown.text, number.el, fs);
      put(number, { x: end - w, y, width: w, fontSize: fs, color: number.el.color ?? '#444444', alignment: 'right', label: undefined });
      number.fit = { fontSize: fs, lines: [{ text: number.shown.text, last: true }], extra: 0, height: fs * 0.925 };
      end -= w + 12;
    }
    for (const r of list) {
      if (r === number) continue;
      const fs = r.el.fontSize ?? 8, { line } = buildOf(r.el), text = (r.el.label ? `${filled(r.el.label, scope, s)} ` : '') + r.shown.text, width = Math.max(1, end - x), several = textWidth(text, r.el, fs) > width && win.height - y >= 2 * fs * line;
      const lines = several ? breakLines(text, r.el, fs, width).slice(0, Math.floor((win.height - y) / (fs * line))) : [{ text: oneLine(text, r.el, fs, width), last: true }];
      put(r, { x, y, width: several ? width : Math.min(width, textWidth(lines[0].text, r.el, fs) + 0.5), fontSize: fs, lineHeight: line, color: r.el.color ?? '#444444', alignment: undefined, label: undefined });
      r.fit = { fontSize: fs, lines, extra: 0, height: inkHeight(lines.length, fs, r.el) };
      x += r.el.width! + textWidth('   ', r.el, fs);
    }
    return;
  }
  let y = pad;
  for (const r of list) {
    const { el } = r, fs = el.fontSize ?? 10;
    if (!isTextual(el.type)) {
      const height = el.type === 'LINE' ? el.height || 1 : el.height || el.width || 40;
      put(r, { x: pad, y, width: el.width || (el.type === 'QR_CODE' ? height : inner), height });
      y += height + 4;
    } else {
      put(r, { x: pad, y, width: inner });
      if (el.label === undefined) { const lines = breakLines(r.shown.text, el, fs, inner); r.fit = { fontSize: fs, lines, extra: 0, height: inkHeight(lines.length, fs, { ...el, lineHeight: undefined }) }; y += (lines.length - 1) * lineStep(fs, { ...el, lineHeight: undefined }); }
      y += fs * 1.35 + 2 + (el.label !== undefined && win.type === 'TOTALS' ? 2 : 0);
    }
  }
}
/** The lines that are printed between stacked elements: below every total, and above a footer. */
export function stackLines(win: LayoutWindow, items: Ready[]): { x: number; y: number; w: number; thick: number; color: string }[] {
  const list = items.filter((r) => r.stacked);
  if (!list.length) return [];
  if (win.type === 'FOOTER') return win.background ? [] : [{ x: 0, y: 0, w: win.width, thick: 0.5, color: '#999999' }];
  if (win.type !== 'TOTALS') return [];
  return list.filter((r) => r.el.label !== undefined).map((r) => { const last = r === list[list.length - 1]; return { x: r.el.x!, y: r.el.y! + (r.el.fontSize ?? 10) * 1.35 + 1, w: r.el.width!, thick: last ? 1 : 0.5, color: last ? '#333333' : '#dddddd' }; });
}

/** The rows a table or list prints. */
export const rowsOf = (win: LayoutWindow, s: SheetData): unknown[] => {
  const v = win.binding ? resolveValue(s.data, win.binding) : undefined;
  const doc = s.data && typeof s.data === 'object' ? mainSource(s.data as Record<string, unknown>) : undefined;
  return Array.isArray(v) ? v.map((e) => entryScope(e, doc)) : [];
};
