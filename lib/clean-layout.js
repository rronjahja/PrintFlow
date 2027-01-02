'use strict';

/**
 * clean-layout.js: sizes and places in a layout are numbers. The designer writes them like that; a layout that was written by hand
 * or by a program may have "12", "12pt" or something else there. Digits become a number, anything else counts as not given: a wrong
 * value never stops a document.
 *
 * The designer does the same when it opens a layout: app/designer/src/utils/readable.ts.
 */

const NUMBERS = [
  'x', 'y', 'width', 'height', 'rotation', 'opacity', 'thickness', 'padding', 'margin', 'inset', 'angle', 'sides', 'headSize', 'accentWidth',
  'fontSize', 'lineHeight', 'letterSpacing', 'decimals', 'borderWidth', 'cornerRadius',
  'rowHeight', 'headerHeight', 'headerSize', 'headerLineWidth', 'lineWidth', 'itemHeight', 'itemGap', 'itemsPerRow', 'columnGap', 'continueY', 'spacingX', 'spacingY'
];
const MOST = 100000, BIGGEST = 1000; // points, and the largest text; a page has 842
const MOST_PAGES = 20; // of one template
const BELOW_ZERO = ['x', 'y', 'rotation', 'angle', 'letterSpacing'];

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const numberOf = (v) => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(/\s*p[tx]\s*$/i, '')) : NaN; return Number.isFinite(n) ? n : undefined; };

/** The object with numbers where numbers belong; the same one when nothing is wrong with it. */
function withNumbers(o, keys = NUMBERS) {
  let next = o;
  for (const k of keys) {
    const v = o[k], text = k === 'fontSize' || k === 'headerSize', least = text ? 1 : BELOW_ZERO.includes(k) ? -MOST : 0, most = text ? BIGGEST : MOST;
    if (v === undefined || (typeof v === 'number' && v >= least && v <= most) || (k === 'margin' && isObject(v))) continue;
    if (next === o) next = { ...o };
    const n = numberOf(v);
    if (n === undefined || n < least) delete next[k]; else next[k] = Math.min(most, n);
  }
  return next;
}

const listOf = (list, each) => (Array.isArray(list) ? list.filter(isObject).map(each) : []);
const columnOf = (c) => ({ ...withNumbers(c), ...(isObject(c.subtable) ? { subtable: { ...withNumbers(c.subtable), columns: listOf(c.subtable.columns, (s) => withNumbers(s)) } } : {}) });

/** A layout that can be drawn, whatever its author wrote. */
function cleanLayout(layout) {
  const page = { ...(isObject(layout.page) && withNumbers(layout.page)) };
  for (const k of ['margin', 'watermark', 'border']) if (isObject(page[k])) page[k] = withNumbers(page[k], k === 'margin' ? ['top', 'right', 'bottom', 'left'] : NUMBERS);
  const pages = Number.isInteger(layout.pageCount) ? Math.max(1, Math.min(MOST_PAGES, layout.pageCount)) : undefined;
  return {
    ...layout, page, pageCount: pages,
    windows: listOf(layout.windows, (win) => {
      const w = { x: 0, y: 0, width: 200, height: 40, ...withNumbers(win) };
      for (const k of ['elements', 'template']) if (w[k] !== undefined) w[k] = listOf(w[k], (e) => withNumbers(e));
      if (w.columns !== undefined) w.columns = listOf(w.columns, columnOf);
      if (w.rowRules !== undefined) w.rowRules = listOf(w.rowRules, (r) => r);
      if (isObject(w.tableStyle)) w.tableStyle = withNumbers(w.tableStyle); else delete w.tableStyle;
      return w;
    })
  };
}

module.exports = { cleanLayout, NUMBERS };
