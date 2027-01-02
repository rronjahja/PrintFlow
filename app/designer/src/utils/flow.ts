import { contentEnd, firstRow, rowsHeight, sectionHeight } from '../core/rows';
import { ready, withRules, type SheetData } from '../core/sheet';
import { childrenOf, growsWithText, isList, layoutPages, noBody, pageDims, pageMargin, staysPut, type Layout, type LayoutElement, type LayoutWindow } from '../core/types';
import { round2 } from '../core/units';

/**
 * Where everything stands with the current data: tables are as high as their rows, sections grow with their texts (`flow`), what
 * stands below moves along or gives way, and what finds no room stands on the next page. The same rules as paginate() in
 * lib/paginate.js, for one page of the layout.
 *
 * settle() puts the places into the layout, so that everything can be done with what the eye sees. What the current data change
 * is noted in `own`, and designed() takes it back: that is what gets saved, whatever data are shown. With other data, or when a
 * text gets shorter again, everything returns to its place.
 */

const GAP = 12;
/** On the desk the next page of the PDF lies below this one, with this much space between them. */
export const BETWEEN = 34;
const bottomOf = (w: { y: number; height: number }) => w.y + w.height;
const beside = (a: LayoutWindow, b: LayoutWindow) => a.x < b.x + b.width && b.x < a.x + a.width;
const isBelow = (w: LayoutWindow, list: LayoutWindow) => w !== list && (w.y >= bottomOf(list) - 2 || (w.y >= list.y + list.height / 2 && beside(w, list)));
const near = (distance: number) => Math.max(0, Math.min(GAP, distance));
/** Where something begins that others have to stay away from: nobody sees the upper edge of an automatic section. */
const edgeOf = (w: LayoutWindow): number => { const ys = w.auto ? childrenOf(w).filter((e) => typeof e.x === 'number' && typeof e.y === 'number').map((e) => e.y!) : []; return ys.length ? w.y + Math.max(0, Math.min(...ys)) : w.y; };
const same = (a: number, b: number) => Math.abs(a - b) < 0.1;

/** How many pages further down something lies on the desk. */
export const pagesDown = (y: number, pageHeight: number): number => Math.max(0, Math.floor((y + 0.01) / (pageHeight + BETWEEN)));
/** Where the page begins on which a section is shown: 0, or further down when it found no room on this one. */
export const pageTop = (w: { y: number }, pageHeight: number): number => pagesDown(w.y, pageHeight) * (pageHeight + BETWEEN);

/** The tables and lists of a page that are as high as their rows, from top to bottom. A growing table below one of them is one, too. */
export function flowLists(windows: LayoutWindow[], page: number): LayoutWindow[] {
  const out: LayoutWindow[] = [];
  for (const w of windows.filter((x) => isList(x) && !x.repeatOnEveryPage && (x.page ?? 1) === page).sort((a, b) => a.y - b.y)) if (w.flow || (w.grow && !w.fixed && out.some((f) => isBelow(w, f)))) out.push(w);
  return out;
}
/** The table something moves along with: the lowest one above it. */
const leaderOf = (w: LayoutWindow, flow: LayoutWindow[]): LayoutWindow | undefined => (staysPut(w) ? undefined : flow.filter((f) => isBelow(w, f)).sort((a, b) => bottomOf(b) - bottomOf(a))[0]);
/** Is there a table above it that it could move along with? */
export const couldFollow = (layout: Layout, w: LayoutWindow): boolean => !!leaderOf({ ...w, fixed: undefined, repeatOnEveryPage: undefined }, flowLists(layout.windows, w.page ?? 1));

/** Keeps its place and its size whatever happens: nothing has to be noted about it. */
const keeps = (w: LayoutWindow) => staysPut(w) && !isList(w) && !growsWithText(w) && w.fixed !== 'auto';
const plain = (w: LayoutWindow, y = w.y, height = w.height): LayoutWindow => { if (!w.own && y === w.y && height === w.height) return w; const { own: _own, ...rest } = w; return { ...rest, y, height }; };

/** Moved by hand since everything got its place. */
const wasMoved = (w: LayoutWindow, page: number) => !w.own || !(same(w.y, w.own.at) || (w.y >= page && w.own.at >= page));

/**
 * The design without what the current data change in it. As soon as something is moved by hand, the design is what the eye sees, with the
 * tables as high as they are now; only what the long texts do is still left out.
 */
export function designed(layout: Layout): Layout {
  if (!layout.windows.some((w) => w.own)) return layout;
  const { height: page } = pageDims(layout), out = new Map<LayoutWindow, LayoutWindow>();
  const inside = (y: number, height: number) => (y < page ? y : round2(Math.max(0, page - height)));
  const touched = (w: LayoutWindow) => wasMoved(w, page);
  for (let p = 1; p <= layoutPages(layout); p++) {
    const here = layout.windows.filter((w) => !w.repeatOnEveryPage && (w.page ?? 1) === p), high = (w: LayoutWindow, of: 'height' | 'rows') => (w.own && !keeps(w) && same(w.height, w.own.high) ? w.own[of] : w.height);
    const was = here.map((w) => (w.own ? { ...w, y: w.own.y, height: w.own.height } : w)), before = flowLists(was, p), seen = flowLists(here, p), leads = new Map<LayoutWindow, LayoutWindow>();
    if (!here.some((w) => !keeps(w) && touched(w))) { for (const w of here) out.set(w, plain(w, keeps(w) ? inside(w.y, w.height) : w.own!.y, high(w, 'height'))); continue; }
    const place = (w: LayoutWindow): LayoutWindow => {
      const { own } = w, known = out.get(w), height = high(w, seen.includes(w) ? 'rows' : 'height');
      if (known) return known;
      let y = w.y;
      if (!keeps(w)) {
        // what was not touched still belongs to the table it stood below, unless that one was taken away
        const free = touched(w), old = free ? undefined : here[was.indexOf(leaderOf(was[here.indexOf(w)], before)!)], lead = free || (old && !isBelow(w, old)) ? leaderOf(w, seen) : old, base = lead && place(lead);
        if (free) y = base ? w.y - bottomOf(lead!) + bottomOf(base) : w.y;
        else y = own!.calm < page ? own!.calm : own!.y + (base && lead!.own ? bottomOf(base) - bottomOf(lead!.own) : 0);
        if (base) { y = Math.max(y, bottomOf(base)); leads.set(w, lead!); }
      }
      const next = { ...plain(w, round2(y), height) };
      out.set(w, next);
      return next;
    };
    here.forEach(place);
    // there is room for everything on the page when the tables count as lower
    for (const f of seen.slice().reverse()) {
      const below = here.filter((w) => { for (let l = leads.get(w); l; l = leads.get(l)) if (l === f) return true; return false; }).map((w) => out.get(w)!), base = out.get(f)!;
      const over = Math.min(base.height - 20, Math.max(bottomOf(base), ...below.map(bottomOf)) - page);
      if (over > 0) { base.height = round2(base.height - over); for (const w of below) w.y = round2(w.y - over); }
    }
    for (const w of here) { const d = out.get(w)!; d.y = inside(d.y, d.height); }
  }
  return { ...layout, windows: layout.windows.map((w) => out.get(w) ?? plain(w, inside(w.y, w.height))) };
}
/** From now on everything on this page belongs where it is seen; only what stands on the next page goes back to its place. */
export function frozen(layout: Layout, page: number): Layout {
  const { height } = pageDims(layout), here = (w: LayoutWindow) => !!w.own && (w.page ?? 1) === page;
  return layout.windows.some(here) ? { ...layout, windows: layout.windows.map((w) => (!here(w) ? w : w.y >= height ? plain(w, w.own!.y, w.own!.height) : plain(w, w.y, isList(w) ? Math.min(w.height, Math.max(20, round2(height - w.y))) : w.height))) } : layout;
}

/** Gives the tables and sections the height they need and everything its place. Returns the same layout when nothing has to change. */
export function settle(given: Layout, sheet: SheetData): Layout {
  if (!given.windows.some((w) => w.flow || w.auto || w.own)) return given;
  const s = sheet.names ? { ...sheet, names: false } : sheet, { height: page } = pageDims(given), settled = given.windows.some((w) => w.own), dropped = (w: LayoutWindow) => (w.own ? wasMoved(w, page) : settled);
  const layout = given.windows.some((w) => w.fixed === 'auto' && dropped(w)) ? { ...given, windows: given.windows.map((w) => (w.fixed === 'auto' && dropped(w) ? { ...w, fixed: undefined } : w)) } : given;
  let design = designed(layout), now = places(design, s);
  // what was dropped somewhere shall stand there, also when the things above it have another place without it
  const by = layout.windows.map((w, i) => { const at = now.get(design.windows[i])?.y; return w.own && wasMoved(w, page) && w.y < page && at !== undefined && at < page ? w.y - at : 0; });
  if (by.some((d) => Math.abs(d) > 0.1)) {
    const other = { ...design, windows: design.windows.map((w, i) => (Math.abs(by[i]) > 0.1 ? { ...w, y: round2(Math.max(0, Math.min(page - w.height, w.y + by[i]))) } : w)) }, at = places(other, s);
    const off = (l: Layout, places: Places) => l.windows.reduce((sum, w, i) => sum + (by[i] ? Math.abs((places.get(w)?.y ?? w.y) - layout.windows[i].y) : 0), 0);
    if (off(other, at) < off(design, now) - 0.1) { design = other; now = at; }
  }
  // the same when it was dropped on a free place, but would follow sections that went on to the next page: it keeps its place until it is moved again
  const gone = layout.windows.map((w, i) => !isList(w) && !staysPut(w) && w.y < page && dropped(w) && (now.get(design.windows[i])?.y ?? 0) >= page);
  if (gone.some(Boolean)) {
    const other = { ...design, windows: design.windows.map((w, i) => (gone[i] ? { ...w, y: layout.windows[i].y, fixed: 'auto' as const } : w)) }, at = places(other, s), spot = (w: LayoutWindow) => at.get(w) ?? w;
    const free = (w: LayoutWindow) => other.windows.every((o) => o === w || noBody(o) || !(o.repeatOnEveryPage || (o.page ?? 1) === (w.page ?? 1)) || !beside(o, w) || bottomOf(spot(o)) <= w.y + 0.5 || spot(o).y >= w.y + (w.auto ? contentEnd(w, s) : spot(w).height) - 0.5);
    if (other.windows.every((w, i) => !gone[i] || free(w))) { design = other; now = at; }
  }
  const calm = design.windows.some((w) => !isList(w) && (now.get(w)?.height ?? 0) > w.height + 0.05) ? places(design, s, true) : now;
  const windows = layout.windows.map((w, i) => {
    const d = design.windows[i], { y, height } = now.get(d) ?? d, without = calm.get(d) ?? d;
    const own = w.repeatOnEveryPage || keeps(w) ? undefined : { y: d.y, height: d.height, at: y, high: height, calm: without.y, rows: without.height };
    if (w.y === y && w.height === height && w.fixed === d.fixed && JSON.stringify(w.own) === JSON.stringify(own)) return w;
    return { ...plain(w, y, height), ...(own ? { own } : {}), ...(w.fixed === d.fixed ? {} : { fixed: d.fixed }) };
  });
  return windows.every((w, i) => w === given.windows[i]) ? given : { ...given, windows };
}

type Places = Map<LayoutWindow, { y: number; height: number }>;

/** Something with its new height, and lower when a section above it got higher. */
interface Part { own: LayoutWindow; y: number; height: number; /** the room it needs: nobody sees how far an automatic section reaches */ need: number }

/** spreadOut() of lib/paginate.js. What stands on a following page gets a place below this one. `calm`: as if no text needed more lines than planned. */
function places(layout: Layout, s: SheetData, calm = false): Places {
  const dim = pageDims(layout), margin = pageMargin(layout), out: Places = new Map();
  const printed = layout.windows.filter((w) => !withRules(w, s.data, s).faded), repeated = printed.filter((w) => w.repeatOnEveryPage && !noBody(w)); // what the data hide does not push anything away
  for (let p = 1; p <= layoutPages(layout); p++) {
    const here = printed.filter((w) => !w.repeatOnEveryPage && (w.page ?? 1) === p).sort((a, b) => a.y - b.y), flow = flowLists(here, p);
    const leads = new Map(here.map((w) => [w, leaderOf(w, flow)])), highOf = new Map(here.map((w) => [w, growsWithText(w) && !calm ? Math.max(w.height, sectionHeight(w, s)) : w.height]));
    const still = here.filter((w) => !flow.includes(w) && !noBody(w) && !leads.get(w)), placed: { win: LayoutWindow; page: number; end: number; moved: boolean }[] = [];
    const neighbours = (win: LayoutWindow, first: boolean) => {
      const inPlace = isList(win) && still.includes(win); // a table that keeps its place cannot push anything away
      return [...repeated, ...still.filter((w) => (isList(w) && w.grow) || (first && (inPlace || isList(w) || staysPut(w)))), ...(inPlace ? flow : [])].filter((w) => w !== win && beside(w, win));
    };
    const endOf = (win: LayoutWindow, first: boolean) => { // how far down it may reach
      const next = neighbours(win, first).map(edgeOf).filter((y) => y >= bottomOf(win) - 2).map((y) => y - near(y - bottomOf(win)));
      return next.length ? Math.min(...next) : Math.max(flow.includes(win) ? 0 : bottomOf(win), dim.height - margin.bottom); // the height of a table that follows its rows says nothing
    };
    const topOf = (win: LayoutWindow) => { // where it begins on a following page
      if (typeof win.continueY === 'number' && win.continueY >= 0) return Math.min(win.y, win.continueY);
      const above = neighbours(win, false).filter((w) => bottomOf(w) <= win.y + 2).map((w) => (isList(w) && w.fillPage ? endOf(w, false) : bottomOf(w)));
      return Math.min(win.y, above.length ? Math.max(...above) + GAP : margin.top);
    };
    const put = (own: LayoutWindow, page: number, y: number, height: number) => {
      const moved = page > 0 || Math.abs(y - own.y) > 0.05, higher = Math.abs(height - own.height) > 0.05;
      out.set(own, { y: moved ? round2(y + page * (dim.height + BETWEEN)) : own.y, height: higher ? round2(height) : own.height });
      placed.push({ win: own, page, end: y + height, moved: moved || higher || flow.includes(own) });
    };
    /** Sections that move together. Inside, what stands below a section that got higher gives way. */
    const unitOf = (list: LayoutWindow[], lead?: LayoutWindow): Part[] => {
      const unit: Part[] = [];
      for (const own of list) {
        const pushed = unit.filter((o) => beside(o.own, own) && bottomOf(o.own) <= own.y + 0.05 && bottomOf(o) > bottomOf(o.own) + 0.05).map((o) => bottomOf(o) + near(own.y - bottomOf(o.own)));
        unit.push({ own, y: Math.max(own.y, lead ? bottomOf(lead) : 0, ...pushed), height: highOf.get(own)!, need: own.auto ? contentEnd(own, s, calm) : highOf.get(own)! });
      }
      return unit;
    };
    const top = (unit: Part[]) => Math.min(...unit.map((u) => u.y));
    /** Below a table it keeps its distance to the last row, other things stay unless something above them got higher. Without enough room the distance gets smaller first, then the next page begins. */
    const place = (unit: Part[], lead?: LayoutWindow): { page: number; by: number } => {
      const gap = lead ? Math.max(0, top(unit) - bottomOf(lead)) : 0, last = placed.find((o) => o.win === lead);
      let page = last ? last.page : 0, by = last ? last.end + gap - top(unit) : 0, least = last ? last.end + Math.min(GAP, gap) - top(unit) : 0;
      for (const { own, y } of unit) {
        const around = lead ? neighbours(own, page === 0).map((win) => ({ win, page, end: bottomOf(win), moved: true })) : [];
        for (const o of [...placed, ...around]) {
          if (o.win === lead || o.page < page || (!lead && !o.moved) || !(isList(o.win) ? isBelow(own, o.win) : beside(own, o.win) && bottomOf(o.win) <= own.y + 0.05)) continue;
          const need = o.end + near(own.y - bottomOf(o.win)) - y;
          if (o.page > page) { page = o.page; by = least = need; } else { by = Math.max(by, need); least = Math.max(least, need); }
        }
      }
      const most = Math.min(...unit.map((u) => endOf(u.own, page === 0) - u.y - u.need)), asDrawn = !lead && !page && Math.abs(by) < 0.05 && unit.every((u) => u.height <= u.own.height + 0.05);
      if (by <= most + 0.5 || asDrawn) return { page, by };
      if (lead && least <= most + 0.5) return { page, by: Math.max(most, least) };
      // on a new page, unless a table that keeps its place needs that and at least its beginning can be seen here
      const next = Math.max(...unit.map((u) => topOf(u.own) - u.y)), begins = top(unit) + by < dim.height - margin.bottom - GAP;
      return !lead && begins && ((!page && by <= next) || still.some((w) => isList(w) && w.grow)) ? { page, by } : { page: page + 1, by: next };
    };

    const blocks = new Map(flow.map((f) => [f, unitOf(here.filter((w) => !flow.includes(w) && leads.get(w) === f), f)])), tablesBelow = (f: LayoutWindow) => flow.filter((w) => leads.get(w) === f);
    /** The room that the sections below a table need, and the one a table needs for itself and them. */
    const under = (f: LayoutWindow) => { const b = blocks.get(f)!; return b.length ? near(top(b) - bottomOf(f)) + Math.max(...b.map((u) => u.y + u.need)) - top(b) : 0; };
    const leastOf = (f: LayoutWindow): number => firstRow(f, s) + under(f) + tablesBelow(f).reduce((a, w) => a + near(w.y - bottomOf(f)) + leastOf(w), 0);
    const units = [...flow.map((own) => [((least) => ({ own, y: own.y, height: least, need: least }))(firstRow(own, s))]), ...[...blocks.values()].filter((b) => b.length), ...still.filter((w) => !isList(w)).map((w) => unitOf([w]))].sort((a, b) => top(a) - top(b));
    for (const unit of units) {
      const win = unit[0].own;
      let { page, by } = staysPut(win) && !isList(win) ? { page: 0, by: 0 } : place(unit, leads.get(win));
      if (!flow.includes(win)) {
        for (let todo = unit; todo.length;) {
          // sections below a table stay together, but when they need more than a page they go on on the next one
          const end = (u: Part) => endOf(u.own, page === 0) - by, rest = todo.slice(1).filter((u) => u.y + u.need > end(u) + 0.5);
          for (const u of todo) if (!rest.includes(u)) put(u.own, page, u.y + by, Math.max(u.own.height, Math.min(u.height, end(u) - u.y))); // never over something that keeps its place
          todo = unitOf(rest.map((u) => u.own));
          page += 1;
          by = Math.max(...todo.map((u) => topOf(u.own) - u.y));
        }
        continue;
      }
      const first = page === 0, start = win.y + by, end = endOf(win, first), block = blocks.get(win)!, one = unit[0].height;
      const room = Math.min(end, ...block.map((u) => endOf(u.own, first) - (u.y + u.need - top(block)) - near(top(block) - bottomOf(win)))) - start;
      let height = rowsHeight(win, s, Infinity);
      if (height > room + 0.5) {
        // it goes on on the next page; the tables below it are shown under its first rows all the same, if they fit there
        const shared = Math.min(room, ...tablesBelow(win).map((w) => endOf(w, first) - near(w.y - bottomOf(win)) - leastOf(w) - start));
        height = rowsHeight(win, s, shared >= one ? shared : room >= one ? room : end - start);
      }
      put(win, page, start, height);
    }
  }
  return out;
}

/** The pages that follow in the PDF because something on this one finds no room: where they lie on the desk, and how much of them is used. */
export function nextPages(layout: Layout, page: number): { top: number; height: number }[] {
  const { height } = pageDims(layout), out: { top: number; height: number }[] = [], bottom = pageMargin(layout).bottom;
  for (const w of layout.windows) {
    const n = (w.page ?? 1) === page && !w.repeatOnEveryPage ? pagesDown(w.y, height) : 0;
    for (let i = out.length; i < n; i++) out.push({ top: (i + 1) * (height + BETWEEN), height: 60 });
    if (n) out[n - 1].height = Math.max(out[n - 1].height, Math.min(height, bottomOf(w) - out[n - 1].top + bottom));
  }
  return out;
}

/** A section that grows from now on: boxes that reached over its lower edge end there, so that they grow with their texts, too. */
export function startGrowing(w: LayoutWindow): Partial<LayoutWindow> {
  const over = (e: LayoutElement) => e.type === 'RECTANGLE' && !e.rotation && (e.y ?? 0) < w.height - 4 && (e.y ?? 0) + (e.height ?? 0) > w.height;
  return { flow: true, ...(childrenOf(w).some(over) ? { elements: childrenOf(w).map((e) => (over(e) ? { ...e, height: round2(w.height - (e.y ?? 0)) } : e)) } : {}) };
}
/** A section that no longer grows: it and its boxes stay as high as they are now. */
export function stopGrowing(w: LayoutWindow, s: SheetData): Partial<LayoutWindow> {
  const high = new Map(ready(w, s.data, s.names ? { ...s, names: false } : s).filter((r) => r.grow).map((r) => [r.el.id, round2(r.el.height!)]));
  return { flow: undefined, ...(w.own ? { own: { ...w.own, height: w.own.high } } : {}), ...(high.size ? { elements: childrenOf(w).map((e) => (high.has(e.id) ? { ...e, height: high.get(e.id) } : e)) } : {}) };
}
