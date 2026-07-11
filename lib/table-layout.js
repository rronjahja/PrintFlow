'use strict';

/**
 * table-layout.js — shared geometry for tables with nested sub-tables.
 *
 * A table column may declare a nested sub-table:
 *   { label, binding: 'positions', width, subtable: { columns: [...], rowHeight?, repeatHeader? } }
 *
 * `binding` points to a sub-array on each parent row; `subtable.columns` bind
 * RELATIVE to each sub-row (like normal table columns bind relative to a row).
 *
 * Because our table cells are single-line (lineBreak: false), every row height
 * is deterministic arithmetic — no font metrics needed. That lets the pdfkit and
 * HTML renderers compute *identical* row/page chunks, so pagination stays in
 * lock-step across both backends.
 *
 * Pagination model: **keep-together**. A parent row (with its nested sub-table)
 * is never split across a page; if it doesn't fit in the remaining space it moves
 * whole to the next page. Nesting is capped at one level (a sub-table's columns
 * may not themselves be nested), enforced by the validator.
 */

const { resolvePath } = require('./binding-resolver');

const DEFAULT_ROW_HEIGHT = 16;
const NESTED_CELL_PAD = 4;

/** Columns of `win` that declare a nested sub-table. */
function nestedColumns(win) {
    return (win.columns || []).filter((c) => c && c.subtable && Array.isArray(c.subtable.columns) && c.subtable.columns.length);
}

/** True when this table has at least one nested-table column. */
function hasNested(win) {
    return nestedColumns(win).length > 0;
}

/** Base (non-nested) row height for a table. */
function baseRowHeight(win) {
    return typeof win.rowHeight === 'number' && win.rowHeight > 4 ? win.rowHeight : DEFAULT_ROW_HEIGHT;
}

/** Height of one sub-row in a nested sub-table. */
function subRowHeight(subDef) {
    return typeof subDef.rowHeight === 'number' && subDef.rowHeight > 4 ? subDef.rowHeight : DEFAULT_ROW_HEIGHT;
}

/** Rendered height of a nested sub-table (its header + its sub-rows). */
function nestedCellHeight(subDef, subRows) {
    const srh = subRowHeight(subDef);
    const headerH = subDef.repeatHeader === false ? 0 : srh; // single header row
    return headerH + Math.max(Array.isArray(subRows) ? subRows.length : 0, 1) * srh;
}

/* ── text-wrap estimation ───────────────────────────────────────────────────
 * Deterministic (no live font metrics) so the PDF and HTML backends chunk pages
 * identically. Slightly generous so a row is never *shorter* than the text it
 * must hold — the pdfkit renderer measures the exact height when it draws. */
const BODY_FS = 9;         // table body font size (mirrors the renderers)
const CELL_PAD_X = 4;      // horizontal cell padding, each side
const ROW_VPAD = 8;        // vertical breathing room for a wrapped cell
const LINE_H = 1.32;       // line height as a multiple of font size
const AVG_CHAR_W = 0.55;   // avg glyph advance / fontSize (generous → never under-counts)

/** Whether a table wraps long cells (and grows rows). On by default; wrap:false truncates. */
function wrapping(win) {
    return win.wrap !== false;
}

/** Estimated number of wrapped lines for `text` in an inner width `innerW`. */
function estimateLines(text, innerW) {
    const str = text == null ? '' : String(text);
    if (!str || innerW <= 0) return 1;
    const perLine = Math.max(1, Math.floor(innerW / (BODY_FS * AVG_CHAR_W)));
    let lines = 0;
    for (const part of str.split(/\r?\n/)) lines += Math.max(1, Math.ceil((part.length || 1) / perLine));
    return Math.max(1, lines);
}

/** Extra height a row needs BEYOND a single line, for the tallest wrapped cell.
 *  0 when wrapping is off or every cell fits on one line — so single-line rows
 *  keep their exact base height and only wrapped rows grow. */
function wrapExtra(win, row) {
    if (!wrapping(win)) return 0;
    const cols = win.columns || [];
    const totalW = cols.reduce((a, c) => a + (typeof c.width === 'number' ? c.width : 60), 0) || win.width;
    const scale = win.width / totalW;
    let maxExtra = 0;
    for (const c of cols) {
        if (c && c.subtable && Array.isArray(c.subtable.columns)) continue; // nested handled below
        const innerW = (typeof c.width === 'number' ? c.width : 60) * scale - 2 * CELL_PAD_X;
        const cell = resolvePath(row, c.binding);
        const lines = estimateLines(cell.found ? cell.value : '', innerW);
        const extra = (lines - 1) * BODY_FS * LINE_H;
        if (extra > maxExtra) maxExtra = extra;
    }
    return maxExtra;
}

/** Effective height of a parent row, accounting for the tallest nested sub-table. */
function rowHeight(win, row) {
    let h = baseRowHeight(win);
    for (const c of nestedColumns(win)) {
        const r = resolvePath(row, c.binding);
        const subRows = r.found && Array.isArray(r.value) ? r.value : [];
        const nh = nestedCellHeight(c.subtable, subRows) + NESTED_CELL_PAD;
        if (nh > h) h = nh;
    }
    return h + wrapExtra(win, row); // add wrapped lines on top of the base/nested height
}

/** Header band height for a table (0 when the header is disabled). */
function headerHeight(win) {
    return win.repeatHeader === false ? 0 : baseRowHeight(win) + 4;
}

/**
 * Splits rows into page-sized chunks using measured (variable) row heights and
 * keep-together semantics. A row taller than the whole content area still gets
 * its own chunk (it can't be split), accepting minor overflow.
 * @returns {Array<Array<object>>} one array of rows per physical page
 */
function chunkRows(win, rows) {
    const avail = Math.max(1, win.height - headerHeight(win));
    const chunks = [];
    let cur = [];
    let used = 0;
    for (const row of rows) {
        const h = rowHeight(win, row);
        if (cur.length && used + h > avail) {
            chunks.push(cur);
            cur = [];
            used = 0;
        }
        cur.push(row);
        used += h;
    }
    if (cur.length || chunks.length === 0) chunks.push(cur);
    return chunks;
}

module.exports = {
    nestedColumns,
    wrapping,
    wrapExtra,
    estimateLines,
    hasNested,
    baseRowHeight,
    subRowHeight,
    nestedCellHeight,
    rowHeight,
    headerHeight,
    chunkRows,
    DEFAULT_ROW_HEIGHT
};