import { useEffect, useRef, useState } from 'react';
import { PointerSensor, useSensor, useSensors, type DragEndEvent, type DragMoveEvent } from '@dnd-kit/core';
import type { Dispatch } from 'react';
import type { Notify } from '../App';
import type { EditorAction, ItemRef } from '../core/state';
import { nextBinding, nextTableBinding } from '../utils/data-utils';
import type { Block, Layout, LayoutElement, LayoutWindow, PaletteType, Selection, WindowType } from '../core/types';
import { childrenOf, contentHeight, DATA_BOUND, elementSize, elementTypeOf, newElement, nextElementId, nextWindowId, paletteSize, typeName, WINDOW_DEFAULTS } from '../core/types';
import { boundsOf, clampInto, elementLines, onPage, snapBox, windowLines, type Box, type Snapped } from '../utils/geometry';
import { columnsFor, formatFor, labelFor, splitRowPath, valueAt } from '../utils/fields';
import { DEFAULT_PAGE_WATERMARK, pageWatermark, withPageWatermark } from '../core/page-watermark';

/** What the canvas shows while something is being dragged. */
export interface DragView {
  /** items that move (keys "w:A" / "e:A:text1") and how far, in pt */
  moving?: { keys: Set<string>; dx: number; dy: number };
  /** outline of something new, in page coordinates */
  ghost?: Box & { label: string };
  /** label that follows the mouse until the drop has a place on the sheet */
  chip?: string;
  /** window that will receive the drop */
  into?: string;
  guides?: { v?: number; h?: number };
}

/** Alignment lines, unless the edge of the page or section moved the box away from them. */
const shownLines = (at: Snapped, to: { x: number; y: number }) => ({ v: to.x === at.x ? at.lines.v : undefined, h: to.y === at.y ? at.lines.h : undefined });

const SNAP_PX = 6;
export const keyOfItem = (i: ItemRef): string => (i.elementId ? `e:${i.windowId}:${i.elementId}` : `w:${i.windowId}`);

/**
 * Drag and drop on the designer: new windows, elements and blocks from the palette,
 * fields from the data tree, and moving what is on the sheet (also between windows).
 * plan() computes the outcome; it is shown while dragging and carried out on drop.
 */
export function useDesignerDnd({ layout, sampleData, dispatch, zoom, readOnly, currentPage, grid, dims, blocks, notify, select, sheetEl, selected, onPlaced }: {
  layout: Layout;
  sampleData: string;
  dispatch: Dispatch<EditorAction>;
  zoom: number;
  readOnly: boolean;
  currentPage: number;
  grid: boolean;
  dims: { width: number; height: number };
  blocks: Block[];
  notify: Notify;
  select: (items: ItemRef[]) => void;
  sheetEl: React.MutableRefObject<HTMLDivElement | null>;
  /** everything that is selected at the moment */
  selected: ItemRef[];
  /** a new element was dropped */
  onPlaced: (sel: Selection, type: PaletteType) => void;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const [view, setView] = useState<DragView | null>(null);
  const pointer = useRef({ x: 0, y: 0, alt: false });
  useEffect(() => {
    const track = (e: PointerEvent) => { pointer.current = { x: e.clientX, y: e.clientY, alt: e.altKey }; };
    window.addEventListener('pointermove', track, true);
    return () => window.removeEventListener('pointermove', track, true);
  }, []);

  const tol = SNAP_PX / zoom;
  const visible = layout.windows.filter((w) => onPage(w, currentPage));
  const win = (id: string) => layout.windows.find((w) => w.id === id);

  /** Mouse position in page coordinates, or null when it is not over the sheet. */
  const mouse = (): { x: number; y: number } | null => {
    const r = sheetEl.current?.getBoundingClientRect();
    const desk = sheetEl.current?.closest('.desk')?.getBoundingClientRect();
    const { x, y } = pointer.current;
    if (!r || !desk || x < desk.left || x > desk.right || y < desk.top || y > desk.bottom) return null;
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
    return { x: (x - r.left) / zoom, y: (y - r.top) / zoom };
  };
  const contains = (w: LayoutWindow, p: { x: number; y: number }) => p.x >= w.x && p.x <= w.x + w.width && p.y >= w.y && p.y <= w.y + w.height;
  /** Topmost window under the mouse. Locked ones let everything through to the window below. */
  const windowAt = (p: { x: number; y: number }, accept: (w: LayoutWindow) => boolean = () => true) =>
    [...visible].reverse().find((w) => !w.locked && contains(w, p) && accept(w));
  const area = (w: LayoutWindow): Box => ({ x: w.x, y: w.y, w: w.width, h: contentHeight(w) });

  /** Where a new box of this size goes when the mouse holds it in the middle. */
  const placeIn = (size: { w: number; h: number }, p: { x: number; y: number }, w: LayoutWindow | null) => {
    const into = w ? area(w) : { x: 0, y: 0, w: dims.width, h: dims.height };
    const s = { w: Math.min(size.w, into.w), h: Math.min(size.h, into.h) };
    const lines = w ? elementLines(layout, w, into.h, new Set()) : windowLines(layout, dims, currentPage, new Set());
    const at = snapBox({ x: p.x - s.w / 2, y: p.y - s.h / 2, ...s }, lines, tol, grid, into);
    return { ...clampInto({ x: at.x, y: at.y, ...s }, into), ...s, lines: at.lines };
  };

  interface Plan { view: DragView; drop?: () => void }
  const nothing: Plan = { view: {} };

  /** A new window or block. */
  const planWindow = (label: string, size: { w: number; h: number }, create: (x: number, y: number) => LayoutWindow): Plan => {
    const p = mouse();
    if (!p) return { view: { chip: label } };
    const at = placeIn(size, p, null);
    return {
      view: { ghost: { x: at.x, y: at.y, w: at.w, h: at.h, label }, guides: at.lines },
      drop: () => {
        const w = create(Math.round(at.x), Math.round(at.y));
        dispatch({ type: 'add-window', window: w });
        select([{ windowId: w.id }]);
      }
    };
  };

  /** A new element, dropped into the window under the mouse. */
  const planElement = (label: string, size: { w: number; h: number }, create: (w: LayoutWindow) => LayoutElement, type: PaletteType): Plan => {
    const p = mouse();
    if (!p) return { view: { chip: label } };
    const w = windowAt(p);
    if (!w || w.type === 'TABLE') {
      return {
        view: { chip: label },
        drop: () => (w
          ? notify('info', 'Tables take columns, not elements', 'Add columns in the properties panel, or drag a field from the Data tab onto the table.')
          : notify('info', 'Drop elements into a section', 'Drag a section such as Header or Free Section onto the sheet first. Locked sections do not accept elements.'))
      };
    }
    const at = placeIn(size, p, w);
    return {
      view: { ghost: { x: at.x, y: at.y, w: at.w, h: at.h, label }, into: w.id, guides: at.lines },
      drop: () => {
        const el = { ...create(w), x: Math.round(at.x - w.x), y: Math.round(at.y - w.y) };
        dispatch({ type: 'add-elements', items: [{ windowId: w.id, element: el }] });
        onPlaced({ kind: 'element', windowId: w.id, elementId: el.id }, type);
      }
    };
  };

  /** A field from the data tree: binds what it is dropped on, or creates an element or a table. */
  const planField = (path: string, isArray: boolean): Plan => {
    const label = labelFor(path.replace('[]', ''));
    const p = mouse();
    if (!p) return { view: { chip: label } };
    const w = windowAt(p);
    const { rows, field } = splitRowPath(path);
    const value = valueAt(sampleData, path);

    if (isArray && !rows) {
      if (w && (w.type === 'TABLE' || w.type === 'SUBFORM')) {
        return {
          view: { chip: label, into: w.id },
          drop: () => {
            dispatch({ type: 'update-window', id: w.id, patch: { binding: path } });
            select([{ windowId: w.id }]);
            notify('success', `"${w.name || w.id}" now repeats for every entry in "${path}"`);
          }
        };
      }
      const size = WINDOW_DEFAULTS.TABLE;
      return planWindow(`Table: ${label}`, { w: size.width, h: size.height }, (x, y) => ({
        id: nextWindowId(layout), name: label, type: 'TABLE', x, y, ...size, binding: path, grow: true, repeatHeader: true,
        columns: columnsFor(value, size.width), ...(currentPage > 1 ? { page: currentPage } : {})
      }));
    }
    if (isArray || field.includes('[]')) {
      return { view: { chip: label }, drop: () => notify('info', 'This list is inside another list', 'Drag the outer list onto the sheet. The inner one becomes a nested table in it.') };
    }

    // over a table: map the column under the mouse, or add one
    if (w?.type === 'TABLE') {
      const cols = w.columns ?? [];
      const col = Number((document.elementsFromPoint(pointer.current.x, pointer.current.y)
        .map((e) => e.closest<HTMLElement>('[data-col]')).find((e) => e?.closest(`[data-window="${w.id}"]`)))?.dataset.col ?? -1);
      const target = col >= 0 ? `column "${cols[col]?.label || col + 1}"` : 'a new column';
      return {
        view: { chip: `${label} → ${target}`, into: w.id },
        drop: () => {
          if ((rows ?? '') !== (w.binding ?? '')) {
            notify('info', `"${field}" is not in the rows of this table`, `The table repeats for "${w.binding ?? '(nothing yet)'}". Use the fields inside that list.`);
            return;
          }
          const { alignment, ...format } = formatFor(value);
          const mapped = { binding: field, ...format, ...(alignment ? { align: alignment } : {}) };
          dispatch({
            type: 'update-window', id: w.id,
            patch: { columns: col >= 0 ? cols.map((c, i) => (i === col ? { ...c, ...mapped, label: /^(Column \d+)?$/.test(c.label ?? '') ? label : c.label } : c)) : [...cols, { label, width: 80, ...mapped }] }
          });
          select([{ windowId: w.id }]);
        }
      };
    }
    if (rows && !(w?.type === 'SUBFORM' && w.binding === rows)) {
      return { view: { chip: label }, drop: () => notify('info', `"${field}" belongs to the list "${rows}"`, `Drop it onto a table or subform that repeats for "${rows}", or drag the whole list onto the sheet.`) };
    }
    if (w?.type === 'SUBFORM' && !rows) {
      return { view: { chip: label }, drop: () => notify('info', 'A subform shows the fields of its own list', `Use the fields inside "${w.binding ?? 'its list'}".`) };
    }

    // over an element that shows data: bind it
    const over = w && childrenOf(w).slice().reverse().find((e) => {
      if (typeof e.x !== 'number' || typeof e.y !== 'number' || !['TEXT', 'IMAGE', 'QR_CODE', 'BARCODE'].includes(e.type)) return false;
      const s = elementSize(e);
      return p.x >= w.x + e.x && p.x <= w.x + e.x + s.w && p.y >= w.y + e.y && p.y <= w.y + e.y + s.h;
    });
    if (w && over) {
      const s = elementSize(over);
      return {
        view: { ghost: { x: w.x + over.x!, y: w.y + over.y!, w: s.w, h: s.h, label: `${over.id} = ${label}` }, into: w.id },
        drop: () => {
          dispatch({ type: 'update-element', windowId: w.id, elementId: over.id, patch: { binding: field, ...(over.type === 'TEXT' ? { text: undefined, ...(over.format ? {} : formatFor(value)) } : {}) } });
          select([{ windowId: w.id, elementId: over.id }]);
        }
      };
    }
    // in a Totals section a field is a line: label on the left, value on the right
    const line = w?.type === 'TOTALS' ? { label, alignment: undefined } : {};
    const width = Math.min(w?.type === 'TOTALS' ? Infinity : 140, w?.width ?? 140);
    return planElement(label, { w: width, h: 14 }, (t) => newElement(t, 'TEXT', { text: undefined, binding: field, width, ...formatFor(value), ...line }), 'VALUE');
  };

  /** Moving windows and elements that are on the sheet. */
  const planMove = (active: ItemRef, delta: { x: number; y: number }): Plan => {
    const key = keyOfItem(active);
    const all = selected.length > 1 && selected.some((i) => keyOfItem(i) === key) ? selected : [active];
    const windows = all.filter((i) => !i.elementId).map((i) => win(i.windowId)).filter((w): w is LayoutWindow => !!w && !w.locked);
    const inMoving = new Set(windows.map((w) => w.id)); // their elements come along anyway
    const elements = all.filter((i) => i.elementId && !inMoving.has(i.windowId)).flatMap((i) => {
      const w = win(i.windowId);
      const el = w && childrenOf(w).find((e) => e.id === i.elementId);
      if (!w || !el) return [];
      const s = elementSize(el);
      // a stacked element has no position yet: take the one it has on the screen (offset* ignores the drag itself)
      const dom = sheetEl.current?.querySelector<HTMLElement>(`[data-el="${w.id}:${el.id}"]`);
      const x = el.x ?? (dom?.offsetLeft ?? 0) / zoom;
      const y = el.y ?? (dom?.offsetTop ?? 0) / zoom;
      return [{ w, el, box: { x: w.x + x, y: w.y + y, w: s.w, h: s.h } }];
    });
    const keys = new Set([...windows.map((w) => keyOfItem({ windowId: w.id })), ...elements.map((e) => keyOfItem({ windowId: e.w.id, elementId: e.el.id }))]);
    const raw = { x: delta.x / zoom, y: delta.y / zoom };
    if (!keys.size || (!raw.x && !raw.y)) return nothing;

    if (windows.length) {
      const b = boundsOf(windows.map((w) => ({ x: w.x, y: w.y, w: w.width, h: w.height })));
      const at = snapBox({ ...b, x: b.x + raw.x, y: b.y + raw.y }, windowLines(layout, dims, currentPage, inMoving), tol, grid);
      const to = clampInto({ x: at.x, y: at.y, w: b.w, h: b.h }, { x: 0, y: 0, w: dims.width, h: dims.height });
      const dx = to.x - b.x, dy = to.y - b.y;
      return {
        view: { moving: { keys, dx, dy }, guides: shownLines(at, to) },
        drop: () => (dx || dy) && dispatch({
          type: 'update-items',
          windows: windows.map((w) => ({ id: w.id, patch: { x: w.x + dx, y: w.y + dy } })),
          elements: elements.map(({ w, el, box }) => ({ windowId: w.id, id: el.id, patch: clampRel(w, { ...box, x: box.x + dx, y: box.y + dy }) }))
        })
      };
    }

    const sources = new Set(elements.map((e) => e.w.id));
    const home = elements[0].w;
    const p = mouse();
    // Elements from one window can go to another one. Dropped beside every window they stay at home.
    const over = p ? windowAt(p, (w) => w.type !== 'TABLE') : undefined;
    const target = sources.size === 1 ? (over ?? home) : null;
    const except = new Set(elements.filter((e) => e.w.id === target?.id).map((e) => e.el.id));
    const b = boundsOf(elements.map((e) => e.box));
    let to = { x: b.x + raw.x, y: b.y + raw.y };
    let guides: DragView['guides'];
    if (target) {
      const at = snapBox({ ...b, ...to }, elementLines(layout, target, contentHeight(target), except), tol, grid, target);
      to = clampInto({ x: at.x, y: at.y, w: b.w, h: b.h }, area(target));
      guides = shownLines(at, to);
    } else to = { x: Math.round(to.x), y: Math.round(to.y) };
    const dx = to.x - b.x, dy = to.y - b.y;
    // while the mouse is between windows the element simply follows it
    const free = !over && target && !(p && contains(target, p));
    return {
      view: { moving: { keys, dx: free ? raw.x : dx, dy: free ? raw.y : dy }, into: target?.id, guides: free ? undefined : guides },
      drop: () => {
        const taken: string[] = [];
        const patches = elements.map(({ w, el, box }) => {
          const dest = target ?? w;
          const patch = clampRel(dest, { ...box, x: box.x + dx, y: box.y + dy });
          if (dest.id === w.id) return { windowId: w.id, id: el.id, patch };
          const clash = childrenOf(dest).some((e) => e.id === el.id);
          const newId = clash ? nextElementId(dest, el.type, taken) : el.id;
          taken.push(newId);
          return { windowId: w.id, id: el.id, patch, to: dest.id, newId };
        });
        if (!dx && !dy && !patches.some((x) => 'to' in x)) return;
        dispatch({ type: 'update-items', elements: patches });
        if (target && target.id !== home.id) select(patches.map((x) => ({ windowId: target.id, elementId: ('newId' in x && x.newId) || x.id })));
      }
    };
  };
  /** Page box -> position inside the window, fully visible if it fits. */
  const clampRel = (w: LayoutWindow, b: Box) => {
    const at = clampInto(b, area(w));
    return { x: Math.round(at.x - w.x), y: Math.round(at.y - w.y) };
  };

  const plan = (e: DragMoveEvent | DragEndEvent): Plan => {
    if (readOnly) return nothing;
    const id = String(e.active.id);
    const arg = id.slice(id.indexOf(':') + 1);
    if (id === 'new-page:WATERMARK') {
      return {
        view: { chip: 'Watermark on every page' },
        drop: () => {
          const existing = pageWatermark(layout.page);
          if (!existing) dispatch({ type: 'set-page', page: withPageWatermark(layout.page, { ...DEFAULT_PAGE_WATERMARK }) });
          select([]);
          notify(existing ? 'info' : 'success', existing ? 'There is already a watermark' : 'Watermark added', 'It is on every page. Text, opacity and pattern are in the page properties on the right.');
        }
      };
    }
    if (id.startsWith('new-window:')) {
      const type = arg as WindowType;
      const def = WINDOW_DEFAULTS[type];
      const name = typeName(type);
      return planWindow(name, { w: def.width, h: def.height }, (x, y) => {
        const binding = type === 'TABLE' || type === 'SUBFORM' ? nextTableBinding(layout) : undefined;
        const half = Math.round(def.width / 2);
        return {
          id: nextWindowId(layout), name, type, x, y, ...def,
          ...(type === 'TABLE'
            ? { binding, grow: true, repeatHeader: true, columns: [{ label: 'Column 1', binding: 'col1', width: half }, { label: 'Column 2', binding: 'col2', width: half }] }
            : type === 'SUBFORM'
              ? { binding, grow: true, itemHeight: 40, template: [{ id: 'field1', type: 'TEXT', x: 0, y: 0, width: 200, binding: 'field1', fontSize: 11 }, { id: 'field2', type: 'TEXT', x: half, y: 0, width: 200, binding: 'field2', fontSize: 11 }] }
              : { elements: [] }),
          ...(type === 'HEADER' || type === 'FOOTER' ? { repeatOnEveryPage: true } : {}),
          ...(type === 'TOTALS' ? { lastPageOnly: true } : {}), // below the last row when the table runs over several pages
          ...(currentPage > 1 && type !== 'HEADER' && type !== 'FOOTER' ? { page: currentPage } : {})
        };
      });
    }
    if (id.startsWith('new-el:')) {
      const type = arg as PaletteType;
      return planElement(typeName(type), paletteSize(type),
        (w) => newElement(w, type, DATA_BOUND.includes(type) ? { binding: nextBinding(layout, { type: elementTypeOf(type) }) } : {}), type);
    }
    if (id.startsWith('new-block:')) {
      const block = blocks.find((b) => b.ID === arg);
      let w: LayoutWindow;
      try { w = JSON.parse(block!.windowJson) as LayoutWindow; } catch {
        return { view: { chip: block?.name ?? 'Block' }, drop: () => notify('error', 'This block is damaged', 'Delete it and save the section as a block again.') };
      }
      return planWindow(block!.name, { w: w.width, h: w.height }, (x, y) => ({
        ...w, id: nextWindowId(layout), x, y, page: currentPage > 1 && !w.repeatOnEveryPage ? currentPage : undefined
      }));
    }
    if (id.startsWith('field:')) return planField(arg.slice(arg.indexOf(':') + 1), arg.startsWith('array'));
    if (id.startsWith('win:')) return planMove({ windowId: arg }, e.delta);
    if (id.startsWith('el:')) {
      const i = arg.indexOf(':');
      return planMove({ windowId: arg.slice(0, i), elementId: arg.slice(i + 1) }, e.delta);
    }
    return nothing;
  };

  return {
    sensors,
    drag: view,
    onDragMove: (e: DragMoveEvent) => setView(plan(e).view),
    onDragEnd: (e: DragEndEvent) => { const p = plan(e); setView(null); p.drop?.(); },
    onDragCancel: () => setView(null)
  };
}
