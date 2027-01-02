'use strict';

/**
 * paginate.js: on which page of the document everything stands, and where.
 *
 * One page of the layout becomes one or more pages, depending on its data:
 *   grow      the rows of a table or the entries of a list continue on further pages
 *   fillPage  they use all the room of a page before, and what stands below keeps its place
 *   flow      a table is as high as its rows, and what stands below moves along with the last one;
 *             any other section gets higher when its texts need more lines, and what stands below gives way
 * Automatic sections (`auto`) always grow. Headers, footers and repeated sections keep their place and size, sections with `fixed` their place.
 *
 * The designer shows the same with settle() in app/designer/src/utils/flow.ts.
 */

const { listRows } = require('./binding-resolver');
const TL = require('./table-layout');

/** Things of the whole page inside a section. */
const isPageScope = (el) => el.type === 'BACKGROUND' || el.type === 'PAGE_BORDER' || (el.type === 'WATERMARK' && el.fullPage);
const rowsOf = (win, data) => listRows(data, win.binding);
/** Entries side by side (cards, labels). */
const perRow = (win) => Math.max(1, Math.min(12, Math.floor(win.itemsPerRow) || 1));

const GAP = 12; // the smallest distance that is kept when something gives way
const near = (distance) => Math.max(0, Math.min(GAP, distance));
const isList = (w) => w.type === 'TABLE' || w.type === 'SUBFORM';
const bottomOf = (w) => w.y + w.height;
const beside = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width; // they share a part of the width
const isBelow = (w, list) => w !== list && (w.y >= bottomOf(list) - 2 || (w.y >= list.y + list.height / 2 && beside(w, list)));
const noBody = (w) => !isList(w) && (w.elements || []).length > 0 && w.elements.every(isPageScope); // e.g. only a watermark
const staysPut = (w) => !!w.repeatOnEveryPage || !!w.fixed || w.type === 'HEADER' || w.type === 'FOOTER' || noBody(w);
/** Where something begins that others have to stay away from: nobody sees the upper edge of an automatic section. */
const edgeOf = (w) => { const ys = w.auto ? (w.elements || []).filter((e) => typeof e.x === 'number' && typeof e.y === 'number').map((e) => e.y) : []; return ys.length ? w.y + Math.max(0, Math.min(...ys)) : w.y; };
const mayGrow = (w) => !isList(w) && !w.repeatOnEveryPage && w.type !== 'HEADER' && w.type !== 'FOOTER' && !noBody(w);
const growsWithText = (w) => mayGrow(w) && !!(w.auto || w.flow);

/** The window as it is on continuation pages: with continueY a table starts at the top instead of its first-page position. */
function continued(win) {
  const y = win.continueY;
  return typeof y === 'number' && y >= 0 && y < win.y ? { ...win, y, height: win.y + win.height - y } : win;
}

/** Divides the entries of a list over the pages, like TL.chunkRows. `lines`: how high each line of entries is. */
function chunkItems(win, rows, heightOf, heightFor) {
  const side = perRow(win), lines = [];
  for (let i = 0; i < rows.length; i += side) lines.push(Math.max(...rows.slice(i, i + side).map(heightOf)));
  const chunks = [];
  let i = 0;
  do {
    const first = !chunks.length, left = lines.slice(i), sum = (l) => l.reduce((a, h) => a + h, 0);
    let n = left.length;
    if (n > 1 && sum(left) > Math.max(1, heightFor(first, true)) + 0.5) {
      const max = Math.max(1, heightFor(first, false)) + 0.5;
      for (n = 1; n < left.length - 1 && sum(left.slice(0, n + 1)) <= max;) n += 1;
    }
    const chunk = rows.slice(i * side, (i + n) * side);
    chunk.lines = left.slice(0, n);
    chunk.used = sum(chunk.lines);
    chunks.push(chunk);
    i += n;
  } while (i < lines.length);
  return chunks;
}

/**
 * The pages of the document. `slices` has the rows a table prints there, with the `frame` they stand in
 * (null: nothing on this page), `moves` the sections that are not where and as high as the layout says (null: not on this page).
 * `measure` knows how high a `row`, an `entry` of a list and a `section` are with these data, and where the `content` of a section ends.
 */
function paginate(layout, windows, data, measure, dim) {
  const basePages = Number.isInteger(layout.pageCount) && layout.pageCount > 0 ? layout.pageCount : 1;
  const margin = { top: 42.52, bottom: 42.52, ...((layout.page || {}).margin || {}) };
  const repeated = windows.filter((w) => w.repeatOnEveryPage && !noBody(w));
  const divide = (win, rows, heightFor) => (win.type === 'TABLE' ? TL.chunkRows(win, rows, (row) => measure.row(win, row), heightFor) : chunkItems(win, rows, (row) => measure.entry(win, row), heightFor));

  /** One page of the layout. `single`: on the assumption that it stays one page, so the sections of the last page stand there, too. */
  const spreadOut = (p, single) => {
    const here = windows.filter((w) => !w.repeatOnEveryPage && (w.page || 1) === p).sort((a, b) => a.y - b.y);
    const flow = [];
    for (const w of here.filter(isList)) if (w.flow || (w.grow && !w.fixed && flow.some((f) => isBelow(w, f)))) flow.push(w);
    /** The table something moves along with: the lowest one above it. */
    const leader = (w) => (staysPut(w) ? undefined : flow.filter((f) => isBelow(w, f)).sort((a, b) => bottomOf(b) - bottomOf(a))[0]);
    const highOf = new Map(here.map((w) => [w, growsWithText(w) ? Math.max(w.height, measure.section(w)) : w.height]));
    /** Only on the last page of this layout page, and not below a table that it could move along with. */
    const late = (w) => !!w.lastPageOnly && !single && !isList(w) && !leader(w);
    const still = here.filter((w) => !flow.includes(w) && !noBody(w) && !leader(w));

    /* the room between the things that keep their place; `first` and `last` page of this layout page */
    const neighbours = (win, first, last) => {
      const inPlace = isList(win) && still.includes(win); // a table that keeps its place cannot push anything away
      return [...repeated, ...still.filter((w) => (isList(w) && w.grow) || (w.lastPageOnly && !single ? last : first && (inPlace || isList(w) || staysPut(w)))), ...(inPlace ? flow : [])]
        .filter((w) => w !== win && beside(w, win));
    };
    const endOf = (win, first, last) => { // how far down it may reach
      const next = neighbours(win, first, last).map(edgeOf).filter((y) => y >= bottomOf(win) - 2).map((y) => y - near(y - bottomOf(win)));
      return next.length ? Math.min(...next) : Math.max(flow.includes(win) ? 0 : bottomOf(win), dim.height - margin.bottom); // the height of a table that follows its rows says nothing
    };
    const topOf = (win, last) => { // where it begins on a following page
      if (typeof win.continueY === 'number' && win.continueY >= 0) return Math.min(win.y, win.continueY);
      const above = neighbours(win, false, last).filter((w) => bottomOf(w) <= win.y + 2).map((w) => (isList(w) && w.fillPage ? endOf(w, false, false) : bottomOf(w)));
      return Math.min(win.y, above.length ? Math.max(...above) + GAP : margin.top);
    };

    const parts = []; // { win, from, chunks }
    const moves = new Map(); // id → { page, by, height }
    const placed = []; // { win, page, end, moved }: how far down everything reaches that has its place

    /* tables in a frame that keeps its place */
    for (const win of here.filter((w) => isList(w) && w.grow && !flow.includes(w))) {
      const end = bottomOf(win);
      const frameOf = (first, last) => {
        const usual = first ? win : continued(win);
        if (!win.fillPage) return { y: usual.y, height: usual.height };
        const y = first ? win.y : topOf(win, last);
        return { y, height: Math.max(end, endOf(win, first, last)) - y };
      };
      const chunks = divide(win, rowsOf(win, data), (first, last) => frameOf(first, last).height);
      chunks.forEach((c, k) => {
        c.frame = frameOf(!k, k === chunks.length - 1);
        // where it ends, the frame is as high as in the designer, unless the rows need more
        if (win.fillPage && k === chunks.length - 1) c.frame.height = Math.max(end - c.frame.y, Math.min(c.frame.height, c.used));
      });
      parts.push({ win, from: 0, chunks });
    }

    /** Sections that move together. Inside, what stands below a section that got higher gives way: `y` and `height` are the new ones, `own` the section. */
    const unitOf = (list, lead) => {
      const out = [];
      for (const own of list) {
        const pushed = out.filter((o) => beside(o.own, own) && bottomOf(o.own) <= own.y + 0.05 && o.y + o.height > bottomOf(o.own) + 0.05).map((o) => o.y + o.height + near(own.y - bottomOf(o.own)));
        // one that lies on the last rows is put below them; nobody sees how far an automatic section reaches, only its content needs room
        out.push({ own, y: Math.max(own.y, lead ? bottomOf(lead) : 0, ...pushed), height: highOf.get(own), need: own.auto && measure.content ? measure.content(own) : highOf.get(own) });
      }
      return out;
    };
    const topmost = (unit) => Math.min(...unit.map((u) => u.y));
    /**
     * Where a unit goes. Below a table it keeps its distance to the last row, other things stay unless something above them got higher.
     * Without enough room the distance gets smaller first, then the next page begins.
     */
    const place = (unit, lead) => {
      const top = topmost(unit), gap = lead ? Math.max(0, top - bottomOf(lead)) : 0, last = lead && placed.find((x) => x.win === lead);
      let page = last ? last.page : 0, by = last ? last.end + gap - top : 0, least = last ? last.end + Math.min(GAP, gap) - top : 0;
      for (const u of unit) {
        const w = u.own, around = lead ? neighbours(w, page === 0, true).map((win) => ({ win, page, end: bottomOf(win), moved: true })) : [];
        for (const o of [...placed, ...around]) {
          if (o.win === lead || o.page < page || (!lead && !o.moved) || !(isList(o.win) ? isBelow(w, o.win) : beside(w, o.win) && bottomOf(o.win) <= w.y + 0.05)) continue;
          const need = o.end + near(w.y - bottomOf(o.win)) - u.y;
          if (o.page > page) { page = o.page; by = least = need; } else { by = Math.max(by, need); least = Math.max(least, need); }
        }
      }
      const most = Math.min(...unit.map((u) => endOf(u.own, page === 0, true) - u.y - (u.need ?? u.height)));
      const asDrawn = !lead && !page && Math.abs(by) < 0.05 && unit.every((u) => u.height <= u.own.height + 0.05);
      if (by <= most + 0.5 || asDrawn) return { page, by };
      if (lead && least <= most + 0.5) return { page, by: Math.max(most, least) };
      // on a new page, unless a table that keeps its place needs that and at least its beginning can be seen here
      const next = Math.max(...unit.map((u) => topOf(u.own, true) - u.y)), begins = top + by < dim.height - margin.bottom - GAP;
      return !lead && begins && (!page && by <= next || still.some((w) => isList(w) && w.grow)) ? { page, by } : { page: page + 1, by: next };
    };

    /* everything else from top to bottom: the sections, the tables that are as high as their rows, and the blocks of sections below them */
    const blocks = new Map(flow.map((f) => [f, unitOf(here.filter((w) => !flow.includes(w) && leader(w) === f), f)]));
    const loose = still.filter((w) => !isList(w) && !late(w)).map((w) => unitOf([w]));
    const units = [...flow.map((own) => [{ own, y: own.y, height: 0 }]), ...[...blocks.values()].filter((b) => b.length), ...loose].sort((a, b) => topmost(a) - topmost(b));
    for (const unit of units) {
      const [{ own: win }] = unit, lead = leader(win);
      if (!isList(win) || !flow.includes(win)) {
        let todo = unit, { page, by } = staysPut(win) ? { page: 0, by: 0 } : place(unit, lead);
        while (todo.length) {
          // sections below a table stay together, but when they need more than a page they go on on the next one
          const end = (u) => endOf(u.own, page === 0, true), rest = todo.slice(1).filter((u) => u.y + by + u.need > end(u) + 0.5);
          for (const u of todo) {
            if (rest.includes(u)) continue;
            const { own } = u, y = u.y + by, height = Math.max(own.height, Math.min(u.height, end(u) - y)); // never over something that keeps its place
            const moved = page > 0 || Math.abs(y - own.y) > 0.05 || height > own.height + 0.05;
            if (moved || lead) moves.set(own.id, { page, by: y - own.y, height });
            placed.push({ win: own, page, end: y + height, moved });
          }
          todo = unitOf(rest.map((u) => u.own));
          page += 1;
          by = Math.max(...todo.map((u) => topOf(u.own, true) - u.y));
        }
        continue;
      }
      const rows = rowsOf(win, data), head = win.type === 'TABLE' ? TL.headerHeight(win) : 0;
      const sums = rows.length === 1 && win.type === 'TABLE' && TL.hasTotals(win) ? TL.baseRowHeight(win) : 0; // they stay with the last row
      unit[0].height = head + sums + (!rows.length ? 0 : win.type === 'TABLE' ? measure.row(win, rows[0]) : Math.max(...rows.slice(0, perRow(win)).map((e) => measure.entry(win, e))));
      const at = place(unit, lead), from = at.page, start = win.y + at.by;
      const block = blocks.get(win), top = block.length && topmost(block);
      const begin = (first, last) => (first ? start : topOf(win, last));
      const room = (first, last) => { // where the table ends, the sections below it need their place
        const one = first && from === 0, end = endOf(win, one, last);
        const least = last ? block.map((u) => endOf(u.own, one, true) - (u.y + u.need - top) - near(top - bottomOf(win))) : [];
        return Math.min(end, ...least) - begin(first, last);
      };
      const chunks = divide(win, rows, win.grow ? room : () => Infinity);
      chunks.forEach((c, k) => {
        const last = k === chunks.length - 1, y = begin(!k, last);
        c.frame = { y, height: Math.min(Math.max(unit[0].height, win.grow ? endOf(win, !k && from === 0, last) - y : room(true, true)), c.used) }; // one row is always visible
      });
      const { frame } = chunks[chunks.length - 1];
      placed.push({ win, page: from + chunks.length - 1, end: frame.y + frame.height, moved: true });
      parts.push({ win, from, chunks });
    }

    for (const { chunks } of parts) {
      let start = 0;
      chunks.forEach((c, k) => { Object.assign(c, { start, final: k === chunks.length - 1 }); start += c.length; });
    }
    const count = 1 + Math.max(0, ...parts.map((x) => x.from + x.chunks.length - 1), ...placed.map((x) => x.page));
    // the sections of the last page that do not follow a table
    for (const { own, y, height } of unitOf(still.filter((w) => late(w) && !noBody(w)))) {
      if (y > own.y + 0.05 || height > own.height + 0.05) moves.set(own.id, { page: count - 1, by: y - own.y, height: Math.max(own.height, Math.min(height, endOf(own, false, true) - y)) });
    }
    return { parts, moves, count };
  };

  const physical = [];
  for (let p = 1; p <= basePages; p++) {
    let now = windows.some((w) => w.lastPageOnly && !w.repeatOnEveryPage && (w.page || 1) === p) ? spreadOut(p, true) : null;
    if (!now || now.count > 1) now = spreadOut(p, false);
    const { parts, moves, count } = now;
    for (let k = 0; k < count; k++) {
      physical.push({
        base: p, continuation: k > 0, last: k === count - 1,
        slices: new Map(parts.map(({ win, from, chunks }) => [win.id, chunks[k - from] || null])),
        moves: new Map([...moves].map(([id, m]) => [id, m.page === k ? m : null]))
      });
    }
  }
  return physical;
}

module.exports = { GAP, growsWithText, isPageScope, mayGrow, paginate, perRow, rowsOf };
