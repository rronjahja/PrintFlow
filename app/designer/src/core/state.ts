import {
  deletePath,
  ensureBindings,
  getPath,
  renamePath,
  renameRowKey,
  sampleValue,
  setPath
} from '../utils/data-utils';
import { DEFAULT_SOURCE, splitBinding } from './types';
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
}

export type EditorAction =
  | { type: 'load'; layout: Layout; sampleData: string }
  | { type: 'saved' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'set-sample'; sampleData: string } // typing in the editor: no history spam
  | { type: 'sync-data' } // add every missing binding to the JSON
  | { type: 'set-active-source'; source: string }
  | { type: 'add-source'; id: string; label?: string; kind?: 'odata' | 'api' | 'paste'; sample?: Record<string, unknown> }
  | { type: 'remove-source'; id: string }
  | { type: 'set-page'; page: Layout['page'] }
  | { type: 'set-theme'; theme: Layout['theme'] }
  | { type: 'set-fonts'; fonts: Layout['fonts'] }
  | { type: 'set-output'; metadata: Layout['metadata']; output: Layout['output'] }
  | { type: 'set-einvoice'; einvoice: Layout['einvoice'] }
  | { type: 'set-page-count'; count: number }
  | { type: 'set-i18n'; i18n: Record<string, Record<string, string>> }
  | { type: 'reorder-window'; id: string; direction: 1 | -1 } // render order = z-order
  | { type: 'add-window'; window: LayoutWindow }
  | { type: 'update-window'; id: string; patch: Partial<LayoutWindow> }
  | { type: 'remove-window'; id: string }
  | { type: 'duplicate-window'; id: string; newId: string }
  | { type: 'rename-column-binding'; windowId: string; index: number; binding: string }
  | { type: 'reorder-element'; windowId: string; elementId: string; direction: 1 | -1 }
  | { type: 'element-z'; windowId: string; elementId: string; to: 'front' | 'back' | 'forward' | 'backward' }
  | { type: 'group-elements'; items: { windowId: string; elementId: string }[]; groupId: string }
  | { type: 'ungroup-elements'; items: { windowId: string; elementId: string }[] }
  | { type: 'set-guides'; guides: { v?: number[]; h?: number[] } }
  | { type: 'add-element'; windowId: string; element: LayoutElement }
  | { type: 'update-element'; windowId: string; elementId: string; patch: Partial<LayoutElement> }
  | { type: 'update-elements'; windowId: string; patches: { id: string; patch: Partial<LayoutElement> }[] }
  | { type: 'update-items'; windows?: { id: string; patch: Partial<LayoutWindow> }[]; elements?: { windowId: string; id: string; patch: Partial<LayoutElement> }[] }
  | { type: 'remove-element'; windowId: string; elementId: string }
  | { type: 'duplicate-element'; windowId: string; elementId: string; newId: string }
  | { type: 'reveal-element'; windowId: string; elementId: string }
  | { type: 'rename-element'; windowId: string; oldId: string; newId: string };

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
    const isNested = !!(c.subtable && Array.isArray(c.subtable.columns) && c.subtable.columns.length);
    const cur = out[c.binding];
    if (isNested) {
      const subCols = c.subtable!.columns;
      const buildSub = (existing?: Record<string, unknown>) => {
        const s: Record<string, unknown> = { ...(existing ?? {}) };
        for (const sc of subCols) if (sc.binding && s[sc.binding] === undefined) s[sc.binding] = sampleValue(sc.format, '…');
        return s;
      };
      if (Array.isArray(cur) && cur.length) {
        out[c.binding] = (cur as Record<string, unknown>[]).map((r) => buildSub(r ?? {}));
      } else {
        // was scalar/absent → give it a proper array of sub-rows
        out[c.binding] = [buildSub(), buildSub()];
      }
    } else {
      // plain column: if it was accidentally an array/object, reset to a scalar
      if (cur === undefined || Array.isArray(cur) || (cur !== null && typeof cur === 'object')) {
        out[c.binding] = sampleValue(c.format, '…');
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
    if (w.type === 'TABLE' && w.binding === path && w.id !== except.windowId) return true;
    for (const el of w.elements ?? []) {
      if (el.binding === path && !(w.id === except.windowId && el.id === except.elementId)) return true;
    }
  }
  return false;
}

function push(state: EditorState, snap: Partial<Snapshot>): EditorState {
  return {
    layout: snap.layout ?? state.layout,
    sampleData: snap.sampleData ?? state.sampleData,
    past: [...state.past.slice(-HISTORY_LIMIT), { layout: state.layout, sampleData: state.sampleData }],
    future: [],
    dirty: true,
    activeSource: state.activeSource
  };
}

function mapWindow(layout: Layout, id: string, fn: (w: LayoutWindow) => LayoutWindow): Layout {
  return { ...layout, windows: layout.windows.map((w) => (w.id === id ? fn(w) : w)) };
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  const k = keyed(state.layout);
  switch (action.type) {
    case 'load':
      return { layout: action.layout, sampleData: action.sampleData, past: [], future: [], dirty: false, activeSource: DEFAULT_SOURCE };
    case 'saved':
      return { ...state, dirty: false };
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
      return { ...state, sampleData: action.sampleData, dirty: true };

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
    case 'set-page':
      return push(state, { layout: { ...state.layout, page: action.page } });
    case 'set-output': {
      const metadata = action.metadata && Object.values(action.metadata).some((v) => v) ? action.metadata : undefined;
      const output = action.output && action.output.pdfA ? action.output : undefined;
      return push(state, { layout: { ...state.layout, metadata, output } });
    }
    case 'set-einvoice':
      return push(state, { layout: { ...state.layout, einvoice: action.einvoice && (action.einvoice.enabled || (action.einvoice.map && Object.keys(action.einvoice.map).length)) ? action.einvoice : undefined } });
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
    case 'reorder-window': {
      const i = state.layout.windows.findIndex((w) => w.id === action.id);
      const j = i + action.direction;
      if (i < 0 || j < 0 || j >= state.layout.windows.length) return state;
      const windows = [...state.layout.windows];
      [windows[i], windows[j]] = [windows[j], windows[i]];
      return push(state, { layout: { ...state.layout, windows } });
    }

    case 'add-window': {
      const layout = { ...state.layout, windows: [...state.layout.windows, action.window] };
      let sampleData = state.sampleData;
      if (action.window.type === 'TABLE' && action.window.binding) {
        const dp = dataPath(action.window.binding, k);
        sampleData = withData(sampleData, (d) => {
          if (getPath(d, dp) === undefined) {
            const row = sampleRow(action.window.columns);
            setPath(d, dp, [row, sampleRow(action.window.columns)]);
          }
        });
      }
      if (action.window.type === 'SUBFORM' && action.window.binding) {
        const dp = dataPath(action.window.binding, k);
        sampleData = withData(sampleData, (d) => {
          if (getPath(d, dp) === undefined) {
            const item = sampleTemplateItem(action.window.template);
            setPath(d, dp, [item, { ...item }]);
          }
        });
      }
      return push(state, { layout, sampleData });
    }

    case 'update-window': {
      const win = state.layout.windows.find((w) => w.id === action.id);
      let sampleData = state.sampleData;
      if (win) {
        const nextWin = { ...win, ...action.patch } as LayoutWindow;

        // TABLE: (re)seed rows when the binding, columns, or nesting change
        if (nextWin.type === 'TABLE' && nextWin.binding) {
          const newDp = dataPath(nextWin.binding, k);
          const bindingChanged = typeof action.patch.binding === 'string' && action.patch.binding !== win.binding;
          const columnsChanged = action.patch.columns !== undefined;
          sampleData = withData(sampleData, (d) => {
            if (bindingChanged && win.binding && !bindingUsedElsewhere(state.layout, win.binding, { windowId: win.id })) {
              renamePath(d, dataPath(win.binding, k), newDp);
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
              renamePath(d, dataPath(win.binding, k), newDp);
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

    case 'remove-window': {
      const win = state.layout.windows.find((w) => w.id === action.id);
      const layout = { ...state.layout, windows: state.layout.windows.filter((w) => w.id !== action.id) };
      let sampleData = state.sampleData;
      if (win) {
        sampleData = withData(sampleData, (d) => {
          if (win.type === 'TABLE' && win.binding && !bindingUsedElsewhere(layout, win.binding, {})) deletePath(d, dataPath(win.binding, k));
          for (const el of win.elements ?? []) {
            if (el.binding && !bindingUsedElsewhere(layout, el.binding, {})) deletePath(d, dataPath(el.binding, k));
          }
        });
      }
      return push(state, { layout, sampleData });
    }

    case 'duplicate-window': {
      const win = state.layout.windows.find((w) => w.id === action.id);
      if (!win) return state;
      const copy: LayoutWindow = JSON.parse(JSON.stringify(win));
      copy.id = action.newId;
      copy.name = (win.name || win.id) + ' copy';
      copy.x = Math.min(win.x + 15, 9999);
      copy.y = Math.min(win.y + 15, 9999);
      return push(state, { layout: { ...state.layout, windows: [...state.layout.windows, copy] } });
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

    case 'reorder-element': {
      const windows = state.layout.windows.map((w) => {
        if (w.id !== action.windowId || !w.elements) return w;
        const i = w.elements.findIndex((e) => e.id === action.elementId);
        const j = i + action.direction;
        if (i < 0 || j < 0 || j >= w.elements.length) return w;
        const els = w.elements.slice();
        [els[i], els[j]] = [els[j], els[i]];
        return { ...w, elements: els };
      });
      return push(state, { layout: { ...state.layout, windows } });
    }
    case 'element-z': {
      const windows = state.layout.windows.map((w) => {
        if (w.id !== action.windowId || !w.elements) return w;
        const i = w.elements.findIndex((e) => e.id === action.elementId);
        if (i < 0) return w;
        const els = w.elements.slice();
        const [el] = els.splice(i, 1);
        if (action.to === 'front') els.push(el);
        else if (action.to === 'back') els.unshift(el);
        else if (action.to === 'forward') els.splice(Math.min(els.length, i + 1), 0, el);
        else els.splice(Math.max(0, i - 1), 0, el);
        return { ...w, elements: els };
      });
      return push(state, { layout: { ...state.layout, windows } });
    }
    case 'group-elements': {
      const set = new Set(action.items.map((it) => `${it.windowId}:${it.elementId}`));
      const windows = state.layout.windows.map((w) => ({
        ...w,
        elements: (w.elements ?? []).map((e) => (set.has(`${w.id}:${e.id}`) ? { ...e, groupId: action.groupId } : e))
      }));
      return push(state, { layout: { ...state.layout, windows } });
    }
    case 'ungroup-elements': {
      const set = new Set(action.items.map((it) => `${it.windowId}:${it.elementId}`));
      const windows = state.layout.windows.map((w) => ({
        ...w,
        elements: (w.elements ?? []).map((e) => {
          if (!set.has(`${w.id}:${e.id}`)) return e;
          const { groupId, ...rest } = e;
          return rest;
        })
      }));
      return push(state, { layout: { ...state.layout, windows } });
    }
    case 'set-guides': {
      const guides = (action.guides.v?.length || action.guides.h?.length) ? action.guides : undefined;
      return push(state, { layout: { ...state.layout, page: { ...state.layout.page, guides } } });
    }
    case 'add-element': {
      const layout = mapWindow(state.layout, action.windowId, (w) => ({
        ...w,
        elements: [...(w.elements ?? []), action.element]
      }));
      const sampleData = action.element.binding
        ? withData(state.sampleData, (d) => setPath(d, dataPath(action.element.binding!, k), sampleValue(action.element.format)))
        : state.sampleData;
      return push(state, { layout, sampleData });
    }

    case 'update-element': {
      const win = state.layout.windows.find((w) => w.id === action.windowId);
      const el = win?.elements?.find((e) => e.id === action.elementId);
      let sampleData = state.sampleData;
      if (el && typeof action.patch.binding === 'string' && action.patch.binding !== el.binding) {
        const newDp = dataPath(action.patch.binding, k);
        sampleData = withData(sampleData, (d) => {
          if (el.binding && !bindingUsedElsewhere(state.layout, el.binding, { windowId: action.windowId, elementId: el.id })) {
            renamePath(d, dataPath(el.binding, k), newDp);
          }
          if (action.patch.binding && getPath(d, newDp) === undefined) {
            setPath(d, newDp, sampleValue(action.patch.format ?? el.format));
          }
        });
      }
      const layout = mapWindow(state.layout, action.windowId, (w) => ({
        ...w,
        elements: (w.elements ?? []).map((e) => (e.id === action.elementId ? { ...e, ...action.patch } : e))
      }));
      return push(state, { layout, sampleData });
    }

    case 'update-elements': {
      // Batch geometry update (align/distribute) — one undo step for the whole group.
      const byId = new Map(action.patches.map((p) => [p.id, p.patch]));
      const layout = mapWindow(state.layout, action.windowId, (w) => ({
        ...w,
        elements: (w.elements ?? []).map((e) => (byId.has(e.id) ? { ...e, ...byId.get(e.id) } : e))
      }));
      return push(state, { layout });
    }

    case 'update-items': {
      // Batch move of windows and/or elements across windows — one undo step (align/distribute/group-drag).
      const winPatch = new Map((action.windows ?? []).map((p) => [p.id, p.patch]));
      const elByWin = new Map<string, Map<string, Partial<LayoutElement>>>();
      for (const e of action.elements ?? []) {
        if (!elByWin.has(e.windowId)) elByWin.set(e.windowId, new Map());
        elByWin.get(e.windowId)!.set(e.id, e.patch);
      }
      const layout: Layout = {
        ...state.layout,
        windows: state.layout.windows.map((w) => {
          const wp = winPatch.get(w.id);
          const ep = elByWin.get(w.id);
          if (!wp && !ep) return w;
          return {
            ...w,
            ...(wp ?? {}),
            ...(ep ? { elements: (w.elements ?? []).map((e) => (ep.has(e.id) ? { ...e, ...ep.get(e.id) } : e)) } : {})
          };
        })
      };
      return push(state, { layout });
    }

    case 'rename-element': {
      const win = state.layout.windows.find((w) => w.id === action.windowId);
      if (!win) return state;
      const taken = new Set((win.elements ?? []).map((e) => e.id));
      // guard: non-empty, not unchanged, not already used by a sibling in this window
      if (!action.newId || action.newId === action.oldId || taken.has(action.newId)) return state;
      return push(state, {
        layout: mapWindow(state.layout, action.windowId, (w) => ({
          ...w,
          elements: (w.elements ?? []).map((e) => (e.id === action.oldId ? { ...e, id: action.newId } : e))
        }))
      });
    }

    case 'reveal-element': {
      const win = state.layout.windows.find((w) => w.id === action.windowId);
      const el = win?.elements?.find((e) => e.id === action.elementId);
      if (!win || !el) return state;
      const MIN = 24;
      const w = Math.max(el.width ?? 0, el.type === 'LINE' ? Math.min(120, win.width) : MIN);
      const h = Math.max(el.height ?? 0, el.type === 'LINE' ? 1 : MIN);
      const x = Math.max(0, Math.min(typeof el.x === 'number' ? el.x : 8, win.width - w));
      const y = Math.max(0, Math.min(typeof el.y === 'number' ? el.y : 8, win.height - h));
      return push(state, {
        layout: mapWindow(state.layout, win.id, (ww) => ({
          ...ww,
          elements: (ww.elements ?? []).map((e) =>
            e.id === action.elementId ? { ...e, x, y, width: w, height: h } : e
          )
        }))
      });
    }
    case 'remove-element': {
      const win = state.layout.windows.find((w) => w.id === action.windowId);
      const el = win?.elements?.find((e) => e.id === action.elementId);
      const layout = mapWindow(state.layout, action.windowId, (w) => ({
        ...w,
        elements: (w.elements ?? []).filter((e) => e.id !== action.elementId)
      }));
      const sampleData =
        el?.binding && !bindingUsedElsewhere(layout, el.binding, {})
          ? withData(state.sampleData, (d) => deletePath(d, dataPath(el.binding!, k)))
          : state.sampleData;
      return push(state, { layout, sampleData });
    }

    case 'duplicate-element': {
      const win = state.layout.windows.find((w) => w.id === action.windowId);
      const el = win?.elements?.find((e) => e.id === action.elementId);
      if (!win || !el) return state;
      const copy: LayoutElement = { ...JSON.parse(JSON.stringify(el)), id: action.newId };
      if (typeof copy.y === 'number') copy.y += 12;
      return push(state, {
        layout: mapWindow(state.layout, win.id, (w) => ({ ...w, elements: [...(w.elements ?? []), copy] }))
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
    if (ids.has(w.id)) issues.push({ level: 'error', text: `Duplicate window id "${w.id}"`, windowId: w.id });
    ids.add(w.id);

    if (w.type === 'TABLE') {
      if (!w.binding) {
        issues.push({ level: 'error', text: `Table window ${w.id} has no binding`, windowId: w.id });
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
        issues.push({ level: 'error', text: `Table window ${w.id} has no columns`, windowId: w.id });
    }

    if (w.type === 'SUBFORM') {
      if (!w.binding) {
        issues.push({ level: 'error', text: `Subform window ${w.id} has no binding`, windowId: w.id });
      } else {
        const v = getPath(data, dataPath(w.binding, k));
        if (v === undefined)
          issues.push({ level: 'warning', text: `"${w.binding}" not found in sample data`, windowId: w.id });
        else if (!Array.isArray(v))
          issues.push({ level: 'error', text: `"${w.binding}" must be an array for subform ${w.id}`, windowId: w.id });
      }
      if (!w.template?.length)
        issues.push({ level: 'error', text: `Subform window ${w.id} has no item template`, windowId: w.id });
    }

    for (const el of w.elements ?? []) {
      const noSize = el.type === 'PAGE_NUMBER' || el.type === 'CURRENT_DATE';
      if (!noSize && ((el.width !== undefined && el.width <= 0) || (el.height !== undefined && el.height <= 0))) {
        issues.push({
          level: 'warning',
          text: `${w.id}/${el.id} has zero size — invisible on the canvas. Use “Fix” in Layers to restore it.`,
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
            text: `${w.id}/${el.id} sits outside its window — hidden until you enlarge it. Use “Fix” in Layers.`,
            windowId: w.id
          });
        }
      }

      if (el.binding && getPath(data, dataPath(el.binding, k)) === undefined) {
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