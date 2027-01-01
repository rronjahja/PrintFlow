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
 * Row heights are measured with the real font by the renderer (measureRow) and
 * passed in here, so pagination matches what is drawn.
 *
 * Pagination model: **keep-together**. A parent row (with its nested sub-table)
 * is never split across a page; if it doesn't fit in the remaining space it moves
 * whole to the next page. Nesting is capped at one level (a sub-table's columns
 * may not themselves be nested), enforced by the validator.
 */

const DEFAULT_ROW_HEIGHT = 16;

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

/** Whether a table wraps long cells (and grows rows). On by default; wrap:false truncates. */
function wrapping(win) {
    return win.wrap !== false;
}

/** Header band height for a table (0 when the header is disabled). */
function headerHeight(win) {
    return win.repeatHeader === false ? 0 : baseRowHeight(win);
}

/**
 * Splits rows into page-sized chunks with keep-together semantics. A row taller
 * than the whole content area still gets its own chunk (it can't be split).
 * @param {(row:object)=>number} heightOf measured height of a row
 * @param {number} [nextHeight] window height on continuation pages
 * @returns {Array<Array<object>>} one array of rows per physical page
 */
function chunkRows(win, rows, heightOf, nextHeight = win.height) {
    const room = (height) => Math.max(1, height - headerHeight(win)) + 0.5; // half a point of rounding
    const chunks = [];
    let cur = [];
    let used = 0;
    for (const row of rows) {
        const h = heightOf(row);
        if (cur.length && used + h > room(chunks.length ? nextHeight : win.height)) {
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
    hasNested,
    baseRowHeight,
    subRowHeight,
    nestedCellHeight,
    headerHeight,
    chunkRows,
    DEFAULT_ROW_HEIGHT
};