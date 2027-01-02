import { addMissing, dataPath, deletePath, getPath, isMadeUp, nextTableBinding, sameFields, setPath } from '../utils/data-utils';
import { adaptToPage, scaleAcross } from '../utils/page-fit';
import { designed, frozen } from '../utils/flow';
import { makeRoom, mayGrow, onlyDiffers } from '../utils/room';
import { knownColors, recolor } from './theme';
import { childrenOf, contentHeight, contentWidth, elementSize, isList, layoutPages, nextWindowId, pageDims, perRow, sectionName, splitBinding, subformItemHeight, typeName, withChildren } from './types';
import { conditionError } from './expr';
import { t, tm } from './i18n';
import { round2 } from './units';
import { parseData } from '../utils/fields';
import { DOC, elementFields, isMap, isValidPath, mainSource, rescope, toSourceMap, withNames, withoutDoc } from './values';
import type { Layout, LayoutElement, LayoutWindow } from './types';

/**
 * Editing state with undo/redo. Layout AND sample data travel together in
 * history, because layout edits (add element, rename binding, delete window)
 * automatically maintain the matching entries in the sample data JSON.
 *
 * Several sources: sample data of the form { default: {...}, orders: {...} } belongs to
 * older templates; a binding "orders:field" then means "orders.field", and one without
 * a source "default.field". The data decides, as on the server.
 */
interface Snapshot {
  layout: Layout;
  sampleData: string;
}

export interface EditorState extends Snapshot {
  past: Snapshot[];
  future: Snapshot[];
  dirty: boolean;
  /** the mouse or typing gesture the last history entry belongs to */
  gesture?: string;
}

/** A window, or an element inside one. */
export type ItemRef = { windowId: string; elementId?: string };
export type ZMove = 'front' | 'back' | 'forward' | 'backward';

/**
 * Changes that carry the same `gesture` (one resize, one field being typed into)
 * are one undo step.
 */
export type EditorAction = { gesture?: string } & (
  | { type: 'load'; layout: Layout; sampleData: string }
  | { type: 'saved'; layout: Layout; sampleData: string }
  | { type: 'settle'; from: Layout; layout: Layout } // tables take the height of their rows: no edit of its own
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'set-sample'; sampleData: string }
  | { type: 'switch-dataset'; sampleData: string } // another dataset: not an edit, undo must not mix the two
  | { type: 'sync-data' } // add every missing binding to the JSON
  | { type: 'set-page'; page: Layout['page'] }
  | { type: 'resize-page'; page: Layout['page'] } // another paper size: the content is adapted to it
  | { type: 'replace-layout'; layout: Layout; data?: Record<string, unknown> } // import: an edit like any other, undo brings the old one back
  | { type: 'set-theme'; theme: Layout['theme'] }
  | { type: 'set-fonts'; fonts: Layout['fonts'] }
  | { type: 'set-output'; metadata: Layout['metadata']; output: Layout['output'] }
  | { type: 'set-einvoice'; einvoice: Layout['einvoice'] }
  | { type: 'pages'; op: 'insert' | 'duplicate' | 'delete' | 'swap'; page: number; /** a section that moves to the inserted page */ take?: { id: string; y: number } } // insert, duplicate: after this page; swap: with the next one
  | { type: 'set-i18n'; i18n: Record<string, Record<string, string>> }
  | { type: 'arrange'; items: ItemRef[]; to: ZMove; page: number } // list order = stacking order
  | { type: 'place-window'; id: string; beside: string; above: boolean } // directly above or below another window
  | { type: 'add-window'; window: LayoutWindow; data?: Record<string, unknown> } // data: sample data of a ready-made block
  | { type: 'update-window'; id: string; patch: Partial<LayoutWindow> }
  | { type: 'remove-items'; items: ItemRef[] }
  | { type: 'rename-column-binding'; windowId: string; index: number; binding: string }
  | { type: 'group-elements'; items: { windowId: string; elementId: string }[]; groupId: string }
  | { type: 'ungroup-elements'; items: { windowId: string; elementId: string }[] }
  | { type: 'set-guides'; guides: { v?: number[]; h?: number[] } }
  | { type: 'add-elements'; items: { windowId: string; element: LayoutElement }[] }
  | { type: 'update-element'; windowId: string; elementId: string; patch: Partial<LayoutElement> }
  | { type: 'update-items'; add?: LayoutWindow[]; windows?: { id: string; patch: Partial<LayoutWindow> }[]; elements?: ElementPatch[] } // add: sections the elements move into
  | { type: 'reveal-element'; windowId: string; elementId: string }
  | { type: 'rename-element'; windowId: string; oldId: string; newId: string }
);

/** Changes an element; `to` also moves it into another window, at stacking position `index` (default: on top). */
export type ElementPatch = { windowId: string; id: string; patch: Partial<LayoutElement>; to?: string; newId?: string; index?: number };

const HISTORY_LIMIT = 80;
export const MAX_PAGES = 20;

/** Sample data of several sources, see mainSource() in values.ts. */
const keyed = (sampleData: string): boolean => { if (!/"default"\s*:/.test(sampleData)) return false; try { return isMap(JSON.parse(sampleData)); } catch { return false; } };

/* ── sample-data helpers (tolerate hand-typed JSON that is mid-edit) ── */
function withData(sampleData: string, fn: (d: Record<string, unknown>) => void): string {
  let parsed: unknown;
  try {
    parsed = sampleData.trim() ? JSON.parse(sampleData) : {};
  } catch {
    return sampleData; // user is mid-edit; never clobber their text
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return sampleData;
  fn(parsed as Record<string, unknown>);
  return JSON.stringify(parsed, null, 2);
}

function bindingUsedElsewhere(layout: Layout, path: string, except: { windowId?: string; elementId?: string }): boolean {
  for (const w of layout.windows) {
    if ((w.type === 'TABLE' || w.type === 'SUBFORM') && w.binding === path && w.id !== except.windowId) return true;
    if (w.type === 'SUBFORM') continue; // its elements are bound inside the item, not to this path
    for (const el of childrenOf(w)) {
      if (el.binding === path && !(w.id === except.windowId && el.id === except.elementId)) return true;
    }
  }
  return false;
}

function dropPlaceholder(d: Record<string, unknown>, path: string): void {
  if (isMadeUp(path, getPath(d, path))) deletePath(d, path);
}

/** Another field was chosen. A field that does not exist yet starts with the value of the old one; the old one stays, unless it was only made up. */
function moveData(d: Record<string, unknown>, from: string, to: string): void {
  if (!from || !to || from === to || from.startsWith('=') || to.startsWith('=')) return;
  const value = getPath(d, from);
  if (value !== undefined && getPath(d, to) === undefined) setPath(d, to, JSON.parse(JSON.stringify(value)));
  dropPlaceholder(d, from);
}
/** The same for a field in the rows of a list. */
function moveInRows(d: Record<string, unknown>, list: string, from: string, to: string): void {
  const rows = getPath(d, list);
  if (!from || from.startsWith(DOC) || !Array.isArray(rows)) return;
  for (const row of rows) if (row && typeof row === 'object' && !Array.isArray(row)) { if (to.startsWith(DOC)) dropPlaceholder(row as Record<string, unknown>, from); else moveData(row as Record<string, unknown>, from, to); }
}

/** Makes sure the data has an entry for every binding of these sections. Existing values stay. */
const seedData = (sampleData: string, layout: Layout, windowIds: Iterable<string>): string => { const ids = new Set(windowIds); return withData(sampleData, (d) => addMissing(d, layout.windows.filter((w) => ids.has(w.id)))); };

/**
 * New stacking order. `near` limits single steps to the neighbours the user can see,
 * so one click always has a visible effect.
 */
function arrange<T>(list: T[], chosen: (t: T) => boolean, to: ZMove, near: (t: T) => boolean = () => true): T[] {
  if (to === 'front') return [...list.filter((x) => !chosen(x)), ...list.filter(chosen)];
  if (to === 'back') return [...list.filter(chosen), ...list.filter((x) => !chosen(x))];
  const step = to === 'forward' ? 1 : -1;
  const out = list.slice();
  const order = out.map((_, i) => i);
  if (step === 1) order.reverse(); // start at the far end: chosen neighbours must not swap with each other
  for (const i of order) {
    if (!chosen(out[i])) continue;
    let j = i + step;
    while (j >= 0 && j < out.length && !near(out[j])) j += step;
    if (j < 0 || j >= out.length || chosen(out[j])) continue;
    const [x] = out.splice(i, 1);
    out.splice(j, 0, x);
  }
  return out;
}

/** Is this a field of the document, and not one of a list in it? */
const inDocument = (sampleData: string) => { const data = parseData(sampleData) as Record<string, unknown> | undefined, doc = data && mainSource(data); return (path: string): boolean => getPath(doc, path) !== undefined; };

/** Changing a window's type keeps its content: elements become the item template and back. */
function convertWindow(w: LayoutWindow, type: LayoutWindow['type'], layout: Layout, sampleData: string): Partial<LayoutWindow> {
  const into = type === 'SUBFORM', list = into === (w.type === 'SUBFORM') || type === 'TABLE' ? childrenOf(w) : childrenOf(w).map((e) => rescope(e, into, inDocument(sampleData)));
  const freeBinding = () => w.binding ?? nextTableBinding(layout);
  if (type === 'SUBFORM') return { type, template: list, elements: undefined, binding: freeBinding(), ...(w.grow === undefined ? { grow: true, flow: true } : {}) };
  if (type === 'TABLE') {
    const columns = w.columns?.length ? w.columns : [1, 2].map((n) => ({ label: t('Column {n}', { n }), binding: `col${n}`, width: Math.round(w.width / 2) }));
    return { type, columns, elements: w.type === 'SUBFORM' ? list : w.elements, template: undefined, binding: freeBinding(), repeatHeader: w.repeatHeader ?? true };
  }
  return { type, elements: list, template: undefined };
}

function commit(state: EditorState, snap: Partial<Snapshot>, gesture?: string): EditorState {
  const same = gesture !== undefined && gesture === state.gesture;
  return {
    layout: snap.layout ?? state.layout,
    sampleData: snap.sampleData ?? state.sampleData,
    past: same ? state.past : [...state.past.slice(-HISTORY_LIMIT), { layout: state.layout, sampleData: state.sampleData }],
    future: [],
    dirty: true,
    gesture
  };
}

/** Sections the designer made itself go away with their last element. */
const tidyUp = (windows: LayoutWindow[], before: LayoutWindow[]): LayoutWindow[] => {
  const had = new Set(before.filter((w) => childrenOf(w).length).map((w) => w.id));
  return windows.filter((w) => !(w.auto && had.has(w.id) && !childrenOf(w).length && !w.background && !w.borderWidth));
};

/** Automatic sections grow with their elements, so nothing in them is ever cut off. They never leave the page. */
function fitAuto(layout: Layout): Layout {
  const page = pageDims(layout);
  let changed = false;
  const windows = layout.windows.map((w) => {
    const list = w.auto ? childrenOf(w).filter((e) => typeof e.x === 'number' && typeof e.y === 'number') : [];
    if (!list.length) return w;
    const sizes = list.map(elementSize), high = w.own?.high === w.height ? w.own.height : w.height; // without the lines that only these data need
    const left = Math.max(-w.x, Math.min(0, ...list.map((e) => e.x!))), top = Math.max(-w.y, Math.min(0, ...list.map((e) => e.y!)));
    const room = page.width - w.x, right = room < 1 ? w.width : Math.min(room, Math.max(w.width, ...list.map((e, i) => e.x! + sizes[i].w))), bottom = Math.min(w.y < page.height ? page.height - w.y : page.height, Math.max(high, ...list.map((e, i) => e.y! + sizes[i].h)));
    if (left > -0.01 && top > -0.01 && Math.abs(right - w.width) < 0.01 && bottom < high + 0.01) return w; // never wider than the page
    changed = true;
    const next = { ...w, x: round2(w.x + left), y: round2(w.y + top), width: round2(right - left), height: round2(bottom - top) };
    if (w.own) next.own = { y: round2(w.own.y + top), at: next.y, height: next.height, high: next.height, calm: round2(w.own.calm + top), rows: next.height };
    return left || top ? withChildren(next, childrenOf(w).map((e) => (typeof e.x === 'number' ? { ...e, x: round2(e.x - left), y: round2((e.y ?? 0) - top) } : e))) : next;
  });
  return changed ? { ...layout, windows } : layout;
}

/** Something from another template may have theme colors that this one does not know. */
const known = <T>(layout: Layout, added: T): T => knownColors(added, layout.theme?.colors);

/** Adds what is missing in `into`, never replaces a value. */
export function mergeMissing(into: Record<string, unknown>, from: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(from)) {
    const cur = into[k];
    if (cur === undefined) into[k] = JSON.parse(JSON.stringify(v));
    else if (cur && v && typeof cur === 'object' && typeof v === 'object' && !Array.isArray(cur) && !Array.isArray(v)) mergeMissing(cur as Record<string, unknown>, v as Record<string, unknown>);
  }
}

/** The sample data with the fields of a new section. A block brings examples along (`more`, maybe empty): then the fields in its texts get one, too. */
export const dataWith = (sampleData: string, layout: Layout, window: LayoutWindow, more?: Record<string, unknown>): string => withData(sampleData, (d) => {
  if (more) mergeMissing(mainSource(d), more);
  addMissing(d, [window], !!more);
});

/** A table that no longer follows its rows, or leaves the page: what stands below it stays where it is. */
const loses = (w: LayoutWindow, patch: Partial<LayoutWindow>): boolean => isList(w) && (['flow', 'fixed', 'grow', 'type', 'page', 'repeatOnEveryPage'] as const).some((k) => k in patch && patch[k] !== w[k]);

function mapWindow(layout: Layout, id: string, fn: (w: LayoutWindow) => LayoutWindow): Layout {
  return { ...layout, windows: layout.windows.map((w) => (w.id === id ? fn(w) : w)) };
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  if (action.type === 'settle') return state.layout === action.from ? { ...state, layout: action.layout } : state;
  let next = reduce(state, action);
  if (next.layout !== state.layout && ['update-element', 'update-items', 'add-elements'].includes(action.type)) {
    const layout = fitAuto(next.layout);
    if (layout !== next.layout) next = { ...next, layout };
  }
  return next === state || next.gesture === action.gesture ? next : { ...next, gesture: action.gesture };
}

function reduce(state: EditorState, action: EditorAction): EditorState {
  const push = (s: EditorState, snap: Partial<Snapshot>) => commit(s, snap, action.gesture);
  const k = keyed(state.sampleData);
  switch (action.type) {
    case 'load':
      return { layout: action.layout, sampleData: action.sampleData, past: [], future: [], dirty: false };
    case 'saved':
      // something may have been changed while the request was running
      return { ...state, dirty: state.layout !== action.layout || state.sampleData !== action.sampleData };
    case 'undo': {
      const prev = state.past[state.past.length - 1];
      if (!prev) return state;
      return {
        ...prev,
        past: state.past.slice(0, -1),
        future: [{ layout: state.layout, sampleData: state.sampleData }, ...state.future],
        dirty: true
      };
    }
    case 'redo': {
      const [next, ...rest] = state.future;
      if (!next) return state;
      return { ...next, past: [...state.past, { layout: state.layout, sampleData: state.sampleData }], future: rest, dirty: true };
    }
    case 'set-sample':
      return push(state, { sampleData: action.sampleData });
    case 'switch-dataset': {
      const swap = (h: Snapshot[]) => h.map((x) => ({ ...x, sampleData: action.sampleData }));
      return { ...state, sampleData: action.sampleData, past: swap(state.past), future: swap(state.future), dirty: true };
    }

    case 'sync-data':
      return push(state, { sampleData: withData(state.sampleData, (d) => addMissing(d, state.layout.windows, true)) });
    case 'replace-layout':
      return push(state, { layout: action.layout, sampleData: withData(state.sampleData, (d) => mergeMissing(mainSource(d), action.data ?? {})) });
    case 'set-page':
      return push(state, { layout: { ...state.layout, page: action.page } });
    case 'resize-page':
      return push(state, { layout: adaptToPage(designed(state.layout), action.page, toSourceMap(parseData(state.sampleData))) });
    case 'set-output': {
      const metadata = action.metadata && Object.values(action.metadata).some((v) => v) ? action.metadata : undefined;
      const output = action.output && action.output.pdfA ? action.output : undefined;
      return push(state, { layout: { ...state.layout, metadata, output } });
    }
    case 'set-einvoice': {
      const e = action.einvoice;
      // settings made before the switch is turned on are kept too
      const untouched = !e || (!e.enabled && !e.map && e.profile === 'EN16931' && e.defaultTaxPercent === undefined && !e.zeroTaxCategory && !e.exemptionReasons);
      return push(state, { layout: { ...state.layout, einvoice: untouched ? undefined : e } });
    }
    case 'set-fonts':
      return push(state, { layout: { ...state.layout, fonts: action.fonts && action.fonts.length ? action.fonts : undefined } });
    case 'set-theme': {
      // what has a color that leaves the theme keeps it, as a color of its own
      const { page, windows, theme } = state.layout, colors = action.theme?.colors ?? {}, gone = Object.entries(theme?.colors ?? {}).filter(([name]) => colors[name] === undefined), was = new Map(gone);
      return push(state, { layout: { ...state.layout, ...(gone.length ? recolor({ page, windows }, (name) => was.get(name)) : {}), theme: Object.keys(colors).length ? action.theme : undefined } });
    }
    case 'set-i18n':
      return push(state, { layout: { ...state.layout, i18n: Object.keys(action.i18n).length ? action.i18n : undefined } });
    case 'pages': {
      const { op, page } = action, count = layoutPages(state.layout), own = (w: LayoutWindow) => !w.repeatOnEveryPage, at = (w: LayoutWindow) => w.page ?? 1;
      if (op === 'delete' ? count < 2 : op === 'swap' ? page < 1 || page >= count : count >= MAX_PAGES) return state;
      const move = (w: LayoutWindow, to: number): LayoutWindow => (own(w) && to !== at(w) ? { ...w, page: to > 1 ? to : undefined } : w);
      let windows = state.layout.windows;
      if (op === 'swap') windows = windows.map((w) => move(w, at(w) === page ? page + 1 : at(w) === page + 1 ? page : at(w)));
      else if (op === 'delete') windows = windows.filter((w) => !own(w) || at(w) !== page).map((w) => move(w, at(w) > page ? at(w) - 1 : at(w)));
      else {
        const copies = op === 'duplicate' ? windows.filter((w) => own(w) && at(w) === page) : [];
        const { take } = action;
        windows = windows.map((w) => (take && w.id === take.id ? { ...w, page: page + 1, y: take.y } : move(w, at(w) > page ? at(w) + 1 : at(w))));
        for (const c of copies) windows = [...windows, { ...JSON.parse(JSON.stringify(c)), id: nextWindowId({ ...state.layout, windows }), page: page + 1 }];
      }
      const pages = op === 'swap' ? count : op === 'delete' ? count - 1 : count + 1;
      return push(state, { layout: { ...state.layout, pageCount: pages > 1 ? pages : undefined, windows } });
    }
    case 'arrange': {
      const winIds = new Set(action.items.filter((i) => !i.elementId).map((i) => i.windowId));
      const visible = (w: LayoutWindow) => !!w.repeatOnEveryPage || (w.page || 1) === action.page;
      const windows = arrange(state.layout.windows, (w) => winIds.has(w.id), action.to, visible).map((w) => {
        const ids = new Set(action.items.filter((i) => i.windowId === w.id && i.elementId).map((i) => i.elementId));
        return ids.size ? withChildren(w, arrange(childrenOf(w), (e) => ids.has(e.id), action.to)) : w;
      });
      return push(state, { layout: { ...state.layout, windows } });
    }

    case 'place-window': {
      const win = state.layout.windows.find((w) => w.id === action.id);
      const windows = state.layout.windows.filter((w) => w.id !== action.id);
      const i = windows.findIndex((w) => w.id === action.beside);
      if (!win || i < 0) return state;
      windows.splice(action.above ? i + 1 : i, 0, win);
      return push(state, { layout: { ...state.layout, windows } });
    }

    case 'add-window': {
      const window = known(state.layout, action.window), layout = { ...state.layout, windows: [...state.layout.windows, window] };
      return push(state, { layout, sampleData: dataWith(state.sampleData, layout, window, action.data) });
    }

    case 'update-window': {
      const win = state.layout.windows.find((w) => w.id === action.id), firm = win && loses(win, action.patch) ? frozen(state.layout, win.page ?? 1) : state.layout;
      let sampleData = state.sampleData;
      if (win && action.patch.type && action.patch.type !== win.type) {
        const layout = mapWindow(firm, win.id, (w) => ({ ...w, ...action.patch, ...convertWindow(w, action.patch.type!, state.layout, state.sampleData) }));
        const next = push(state, { layout });
        return { ...next, sampleData: withData(next.sampleData, (d) => addMissing(d, layout.windows.filter((w) => w.id === win.id))) };
      }
      if (win) {
        const nextWin = { ...win, ...action.patch } as LayoutWindow;
        // another list, other columns or other entries: the data gets what is missing
        if ((nextWin.type === 'TABLE' || nextWin.type === 'SUBFORM') && nextWin.binding && !sameFields(win, nextWin)) {
          const other = !!win.binding && win.binding !== nextWin.binding && !bindingUsedElsewhere(state.layout, win.binding, { windowId: win.id });
          sampleData = withData(sampleData, (d) => { if (other) moveData(d, dataPath(win.binding!, k), dataPath(nextWin.binding!, k)); addMissing(d, [nextWin]); });
        }
      }
      // entries that stand side by side get wider or narrower: what is in them follows
      const across = (w: LayoutWindow, next: LayoutWindow) => w.type === 'SUBFORM' && !action.patch.template && ('itemsPerRow' in action.patch || 'columnGap' in action.patch || (perRow(w) > 1 && 'width' in action.patch)) && contentWidth(next) !== contentWidth(w);
      // one that keeps its place from now on keeps the one where it is seen
      const here = action.patch.fixed && win?.own && !isList(win) && win.y < pageDims(state.layout).height ? { own: { ...win.own, y: win.y, calm: win.y } } : {};
      return push(state, { layout: mapWindow(firm, action.id, (w) => { const next = { ...w, ...here, ...action.patch }; return across(w, next) ? withChildren(next, scaleAcross(w, contentWidth(next) / contentWidth(w))) : next; }), sampleData });
    }

    case 'remove-items': {
      const winIds = new Set(action.items.filter((i) => !i.elementId).map((i) => i.windowId));
      const gone: string[] = []; // bindings that may leave a placeholder behind
      const windows: LayoutWindow[] = [], from = state.layout.windows.filter((w) => winIds.has(w.id) && isList(w)).reduce((l, w) => frozen(l, w.page ?? 1), state.layout);
      for (const w of from.windows) {
        const ids = new Set(action.items.filter((i) => i.windowId === w.id && i.elementId).map((i) => i.elementId));
        const whole = winIds.has(w.id);
        if (whole && w.binding) gone.push(w.binding);
        if (w.type !== 'SUBFORM') for (const e of childrenOf(w)) if (e.binding && (whole || ids.has(e.id))) gone.push(e.binding);
        if (!whole) windows.push(ids.size ? withChildren(w, childrenOf(w).filter((e) => !ids.has(e.id))) : w);
      }
      const layout = { ...state.layout, windows: tidyUp(windows, state.layout.windows) };
      const sampleData = withData(state.sampleData, (d) => {
        for (const b of gone) if (!bindingUsedElsewhere(layout, b, {})) dropPlaceholder(d, dataPath(b, k));
      });
      return push(state, { layout, sampleData });
    }

    case 'rename-column-binding': {
      const win = state.layout.windows.find((w) => w.id === action.windowId);
      const col = win?.columns?.[action.index];
      if (!win || !col) return state;
      const shared = win.columns!.some((c, n) => n !== action.index && c.binding === col.binding);
      const sampleData = !win.binding ? state.sampleData : withData(state.sampleData, (d) => {
        if (!shared) moveInRows(d, dataPath(win.binding!, k), col.binding, action.binding);
        addMissing(d, [{ ...win, columns: [{ ...col, binding: action.binding }] }]);
      });
      const layout = mapWindow(state.layout, win.id, (w) => ({
        ...w,
        columns: (w.columns ?? []).map((c, i) => (i === action.index ? { ...c, binding: action.binding } : c))
      }));
      return push(state, { layout, sampleData });
    }

    case 'group-elements':
    case 'ungroup-elements': {
      const set = new Set(action.items.map((it) => `${it.windowId}:${it.elementId}`));
      const groupId = action.type === 'group-elements' ? action.groupId : undefined;
      const windows = state.layout.windows.map((w) =>
        childrenOf(w).some((e) => set.has(`${w.id}:${e.id}`))
          ? withChildren(w, childrenOf(w).map((e) => (set.has(`${w.id}:${e.id}`) ? { ...e, groupId } : e)))
          : w
      );
      return push(state, { layout: { ...state.layout, windows } });
    }
    case 'set-guides': {
      const guides = (action.guides.v?.length || action.guides.h?.length) ? action.guides : undefined;
      return push(state, { layout: { ...state.layout, page: { ...state.layout.page, guides } } });
    }
    case 'add-elements': {
      let layout = state.layout;
      for (const { windowId, element } of action.items) layout = mapWindow(layout, windowId, (w) => withChildren(w, [...childrenOf(w), known(layout, element)]));
      return push(state, { layout, sampleData: seedData(state.sampleData, layout, action.items.map((i) => i.windowId)) });
    }

    case 'update-element': {
      const win = state.layout.windows.find((w) => w.id === action.windowId);
      const el = win && childrenOf(win).find((e) => e.id === action.elementId);
      if (!win || !el) return state;
      // Typing into one field is one change: what has to give way is measured from its beginning, and goes back when the lines are deleted again.
      const room = mayGrow(action.patch), first = room && action.gesture !== undefined && action.gesture === state.gesture ? state.past[state.past.length - 1]?.layout : undefined;
      const layout = mapWindow(first && onlyDiffers(first, state.layout, win.id, el.id) ? first : state.layout, win.id, (w) => {
        const next = withChildren(w, childrenOf(w).map((e) => (e.id === el.id ? { ...el, ...action.patch } : e)));
        return room ? makeRoom(w, next, el.id) : next;
      });
      let sampleData = state.sampleData;
      const binding = action.patch.binding;
      if (typeof binding === 'string' && binding !== el.binding) {
        if (win.type === 'SUBFORM') {
          const rows = win.binding ? dataPath(win.binding, k) : '';
          const shared = childrenOf(win).some((e) => e.id !== el.id && e.binding === el.binding);
          if (el.binding && rows && !shared) sampleData = withData(sampleData, (d) => moveInRows(d, rows, el.binding!, binding));
        } else if (el.binding && !bindingUsedElsewhere(layout, el.binding, {})) {
          sampleData = withData(sampleData, (d) => moveData(d, dataPath(el.binding!, k), dataPath(binding, k)));
        }
        sampleData = seedData(sampleData, layout, [win.id]);
      }
      return push(state, { layout, sampleData });
    }

    case 'update-items': {
      // Any number of windows and elements in one undo step; elements can change their window.
      const winPatch = new Map((action.windows ?? []).map((p) => [p.id, p.patch]));
      const elements = action.elements ?? [];
      const moved: { to: string; index?: number; element: LayoutElement }[] = [];
      const isList = (id: string) => (state.layout.windows.find((x) => x.id === id) ?? action.add?.find((x) => x.id === id))?.type === 'SUBFORM';
      let windows = [...state.layout.windows, ...(action.add ?? []).map((w) => known(state.layout, w))].map((w) => {
        const own = new Map(elements.filter((e) => e.windowId === w.id).map((e) => [e.id, e]));
        let next = winPatch.has(w.id) ? { ...w, ...winPatch.get(w.id) } : w;
        if (own.size) {
          const stay: LayoutElement[] = [];
          for (const e of childrenOf(w)) {
            const p = own.get(e.id);
            if (!p) { stay.push(e); continue; }
            const element = { ...e, ...p.patch, id: p.newId ?? e.id };
            if (p.to && (p.to !== w.id || p.index !== undefined)) moved.push({ to: p.to, index: p.index, element: isList(p.to) === (w.type === 'SUBFORM') ? element : rescope(element, isList(p.to), inDocument(state.sampleData)) });
            else stay.push(element);
          }
          next = withChildren(next, stay);
        }
        return next;
      });
      if (moved.length) {
        windows = windows.map((w) => {
          const incoming = moved.filter((m) => m.to === w.id);
          if (!incoming.length) return w;
          const list = childrenOf(w).slice();
          const at = incoming[0].index ?? list.length;
          list.splice(at, 0, ...incoming.map((m) => m.element));
          return withChildren(w, list);
        });
      }
      const layout: Layout = { ...state.layout, windows: moved.length ? tidyUp(windows, state.layout.windows) : windows };
      const touched = [...moved.map((m) => m.to), ...(action.add ?? []).map((w) => w.id)];
      const sampleData = touched.length ? seedData(state.sampleData, layout, touched) : state.sampleData;
      return push(state, { layout, sampleData });
    }

    case 'rename-element': {
      const win = state.layout.windows.find((w) => w.id === action.windowId);
      // guard: non-empty, not unchanged, not already used by a sibling in this window
      if (!win || !action.newId || action.newId === action.oldId || childrenOf(win).some((e) => e.id === action.newId)) return state;
      return push(state, {
        layout: mapWindow(state.layout, action.windowId, (w) =>
          withChildren(w, childrenOf(w).map((e) => (e.id === action.oldId ? { ...e, id: action.newId } : e))))
      });
    }

    case 'reveal-element': {
      const win = state.layout.windows.find((w) => w.id === action.windowId);
      const el = win && childrenOf(win).find((e) => e.id === action.elementId);
      if (!win || !el) return state;
      const size = elementSize({ ...el, width: el.width || undefined, height: el.height || undefined });
      const width = Math.min(Math.max(size.w, 10), contentWidth(win));
      const height = el.height === undefined ? undefined : Math.min(Math.max(size.h, 1), contentHeight(win));
      const x = Math.max(0, Math.min(el.x ?? 8, contentWidth(win) - width));
      const y = Math.max(0, Math.min(el.y ?? 8, contentHeight(win) - (height ?? size.h)));
      return push(state, {
        layout: mapWindow(state.layout, win.id, (w) =>
          withChildren(w, childrenOf(w).map((e) => (e.id === action.elementId ? { ...e, x, y, width, height } : e))))
      });
    }

    default:
      return state;
  }
}

/* ── Checks while editing (the server checks again before it prints) ───── */

export interface ClientIssue {
  level: 'error' | 'warning';
  text: string;
  windowId?: string;
  elementId?: string;
  /** the field the message is about, for "Did you mean ...?" */
  field?: string;
  /** a text that is cut off: the name of its section as the server writes it, and whether the section could grow */
  cut?: { name: string; canGrow: boolean };
}

/** An element in a message: its own name, its text or its field. */
export const labelOf = (el: LayoutElement): string => el.name || (el.text && !el.binding ? `${typeName(el.type)} "${withNames(el.text).slice(0, 24)}"` : el.binding ? `{${withoutDoc(el.binding)}}` : t(typeName(el.type)));

export function clientChecks(layout: Layout, sampleDataText: string): ClientIssue[] {
  const issues: ClientIssue[] = [];
  const k = keyed(sampleDataText);
  let data: unknown;
  try {
    data = sampleDataText.trim() ? JSON.parse(sampleDataText) : {};
  } catch (e) {
    return [{ level: 'error', text: t('The sample data is not valid JSON: {problem}', { problem: (e as Error).message }) }];
  }
  if (!layout.windows.length) return [];
  const value = (path: string) => getPath(data, dataPath(path, k));

  const condition = (w: LayoutWindow, expr: string | undefined, el?: LayoutElement) => {
    const problem = expr && conditionError(expr);
    if (problem) issues.push({ level: 'error', text: t('The condition "{condition}" cannot be read: {problem}', { condition: expr!, problem: tm(problem) }), windowId: w.id, elementId: el?.id });
  };

  for (const w of layout.windows) {
    const name = sectionName(w);
    const add = (level: ClientIssue['level'], text: string, more: Partial<ClientIssue> = {}) => issues.push({ level, text, windowId: w.id, ...more });
    condition(w, w.visibleIf);
    for (const rule of w.rules ?? []) condition(w, rule.when);

    if (w.type === 'TABLE' || w.type === 'SUBFORM') {
      const list = w.binding ? value(w.binding) : undefined;
      if (!w.binding) add('error', t('"{name}" has no list yet. Choose one under "Rows from".', { name }));
      else if (list === undefined) add('warning', t('"{field}" is not in the sample data.', { field: w.binding }), { field: w.binding });
      else if (!Array.isArray(list)) add('error', t('"{field}" is not a list, so "{name}" cannot repeat for it.', { field: w.binding, name }), { field: w.binding });
      const first = Array.isArray(list) ? list[0] : undefined;
      if (w.type === 'TABLE') {
        if (!w.columns?.length) add('error', t('"{name}" has no columns.', { name }));
        w.columns?.forEach((c, i) => {
          if (!c.binding) add('error', t('"{name}": column {n} shows no field.', { name, n: i + 1 }));
          else if (c.binding.startsWith(DOC)) { if (value(withoutDoc(c.binding)) === undefined) add('warning', t('"{field}" is not in the sample data.', { field: withoutDoc(c.binding) }), { field: c.binding }); }
          else if (first && typeof first === 'object' && !c.binding.startsWith('=') && getPath(first, c.binding) === undefined) add('warning', t('"{field}" is not in the rows of "{list}".', { field: c.binding, list: w.binding! }), { field: c.binding });
        });
      } else if (!childrenOf(w).length) add('error', t('"{name}" is empty. Put at least one element into it.', { name }));
      else if (Array.isArray(list) && !w.grow && list.length * subformItemHeight(w) > w.height + 1) add('warning', t('"{name}": not all entries fit. Turn on "Continue on the next page".', { name }));
    }

    const scope = w.type === 'SUBFORM' ? ((w.binding && (value(w.binding) as unknown[] | undefined)?.[0]) as unknown) : undefined;
    for (const el of childrenOf(w)) {
      if (w.type === 'TABLE') break;
      const label = labelOf(el);
      const tell = (level: ClientIssue['level'], text: string, field?: string) => add(level, text, { elementId: el.id, field });
      condition(w, el.visibleIf, el);
      for (const rule of el.rules ?? []) condition(w, rule.when, el);
      if (typeof el.x === 'number' && typeof el.y === 'number' && !['BACKGROUND', 'PAGE_BORDER'].includes(el.type)) {
        const size = elementSize(el);
        if (el.x + size.w < 1 || el.y + size.h < 1 || el.x > contentWidth(w) - 1 || el.y > contentHeight(w) - 1) tell('warning', t('{element} lies outside of "{name}" and will not be printed.', { element: label, name }));
      }
      if (el.type === 'IMAGE' && !el.assetId && !el.url && !el.binding) tell('warning', t('A picture has no file yet.'));
      for (const f of elementFields(el)) {
        if (!isValidPath(f.path)) { tell('error', t('"{field}" is not a field name.', { field: f.path }), f.path); continue; }
        if (f.optional) continue;
        const found = w.type === 'SUBFORM' && !f.path.startsWith(DOC) ? (scope === undefined ? null : getPath(scope, f.path)) : value(withoutDoc(f.path));
        if (found === undefined) tell('warning', t('"{field}" is not in the sample data.', { field: withoutDoc(f.path) }), f.path);
      }
    }
  }
  return issues;
}
