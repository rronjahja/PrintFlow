import {
  deletePath,
  ensureBindings,
  forceSetPath,
  getPath,
  nextTableBinding,
  renamePath,
  renameRowKey,
  sampleValue,
  setPath
} from '../utils/data-utils';
import { childrenOf, contentHeight, DEFAULT_SOURCE, elementSize, splitBinding, withChildren } from './types';
import type { Layout, LayoutElement, LayoutWindow } from './types';

/**
 * Editing state with undo/redo. Layout AND sample data travel together in
 * history, because layout edits (add element, rename binding, delete window)
 * automatically maintain the matching entries in the sample data JSON.
 *
 * Multi-source: once layout.dataSources has ≥1 entry the sample data becomes a
 * source map { default:{...}, orders:{...} } and a binding "orders:field" maps
 * to the data path "orders.field". With no declared sources everything stays
 * flat and unprefixed (identical to single-source behavior).
 */
interface Snapshot {
  layout: Layout;
  sampleData: string;
}

export interface EditorState extends Snapshot {
  past: Snapshot[];
  future: Snapshot[];
  dirty: boolean;
  /** currently-edited source id (UI focus; not part of undo history) */
  activeSource: string;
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
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'set-sample'; sampleData: string }
  | { type: 'switch-dataset'; sampleData: string } // another dataset: not an edit, undo must not mix the two
  | { type: 'sync-data' } // add every missing binding to the JSON
  | { type: 'set-active-source'; source: string }
  | { type: 'add-source'; id: string; label?: string; kind?: 'odata' | 'api' | 'paste'; sample?: Record<string, unknown> }
  | { type: 'remove-source'; id: string }
  | { type: 'set-page'; page: Layout['page'] }
  | { type: 'replace-layout'; layout: Layout } // import: an edit like any other, undo brings the old one back
  | { type: 'set-theme'; theme: Layout['theme'] }
  | { type: 'set-fonts'; fonts: Layout['fonts'] }
  | { type: 'set-output'; metadata: Layout['metadata']; output: Layout['output'] }
  | { type: 'set-einvoice'; einvoice: Layout['einvoice'] }
  | { type: 'set-page-count'; count: number }
  | { type: 'set-i18n'; i18n: Record<string, Record<string, string>> }
  | { type: 'arrange'; items: ItemRef[]; to: ZMove; page: number } // list order = stacking order
  | { type: 'place-window'; id: string; beside: string; above: boolean } // directly above or below another window
  | { type: 'add-window'; window: LayoutWindow }
  | { type: 'update-window'; id: string; patch: Partial<LayoutWindow> }
  | { type: 'remove-items'; items: ItemRef[] }
  | { type: 'rename-column-binding'; windowId: string; index: number; binding: string }
  | { type: 'group-elements'; items: { windowId: string; elementId: string }[]; groupId: string }
  | { type: 'ungroup-elements'; items: { windowId: string; elementId: string }[] }
  | { type: 'set-guides'; guides: { v?: number[]; h?: number[] } }
  | { type: 'add-elements'; items: { windowId: string; element: LayoutElement }[] }
  | { type: 'update-element'; windowId: string; elementId: string; patch: Partial<LayoutElement> }
  | { type: 'update-items'; windows?: { id: string; patch: Partial<LayoutWindow> }[]; elements?: ElementPatch[] }
  | { type: 'reveal-element'; windowId: string; elementId: string }
  | { type: 'rename-element'; windowId: string; oldId: string; newId: string }
);

/** Changes an element; `to` also moves it into another window, at stacking position `index` (default: on top). */
export type ElementPatch = { windowId: string; id: string; patch: Partial<LayoutElement>; to?: string; newId?: string; index?: number };

const HISTORY_LIMIT = 80;

/* ── multi-source helpers ──────────────────────────────────────────────── */
/** True once the layout declares at least one named source (sample data is keyed). */
function keyed(layout: Layout): boolean {
  return (layout.dataSources?.length ?? 0) > 0;
}
/** Translates a (possibly source-prefixed) binding to a dot-path in the sample data. */
function dataPath(binding: string, isKeyed: boolean): string {
  const { source, path } = splitBinding(binding);
  return isKeyed ? `${source}.${path}` : path;
}

/** Builds one sample table row. Nested (subtable) columns become an array of sub-rows. */
function sampleRow(columns: LayoutWindow['columns']): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const c of columns ?? []) {
    if (!c.binding) continue;
    if (c.subtable && Array.isArray(c.subtable.columns) && c.subtable.columns.length) {
      // nested table → the parent cell holds an ARRAY of sub-rows
      const sub: Record<string, unknown> = {};
      for (const sc of c.subtable.columns) if (sc.binding) sub[sc.binding] = sampleValue(sc.format, '…');
      row[c.binding] = [sub, { ...sub }];
    } else {
      row[c.binding] = sampleValue(c.format, '…');
    }
  }
  return row;
}

/** One sample sub-row for a nested column, from its subtable columns. */
function buildSubRow(col: NonNullable<LayoutWindow['columns']>[number]): Record<string, unknown> {
  const s: Record<string, unknown> = {};
  for (const sc of col.subtable?.columns ?? []) if (sc.binding) s[sc.binding] = sampleValue(sc.format, '…');
  return s;
}

/** Builds one sample subform item from the child template (each child binding = a field). */
function sampleTemplateItem(template: LayoutWindow['template']): Record<string, unknown> {
  const item: Record<string, unknown> = {};
  for (const el of template ?? []) if (el.binding) item[el.binding] = sampleValue(el.format, '…');
  return item;
}

/**
 * Reconciles an existing sample row with the current columns:
 *  • keeps values the user already typed,
 *  • adds any newly-added column keys,
 *  • fixes a column whose value is the wrong SHAPE for its kind — a nested
 *    column must hold an array of sub-rows; a plain column must hold a scalar.
 */
function mergeRowShape(row: Record<string, unknown>, columns: LayoutWindow['columns']): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row };
  for (const c of columns ?? []) {
    if (!c.binding) continue;
    const set = (v: unknown) => forceSetPath(out, c.binding, v);
    const isNested = !!(c.subtable && Array.isArray(c.subtable.columns) && c.subtable.columns.length);
    const cur = getPath(out, c.binding); // the binding can be a path inside the row
    if (isNested) {
      const subCols = c.subtable!.columns;
      const buildSub = (existing?: Record<string, unknown>) => {
        const s: Record<string, unknown> = { ...(existing ?? {}) };
        for (const sc of subCols) if (sc.binding && s[sc.binding] === undefined) s[sc.binding] = sampleValue(sc.format, '…');
        return s;
      };
      if (Array.isArray(cur) && cur.length) {
        set((cur as Record<string, unknown>[]).map((r) => buildSub(r ?? {})));
      } else {
        // was scalar/absent → give it a proper array of sub-rows
        set([buildSub(), buildSub()]);
      }
    } else {
      // plain column: if it was accidentally an array/object, reset to a scalar
      if (cur === undefined || Array.isArray(cur) || (cur !== null && typeof cur === 'object')) {
        set(sampleValue(c.format, '…'));
      }
    }
  }
  return out;
}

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

/**
 * Entries the designer made up itself (text1, table2, "Sample text"). Only these may
 * disappear together with their element. The user's own data is never removed.
 */
function dropPlaceholder(d: Record<string, unknown>, path: string): void {
  const value = getPath(d, path);
  const leaf = path.split('.').pop() ?? '';
  if (/^(text|image|qr|barcode|field|date|note|mark|table|col)\d+$/.test(leaf) || value === 'Sample text' || value === '…') deletePath(d, path);
}

/** A binding was changed: its value follows, unless the new path already has data of its own. */
function moveData(d: Record<string, unknown>, from: string, to: string): void {
  if (getPath(d, to) !== undefined) dropPlaceholder(d, from);
  else renamePath(d, from, to);
}

/** Makes sure the data has an entry for every binding of these windows. Existing values stay. */
function seedData(sampleData: string, layout: Layout, windowIds: Iterable<string>, isKeyed: boolean): string {
  const ids = new Set(windowIds);
  return withData(sampleData, (d) => {
    for (const w of layout.windows) {
      if (!ids.has(w.id)) continue;
      if (w.type === 'SUBFORM') {
        if (!w.binding) continue;
        const dp = dataPath(w.binding, isKeyed);
        const item = sampleTemplateItem(childrenOf(w));
        const existing = getPath(d, dp);
        if (existing === undefined) setPath(d, dp, [item, { ...item }]);
        else if (Array.isArray(existing)) forceSetPath(d, dp, (existing.length ? existing : [{}]).map((it) => ({ ...item, ...(it ?? {}) })));
      } else {
        for (const el of childrenOf(w)) if (el.binding) setPath(d, dataPath(el.binding, isKeyed), sampleValue(el.format));
      }
    }
  });
}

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

/** Changing a window's type keeps its content: elements become the item template and back. */
function convertWindow(w: LayoutWindow, type: LayoutWindow['type'], layout: Layout): Partial<LayoutWindow> {
  const list = childrenOf(w);
  const freeBinding = () => w.binding ?? nextTableBinding(layout);
  if (type === 'SUBFORM') return { type, template: list, elements: undefined, binding: freeBinding(), grow: w.grow ?? true };
  if (type === 'TABLE') {
    const columns = w.columns?.length ? w.columns : [1, 2].map((n) => ({ label: `Column ${n}`, binding: `col${n}`, width: Math.round(w.width / 2) }));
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
    activeSource: state.activeSource,
    gesture
  };
}

function mapWindow(layout: Layout, id: string, fn: (w: LayoutWindow) => LayoutWindow): Layout {
  return { ...layout, windows: layout.windows.map((w) => (w.id === id ? fn(w) : w)) };
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  const next = reduce(state, action);
  return next === state || next.gesture === action.gesture ? next : { ...next, gesture: action.gesture };
}

function reduce(state: EditorState, action: EditorAction): EditorState {
  const push = (s: EditorState, snap: Partial<Snapshot>) => commit(s, snap, action.gesture);
  const k = keyed(state.layout);
  switch (action.type) {
    case 'load':
      return { layout: action.layout, sampleData: action.sampleData, past: [], future: [], dirty: false, activeSource: DEFAULT_SOURCE };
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
        dirty: true,
        activeSource: state.activeSource
      };
    }
    case 'redo': {
      const [next, ...rest] = state.future;
      if (!next) return state;
      return { ...next, past: [...state.past, { layout: state.layout, sampleData: state.sampleData }], future: rest, dirty: true, activeSource: state.activeSource };
    }
    case 'set-sample':
      return push(state, { sampleData: action.sampleData });
    case 'switch-dataset': {
      const swap = (h: Snapshot[]) => h.map((x) => ({ ...x, sampleData: action.sampleData }));
      return { ...state, sampleData: action.sampleData, past: swap(state.past), future: swap(state.future), dirty: true };
    }

    case 'set-active-source':
      return { ...state, activeSource: action.source };

    case 'add-source': {
      const id = action.id;
      const exists = (state.layout.dataSources ?? []).some((s) => s.id === id);
      const wasKeyed = k;
      let sampleData = state.sampleData;
      try {
        const root = state.sampleData.trim() ? JSON.parse(state.sampleData) : {};
        if (typeof root === 'object' && root !== null && !Array.isArray(root)) {
          if (!wasKeyed) {
            // migrate flat → keyed: existing flat payload becomes the "default" source
            sampleData = JSON.stringify({ default: root, [id]: action.sample ?? {} }, null, 2);
          } else {
            (root as Record<string, unknown>)[id] = action.sample ?? (root as Record<string, unknown>)[id] ?? {};
            sampleData = JSON.stringify(root, null, 2);
          }
        }
      } catch { /* keep text as-is */ }
      const dataSources = exists
        ? (state.layout.dataSources ?? []).map((s) => (s.id === id ? { ...s, label: action.label ?? s.label, kind: action.kind ?? s.kind } : s))
        : [...(state.layout.dataSources ?? []), { id, label: action.label, kind: action.kind }];
      return { ...push(state, { layout: { ...state.layout, dataSources }, sampleData }), activeSource: id };
    }

    case 'remove-source': {
      const id = action.id;
      const remaining = (state.layout.dataSources ?? []).filter((s) => s.id !== id);
      let sampleData = state.sampleData;
      try {
        const root = state.sampleData.trim() ? JSON.parse(state.sampleData) : {};
        if (typeof root === 'object' && root !== null && !Array.isArray(root)) {
          delete (root as Record<string, unknown>)[id];
          if (remaining.length === 0 && (root as Record<string, unknown>).default && typeof (root as Record<string, unknown>).default === 'object') {
            // migrate keyed → flat: unwrap the default source back to top level
            sampleData = JSON.stringify((root as Record<string, unknown>).default, null, 2);
          } else {
            sampleData = JSON.stringify(root, null, 2);
          }
        }
      } catch { /* keep */ }
      const layout = { ...state.layout, dataSources: remaining.length ? remaining : undefined };
      const activeSource = state.activeSource === id ? DEFAULT_SOURCE : state.activeSource;
      return { ...push(state, { layout, sampleData }), activeSource };
    }

    case 'sync-data':
      // ensureBindings maintains the flat/default shape; named-source fields are
      // filled in when you bind them or connect the source.
      return push(state, { sampleData: withData(state.sampleData, (d) => ensureBindings(d, state.layout)) });
    case 'replace-layout':
      return push(state, { layout: action.layout });
    case 'set-page':
      return push(state, { layout: { ...state.layout, page: action.page } });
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
    case 'set-theme':
      return push(state, { layout: { ...state.layout, theme: action.theme && Object.keys(action.theme.colors ?? {}).length ? action.theme : undefined } });
    case 'set-i18n':
      return push(state, { layout: { ...state.layout, i18n: Object.keys(action.i18n).length ? action.i18n : undefined } });
    case 'set-page-count': {
      const count = Math.max(1, Math.min(20, Math.round(action.count)));
      const windows = state.layout.windows.map((w) =>
        (w.page || 1) > count ? { ...w, page: count } : w
      );
      return push(state, { layout: { ...state.layout, pageCount: count === 1 ? undefined : count, windows } });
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
      const layout = { ...state.layout, windows: [...state.layout.windows, action.window] };
      return push(state, { layout, sampleData: withData(state.sampleData, (d) => ensureBindings(d, { ...layout, windows: [action.window] })) });
    }

    case 'update-window': {
      const win = state.layout.windows.find((w) => w.id === action.id);
      let sampleData = state.sampleData;
      if (win && action.patch.type && action.patch.type !== win.type) {
        const layout = mapWindow(state.layout, win.id, (w) => ({ ...w, ...action.patch, ...convertWindow(w, action.patch.type!, state.layout) }));
        const next = push(state, { layout });
        return { ...next, sampleData: withData(next.sampleData, (d) => ensureBindings(d, layout)) };
      }
      if (win) {
        const nextWin = { ...win, ...action.patch } as LayoutWindow;

        // TABLE: (re)seed rows when the binding, columns, or nesting change
        if (nextWin.type === 'TABLE' && nextWin.binding) {
          const newDp = dataPath(nextWin.binding, k);
          const bindingChanged = typeof action.patch.binding === 'string' && action.patch.binding !== win.binding;
          const columnsChanged = action.patch.columns !== undefined;
          sampleData = withData(sampleData, (d) => {
            if (bindingChanged && win.binding && !bindingUsedElsewhere(state.layout, win.binding, { windowId: win.id })) {
              moveData(d, dataPath(win.binding, k), newDp);
            }
            const existing = getPath(d, newDp);
            if (existing === undefined) {
              setPath(d, newDp, [sampleRow(nextWin.columns), sampleRow(nextWin.columns)]);
            } else if (columnsChanged && Array.isArray(existing)) {
              // merge: keep typed values, add missing keys, fix nested columns that are the wrong shape
              const rows = (existing.length ? existing : [{}]) as Record<string, unknown>[];
              const fixed = rows.map((r) => mergeRowShape(r ?? {}, nextWin.columns));
              setPath(d, newDp, fixed);
            }
          });
        }

        // SUBFORM: (re)seed items when the binding or child template change
        if (nextWin.type === 'SUBFORM' && nextWin.binding) {
          const newDp = dataPath(nextWin.binding, k);
          const bindingChanged = typeof action.patch.binding === 'string' && action.patch.binding !== win.binding;
          const templateChanged = action.patch.template !== undefined;
          sampleData = withData(sampleData, (d) => {
            if (bindingChanged && win.binding && !bindingUsedElsewhere(state.layout, win.binding, { windowId: win.id })) {
              moveData(d, dataPath(win.binding, k), newDp);
            }
            const existing = getPath(d, newDp);
            if (existing === undefined) {
              const item = sampleTemplateItem(nextWin.template);
              setPath(d, newDp, [item, { ...item }]);
            } else if (templateChanged && Array.isArray(existing)) {
              const items = (existing.length ? existing : [{}]) as Record<string, unknown>[];
              const tmpl = sampleTemplateItem(nextWin.template);
              const fixed = items.map((it) => ({ ...tmpl, ...(it ?? {}) }));
              setPath(d, newDp, fixed);
            }
          });
        }
      }
      return push(state, { layout: mapWindow(state.layout, action.id, (w) => ({ ...w, ...action.patch })), sampleData });
    }

    case 'remove-items': {
      const winIds = new Set(action.items.filter((i) => !i.elementId).map((i) => i.windowId));
      const gone: string[] = []; // bindings that may leave a placeholder behind
      const windows: LayoutWindow[] = [];
      for (const w of state.layout.windows) {
        const ids = new Set(action.items.filter((i) => i.windowId === w.id && i.elementId).map((i) => i.elementId));
        const whole = winIds.has(w.id);
        if (whole && w.binding) gone.push(w.binding);
        if (w.type !== 'SUBFORM') for (const e of childrenOf(w)) if (e.binding && (whole || ids.has(e.id))) gone.push(e.binding);
        if (!whole) windows.push(ids.size ? withChildren(w, childrenOf(w).filter((e) => !ids.has(e.id))) : w);
      }
      const layout = { ...state.layout, windows };
      const sampleData = withData(state.sampleData, (d) => {
        for (const b of gone) if (!bindingUsedElsewhere(layout, b, {})) dropPlaceholder(d, dataPath(b, k));
      });
      return push(state, { layout, sampleData });
    }

    case 'rename-column-binding': {
      const win = state.layout.windows.find((w) => w.id === action.windowId);
      const col = win?.columns?.[action.index];
      if (!win || !col) return state;
      const tableDp = win.binding ? dataPath(win.binding, k) : '';
      const sampleData = withData(state.sampleData, (d) => {
        if (win.binding) {
          renameRowKey(d, tableDp, col.binding, action.binding);
          const rows = getPath(d, tableDp);
          const isNested = !!(col.subtable && Array.isArray(col.subtable.columns) && col.subtable.columns.length);
          if (Array.isArray(rows) && action.binding) {
            for (const r of rows) {
              if (typeof r === 'object' && r !== null && !(action.binding in (r as object))) {
                (r as Record<string, unknown>)[action.binding] = isNested
                  ? [buildSubRow(col), buildSubRow(col)]
                  : sampleValue(col.format, '…');
              }
            }
          }
        }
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
      for (const { windowId, element } of action.items) layout = mapWindow(layout, windowId, (w) => withChildren(w, [...childrenOf(w), element]));
      return push(state, { layout, sampleData: seedData(state.sampleData, layout, action.items.map((i) => i.windowId), k) });
    }

    case 'update-element': {
      const win = state.layout.windows.find((w) => w.id === action.windowId);
      const el = win && childrenOf(win).find((e) => e.id === action.elementId);
      if (!win || !el) return state;
      const layout = mapWindow(state.layout, action.windowId, (w) =>
        withChildren(w, childrenOf(w).map((e) => (e.id === action.elementId ? { ...e, ...action.patch } : e)))
      );
      let sampleData = state.sampleData;
      const binding = action.patch.binding;
      if (typeof binding === 'string' && binding !== el.binding) {
        if (win.type === 'SUBFORM') {
          const rows = win.binding ? dataPath(win.binding, k) : '';
          const shared = childrenOf(win).some((e) => e.id !== el.id && e.binding === el.binding);
          if (el.binding && rows && !shared) sampleData = withData(sampleData, (d) => renameRowKey(d, rows, el.binding!, binding));
        } else if (el.binding && !bindingUsedElsewhere(layout, el.binding, {})) {
          sampleData = withData(sampleData, (d) => moveData(d, dataPath(el.binding!, k), dataPath(binding, k)));
        }
        sampleData = seedData(sampleData, layout, [win.id], k);
      }
      return push(state, { layout, sampleData });
    }

    case 'update-items': {
      // Any number of windows and elements in one undo step; elements can change their window.
      const winPatch = new Map((action.windows ?? []).map((p) => [p.id, p.patch]));
      const elements = action.elements ?? [];
      const moved: { to: string; index?: number; element: LayoutElement }[] = [];
      let windows = state.layout.windows.map((w) => {
        const own = new Map(elements.filter((e) => e.windowId === w.id).map((e) => [e.id, e]));
        let next = winPatch.has(w.id) ? { ...w, ...winPatch.get(w.id) } : w;
        if (own.size) {
          const stay: LayoutElement[] = [];
          for (const e of childrenOf(w)) {
            const p = own.get(e.id);
            if (!p) { stay.push(e); continue; }
            const element = { ...e, ...p.patch, id: p.newId ?? e.id };
            if (p.to && (p.to !== w.id || p.index !== undefined)) moved.push({ to: p.to, index: p.index, element });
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
      const layout: Layout = { ...state.layout, windows };
      const sampleData = moved.length ? seedData(state.sampleData, layout, moved.map((m) => m.to), k) : state.sampleData;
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
      const width = Math.min(Math.max(size.w, 10), win.width);
      const height = el.height === undefined ? undefined : Math.min(Math.max(size.h, 1), contentHeight(win));
      const x = Math.max(0, Math.min(el.x ?? 8, win.width - width));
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

/* ── Client-side binding checks (fast feedback before a server round trip) ── */

export interface ClientIssue {
  level: 'error' | 'warning';
  text: string;
  windowId?: string;
}

export function clientChecks(layout: Layout, sampleDataText: string): ClientIssue[] {
  const issues: ClientIssue[] = [];
  const k = keyed(layout);
  let data: unknown = null;
  try {
    data = sampleDataText.trim() ? JSON.parse(sampleDataText) : {};
  } catch (e) {
    issues.push({ level: 'error', text: `Sample data is not valid JSON: ${(e as Error).message}` });
    return issues;
  }

  const ids = new Set<string>();
  for (const w of layout.windows) {
    if (ids.has(w.id)) issues.push({ level: 'error', text: `Two sections have the ID "${w.id}"`, windowId: w.id });
    ids.add(w.id);

    if (w.type === 'TABLE') {
      if (!w.binding) {
        issues.push({ level: 'error', text: `Table ${w.id} has no list to repeat for`, windowId: w.id });
      } else {
        const v = getPath(data, dataPath(w.binding, k));
        if (v === undefined)
          issues.push({ level: 'warning', text: `"${w.binding}" not found in sample data`, windowId: w.id });
        else if (!Array.isArray(v))
          issues.push({ level: 'error', text: `"${w.binding}" must be an array for table ${w.id}`, windowId: w.id });
        else {
          // nested columns must hold an array of sub-rows on each row
          for (const c of w.columns ?? []) {
            if (!(c.subtable && Array.isArray(c.subtable.columns) && c.subtable.columns.length) || !c.binding) continue;
            const firstRow = v[0];
            if (firstRow && typeof firstRow === 'object') {
              const cell = (firstRow as Record<string, unknown>)[c.binding];
              if (cell !== undefined && !Array.isArray(cell))
                issues.push({ level: 'error', text: `Nested column "${c.binding}" in ${w.id} must be an array of rows in the data`, windowId: w.id });
            }
          }
        }
      }
      if (!w.columns?.length)
        issues.push({ level: 'error', text: `Table ${w.id} has no columns`, windowId: w.id });
    }

    if (w.type === 'SUBFORM') {
      if (!w.binding) {
        issues.push({ level: 'error', text: `Subform ${w.id} has no list to repeat for`, windowId: w.id });
      } else {
        const v = getPath(data, dataPath(w.binding, k));
        if (v === undefined)
          issues.push({ level: 'warning', text: `"${w.binding}" not found in sample data`, windowId: w.id });
        else if (!Array.isArray(v))
          issues.push({ level: 'error', text: `"${w.binding}" must be an array for subform ${w.id}`, windowId: w.id });
      }
      if (!childrenOf(w).length)
        issues.push({ level: 'error', text: `Subform ${w.id} has no elements`, windowId: w.id });
    }

    const inItem = w.type === 'SUBFORM'; // bindings are relative to one item, checked on the server
    for (const el of childrenOf(w)) {
      const noSize = el.type === 'PAGE_NUMBER' || el.type === 'CURRENT_DATE';
      if (!noSize && ((el.width !== undefined && el.width <= 0) || (el.height !== undefined && el.height <= 0))) {
        issues.push({
          level: 'warning',
          text: `${w.id}/${el.id} has no size and is invisible. Use “Fix” in Layers to restore it.`,
          windowId: w.id
        });
      }
      if (typeof el.x === 'number' && typeof el.y === 'number') {
        const ew = el.width ?? 0;
        const eh = el.height ?? 0;
        const outside = el.x < 0 || el.y < 0 || el.x > w.width || el.y + eh > w.height + 2 || el.x + ew > w.width + 2;
        if (outside) {
          issues.push({
            level: 'warning',
            text: `${w.id}/${el.id} lies outside its section and is not printed. Use “Fix” in Layers.`,
            windowId: w.id
          });
        }
      }

      if (!inItem && el.binding && getPath(data, dataPath(el.binding, k)) === undefined) {
        issues.push({
          level: 'warning',
          text: `"${el.binding}" (${w.id}/${el.id}) not found in sample data`,
          windowId: w.id
        });
      }
    }
  }
  return issues;
}