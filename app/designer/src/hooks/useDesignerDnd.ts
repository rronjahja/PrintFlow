import { useCallback } from 'react';
import {
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent
} from '@dnd-kit/core';
import type { Dispatch } from 'react';
import type { Notify } from '../App';
import type { EditorAction } from '../core/state';
import { nextBinding, nextTableBinding } from '../utils/data-utils';
import type { Block, ElementType, Layout, LayoutElement, LayoutWindow, Selection, WindowType } from '../core/types';
import { nextElementId, nextWindowId, WINDOW_DEFAULTS } from '../core/types';
import type { Guides } from '../components/Canvas';
import { computeSnap } from '../utils/designer-utils';
import {
  DEFAULT_PAGE_WATERMARK,
  pageWatermark,
  withPageWatermark
} from '../core/page-watermark';
/**
 * All drag-and-drop behavior for the designer canvas: pointer sensor, live
 * alignment-guide feedback while dragging a window, and the drop router that
 * creates windows/elements/blocks or moves existing ones. Behaviorally identical
 * to the inline handlers it replaced — the closures capture current props each render.
 */
export function useDesignerDnd({
  layout,
  dispatch,
  zoom,
  readOnly,
  currentPage,
  snap,
  dims,
  blocks,
  notify,
  setSelection,
  setGuides,
  sheetEl,
  multi
}: {
  layout: Layout;
  dispatch: Dispatch<EditorAction>;
  zoom: number;
  readOnly: boolean;
  currentPage: number;
  snap: (v: number) => number;
  dims: { width: number; height: number };
  blocks: Block[];
  notify: Notify;
  setSelection: (s: Selection) => void;
  setGuides: (g: Guides) => void;
  sheetEl: React.MutableRefObject<HTMLDivElement | null>;
  multi: ({ kind: 'window'; windowId: string } | { kind: 'element'; windowId: string; elementId: string })[];
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  const onDragMove = (e: DragMoveEvent) => {
    const id = String(e.active.id);
    if (readOnly) return;
    if (id.startsWith('win:')) {
      const win = layout.windows.find((w) => w.id === id.slice(4));
      if (!win || win.locked) return;
      const snapRes = computeSnap(layout.windows, dims, currentPage, win.id, win.x + e.delta.x / zoom, win.y + e.delta.y / zoom, win.width, win.height);
      setGuides(snapRes.v !== undefined || snapRes.h !== undefined ? { v: snapRes.v, h: snapRes.h } : null);
      return;
    }
    if (id.startsWith('el:')) {
      const [, windowId, elementId] = id.split(':');
      const win = layout.windows.find((w) => w.id === windowId);
      const el = win?.elements?.find((x) => x.id === elementId);
      if (!win || !el || typeof el.x !== 'number' || typeof el.y !== 'number') return;
      // dragged element edges in PAGE space
      const px = win.x + el.x + e.delta.x / zoom;
      const py = win.y + el.y + e.delta.y / zoom;
      const w = el.width ?? 0, h = el.height ?? el.fontSize ?? 0;
      const SNAP = 4;
      // candidate lines from sibling elements + the window's own edges/center (page space)
      const vCand: number[] = [win.x, win.x + win.width / 2, win.x + win.width];
      const hCand: number[] = [win.y, win.y + win.height / 2, win.y + win.height];
      for (const s of win.elements ?? []) {
        if (s.id === el.id || typeof s.x !== 'number' || typeof s.y !== 'number') continue;
        const sw = s.width ?? 0, sh = s.height ?? s.fontSize ?? 0;
        vCand.push(win.x + s.x, win.x + s.x + sw / 2, win.x + s.x + sw);
        hCand.push(win.y + s.y, win.y + s.y + sh / 2, win.y + s.y + sh);
      }
      let gv: number | undefined, gh: number | undefined, bv = SNAP + 1, bh = SNAP + 1;
      for (const c of vCand) for (const edge of [px, px + w / 2, px + w]) {
        const d = Math.abs(c - edge); if (d < bv) { bv = d; gv = c; }
      }
      for (const c of hCand) for (const edge of [py, py + h / 2, py + h]) {
        const d = Math.abs(c - edge); if (d < bh) { bh = d; gh = c; }
      }
      setGuides(gv !== undefined || gh !== undefined ? { v: gv, h: gh } : null);
    }
  };

  /** Window under a point on the sheet (pt coords), excluding TABLE windows for element drops. */
  const windowAt = (xPt: number, yPt: number): LayoutWindow | undefined =>
    [...layout.windows]
      .reverse()
      .filter((w) => w.repeatOnEveryPage || (w.page || 1) === currentPage)
      .find((w) => xPt >= w.x && xPt <= w.x + w.width && yPt >= w.y && yPt <= w.y + w.height);

  const addElementTo = (win: LayoutWindow, type: ElementType, atX?: number, atY?: number, asValue?: boolean) => {
    const noBinding = ['LINE', 'PAGE_NUMBER', 'RECTANGLE', 'CURRENT_DATE', 'ELLIPSE', 'TRIANGLE', 'POLYGON', 'ARROW', 'DIVIDER', 'CALLOUT', 'WATERMARK', 'SIGNATURE', 'BACKGROUND', 'PAGE_BORDER'].includes(type);
    const binding = noBinding ? undefined : nextBinding(layout, { type });
    const el: LayoutElement = {
      id: nextElementId(win, type),
      type,
      ...(typeof atX === 'number' && typeof atY === 'number'
        ? {
          x: Math.max(0, Math.min(snap(atX), win.width - 20)),
          y: Math.max(0, Math.min(snap(atY), win.height - 12))
        }
        : {}),
      ...(binding ? { binding } : {}),
      ...(type === 'TEXT' ? { fontSize: 10 } : {}),
      // "Value" convenience: a bound, right-aligned number value so it's clear this shows data, not a label.
      ...(asValue ? { format: 'number', decimals: 2, alignment: 'right' as const } : {}),
      ...(type === 'LINE' ? { width: Math.min(120, win.width), height: 1 } : {}),
      ...(type === 'RECTANGLE' ? { width: 80, height: 40, borderWidth: 1, borderColor: '#333333' } : {}),
      ...(type === 'CURRENT_DATE' ? { label: 'Date', format: 'date' } : {}),
      ...(type === 'PAGE_NUMBER' ? { text: 'Page {{page}} of {{pages}}' } : {}),
      ...(type === 'ELLIPSE' ? { width: 80, height: 50, fill: '#0a6ed1' } : {}),
      ...(type === 'TRIANGLE' ? { width: 60, height: 52, fill: '#0a6ed1' } : {}),
      ...(type === 'POLYGON' ? { width: 60, height: 60, sides: 6, fill: '#0a6ed1' } : {}),
      ...(type === 'ARROW' ? { width: 90, height: 26, color: '#0a6ed1' } : {}),
      ...(type === 'DIVIDER' ? { width: Math.min(200, win.width), height: 12 } : {}),
      ...(type === 'CALLOUT' ? { width: 200, height: 50, text: 'Note…' } : {}),
      ...(type === 'WATERMARK' ? { width: 180, height: 60, text: 'DRAFT' } : {}),
      ...(type === 'SIGNATURE' ? { width: 170, height: 40 } : {}),
      ...(type === 'BACKGROUND' ? { width: 90, height: 20, fill: '#f8fafc' } : {}),
      ...(type === 'PAGE_BORDER' ? { width: 90, height: 20, inset: 14, borderWidth: 1, borderColor: '#333333' } : {})
    };
    dispatch({ type: 'add-element', windowId: win.id, element: el });
    setSelection({ kind: 'element', windowId: win.id, elementId: el.id });
    if (binding) notify('info', `Bound to "${binding}"`, 'A matching entry was added to the sample data. Rename the binding in Properties and the data follows.');
  };

  const onDragEnd = (e: DragEndEvent) => {
    if (readOnly) return;
    setGuides(null);
    const id = String(e.active.id);
    const rect = e.active.rect.current.translated;
    const sheet = sheetEl.current?.getBoundingClientRect();
    if (id === 'new-page:WATERMARK') {
      if (!sheet || !rect) return;

      const centerX =
        rect.left + rect.width / 2;

      const centerY =
        rect.top + rect.height / 2;

      const onSheet =
        centerX >= sheet.left &&
        centerX <= sheet.right &&
        centerY >= sheet.top &&
        centerY <= sheet.bottom;

      if (!onSheet) {
        notify(
          'info',
          'Drop the watermark onto the sheet'
        );
        return;
      }

      const existing =
        pageWatermark(layout.page);

      dispatch({
        type: 'set-page',
        page: withPageWatermark(
          layout.page,
          existing ?? {
            ...DEFAULT_PAGE_WATERMARK
          }
        )
      });

      setSelection(null);

      notify(
        existing ? 'info' : 'success',
        existing
          ? 'Watermark already active'
          : 'Document watermark added',
        'It is applied to every page. Edit its text, opacity and pattern in Page properties.'
      );

      return;
    }
    /** Move every selected window + element by (sdx, sdy) in one undo step. Returns true if it dispatched. */
    const moveGroup = (_ax: number, _ay: number, sdx: number, sdy: number): boolean => {
      if (sdx === 0 && sdy === 0) return true; // no-op drag on a group still consumes the event
      const windows: { id: string; patch: { x: number; y: number } }[] = [];
      const elements: { windowId: string; id: string; patch: { x: number; y: number } }[] = [];
      for (const m of multi) {
        const w = layout.windows.find((x) => x.id === m.windowId);
        if (!w) continue;
        if (m.kind === 'window') {
          windows.push({ id: w.id, patch: { x: Math.max(0, w.x + sdx), y: Math.max(0, w.y + sdy) } });
        } else {
          const el = (w.elements ?? []).find((x) => x.id === m.elementId);
          if (el && typeof el.x === 'number' && typeof el.y === 'number') {
            elements.push({ windowId: w.id, id: el.id, patch: { x: Math.max(0, el.x + sdx), y: Math.max(0, el.y + sdy) } });
          }
        }
      }
      if (windows.length || elements.length) { dispatch({ type: 'update-items', windows, elements }); return true; }
      return false;
    };

    if (id.startsWith('new-window:')) {
      if (!sheet || !rect || !e.over) return;
      const type = id.slice('new-window:'.length) as WindowType;
      const def = WINDOW_DEFAULTS[type];
      const x = snap((rect.left - sheet.left) / zoom);
      const y = snap((rect.top - sheet.top) / zoom);
      const tableBinding = type === 'TABLE' ? nextTableBinding(layout) : undefined;
      const subformBinding = type === 'SUBFORM' ? nextTableBinding(layout) : undefined;
      const win: LayoutWindow = {
        id: nextWindowId(layout),
        name: type.charAt(0) + type.slice(1).toLowerCase().replace(/_/g, ' '),
        type,
        x: Math.max(0, Math.min(x, dims.width - def.width)),
        y: Math.max(0, Math.min(y, dims.height - def.height)),
        ...def,
        ...(type === 'TABLE'
          ? {
            binding: tableBinding,
            repeatHeader: true,
            columns: [
              { label: 'Column 1', binding: 'col1', width: Math.round(def.width / 2) },
              { label: 'Column 2', binding: 'col2', width: Math.round(def.width / 2) }
            ]
          }
          : type === 'SUBFORM'
            ? {
              binding: subformBinding,
              grow: true,
              itemHeight: 40,
              template: [
                { id: 'field1', type: 'TEXT', x: 0, y: 0, binding: 'field1', fontSize: 11 },
                { id: 'field2', type: 'TEXT', x: Math.round(def.width / 2), y: 0, binding: 'field2', fontSize: 11 }
              ]
            }
            : { elements: [] }),
        ...(type === 'HEADER' || type === 'FOOTER' ? { repeatOnEveryPage: true } : {}),
        ...(currentPage > 1 ? { page: currentPage } : {})
      };
      dispatch({ type: 'add-window', window: win });
      setSelection({ kind: 'window', windowId: win.id });
      if (tableBinding) notify('info', `Table bound to "${tableBinding}"`, 'Sample rows were added to the data.');
      return;
    }

    if (id.startsWith('new-el:')) {
      const raw = id.slice('new-el:'.length);
      // "VALUE" is a palette convenience: a TEXT element pre-set as a bound, formatted data value.
      const isValue = raw === 'VALUE';
      const type = (isValue ? 'TEXT' : raw) as ElementType;
      const overId = e.over ? String(e.over.id) : '';
      let win: LayoutWindow | undefined;
      let localX: number | undefined;
      let localY: number | undefined;

      if (overId.startsWith('windrop:')) {
        win = layout.windows.find((w) => w.id === overId.slice('windrop:'.length));
      }
      if (!win && sheet && rect) {
        // fallback: locate the window from drop coordinates
        win = windowAt((rect.left - sheet.left) / zoom, (rect.top - sheet.top) / zoom);
      }
      if (!win) {
        notify('info', 'Drop elements inside a window', 'Add a window first (drag one in from the palette), then drop elements into it.');
        return;
      }
      if (win.type === 'TABLE') {
        notify('info', 'Tables take columns, not elements', 'Select the table and edit its columns in the properties panel.');
        return;
      }
      if (sheet && rect) {
        localX = (rect.left - sheet.left) / zoom - win.x;
        localY = (rect.top - sheet.top) / zoom - win.y;
      }
      addElementTo(win, type, localX, localY, isValue);
      return;
    }

    if (id.startsWith('new-block:')) {
      if (!sheet || !rect || !e.over) return;
      const block = blocks.find((b) => b.ID === id.slice('new-block:'.length));
      if (!block) return;
      try {
        const tplWin = JSON.parse(block.windowJson) as LayoutWindow;
        const x = snap((rect.left - sheet.left) / zoom);
        const y = snap((rect.top - sheet.top) / zoom);
        const win: LayoutWindow = {
          ...tplWin,
          id: nextWindowId(layout),
          x: Math.max(0, Math.min(x, dims.width - tplWin.width)),
          y: Math.max(0, Math.min(y, dims.height - tplWin.height)),
          repeatOnEveryPage: tplWin.repeatOnEveryPage,
          ...(currentPage > 1 && !tplWin.repeatOnEveryPage ? { page: currentPage } : { page: undefined })
        };
        dispatch({ type: 'add-window', window: win });
        dispatch({ type: 'sync-data' });
        setSelection({ kind: 'window', windowId: win.id });
        notify('success', `Block "${block.name}" inserted`);
      } catch {
        notify('error', 'Block is corrupted', 'The stored window JSON could not be parsed.');
      }
      return;
    }

    if (id.startsWith('win:')) {
      const windowId = id.slice('win:'.length);
      const win = layout.windows.find((w) => w.id === windowId);
      setGuides(null);
      if (!win || (e.delta.x === 0 && e.delta.y === 0)) return;
      const rawX = win.x + e.delta.x / zoom;
      const rawY = win.y + e.delta.y / zoom;
      // group move: dragging a selected window moves every selected window + element by the same delta
      if (multi.length >= 2 && multi.some((m) => m.kind === 'window' && m.windowId === windowId)) {
        if (moveGroup(win.x, win.y, snap(rawX) - win.x, snap(rawY) - win.y)) return;
      }
      const snapRes = computeSnap(layout.windows, dims, currentPage, windowId, rawX, rawY, win.width, win.height);
      const x = Math.max(0, Math.min(
        snapRes.v !== undefined ? Math.round(rawX + snapRes.dx) : snap(rawX),
        dims.width - win.width));
      const y = Math.max(0, Math.min(
        snapRes.h !== undefined ? Math.round(rawY + snapRes.dy) : snap(rawY),
        dims.height - win.height));
      dispatch({ type: 'update-window', id: windowId, patch: { x, y } });
      return;
    }

    if (id.startsWith('el:')) {
      const [, windowId, elementId] = id.split(':');
      const win = layout.windows.find((w) => w.id === windowId);
      const el = win?.elements?.find((x) => x.id === elementId);
      if (!win || !el || typeof el.x !== 'number' || typeof el.y !== 'number') return;
      if (e.delta.x === 0 && e.delta.y === 0) return;
      const dx = e.delta.x / zoom;
      const dy = e.delta.y / zoom;
      // group move: dragging a selected element moves the whole selection (windows + elements) by the same delta
      if (multi.length >= 2 && multi.some((m) => m.kind === 'element' && m.windowId === windowId && m.elementId === elementId)) {
        if (moveGroup(el.x, el.y, snap(el.x + dx) - el.x, snap(el.y + dy) - el.y)) return;
      }
      dispatch({
        type: 'update-element',
        windowId,
        elementId,
        patch: {
          x: Math.max(0, snap(el.x + dx)),
          y: Math.max(0, snap(el.y + dy))
        }
      });
    }
  };

  const onResize = useCallback(
    (windowId: string, width: number, height: number) =>
      dispatch({ type: 'update-window', id: windowId, patch: { width, height } }),
    [dispatch]
  );

  return { sensors, onDragMove, onDragEnd, onResize };
}