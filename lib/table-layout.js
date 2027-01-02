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

/**
 * How a table looks: win.tableStyle over the defaults.
 * { fontFamily, fontSize, color, padding, valign: 'top'|'middle', stripe,
 *   headerFill, headerColor, headerBold, headerSize, headerHeight, headerCase, headerLineWidth, headerLineColor,
 *   lines: 'rows'|'grid'|'outer'|'none', lineColor, lineWidth, totalLabel, totalFill, totalColor }
 */
function look(win) {
    const s = win.tableStyle || {};
    const fs = s.fontSize > 0 ? s.fontSize : 9;
    return { ...s, fs, headSize: s.headerSize > 0 ? s.headerSize : fs, pad: s.padding >= 0 ? s.padding : 4 };
}
/** Smallest height that shows one line completely. Size 9 fits into the default of 16. */
const fitting = (fs) => (fs > 9 ? fs * 1.156 + 5.6 : 0);

/** Base (non-nested) row height for a table. */
function baseRowHeight(win) {
    const height = typeof win.rowHeight === 'number' && win.rowHeight > 4 ? win.rowHeight : DEFAULT_ROW_HEIGHT;
    return Math.max(height, fitting(look(win).fs));
}

/** At least one column shows its sum below the last row. */
const hasTotals = (win) => (win.columns || []).some((c) => c && c.total);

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

/** Where the header row is printed: 'every' page, only on the 'first' one, or 'none'. */
const headerMode = (win) => win.header || (win.repeatHeader === false ? 'none' : 'every');

/** Header band height for a table on its first or a following page (0 = no header there). */
function headerHeight(win, firstPage = true) {
    const mode = headerMode(win);
    if (mode === 'none' || (mode === 'first' && !firstPage)) return 0;
    const s = look(win);
    return Math.max(s.headerHeight > 4 ? s.headerHeight : baseRowHeight(win), fitting(s.headSize));
}

/**
 * Splits rows into page-sized chunks with keep-together semantics. A row taller
 * than the whole content area still gets its own chunk (it can't be split).
 * The page where the table ends always has at least one row, so its totals never stand alone
 * (with flow up to three, which looks less lost).
 * @param {(row:object)=>number} heightOf measured height of a row
 * @param {(first:boolean, last:boolean)=>number} heightFor height of the table on its first or a
 *   following page; `last` asks for the page where it ends, which may have less room
 * @returns {Array<Array<object>>} one array of rows per physical page; `used` is the height of what is printed there
 */
function chunkRows(win, rows, heightOf, heightFor) {
    const heights = rows.map(heightOf);
    const totals = hasTotals(win) ? baseRowHeight(win) : 0;
    const chunks = [];
    let i = 0;
    do {
        const first = chunks.length === 0;
        const head = headerHeight(win, first);
        const room = (last) => Math.max(1, heightFor(first, last) - head) + 0.5; // half a point of rounding
        let n = rows.length - i;
        let used = heights.slice(i).reduce((a, h) => a + h, 0);
        if (n > 1 && used + totals > room(true)) {
            const max = room(false);
            const upTo = rows.length - (win.flow ? Math.min(3, Math.ceil(n / 3)) : 1);
            n = 0;
            used = 0;
            while (i + n < upTo && (!n || used + heights[i + n] <= max)) { used += heights[i + n]; n += 1; }
        }
        const chunk = rows.slice(i, i + n);
        i += n;
        chunk.used = head + used + (i >= rows.length ? totals : 0);
        chunks.push(chunk);
    } while (i < rows.length);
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
    headerMode,
    hasTotals,
    look,
    chunkRows,
    DEFAULT_ROW_HEIGHT
};