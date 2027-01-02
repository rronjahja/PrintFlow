import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch } from 'react';
import { t } from '../core/i18n';
import { notify } from '../core/notify';
import { mergeMissing, type EditorAction, type ElementPatch, type ItemRef, type ZMove } from '../core/state';
import type { Layout, LayoutElement, LayoutWindow, Selection } from '../core/types';
import { childrenOf, contentHeight, contentWidth, elementSize, isList, isTextual, nextElementId, nextWindowId, pageDims, pageMargin, roomBetweenMargins, withChildren } from '../core/types';
import { recolor } from '../core/theme';
import { nudgeStep, round2 } from '../core/units';
import { DOC, elementFields, mainSource, rescope } from '../core/values';
import { artSize, ready, rowsOf, type Ready, type SheetData } from '../core/sheet';
import { alignBoxes, bboxOf, intersects, matchSize, spaceBoxes, type AlignOp, type AlignTo, type Change, type Frame, type IBox, type MatchDim, type SpacingOp } from '../utils/align';
import { getPath, setPath } from '../utils/data-utils';
import { parseData } from '../utils/fields';
import { designed, pageTop } from '../utils/flow';
import { boundsOf, fits, onPage, type Box } from '../utils/geometry';
import { fitWidth } from '../utils/page-fit';
import { isBackdrop, reach, sectionAround } from '../utils/placing';
import { landing } from '../utils/room';
import { keyOfItem } from './useDesignerDnd';

interface Clip { windows: LayoutWindow[]; elements: { windowId: string; x: number; y: number; el: LayoutElement; /** from the entries of a list */ list?: boolean }[]; /** the sample values of it, for other templates */ data?: Record<string, unknown>; /** and the colors of the theme */ colors?: Record<string, string> }
function valuesOf(c: Clip, sampleData: string): Record<string, unknown> {
  const from = mainSource(parseData(sampleData) as Record<string, unknown>), out: Record<string, unknown> = {};
  const put = (path?: string) => { if (!path || /^=|:/.test(path)) return; const v = getPath(from, path); if (v !== undefined) setPath(out, path, v); };
  // in a list only the fields of the document are not in the list itself
  const element = (e: LayoutElement, list?: boolean) => { for (const { path } of elementFields(e)) if (!list) put(path); else if (path.startsWith(DOC)) put(path.slice(DOC.length)); };
  for (const w of c.windows) {
    const list = w.type === 'TABLE' || w.type === 'SUBFORM';
    if (list) put(w.binding);
    if (w.type === 'TABLE') for (const x of w.columns ?? []) { if (x.binding?.startsWith(DOC)) put(x.binding.slice(DOC.length)); } else childrenOf(w).forEach((e) => element(e, list));
  }
  for (const e of c.elements) element(e.el, e.list);
  return out;
}
const CLIP = 'printflow:';
const STYLE: (keyof LayoutElement)[] = ['fontFamily', 'fontSize', 'bold', 'italic', 'underline', 'strike', 'color', 'alignment', 'lineHeight', 'letterSpacing', 'fill', 'borderWidth', 'borderColor', 'borderStyle', 'cornerRadius', 'padding', 'opacity', 'accentColor', 'labelColor', 'thickness', 'lineStyle'];

/** What is selected, and everything that is done to it: copying, moving, aligning, grouping. */
export function useEditing({ layout, sampleData, sheet, dispatch, readOnly, currentPage }: { layout: Layout; sampleData: string; sheet: SheetData; dispatch: Dispatch<EditorAction>; readOnly: boolean; currentPage: number }) {
  /** the last item is the one the panel describes */
  const [selected, setSelected] = useState<ItemRef[]>([]), [alignTo, setAlignTo] = useState<AlignTo>('selection'), [styleClip, setStyleClip] = useState<Partial<LayoutElement> | null>(null);
  const selection = useMemo<Selection>(() => { const l = selected[selected.length - 1]; return !l ? null : l.elementId ? { kind: 'element', windowId: l.windowId, elementId: l.elementId } : { kind: 'window', windowId: l.windowId }; }, [selected]);
  const select = useCallback((s: Selection) => setSelected(s ? [s.kind === 'element' ? { windowId: s.windowId, elementId: s.elementId } : { windowId: s.windowId }] : []), []);
  const keys = useMemo(() => new Set(selected.map(keyOfItem)), [selected]), many = selected.length > 1;
  const now = useRef(layout), data = useRef(sampleData);
  now.current = layout; data.current = sampleData;
  /** It found no room and stands on the next page. */
  const over = (w: LayoutWindow) => w.y >= pageDims(now.current).height;
  const windowOf = useCallback((i: ItemRef) => now.current.windows.find((w) => w.id === i.windowId), []);
  const elementOf = useCallback((i: ItemRef) => { const w = windowOf(i); return w && childrenOf(w).find((e) => e.id === i.elementId); }, [windowOf]);
  // undo, a deleted section or another page can remove what is selected
  useEffect(() => {
    setSelected((old) => { const still = old.filter((i) => { const w = layout.windows.find((x) => x.id === i.windowId); return !!w && onPage(w, currentPage) && (!i.elementId || childrenOf(w).some((e) => e.id === i.elementId)); }); return still.length === old.length ? old : still; });
  }, [layout, currentPage]);

  /** An element stands for its whole group. */
  const withGroup = useCallback((i: ItemRef): ItemRef[] => {
    const id = i.elementId && elementOf(i)?.groupId;
    if (!id) return [i];
    const mates = now.current.windows.flatMap((w) => childrenOf(w).filter((e) => e.groupId === id).map((e) => ({ windowId: w.id, elementId: e.id })));
    return [...mates.filter((m) => m.elementId !== i.elementId || m.windowId !== i.windowId), i];
  }, [elementOf]);

  /** Selection frame: elements if it stays inside of sections or touches automatic ones, otherwise whole sections. */
  const selectArea = useCallback((r: Box, add: boolean, inside?: string) => {
    const windows = now.current.windows.filter((w) => onPage(w, currentPage));
    const inIt = (w: LayoutWindow): ItemRef[] => childrenOf(w).filter((e) => { if (typeof e.x !== 'number' || typeof e.y !== 'number' || w.type === 'TABLE') return false; const s = elementSize(e); return intersects(r, { x: w.x + e.x, y: w.y + e.y, w: s.w, h: Math.max(1, s.h) }); }).map((e) => ({ windowId: w.id, elementId: e.id }));
    const home = inside ? windows.find((w) => w.id === inside) : undefined, open = windows.filter((w) => w.auto || isBackdrop(now.current, w) || w.locked);
    const around = [...windows].reverse().filter((w) => !open.includes(w) && r.x >= w.x && r.y >= w.y && r.x + r.w <= w.x + w.width && r.y + r.h <= w.y + w.height);
    let hits = home ? inIt(home) : around.map(inIt).find((x) => x.length) ?? [];
    if (!hits.length && !around.length) {
      hits = [...open.flatMap(inIt), ...windows.filter((w) => !open.includes(w) && intersects(r, { x: w.x, y: w.y, w: w.width, h: w.height })).map((w) => ({ windowId: w.id }))];
    }
    const ids = new Set(hits.map(keyOfItem));
    setSelected((old) => (add ? [...old.filter((i) => !ids.has(keyOfItem(i))), ...hits] : hits));
  }, [currentPage]);
  const selectAll = useCallback(() => {
    const w = selection && windowOf(selection), list = w && !w.auto && w.type !== 'TABLE' ? childrenOf(w) : [];
    if (w && list.length) return setSelected(list.map((e) => ({ windowId: w.id, elementId: e.id })));
    setSelected(now.current.windows.filter((x) => onPage(x, currentPage) && !x.locked).flatMap((x): ItemRef[] => (x.auto ? childrenOf(x).map((e) => ({ windowId: x.id, elementId: e.id })) : [{ windowId: x.id }])));
  }, [selection, windowOf, currentPage]);

  const remove = useCallback(() => { if (readOnly || !selected.length) return; dispatch({ type: 'remove-items', items: selected }); setSelected([]); }, [selected, dispatch, readOnly]);
  const arrange = useCallback((to: ZMove) => {
    if (!selected.length) return;
    // the only element of an automatic section: the section is what has to move
    const items = selected.map((i) => { const w = windowOf(i); return w?.auto && childrenOf(w).length === 1 ? { windowId: i.windowId } : i; });
    dispatch({ type: 'arrange', items, to, page: currentPage });
  }, [selected, currentPage, dispatch, windowOf]);

  /* ── copying ── */
  const pick = useCallback((): Clip => ({
    // as high as in the design, at the place where it is seen
    windows: selected.filter((i) => !i.elementId).flatMap((i) => { const w = windowOf(i), d = w && designed(now.current).windows.find((x) => x.id === w.id); return d ? [{ ...d, y: over(w!) ? d.y : w!.y }] : []; }),
    elements: selected.filter((i) => i.elementId).flatMap((i) => { const w = windowOf(i), el = elementOf(i); return w && el ? [{ windowId: i.windowId, x: w.x + (el.x ?? 0), y: w.y + (el.y ?? 0), el, ...(w.type === 'SUBFORM' ? { list: true } : {}) }] : []; })
  }), [selected, windowOf, elementOf]);
  /** Puts copies on the page and selects them. */
  const insert = useCallback((clip: Clip, shift: number, into?: string) => {
    const chosen: ItemRef[] = [], dims = pageDims(now.current), stamp = Date.now().toString(36);
    if (clip.data) {
      const mine = JSON.parse(JSON.stringify(parseData(data.current) ?? {})) as Record<string, unknown>, before = JSON.stringify(mine);
      mergeMissing(mainSource(mine), clip.data);
      if (JSON.stringify(mine) !== before) dispatch({ type: 'set-sample', sampleData: JSON.stringify(mine, null, 2), gesture: `paste:${stamp}` });
    }
    let next = now.current;
    for (const src of clip.windows) {
      const w: LayoutWindow = { ...fitWidth(JSON.parse(JSON.stringify(src)), dims, roomBetweenMargins(now.current)), id: nextWindowId(next) };
      w.x = round2(Math.max(0, Math.min(src.x + shift, dims.width - w.width))); w.y = round2(Math.max(0, Math.min(src.y + shift, dims.height - w.height)));
      if (!w.repeatOnEveryPage) w.page = currentPage > 1 ? currentPage : undefined;
      for (const e of childrenOf(w)) if (e.groupId) e.groupId = `${e.groupId}-${w.id}`; // a group of its own
      next = { ...next, windows: [...next.windows, w] };
      dispatch({ type: 'add-window', window: w, gesture: `paste:${stamp}` });
      chosen.push({ windowId: w.id });
    }
    const target = into && next.windows.find((w) => w.id === into && w.type !== 'TABLE' && !w.auto), taken = new Map<string, string[]>(), items: { windowId: string; element: LayoutElement }[] = [], loose: Clip['elements'] = [];
    const mine = mainSource((parseData(data.current) ?? {}) as Record<string, unknown>), inDocument = (p: string) => getPath(mine, p) !== undefined || getPath(clip.data, p) !== undefined;
    const own = (c: Clip['elements'][number], list: boolean): LayoutElement => JSON.parse(JSON.stringify(!!c.list === list ? c.el : rescope(c.el, list, inDocument)));
    for (const c of clip.elements) {
      const home = target || next.windows.find((w) => w.id === c.windowId && w.type !== 'TABLE' && onPage(w, currentPage));
      if (!home || (home.auto && typeof c.el.x === 'number')) { loose.push(c); continue; }
      const used = taken.get(home.id) ?? [], id = nextElementId(home, c.el.type, used), s = elementSize(c.el);
      taken.set(home.id, [...used, id]);
      items.push({ windowId: home.id, element: { ...own(c, home.type === 'SUBFORM'), id, ...(typeof c.el.x === 'number' ? { x: round2(Math.max(0, Math.min(c.el.x + shift, contentWidth(home) - s.w))), y: round2(Math.max(0, Math.min((c.el.y ?? 0) + shift, contentHeight(home) - s.h))) } : {}), ...(c.el.groupId ? { groupId: `${c.el.groupId}-${stamp}` } : {}) } });
      chosen.push({ windowId: home.id, elementId: id });
    }
    if (items.length) dispatch({ type: 'add-elements', items, gesture: `paste:${stamp}` });
    if (loose.length) {
      // onto the empty page: one automatic section for all of them
      const box = { x: Math.min(...loose.map((c) => c.x)), y: Math.min(...loose.map((c) => c.y)), w: 0, h: 0 };
      box.w = Math.max(...loose.map((c) => c.x + elementSize(c.el).w)) - box.x; box.h = Math.max(...loose.map((c) => c.y + elementSize(c.el).h)) - box.y;
      const at = { ...box, x: round2(Math.max(0, Math.min(box.x + shift, dims.width - box.w))), y: round2(Math.max(0, Math.min(box.y + shift, dims.height - box.h))) }, w = sectionAround(next, currentPage, at);
      const ids: string[] = [], elements = loose.map((c) => { const id = nextElementId({ ...w, elements: [] }, c.el.type, ids); ids.push(id); return { ...own(c, false), id, x: round2(c.x - box.x + at.x - w.x), y: round2(c.y - box.y + at.y - w.y), ...(c.el.groupId ? { groupId: `${c.el.groupId}-${stamp}` } : {}) } as LayoutElement; });
      dispatch({ type: 'update-items', add: [{ ...w, elements }], gesture: `paste:${stamp}` });
      chosen.push(...ids.map((id) => ({ windowId: w.id, elementId: id })));
    }
    if (chosen.length) setSelected(chosen);
  }, [currentPage, dispatch]);
  const duplicate = useCallback(() => { if (!readOnly && selected.length) insert(pick(), 12); }, [pick, insert, readOnly, selected]);
  const clip = useRef<string | null>(null);
  /** The text that goes onto the clipboard; works between templates, too. */
  const copy = useCallback((): string | null => { if (!selected.length) return null; const c = pick(); clip.current = CLIP + JSON.stringify({ ...c, data: valuesOf(c, data.current), colors: now.current.theme?.colors }); return clip.current; }, [selected, pick]);
  /** Returns false when the text is not something that was copied here. */
  const paste = useCallback((text: string | null): boolean => {
    const from = text ?? clip.current;
    if (!from?.startsWith(CLIP)) return false;
    try {
      const { colors, ...clipped } = JSON.parse(from.slice(CLIP.length)) as Clip, own = now.current.theme?.colors ?? {}, c = recolor(clipped, (name) => (own[name] === undefined ? colors?.[name] : undefined)), home = selected.length === 1 ? windowOf(selected[0]) : undefined;
      if (c.elements.length && home?.type === 'TABLE' && !selected[0].elementId) { notify('info', t('A table takes columns, not elements'), t('Select another section or nothing, then paste again.')); return true; }
      // at the same place as the original; beside it when something lies there already
      const taken = (x: number, y: number) => now.current.windows.some((w) => onPage(w, currentPage) && [{ x: w.auto ? -1e4 : 0, y: 0 }, ...childrenOf(w)].some((e) => Math.abs(w.x + (e.x ?? -1e4) - x) < 1 && Math.abs(w.y + (e.y ?? 0) - y) < 1));
      let n = 0;
      while (n < 40 && [...c.windows, ...c.elements].some((s) => taken(s.x + 12 * n, s.y + 12 * n))) n += 1;
      insert(c, 12 * n, home && !selected[0].elementId ? home.id : undefined);
    } catch { return false; }
    return true;
  }, [selected, insert, windowOf, currentPage]);

  /* ── moving and sizing ── */
  const nudge = useCallback((dx: number, dy: number, size: boolean, gesture: string) => {
    const dims = pageDims(now.current), step = nudgeStep(), windows: { id: string; patch: Partial<LayoutWindow> }[] = [], elements: ElementPatch[] = [];
    dx *= step; dy *= step;
    for (const i of selected) {
      const w = windowOf(i);
      if (!w) continue;
      if (!i.elementId) {
        if (!w.locked) windows.push({ id: w.id, patch: size ? { ...(dx ? { width: round2(Math.max(10, Math.min(dims.width - w.x, w.width + dx))) } : {}), ...(dy ? { height: round2(Math.max(10, over(w) ? w.height + dy : Math.min(dims.height - w.y, w.height + dy))) } : {}) } : { ...(dx ? { x: round2(Math.max(0, Math.min(dims.width - w.width, w.x + dx))) } : {}), ...(dy && !over(w) ? { y: round2(Math.max(0, Math.min(dims.height - w.height, w.y + dy))) } : {}) } });
        continue;
      }
      const el = elementOf(i);
      if (!el || typeof el.x !== 'number' || typeof el.y !== 'number' || keys.has(`w:${w.id}`)) continue;
      const s = elementSize(el), top = pageTop(w, dims.height), a = w.auto ? { x0: -w.x, y0: top - w.y, x1: dims.width - w.x, y1: top + dims.height - w.y } : { x0: 0, y0: 0, x1: contentWidth(w), y1: contentHeight(w) };
      elements.push({ windowId: w.id, id: el.id, patch: size
        ? { ...(dx ? { width: round2(Math.max(2, Math.min(a.x1 - el.x, s.w + dx))) } : {}), ...(dy && !isTextual(el.type) ? { height: round2(Math.max(0.5, Math.min(a.y1 - el.y, s.h + dy))) } : {}) }
        : { x: round2(Math.max(a.x0, Math.min(a.x1 - s.w, el.x + dx))), y: round2(Math.max(a.y0, Math.min(a.y1 - s.h, el.y + dy))) } });
    }
    if (windows.length || elements.length) dispatch({ type: 'update-items', windows, elements, gesture });
  }, [selected, keys, windowOf, elementOf, dispatch]);

  /* ── several things in line ── */
  interface Part extends IBox { home: LayoutWindow; el?: LayoutElement; /** where it may be */ room: Frame }
  /** What is selected, as it is seen. An element of a selected section goes with the section. */
  const parts = (): Part[] => {
    const dims = pageDims(now.current), seen = new Map<string, Ready[]>();
    return selected.flatMap((i): Part[] => {
      const home = windowOf(i), el = i.elementId ? elementOf(i) : undefined, key = keyOfItem(i);
      if (!home || home.locked) return [];
      const top = pageTop(home, dims.height), page = { left: 0, top, right: dims.width, bottom: top + dims.height };
      if (!i.elementId) return [{ key, home, x: home.x, y: home.y, w: home.width, h: home.height, room: page }];
      if (!el || typeof el.x !== 'number' || typeof el.y !== 'number' || keys.has(`w:${home.id}`)) return [];
      if (!seen.has(home.id)) seen.set(home.id, ready(home, home.type === 'SUBFORM' ? rowsOf(home, sheet)[0] : sheet.data, sheet));
      const r = seen.get(home.id)!.find((x) => x.el.id === el.id), s = r ? artSize(r) : elementSize(el);
      return [{ key, home, el, x: home.x + el.x, y: home.y + el.y + (r?.dy ?? 0), w: s.w, h: s.h, room: home.auto ? page : { left: home.x, top: home.y, right: home.x + contentWidth(home), bottom: home.y + contentHeight(home) } }];
    });
  };
  const last = selected.length ? keyOfItem(selected[selected.length - 1]) : undefined, like = alignTo === 'key' ? last : undefined;
  /** Moves them to new places in one step. A group counts as one thing, unless it is all that is selected. Nothing leaves the page, no element its section; an automatic one is exchanged for another. */
  const move = (change: (units: IBox[]) => Change[]) => {
    const by = new Map<string, Part[]>(), windows: { id: string; patch: Partial<LayoutWindow> }[] = [], moved = new Map<LayoutWindow, (Part & { el: LayoutElement; dx: number; dy: number })[]>();
    for (const p of parts()) { const k = p.el?.groupId ?? p.key; by.set(k, [...(by.get(k) ?? []), p]); }
    const units = (by.size > 1 ? [...by.values()] : [...by.values()].flat().map((p) => [p])).map((list) => { const f = bboxOf(list); return { list, key: list.find((p) => p.key === last)?.key ?? list[0].key, x: f.left, y: f.top, w: f.right - f.left, h: f.bottom - f.top }; });
    if (units.length < 2) return;
    let short = false;
    /** not further out than it may be, and not back when it is outside already */
    const limited = (d: number, low: number[], high: number[]) => (d < 0 ? Math.max(d, Math.min(0, Math.max(...low))) : Math.min(d, Math.max(0, Math.min(...high))));
    for (const c of change(units)) {
      const u = units.find((x) => x.key === c.key)!, l = u.list;
      const dx = limited((c.x ?? u.x) - u.x, l.map((p) => p.room.left - p.x), l.map((p) => p.room.right - p.x - p.w));
      const dy = l.some((p) => !p.el && over(p.home)) ? 0 : limited((c.y ?? u.y) - u.y, l.map((p) => p.room.top - p.y), l.map((p) => p.room.bottom - p.y - p.h));
      short ||= l.some((p) => p.el && !p.home.auto) && (Math.abs((c.x ?? u.x) - u.x - dx) > 1 || Math.abs((c.y ?? u.y) - u.y - dy) > 1);
      if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) continue;
      for (const p of l) {
        if (p.el) moved.set(p.home, [...(moved.get(p.home) ?? []), { ...p, el: p.el, dx, dy }]);
        else windows.push({ id: p.home.id, patch: { ...(dx ? { x: round2(p.home.x + dx) } : {}), ...(dy ? { y: round2(p.home.y + dy) } : {}) } });
      }
    }
    const add: LayoutWindow[] = [], chosen = new Map<string, string>();
    const elements = [...moved].flatMap(([home, list]): ElementPatch[] => {
      const all = boundsOf(list.map((m) => ({ x: m.x + m.dx, y: m.y + m.dy, w: m.w, h: m.h })));
      // too far from the others in an automatic section: they get one of their own there
      const own = !home.auto || home.repeatOnEveryPage || over(home) || fits(all, reach(now.current, currentPage, home)) ? undefined : sectionAround({ ...now.current, windows: [...now.current.windows, ...add] }, currentPage, all, childrenOf(home).length === list.length ? home.id : undefined);
      if (own) { add.push(own); for (const m of list) chosen.set(m.key, own.id); }
      const w = own ?? home, to = new Map(list.map((m) => [m.el.id, { x: round2(home.x + m.el.x! + m.dx - w.x), y: round2(home.y + m.el.y! + m.dy - w.y) }]));
      const there = withChildren(w, own ? list.map((m) => ({ ...m.el, ...to.get(m.el.id) })) : childrenOf(home).map((e) => ({ ...e, ...to.get(e.id) })));
      const at = isList(w) ? undefined : landing(there, new Map(list.map((m) => [m.el.id, m.y + m.dy - w.y])), sheet);
      return list.map((m) => ({ windowId: home.id, id: m.el.id, ...(own ? { to: own.id } : {}), patch: { x: to.get(m.el.id)!.x, y: at?.get(m.el.id) ?? to.get(m.el.id)!.y } }));
    });
    if (windows.length || elements.length) dispatch({ type: 'update-items', add, windows, elements });
    if (chosen.size) setSelected(selected.map((i) => (chosen.has(keyOfItem(i)) ? { ...i, windowId: chosen.get(keyOfItem(i))! } : i)));
    if (short) notify('info', t('Not all of them could move that far'), t('An element stays in its section. Make the section larger, or drag the element out of it.'));
  };
  const groupable = selected.filter((i): i is Required<ItemRef> => !!i.elementId), grouped = groupable.some((i) => !!elementOf(i)?.groupId);
  const actions = {
    align: (op: AlignOp) => move((units) => {
      const d = pageDims(now.current), m = pageMargin(now.current), home = windowOf(selected[selected.length - 1]), top = home ? pageTop(home, d.height) : 0;
      return alignBoxes(units, op, alignTo === 'page' ? { left: m.left, top: top + m.top, right: d.width - m.right, bottom: top + d.height - m.bottom } : bboxOf(like ? units.filter((u) => u.key === like) : units), like);
    }),
    spacing: (op: SpacingOp, gap?: number) => move((units) => spaceBoxes(units, op, gap)),
    match: (dim: MatchDim) => {
      const list = parts(), windows: { id: string; patch: Partial<LayoutWindow> }[] = [], elements: ElementPatch[] = [];
      for (const c of matchSize(list, dim, like)) {
        const p = list.find((x) => x.key === c.key)!, { home, el, room } = p, line = el?.type === 'LINE' ? el.orientation ?? 'horizontal' : undefined;
        const wide = c.w !== undefined && line !== 'vertical', high = c.h !== undefined && line !== 'horizontal' && !(el ? isTextual(el.type) : isList(home) && home.flow);
        const fit = (to: number, is: number, most: number) => round2(Math.max(Math.min(to, is), Math.min(to, most)));
        const patch = { ...(wide ? { width: fit(c.w!, p.w, room.right - p.x) } : {}), ...(high ? { height: fit(c.h!, p.h, room.bottom - p.y) } : {}) };
        if (el) elements.push({ windowId: home.id, id: el.id, patch }); else windows.push({ id: home.id, patch });
      }
      if (windows.length || elements.length) dispatch({ type: 'update-items', windows, elements });
    },
    group: () => { if (groupable.length > 1) dispatch({ type: 'group-elements', items: groupable, groupId: `g${Date.now().toString(36)}` }); },
    ungroup: () => { if (groupable.length) dispatch({ type: 'ungroup-elements', items: groupable }); },
    patchAll: (patch: Partial<LayoutElement>) => { if (groupable.length) dispatch({ type: 'update-items', elements: groupable.map((i) => ({ windowId: i.windowId, id: i.elementId, patch })) }); }
  };

  /* ── only the look ── */
  const copyStyle = useCallback(() => {
    const el = selection?.kind === 'element' && elementOf(selection);
    if (el) { setStyleClip(Object.fromEntries(STYLE.map((k) => [k, el[k]]))); notify('info', t('Look copied'), t('Select something else and press Ctrl+Alt+V.')); }
  }, [selection, elementOf]);
  const pasteStyle = () => {
    if (!styleClip) return;
    dispatch({ type: 'update-items', elements: groupable.map((i) => {
      const el = elementOf(i), text = !!el && (isTextual(el.type) || el.type === 'CALLOUT');
      // a box needs its colours, a line its width; what the target cannot use stays away
      const suits = (k: string) => (['fontFamily', 'fontSize', 'bold', 'italic', 'underline', 'strike', 'alignment', 'lineHeight', 'letterSpacing'].includes(k) ? text : ['accentColor'].includes(k) ? el?.type === 'CALLOUT' : ['thickness', 'lineStyle'].includes(k) ? ['LINE', 'DIVIDER', 'SIGNATURE'].includes(el?.type ?? '') : true);
      return { windowId: i.windowId, id: i.elementId, patch: Object.fromEntries(Object.entries(styleClip).filter(([k]) => suits(k))) };
    }) });
  };

  return { selected, setSelected, selection, select, keys, many, windowOf, elementOf, withGroup, selectArea, selectAll, remove, arrange, duplicate, copy, paste, canPaste: () => !!clip.current, insert, nudge, actions, groupable, grouped, alignTo, setAlignTo, copyStyle, pasteStyle, canPasteStyle: !!styleClip };
}
