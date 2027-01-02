import { useEffect, useRef, useState } from 'react';
import { PointerSensor, useSensor, useSensors, type DragEndEvent, type DragMoveEvent } from '@dnd-kit/core';
import type { Dispatch } from 'react';
import type { Notify } from '../core/notify';
import { rowsHeight } from '../core/rows';
import type { SheetData } from '../core/sheet';
import { dataWith, type EditorAction, type ItemRef } from '../core/state';
import { nextBinding, nextTableBinding } from '../utils/data-utils';
import type { Block, Layout, LayoutElement, LayoutWindow, PaletteType, Selection, WindowType } from '../core/types';
import { childrenOf, contentHeight, contentWidth, DATA_BOUND, elementSize, elementTypeOf, isList, newElement, nextElementId, nextWindowId, paletteSize, roomBetweenMargins, sectionName, SECTION_NAMES, typeName, windowSize, withChildren } from '../core/types';
import { fitWidth } from '../utils/page-fit';
import { fitToData } from '../utils/meaning';
import { boundsOf, clampInto, elementLines, fits, onPage, snapBox, windowLines, type Box, type Snapped } from '../utils/geometry';
import { freeSpot, isBackdrop, isFree, pullToEdge, reach, roomIn, sectionAround } from '../utils/placing';
import { landing } from '../utils/room';
import { houseOf, inHouse, tableLook, windowInHouse } from '../utils/house';
import { columnsFor, entryFor, formatFor, isPicture, labelFor, listForTable, parseData, splitRowPath, tokenFor, valueAt, valuesAt } from '../utils/fields';
import { buildBlock, READY_BLOCKS } from '../core/blocks';
import { t } from '../core/i18n';
import { round2 } from '../core/units';
import { DOC, rescope, toSourceMap } from '../core/values';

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
const MM = 72 / 25.4;
export const keyOfItem = (i: ItemRef): string => (i.elementId ? `e:${i.windowId}:${i.elementId}` : `w:${i.windowId}`);

export type PageThing = 'WATERMARK' | 'PICTURE' | 'BORDER';
const PAGE_THINGS: Record<PageThing, string> = { WATERMARK: 'Watermark', PICTURE: 'Letterhead', BORDER: 'Frame around the page' };

/** These become a column when they are dropped on the rows of a table. */
const COLUMN_TYPES: PaletteType[] = ['TEXT', 'VALUE', 'CURRENT_DATE', 'PAGE_NUMBER'];

/**
 * Drag and drop on the designer: new sections, elements and blocks from the palette,
 * fields from the data tree, and moving what is on the sheet (also between sections).
 * plan() computes the outcome; it is shown while dragging and carried out on drop.
 * insert() does the same for something that was clicked instead of dragged.
 */
export function useDesignerDnd({ layout, sampleData, sheet, dispatch, zoom, readOnly, currentPage, grid, dims, blocks, notify, select, sheetEl, selected, onPlaced, goToPage, onPageThing }: {
  layout: Layout;
  sampleData: string;
  sheet: SheetData;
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
  /** a new element was put on the page; `complete`: it came with its content */
  onPlaced: (sel: Selection, type: PaletteType, complete: boolean) => void;
  goToPage: (page: number) => void;
  /** a watermark, a letterhead or a frame: settings of the page, not things on it */
  onPageThing: (what: PageThing) => void;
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
  const colors = layout.theme?.colors, house = houseOf(layout);
  const visible = layout.windows.filter((w) => onPage(w, currentPage));
  const win = (id: string) => layout.windows.find((w) => w.id === id);

  /** Mouse position in page coordinates, or null when it is not over the sheet. */
  const mouse = (): { x: number; y: number } | null => {
    const r = sheetEl.current?.getBoundingClientRect();
    const desk = sheetEl.current?.closest('.desk')?.getBoundingClientRect();
    const { x, y } = pointer.current;
    if (!r || !desk || x < desk.left || x > desk.right || y < desk.top || y > desk.bottom) return null;
    if (x < r.left || x > r.right || y < r.top) return null;
    const p = { x: (x - r.left) / zoom, y: (y - r.top) / zoom };
    return y <= r.bottom || visible.some((w) => isNext(w) && contains(w, p)) ? p : null; // on the next page only the sections that stand there
  };
  /** It found no room on this page and stands on the next one. */
  const isNext = (w: LayoutWindow) => w.y >= dims.height;
  const contains = (w: LayoutWindow, p: { x: number; y: number }) => p.x >= w.x && p.x <= w.x + w.width && p.y >= w.y && p.y <= w.y + w.height;
  /** Topmost section under the mouse. Locked ones and page-sized backgrounds let everything through. */
  const windowAt = (p: { x: number; y: number }, accept: (w: LayoutWindow) => boolean = () => true) =>
    [...visible].reverse().find((w) => !w.locked && !isBackdrop(layout, w) && contains(w, p) && accept(w));
  const area = (w: LayoutWindow): Box => reach(layout, currentPage, w);
  /** An automatic section takes only what fits into it; anything else gets one of its own. */
  const takes = (w: LayoutWindow, b: Box): boolean => !w.auto || isNext(w) || fits(b, area(w));
  /** Lower edge of the rows a table shows on the sheet. */
  const rowsEnd = (w: LayoutWindow): number => {
    const r = sheetEl.current?.querySelector(`[data-window="${w.id}"] .tbl-hit`)?.getBoundingClientRect();
    return r ? w.y + Math.min(w.height, r.height / zoom) : w.y + w.height;
  };

  /** Where a new box of this size goes when the mouse holds it in the middle. */
  const placeIn = (size: { w: number; h: number }, p: { x: number; y: number }, w: LayoutWindow | null) => {
    const into = w ? area(w) : { x: 0, y: 0, w: dims.width, h: dims.height };
    const s = { w: Math.min(size.w, into.w), h: Math.min(size.h, into.h) };
    const lines = w ? elementLines(layout, w, into.h, new Set()) : windowLines(layout, dims, currentPage, new Set());
    const at = snapBox({ x: p.x - s.w / 2, y: p.y - s.h / 2, ...s }, lines, tol, grid, w ?? into);
    return { ...clampInto({ x: at.x, y: at.y, ...s }, into), ...s, lines: at.lines };
  };

  interface Plan { view: DragView; drop?: () => void }
  const nothing: Plan = { view: {} };

  /* ── sections and blocks ── */

  const addWindow = (made: LayoutWindow, data?: Record<string, unknown>) => {
    // totals and signatures follow the last row by themselves, unless the table above has a frame of its own
    const own = layout.windows.some((t) => isList(t) && t.grow && !t.flow && !t.repeatOnEveryPage && (t.page ?? 1) === (made.page ?? 1) && t.y < made.y), w = made.lastPageOnly && !own ? { ...made, lastPageOnly: undefined } : made;
    dispatch({ type: 'add-window', window: w, data });
    select([{ windowId: w.id }]);
  };
  /** A new section or block that follows the mouse. */
  const planWindow = (label: string, size: { w: number; h: number }, create: (x: number, y: number) => LayoutWindow, opts: { type?: WindowType; data?: Record<string, unknown> } = {}): Plan => {
    const p = mouse();
    if (!p || p.y > dims.height) return { view: { chip: label } };
    const at = placeIn(size, p, null);
    const edge = pointer.current.alt ? null : pullToEdge(layout, currentPage, opts.type, at);
    // as wide as the margins: the mouse only decides the height
    const spot = { x: !pointer.current.alt && Math.abs(size.w - windowSize('TABLE', layout).width) < 1 ? freeSpot(layout, currentPage, size).x : at.x, y: at.y, ...(edge ? { y: edge.y } : {}) };
    return {
      view: { ghost: { ...spot, w: at.w, h: at.h, label }, guides: edge ? undefined : at.lines },
      drop: () => addWindow(create(round2(spot.x), round2(spot.y)), opts.data)
    };
  };

  /** A new table is as high as its rows from the beginning, so nothing below it has to move. */
  const highAsRows = (w: LayoutWindow, more?: Record<string, unknown>): LayoutWindow => {
    return w.flow && isList(w) ? { ...w, height: round2(rowsHeight(w, { ...sheet, data: toSourceMap(parseData(dataWith(sampleData, layout, w, more))) }, dims.height * 0.6)) } : w;
  };

  const newWindow = (type: WindowType) => {
    // a table or a list shows the first list of the data that is not on a page yet
    const def = windowSize(type, layout), list = type === 'TABLE' || type === 'SUBFORM' ? listForTable(sampleData, new Set(layout.windows.map((w) => w.binding))) : null, name = list ? labelFor(list.path) : t(SECTION_NAMES[type]);
    const made = (x: number, y: number): LayoutWindow => {
        const binding = type === 'TABLE' || type === 'SUBFORM' ? list?.path ?? nextTableBinding(layout) : undefined;
        const half = round2(def.width / 2);
        return windowInHouse({
          id: nextWindowId(layout), ...(type === 'FREE_SECTION' ? {} : { name }), type, x, y, ...def,
          ...(type === 'TABLE'
            ? { binding, grow: true, flow: true, ...tableLook(layout), columns: list ? columnsFor(list.rows, def.width) : [{ label: t('Column {n}', { n: 1 }), binding: 'col1', width: half }, { label: t('Column {n}', { n: 2 }), binding: 'col2', width: round2(def.width - half) }] }
            : type === 'SUBFORM'
              ? { binding, grow: true, flow: true, itemHeight: round2(18 * MM), template: list ? entryFor(list.rows, def.width) : [{ id: 'text1', type: 'TEXT' as const, x: 0, y: round2(2 * MM), width: round2(def.width * 0.6), binding: 'title', fontSize: 11, bold: true }, { id: 'text2', type: 'TEXT' as const, x: 0, y: round2(8 * MM), width: round2(def.width * 0.6), binding: 'text', fontSize: 10 }], itemSeparator: colors?.line ? '@line' : true }
              : { elements: [], flow: true }),
          ...(type === 'HEADER' || type === 'FOOTER' ? { repeatOnEveryPage: true } : {}),
          ...(type === 'TOTALS' ? { lastPageOnly: true } : {}), // below the last row when the table runs over several pages
          ...(currentPage > 1 && type !== 'HEADER' && type !== 'FOOTER' ? { page: currentPage } : {})
        }, house);
    };
    const { width, height } = highAsRows(made(0, 0));
    return { name, size: { w: width, h: height }, create: (x: number, y: number): LayoutWindow => ({ ...made(x, y), height }) };
  };

  /** A list of the data as a table. */
  const tableOf = (path: string, name: string, value: unknown) => {
    const empty = newWindow('TABLE'), w = highAsRows({ ...empty.create(0, 0), name, binding: path, columns: columnsFor(value, empty.size.w) });
    return { size: { w: w.width, h: w.height }, create: (x: number, y: number): LayoutWindow => ({ ...w, x, y }) };
  };

  const readyBlock = (key: string) => {
    const block = READY_BLOCKS.find((b) => b.key === key);
    if (!block) return null;
    const built = buildBlock(block, layout, house), { window: w, data } = fitToData(built.window, built.data, sampleData, new Set(layout.windows.map((x) => x.binding)));
    const { at, ...own } = w, rest = highAsRows({ ...own, x: 0, y: 0 }, data);
    return { label: t(block.label), type: rest.type, at, size: { w: rest.width, h: rest.height }, data, create: (x: number, y: number): LayoutWindow => ({ ...rest, x, y, ...(currentPage > 1 && !rest.repeatOnEveryPage ? { page: currentPage } : {}) }) };
  };

  const savedBlock = (id: string) => {
    const block = blocks.find((b) => b.ID === id);
    try {
      const w = fitWidth(JSON.parse(block!.windowJson) as LayoutWindow, dims, roomBetweenMargins(layout));
      return { label: block!.name, type: w.type, size: { w: w.width, h: w.height }, data: {}, create: (x: number, y: number): LayoutWindow => ({ ...w, id: nextWindowId(layout), x, y, page: currentPage > 1 && !w.repeatOnEveryPage ? currentPage : undefined }) };
    } catch { return null; }
  };
  const damaged = (label: string) => notify('error', t('The block "{name}" is damaged', { name: label }), t('Delete it and save the section as a block again.'));

  /* ── elements ── */

  /**
   * Puts a new element on the sheet: into the section under it, or into a new one on the
   * empty page. `box` is in page coordinates.
   */
  const addElement = (box: Box, into: LayoutWindow | undefined, create: (w: LayoutWindow) => LayoutElement, type: PaletteType, cut?: LayoutWindow, complete = false) => {
    if (into) {
      const made = { ...create(into), x: round2(box.x - into.x), y: round2(box.y - into.y) }, el = { ...made, y: landing(withChildren(into, [...childrenOf(into), made]), new Map([[made.id, made.y]]), sheet).get(made.id) };
      dispatch({ type: 'add-elements', items: [{ windowId: into.id, element: el }] });
      return onPlaced({ kind: 'element', windowId: into.id, elementId: el.id }, type, complete);
    }
    // a table whose empty part is used gets shorter; its rows continue on the next page as before
    const free = cut ? { ...layout, windows: layout.windows.map((w) => (w.id === cut.id ? { ...w, height: round2(box.y - w.y - MM) } : w)) } : layout;
    const w = sectionAround(free, currentPage, box);
    const el = { ...create(w), x: round2(box.x - w.x), y: round2(box.y - w.y) };
    dispatch({ type: 'update-items', add: [withChildren(w, [el])], windows: cut ? [{ id: cut.id, patch: { height: free.windows.find((x) => x.id === cut.id)!.height } }] : [] });
    onPlaced({ kind: 'element', windowId: w.id, elementId: el.id }, type, complete);
  };

  const planElement = (label: string, size: { w: number; h: number }, create: (w: LayoutWindow) => LayoutElement, type: PaletteType, complete = false): Plan => {
    const p = mouse();
    if (!p) return { view: { chip: label } };
    let w = windowAt(p, (o) => takes(o, { x: p.x - size.w / 2, y: p.y - size.h / 2, ...size })), cut: LayoutWindow | undefined;
    if (w?.type === 'TABLE') {
      const end = rowsEnd(w);
      if (p.y < end && COLUMN_TYPES.includes(type)) {
        const table = w, cols = w.columns ?? [];
        return {
          view: { chip: `${label} → ${t('new column')}`, into: w.id },
          drop: () => {
            dispatch({ type: 'update-window', id: table.id, patch: { columns: withColumn(cols, { label: t('Column {n}', { n: cols.length + 1 }), binding: freeColumn(cols), width: 0 }) } });
            select([{ windowId: table.id }]);
          }
        };
      }
      if (isNext(w)) return { view: { chip: label } };
      if (w.grow && p.y - size.h / 2 > end + MM && p.y - size.h / 2 - w.y > 20 * MM) cut = w;
      w = undefined;
    }
    const at = placeIn(size, p, w ?? null);
    return {
      view: { ghost: { x: at.x, y: at.y, w: at.w, h: at.h, label }, into: w?.id, guides: at.lines },
      drop: () => addElement(at, w, create, type, cut, complete)
    };
  };

  const elementOf = (type: PaletteType, extra: Partial<LayoutElement> = {}) => (w: LayoutWindow): LayoutElement =>
    inHouse(newElement(w, type, { ...(DATA_BOUND.includes(type) ? { binding: w.type === 'SUBFORM' ? freeName(w) : nextBinding(layout, { type: elementTypeOf(type) }) } : {}), ...(type === 'TEXT' ? { text: t('Text') } : type === 'PAGE_NUMBER' ? { text: t('Page {{page}} of {{pages}}') } : type === 'DIVIDER' ? { label: t('Title') } : type === 'CALLOUT' ? { text: t('Write a note here.') } : type === 'WATERMARK' ? { text: t('DRAFT') } : type === 'SIGNATURE' ? { label: t('Signature') } : {}), ...extra }, colors), house);
  const freeName = (w: LayoutWindow) => { const used = new Set(childrenOf(w).map((e) => e.binding)); let i = 1; while (used.has(`field${i}`)) i += 1; return `field${i}`; };

  /** In the entries of a list a field that is not one of theirs belongs to the document. */
  const fromDocument = (rows: string | null, create: (w: LayoutWindow) => LayoutElement) => (w: LayoutWindow) => (rows || w.type !== 'SUBFORM' ? create(w) : rescope(create(w), true));

  /** A field from the data tree: binds what it is dropped on, or creates an element or a table. */
  const planField = (path: string, isArray: boolean): Plan => {
    const label = labelFor(path.replace('[]', ''));
    const p = mouse();
    if (!p) return { view: { chip: label } };
    const w = windowAt(p);
    const { rows, field } = splitRowPath(path);
    const values = valuesAt(sampleData, path), value = values[0];

    if (isArray && !rows) {
      if (w && (w.type === 'TABLE' || w.type === 'SUBFORM')) {
        return {
          view: { chip: label, into: w.id },
          drop: () => {
            dispatch({ type: 'update-window', id: w.id, patch: { binding: path, ...(w.type === 'TABLE' && !w.columns?.some((c) => valueAt(sampleData, `${path}[].${c.binding}`) !== undefined) ? { columns: columnsFor(value, w.width) } : {}) } });
            select([{ windowId: w.id }]);
            notify('success', t('"{name}" now shows every entry of "{list}"', { name: sectionName(w), list: path }));
          }
        };
      }
      const made = tableOf(path, label, value);
      return planWindow(`${t('Table')}: ${label}`, made.size, made.create, { type: 'TABLE' });
    }
    if (isArray || field.includes('[]')) {
      return { view: { chip: label }, drop: () => notify('info', t('This list is inside another list'), t('Drag the outer list onto the page. The inner one becomes a nested table in it.')) };
    }

    // over the rows of a table: show it in the column under the mouse, or add one
    if (w?.type === 'TABLE' && (rows || p.y < rowsEnd(w))) {
      const cols = w.columns ?? [];
      const col = Number((document.elementsFromPoint(pointer.current.x, pointer.current.y)
        .map((e) => e.closest<HTMLElement>('[data-col]')).find((e) => e?.closest(`[data-window="${w.id}"]`)))?.dataset.col ?? -1);
      const empty = (i: number) => !cols[i]?.binding || valueAt(sampleData, `${w.binding}[].${cols[i].binding}`) === undefined || /^col\d+$/.test(cols[i].binding);
      const replace = col >= 0 && empty(col);
      return {
        view: { chip: `${label} → ${replace ? t('column "{name}"', { name: cols[col]?.label || col + 1 }) : t('new column')}`, into: w.id },
        drop: () => {
          if ((rows ?? '') !== (w.binding ?? '')) {
            return notify('info', t('"{field}" is not part of the rows of this table', { field }), t('The table shows the list "{list}". Use the fields below that list.', { list: w.binding ?? '-' }));
          }
          const { alignment, ...format } = formatFor(field, ...values);
          const mapped = { binding: field, ...format, ...(alignment ? { align: alignment } : {}) };
          dispatch({
            type: 'update-window', id: w.id,
            patch: { columns: replace ? cols.map((c, i) => (i === col ? { ...c, ...mapped, label } : c)) : withColumn(cols, { label, width: 0, ...mapped }, col >= 0 ? col + 1 : undefined) }
          });
          select([{ windowId: w.id }]);
        }
      };
    }
    if (rows && !(w?.type === 'SUBFORM' && w.binding === rows)) {
      return { view: { chip: label }, drop: () => notify('info', t('"{field}" belongs to the list "{list}"', { field, list: rows }), t('Drop it onto a table that shows "{list}", or drag the whole list onto the page.', { list: rows })) };
    }

    // over an element that shows data: bind it
    const over = w && childrenOf(w).slice().reverse().find((e) => {
      if (typeof e.x !== 'number' || typeof e.y !== 'number' || !['TEXT', 'IMAGE', 'QR_CODE', 'BARCODE'].includes(e.type)) return false;
      const s = elementSize(e);
      return p.x >= w.x + e.x && p.x <= w.x + e.x + s.w && p.y >= w.y + e.y && p.y <= w.y + e.y + s.h;
    });
    if (w && over) {
      const s = elementSize(over);
      // a text that was written by hand keeps its words, the field is added to them
      const words = over.type === 'TEXT' && !over.binding && over.text && over.text !== t('Text');
      return {
        view: { ghost: { x: w.x + over.x!, y: w.y + over.y!, w: s.w, h: s.h, label: words ? `+ ${label}` : label }, into: w.id },
        drop: () => {
          const name = w.type === 'SUBFORM' && !rows ? DOC + field : field, patch: Partial<LayoutElement> = words ? { text: `${over.text} ${tokenFor(name, ...values)}` }
            : { binding: name, ...(over.type === 'TEXT' ? { text: undefined, ...(over.format ? {} : formatFor(field, ...values)) } : over.type === 'IMAGE' ? { assetId: undefined, url: undefined } : {}) };
          dispatch({ type: 'update-element', windowId: w.id, elementId: over.id, patch });
          select([{ windowId: w.id, elementId: over.id }]);
        }
      };
    }
    // in a Totals section a field is a line: label on the left, value on the right
    const line = w?.type === 'TOTALS' ? { label, alignment: undefined } : {};
    const width = Math.min(w?.type === 'TOTALS' ? Infinity : 55 * MM, w ? contentWidth(w) : 55 * MM);
    const picture = isPicture(value);
    return picture
      ? planElement(label, paletteSize('IMAGE'), fromDocument(rows, elementOf('IMAGE', { binding: field })), 'IMAGE', true)
      : planElement(label, { w: width, h: 15 }, fromDocument(rows, elementOf('TEXT', { text: undefined, binding: field, width: round2(width), ...formatFor(field, ...values), ...line })), 'VALUE', true);
  };

  /* ── moving what is on the sheet ── */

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
      const x = el.x ?? dom?.offsetLeft ?? 0, y = el.y ?? dom?.offsetTop ?? 0, seen = typeof el.y === 'number' ? parseFloat(dom?.style.top ?? '') : y; // a longer text above may have pushed it down
      return [{ w, el, lift: (Number.isNaN(seen) ? y : seen) - y, box: { x: w.x + x, y: w.y + (Number.isNaN(seen) ? y : seen), w: s.w, h: s.h } }];
    });
    const keys = new Set([...windows.map((w) => keyOfItem({ windowId: w.id })), ...elements.map((e) => keyOfItem({ windowId: e.w.id, elementId: e.el.id }))]);
    const raw = { x: delta.x / zoom, y: delta.y / zoom };
    if (!keys.size || (!raw.x && !raw.y)) return nothing;

    if (windows.length) {
      const here = windows.filter((w) => !isNext(w)), b = boundsOf((here.length ? here : windows).map((w) => ({ x: w.x, y: w.y, w: w.width, h: w.height })));
      const below = !here.length && b.y + raw.y + b.h / 2 > dims.height; // as long as it stays on the next page it only moves sideways
      const at = snapBox({ ...b, x: b.x + raw.x, y: b.y + raw.y }, windowLines(layout, dims, currentPage, inMoving), tol, grid && !pointer.current.alt);
      const to = clampInto({ x: at.x, y: at.y, w: b.w, h: b.h }, { x: 0, y: 0, w: dims.width, h: dims.height });
      const dx = to.x - b.x, dy = below ? 0 : to.y - b.y;
      return {
        view: { moving: { keys, dx, dy }, guides: below ? undefined : shownLines(at, to) },
        drop: () => {
          if (!dx && !dy) return;
          const patches = windows.map((w) => ({ id: w.id, patch: { ...(dx ? { x: round2(w.x + dx) } : {}), ...(dy && !(here.length && isNext(w)) ? { y: round2(w.y + dy) } : {}) } }));
          const { chosen, ...rest } = carry({ ...layout, windows: layout.windows.map((w) => ({ ...w, ...patches.find((x) => x.id === w.id)?.patch })) }, elements, dx, dy);
          dispatch({ type: 'update-items', windows: patches, ...rest });
          if (rest.add.length) select([...windows.map((w) => ({ windowId: w.id })), ...chosen]);
        }
      };
    }

    const sources = new Set(elements.map((e) => e.w.id));
    const home = elements[0].w;
    const p = mouse();
    const b = boundsOf(elements.map((e) => e.box));
    const moved = { ...b, x: b.x + raw.x, y: b.y + raw.y };
    // Elements from one section can go to another one or to the empty page, where they get a section of their own.
    const over = p ? windowAt(p, (w) => w.type !== 'TABLE' && takes(w, moved)) : undefined;
    const homeIsStage = home.locked || isBackdrop(layout, home);
    const stays = p && ((contains(home, p) && takes(home, moved)) || homeIsStage);
    const target = sources.size === 1 ? (over ?? (stays || !p ? home : null)) : null;
    const loose = sources.size === 1 && !target; // on its way to the empty page
    const except = new Set(elements.filter((e) => e.w.id === target?.id).map((e) => e.el.id));
    let to: { x: number; y: number };
    let guides: DragView['guides'];
    const snap = grid && !pointer.current.alt;
    if (target) {
      const at = snapBox(moved, elementLines(layout, target, contentHeight(target), except), tol, snap, target);
      to = clampInto({ x: at.x, y: at.y, w: b.w, h: b.h }, area(target));
      guides = shownLines(at, to);
    } else {
      const at = snapBox(moved, windowLines(layout, dims, currentPage, new Set()), tol, snap);
      to = clampInto({ x: at.x, y: at.y, w: b.w, h: b.h }, { x: 0, y: 0, w: dims.width, h: dims.height });
      guides = loose ? shownLines(at, to) : undefined;
    }
    const dx = to.x - b.x, dy = to.y - b.y;
    return {
      view: { moving: { keys, dx, dy }, into: target && target.id !== home.id ? target.id : undefined, guides },
      drop: () => {
        if (!target) {
          if (!dx && !dy) return;
          const { chosen, ...rest } = carry(layout, elements, dx, dy, loose);
          dispatch({ type: 'update-items', ...rest });
          return select(chosen);
        }
        const taken: string[] = [];
        const patches = landed(target, elements.map(({ w, el, box, lift }) => {
          const patch = clampRel(target, { ...box, x: box.x + dx, y: box.y + dy });
          if (target.id === w.id) return { windowId: w.id, id: el.id, el, lift, patch };
          const clash = childrenOf(target).some((e) => e.id === el.id);
          const newId = clash ? nextElementId(target, el.type, taken) : el.id;
          taken.push(newId);
          return { windowId: w.id, id: el.id, el, patch, to: target.id, newId };
        }));
        if (!dx && !dy && !patches.some((x) => 'to' in x)) return;
        dispatch({ type: 'update-items', elements: patches });
        if (target.id !== home.id) select(patches.map((x) => ({ windowId: target.id, elementId: ('newId' in x && x.newId) || x.id })));
      }
    };
  };
  /**
   * Elements that move by the same distance without a section to go to. They stay in theirs when they fit there; otherwise, or when they
   * are pulled out of it (`out`), they get an automatic section of their own at the new place.
   */
  const carry = (now: Layout, elements: { w: LayoutWindow; el: LayoutElement; box: Box; lift: number }[], dx: number, dy: number, out = false) => {
    const at = (b: Box) => ({ ...b, x: b.x + dx, y: b.y + dy }), groups = [...new Set(elements.map((e) => e.w))].map((w) => ({ w, list: elements.filter((e) => e.w === w) }));
    const stays = (w: LayoutWindow, b: Box) => isList(w) || w.locked || isNext(w) || isBackdrop(layout, w) || fits(b, area(w));
    const leaves = groups.filter(({ w, list }) => out || !stays(w, boundsOf(list.map((e) => at(e.box)))));
    const gone = new Set(leaves.filter(({ w, list }) => w.auto && childrenOf(w).length === list.length).map(({ w }) => w.id)); // their room is free again
    const add: LayoutWindow[] = [], moves: Move[] = [], chosen: ItemRef[] = [];
    for (const { w, list } of groups) {
      const own = leaves.some((g) => g.w === w) ? sectionAround({ ...now, windows: [...now.windows, ...add] }, currentPage, boundsOf(list.map((e) => at(e.box))), gone) : null;
      if (own) add.push(own);
      moves.push(...landed(own ?? w, list.map(({ el, box, lift }) => {
        const b = at(box);
        return { windowId: w.id, id: el.id, el, ...(own ? { to: own.id, patch: { x: round2(b.x - own.x), y: round2(b.y - own.y) } } : { lift, patch: clampRel(w, b) }) };
      })));
      chosen.push(...list.map(({ el }) => ({ windowId: own?.id ?? w.id, elementId: el.id })));
    }
    return { add, elements: moves, chosen };
  };
  interface Move { windowId: string; id: string; to?: string; newId?: string; patch: { x: number; y: number } }
  /** The moves of elements into `w` with the places they need in the design to be seen where they were dropped. */
  const landed = (w: LayoutWindow, moves: (Move & { el: LayoutElement; lift?: number })[]): Move[] => {
    const name = (m: Move) => m.newId ?? m.id, here = new Set(moves.filter((m) => !m.to).map((m) => m.id));
    const all = withChildren(w, [...childrenOf(w).filter((e) => !here.has(e.id)), ...moves.map((m) => ({ ...m.el, id: name(m), ...m.patch }))]);
    const at = landing(all, new Map(moves.map((m) => [name(m), m.patch.y])), sheet);
    return moves.map(({ el: _el, lift = 0, ...m }) => ({ ...m, patch: { x: m.patch.x, y: isList(w) ? round2(m.patch.y - lift) : at.get(name(m))! } }));
  };

  /** Page box -> position inside the section, fully visible if it fits. */
  const clampRel = (w: LayoutWindow, b: Box) => {
    const at = clampInto(b, area(w));
    return { x: round2(at.x - w.x), y: round2(at.y - w.y) };
  };

  const plan = (e: DragMoveEvent | DragEndEvent): Plan => {
    if (readOnly) return nothing;
    const id = String(e.active.id);
    const arg = id.slice(id.indexOf(':') + 1);
    if (id.startsWith('new-page:')) return { view: { chip: t(PAGE_THINGS[arg as PageThing]) }, drop: () => mouse() && onPageThing(arg as PageThing) };
    if (id.startsWith('new-window:')) {
      const made = newWindow(arg as WindowType);
      return planWindow(made.name, made.size, made.create, { type: arg as WindowType });
    }
    if (id.startsWith('new-el:')) return planElement(t(typeName(arg)), paletteSize(arg as PaletteType), elementOf(arg as PaletteType), arg as PaletteType);
    if (id.startsWith('new-icon:')) return planElement(t('Icon'), paletteSize('ICON'), elementOf('ICON', { icon: arg }), 'ICON');
    if (id.startsWith('new-ready:')) {
      const b = readyBlock(arg);
      return b ? planWindow(b.label, b.size, b.create, { type: b.type, data: b.data }) : nothing;
    }
    if (id.startsWith('new-block:')) {
      const b = savedBlock(arg), name = blocks.find((x) => x.ID === arg)?.name ?? '';
      return b ? planWindow(b.label, b.size, b.create, { type: b.type, data: b.data }) : { view: { chip: name }, drop: () => damaged(name) };
    }
    if (id.startsWith('field:')) return planField(arg.slice(arg.indexOf(':') + 1), arg.startsWith('array'));
    if (id.startsWith('win:')) return planMove({ windowId: arg }, e.delta);
    if (id.startsWith('el:')) {
      const i = arg.indexOf(':');
      return planMove({ windowId: arg.slice(0, i), elementId: arg.slice(i + 1) }, e.delta);
    }
    return nothing;
  };

  /** A palette entry or a field was clicked: put it where it makes sense, without dragging. */
  const insert = (id: string, extra?: Partial<LayoutElement>, at?: { x: number; y: number }) => {
    if (readOnly) return;
    const arg = id.slice(id.indexOf(':') + 1);
    if (id.startsWith('new-page:')) return onPageThing(arg as PageThing);
    const windowAtSpot = (size: { w: number; h: number }, type: WindowType, create: (x: number, y: number) => LayoutWindow, data?: Record<string, unknown>, fixed?: [number, number]) => {
      const spot = freeSpot(layout, currentPage, size, type);
      // the address window has a place of its own on A4 letters
      const own = fixed && dims.width > 590 && dims.width < 600 ? { x: fixed[0] * MM, y: fixed[1] < 0 ? spot.y : fixed[1] * MM } : null;
      const free = own && isFree(layout, currentPage, { ...own, ...size }), to = free ? own : spot;
      const w = create(round2(to.x), round2(to.y));
      addWindow(w, data);
      if (!free && spot.full) notify('info', t('This page is full'), t('The new section lies on top of the others. Move it, or put it on a page of its own.'), w.repeatOnEveryPage ? undefined : { label: t('To a new page'), run: () => { dispatch({ type: 'pages', op: 'insert', page: currentPage, take: { id: w.id, y: round2(freeSpot({ ...layout, windows: layout.windows.filter((x) => x.repeatOnEveryPage) }, 1, size, type).y) } }); goToPage(currentPage + 1); select([{ windowId: w.id }]); } });
    };
    if (id.startsWith('new-window:')) { const made = newWindow(arg as WindowType); return windowAtSpot(made.size, arg as WindowType, made.create); }
    if (id.startsWith('new-ready:')) { const b = readyBlock(arg); return b ? windowAtSpot(b.size, b.type, b.create, b.data, b.at) : undefined; }
    if (id.startsWith('new-block:')) { const b = savedBlock(arg); return b ? windowAtSpot(b.size, b.type, b.create, b.data) : damaged(blocks.find((x) => x.ID === arg)?.name ?? ''); }

    const complete = !!extra || id.startsWith('field:');
    let type: PaletteType, create: (w: LayoutWindow) => LayoutElement, size: { w: number; h: number };
    if (id.startsWith('field:')) {
      const path = arg.slice(arg.indexOf(':') + 1), { rows, field } = splitRowPath(path), values = valuesAt(sampleData, path), value = values[0];
      if (arg.startsWith('array') && !rows) { const made = tableOf(path, labelFor(path), value); return windowAtSpot(made.size, 'TABLE', made.create); }
      const home = selected.length ? win(selected[selected.length - 1].windowId) : undefined;
      if (rows && home?.type === 'TABLE' && home.binding === rows) {
        const { alignment, ...format } = formatFor(field, ...values);
        return dispatch({ type: 'update-window', id: home.id, patch: { columns: withColumn(home.columns ?? [], { label: labelFor(field), binding: field, width: 0, ...format, ...(alignment ? { align: alignment } : {}) }) } });
      }
      if (rows && !(home?.type === 'SUBFORM' && home.binding === rows)) return notify('info', t('"{field}" belongs to the list "{list}"', { field, list: rows }), t('Select a table that shows "{list}" first, or add the whole list.', { list: rows }));
      type = 'VALUE'; size = { w: 55 * MM, h: 15 };
      create = fromDocument(rows, elementOf('TEXT', { text: undefined, binding: field, ...formatFor(field, ...values), ...(home?.type === 'TOTALS' ? { label: labelFor(field), alignment: undefined, width: home.width } : {}) }));
    } else {
      type = id.startsWith('new-icon:') ? 'ICON' : arg as PaletteType;
      size = { ...paletteSize(type), ...(extra?.width ? { w: extra.width } : {}), ...(extra?.height ? { h: extra.height } : {}) };
      create = elementOf(type, { ...(id.startsWith('new-icon:') ? { icon: arg } : {}), ...extra });
    }
    if (at) {
      const over = windowAt(at, (w) => w.type !== 'TABLE');
      const b = placeIn(size, at, over ?? null);
      return addElement(b, over, create, type, undefined, complete);
    }
    // below the other elements of the selected section, otherwise below everything on the page
    const home = selected.length ? win(selected[selected.length - 1].windowId) : undefined;
    const into = home && home.type !== 'TABLE' && !home.locked && !isBackdrop(layout, home) && onPage(home, currentPage) ? home : undefined;
    const room = into && roomIn(into, size);
    if (into && room) return addElement({ x: into.x + room.x, y: into.y + room.y, ...size }, into, create, type, undefined, complete);
    const spot = freeSpot(layout, currentPage, size, undefined, rowsEnd), below = visible.find((w) => w.type === 'TABLE' && w.grow && spot.y > w.y + 20 * MM && spot.y < w.y + w.height && spot.x < w.x + w.width && spot.x + size.w > w.x);
    return addElement({ x: spot.x, y: spot.y, ...size }, undefined, create, type, below, complete);
  };

  return {
    sensors,
    drag: view,
    insert,
    onDragMove: (e: DragMoveEvent) => setView(plan(e).view),
    onDragEnd: (e: DragEndEvent) => { const p = plan(e); setView(null); p.drop?.(); },
    onDragCancel: () => setView(null)
  };
}

type Columns = NonNullable<LayoutWindow['columns']>;
/** Adds a column and makes room for it: the others give up a fair share, the table keeps its width. */
export function withColumn(cols: Columns, column: Columns[number], index = cols.length): Columns {
  const total = cols.reduce((a, c) => a + (c.width || 60), 0) || 400;
  const width = column.width || round2(Math.max(40, total / (cols.length + 1)) * 0.8);
  const k = (total - width) / total;
  const out = cols.map((c) => ({ ...c, width: round2((c.width || 60) * k) }));
  out.splice(index, 0, { ...column, width });
  return out;
}
export const freeColumn = (cols: Columns): string => { const used = new Set(cols.map((c) => c.binding)); let i = cols.length + 1; while (used.has(`col${i}`)) i += 1; return `col${i}`; };
