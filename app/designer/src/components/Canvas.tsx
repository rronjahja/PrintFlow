import { useDraggable } from '@dnd-kit/core';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { assetUrl } from '../core/api';
import { t, tn } from '../core/i18n';
import { artSize, boxEnds, ready, rowsOf, SheetContext, stackLines, useSheet, withEnds, withRules, type Ready } from '../core/sheet';
import { isLight, resolveColor } from '../core/theme';
import type { Layout, LayoutElement, LayoutWindow, Selection } from '../core/types';
import { childrenOf, contentHeight, contentWidth, entryAt, growsWithText, isBoxed, isTextual, pageDims, pageMargin, perRow, sectionName, subformItemHeight } from '../core/types';
import { fmtNumber, fmtSize, gridLine, round2, toUnit, useUnit } from '../core/units';
import { pageWatermark } from '../core/page-watermark';
import type { DragView } from '../hooks/useDesignerDnd';
import { buildOf, elementLines, fontStack, onPage, snapEdge, toGrid, topShift, windowLines, type Box } from '../utils/geometry';
import { lineStep } from '../utils/measure';
import { cutTexts, listLines } from '../core/rows';
import { flowLists, nextPages, pageTop } from '../utils/flow';
import { isBackdrop } from '../utils/placing';
import { ElementArt, Painted } from './Art';
import { PageWatermarkOverlay } from './PageWatermarkOverlay';
import { Rulers } from './Rulers';
import { TableArt, useTable } from './TableArt';
import { Icon } from './ui';

/**
 * The sheet: the document as it will be printed, with the sample data, and everything that
 * can be done to it with the mouse. Sizes inside the sheet are points; it is scaled as a whole.
 */

/* ── typing on the sheet ────────────────────────────────────────────────── */

/** Inserts text where the cursor is; set while a text is being edited. */
export const textCursor: { insert: ((text: string) => void) | null; /** ends the editing and keeps the text */ done: (() => void) | null; /** the list whose entries the text belongs to */ list: string | null } = { insert: null, done: null, list: null };

/** Enter or Escape finishes, Shift+Enter starts a new line. Undo brings the old text back. */
function InlineEditor({ el, color, list, onDone }: { el: LayoutElement; color: string; list: string | null; onDone: (text: string) => void }) {
  const [text, setText] = useState(el.text ?? '');
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const latest = useRef(text);
  latest.current = text;
  const done = useRef(false);
  const fs = el.fontSize ?? (el.type === 'CALLOUT' ? 10 : 10), note = el.type === 'CALLOUT', pad = note ? el.padding ?? 8 : isBoxed(el) ? el.padding ?? 0 : 0, side = note ? pad + (el.accentWidth ?? 3) : pad;
  const line = note ? buildOf(el).line : lineStep(1, el), shift = topShift(el, line);
  const finish = () => { if (!done.current) { done.current = true; onDone(latest.current); } };
  const fit = () => { const n = ref.current; if (n) { n.style.height = '0'; n.style.height = `${n.scrollHeight}px`; if (!el.width) { n.style.width = '0'; n.style.width = `${Math.max(40, n.scrollWidth + 4)}px`; } } };
  useLayoutEffect(fit, [text]);
  useEffect(() => {
    const n = ref.current!;
    n.focus({ preventScroll: true });
    n.select();
    textCursor.insert = (add) => {
      const a = n.selectionStart, b = n.selectionEnd, next = latest.current.slice(0, a) + add + latest.current.slice(b);
      setText(next);
      requestAnimationFrame(() => { n.focus(); n.setSelectionRange(a + add.length, a + add.length); });
    };
    textCursor.done = finish;
    textCursor.list = list;
    // while somebody looks for a field on the left the text stays open; a click anywhere else ends it
    const outside = (e: PointerEvent) => { const at = e.target as HTMLElement; if (!n.contains(at) && !at.closest('[data-keep-editing]')) finish(); };
    window.addEventListener('pointerdown', outside, true);
    return () => { textCursor.insert = null; textCursor.done = null; textCursor.list = null; window.removeEventListener('pointerdown', outside, true); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <textarea
      ref={ref}
      className="inline-edit"
      aria-label={t('Text')}
      rows={1}
      value={text}
      wrap={el.width ? 'soft' : 'off'}
      style={{
        fontFamily: fontStack(el.fontFamily), fontSize: fs, fontWeight: el.bold ? 700 : 400, fontStyle: el.italic ? 'italic' : undefined, letterSpacing: el.letterSpacing || undefined,
        color, background: isLight(color) ? 'rgba(24, 30, 42, 0.9)' : 'rgba(255, 255, 255, 0.9)', textAlign: el.alignment, lineHeight: line, left: side, top: pad + shift * fs, width: el.width ? el.width - side - pad : 60
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onChange={(e) => setText(e.target.value)}
      onBlur={(e) => { if (!(e.relatedTarget as HTMLElement | null)?.closest?.('[data-keep-editing]')) finish(); }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Escape') { e.preventDefault(); finish(); }
      }}
    />
  );
}

/* ── elements ───────────────────────────────────────────────────────────── */

/** What the mouse does on the sheet. The canvas decides, the views only report. */
interface Pointers {
  /** returns true when the item may be dragged */
  down: (e: React.PointerEvent, windowId: string, elementId?: string) => boolean;
  double: (windowId: string, elementId?: string) => void;
  menu: (e: React.MouseEvent, windowId: string, elementId?: string, col?: number) => void;
  edited: (windowId: string, elementId: string, text: string) => void;
  column: (windowId: string, col: number) => void;
  columns: (windowId: string, columns: NonNullable<LayoutWindow['columns']>, gesture: string) => void;
  itemHeight: (windowId: string, height: number, gesture: string) => void;
}

const ElementView = memo(function ElementView({ win, r, scope, selected, dx, dy, editing, readOnly, pointers }: {
  win: LayoutWindow; r: Ready; scope: unknown; selected: boolean; /** while it is being dragged */ dx?: number; dy?: number; editing: boolean; readOnly: boolean; pointers: Pointers;
}) {
  const s = useSheet(), { el } = r;
  const { listeners, setNodeRef } = useDraggable({ id: `el:${win.id}:${el.id}`, disabled: readOnly || editing });
  const { w, h } = artSize(r), moving = dx !== undefined, turn = el.rotation && el.type !== 'POLYGON' ? `rotate(${el.rotation}deg)` : '';
  return (
    <div
      ref={setNodeRef}
      data-el={`${win.id}:${el.id}`}
      data-type={el.type}
      data-w={w}
      data-h={h}
      data-r={turn ? el.rotation : undefined}
      className={`el${readOnly ? '' : ' draggable'}${selected ? ' selected' : ''}${moving ? ' moving' : ''}${r.faded ? ' faded' : ''}${r.shown.state === 'empty' ? ' no-content' : ''}`}
      style={{
        left: el.x ?? 0, top: (el.y ?? 0) + r.dy, width: Math.max(1, w), height: Math.max(1, h),
        transform: `${moving ? `translate(${dx}px, ${dy}px) ` : ''}${turn}` || undefined
      }}
      onPointerDown={(e) => { e.stopPropagation(); if (pointers.down(e, win.id, el.id)) listeners?.onPointerDown(e); }}
      onDoubleClick={(e) => { e.stopPropagation(); pointers.double(win.id, el.id); }}
      onContextMenu={(e) => pointers.menu(e, win.id, el.id)}
    >
      {editing ? <InlineEditor el={el} color={resolveColor(el.color, s.theme) ?? '#111111'} list={win.type === 'SUBFORM' ? win.binding ?? null : null} onDone={(text) => pointers.edited(win.id, el.id, text)} /> : <ElementArt r={r} scope={scope} />}
      {(el.type === 'BACKGROUND' || el.type === 'PAGE_BORDER' || (el.type === 'WATERMARK' && el.fullPage)) && <span className="page-chip">{t(el.type === 'BACKGROUND' ? 'Page background' : el.type === 'WATERMARK' ? 'Watermark' : 'Page border')}</span>}
    </div>
  );
});

/** Moves something while the mouse button is down. */
function follow(move: (e: PointerEvent) => void, end?: (e: PointerEvent) => void): void {
  const up = (e: PointerEvent) => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); end?.(e); };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

/* ── tables ─────────────────────────────────────────────────────────────── */

function TableView({ win, zoom, selectedCol, readOnly, pointers }: { win: LayoutWindow; zoom: number; selectedCol: number | null; readOnly: boolean; pointers: Pointers }) {
  const table = useTable(win), cols = win.columns ?? [], [renaming, setRenaming] = useState<number | null>(null);
  const body = Math.min(win.height, table.end), total = cols.reduce((a, c) => a + (c.width || 60), 0) || 1;

  /** Drags the border between two columns; the others keep their width. */
  const startColResize = (e: React.PointerEvent, i: number) => {
    e.stopPropagation(); e.preventDefault();
    const x0 = e.clientX, a = cols[i].width || 60, b = cols[i + 1].width || 60, per = total / (win.width * zoom), gesture = `col:${win.id}:${i}:${e.timeStamp}`;
    follow((ev) => {
      const d = round2(Math.max(10 - a, Math.min(b - 10, (ev.clientX - x0) * per)));
      pointers.columns(win.id, cols.map((c, j) => (j === i ? { ...c, width: round2(a + d) } : j === i + 1 ? { ...c, width: round2(b - d) } : c)), gesture);
    });
  };
  let x = 0;
  return (
    <>
      <TableArt win={win} table={table} />
      <div className="tbl-hit" data-head={table.head} style={{ height: body }}>
        {cols.map((c, i) => {
          const left = x, w = table.widths[i];
          x += w;
          return (
            <div
              key={i} data-col={i} className={`tbl-col${selectedCol === i ? ' on' : ''}`} style={{ left, width: w }}
              onClick={(e) => { e.stopPropagation(); pointers.column(win.id, i); }}
              onDoubleClick={(e) => { e.stopPropagation(); if (!readOnly) setRenaming(i); }}
              onContextMenu={(e) => pointers.menu(e, win.id, undefined, i)}
            >
              {renaming === i && (
                <input
                  className="col-rename" autoFocus defaultValue={c.label} aria-label={t('Title of the column')}
                  style={{ height: Math.max(14, table.head || 16), fontFamily: fontStack(win.tableStyle?.fontFamily), textAlign: c.align }}
                  onFocus={(e) => e.target.select()}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  onBlur={(e) => { setRenaming(null); if (e.target.value !== c.label) pointers.columns(win.id, cols.map((k, j) => (j === i ? { ...k, label: e.target.value } : k)), `rename:${e.timeStamp}`); }}
                  onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') (e.target as HTMLInputElement).value = c.label; if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }}
                />
              )}
              {!readOnly && i < cols.length - 1 && <span className="col-edge" onPointerDown={(e) => startColResize(e, i)} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} />}
            </div>
          );
        })}
      </div>
      {table.hidden > 0 && <span className={`tbl-more${win.grow ? '' : ' bad'}${win.flow ? ' under' : ''}`}>{win.grow ? tn(table.hidden, '{n} more row follows in the PDF', '{n} more rows follow in the PDF') : tn(table.hidden, '{n} more row does not fit and will be missing', '{n} more rows do not fit and will be missing')}</span>}
    </>
  );
}

/* ── sections ───────────────────────────────────────────────────────────── */

const NO_ELEMENTS: readonly string[] = [];

const WindowView = memo(function WindowView({ win, zoom, backdrop, selected, selectedEls, moving, movingEls, dx, dy, into, editing, readOnly, pointers, selectedCol }: {
  win: LayoutWindow;
  zoom: number;
  /** as large as the page: everything passes through it */
  backdrop: boolean;
  selected: boolean;
  /** IDs of the selected elements, joined: compared by value */
  selectedEls: string;
  /** the section itself is being dragged */
  moving: boolean;
  /** elements of this section that are being dragged, and how far */
  movingEls: string;
  dx?: number;
  dy?: number;
  into: boolean;
  editing: string | null;
  readOnly: boolean;
  pointers: Pointers;
  selectedCol: number | null;
}) {
  const s = useSheet(), { item: shown, faded } = withRules(win, s.data, s), list = win.type === 'SUBFORM';
  const { listeners, setNodeRef } = useDraggable({ id: `win:${win.id}`, disabled: readOnly || !!win.locked });
  const entries = list ? rowsOf(win, s) : [], scope = list ? entries[0] ?? {} : s.data;
  const names = s.names || (list && !entries.length);
  const chosen = selectedEls ? selectedEls.split('|') : NO_ELEMENTS, dragged = movingEls ? movingEls.split('|') : NO_ELEMENTS;
  // the entries stand in lines, and with long texts a line may be higher than the others
  const itemH = list ? subformItemHeight(win) : 0, itemW = contentWidth(win), lineOf = useMemo(() => (list ? listLines(win, s, win.height) : []), [list, win, s]), count = Math.max(1, Math.min(120, entries.length, lineOf.length * perRow(win)));
  // side by side the boxes of a line have the same height
  const ends = useMemo(() => (win.flow && list && !names && perRow(win) > 1 ? lineOf.map((_, l) => boxEnds(entries.slice(l * perRow(win), (l + 1) * perRow(win)).map((e) => ready(win, e, s)))) : []), [win, s, list, names, lineOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const items = useMemo(() => (win.type === 'TABLE' ? [] : withEnds(ready(win, scope, names ? { ...s, names } : s), ends[0])), [win, scope, s, names, ends]), lines = stackLines(win, items);
  const spot = (i: number) => { const line = lineOf[Math.floor(i / perRow(win))] ?? { top: 0, height: itemH }; return { x: entryAt(win, i).x, y: line.top, height: line.height }; };
  const empty = win.type !== 'TABLE' && !childrenOf(win).length, beyond = useMemo(() => !names && growsWithText(win) && cutTexts(win, s).length > 0, [win, s, names]);
  const through = win.auto || backdrop || win.locked;

  const startItemResize = (e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault();
    const y0 = e.clientY, gesture = `item:${win.id}:${e.timeStamp}`;
    follow((ev) => pointers.itemHeight(win.id, Math.max(8, Math.min(win.flow ? Infinity : win.height, toGrid(itemH + (ev.clientY - y0) / zoom, false))), gesture));
  };
  const separator = ({ x, y, height }: { x: number; y: number; height: number }) => win.itemSeparator && <i className="item-line" style={{ left: x, width: itemW, top: y + height - 1, background: resolveColor(win.itemSeparator === true ? '#dddddd' : win.itemSeparator, s.theme) ?? '#dddddd' }} />;

  return (
    <div
      ref={setNodeRef}
      data-window={win.id}
      className={`win t-${win.type}${win.auto ? ' auto' : ''}${win.flow ? ' flow' : ''}${through ? ' through' : ''}${selected ? ' selected' : ''}${chosen.length ? ' active' : ''}${editing ? ' typing' : ''}${empty ? ' is-empty' : ''}${moving ? ' moving' : ''}${dragged.length ? ' holds-moving' : ''}${into ? ' drop-into' : ''}${faded ? ' faded' : ''}${win.y * zoom < 20 ? ' tag-inside' : ''}`}
      style={{ left: win.x, top: win.y, width: win.width, height: win.height, transform: moving ? `translate(${dx}px, ${dy}px)` : undefined }}
      onPointerDown={(e) => { e.stopPropagation(); if (pointers.down(e, win.id)) listeners?.onPointerDown(e); }}
      onDoubleClick={(e) => { e.stopPropagation(); pointers.double(win.id); }}
      onContextMenu={(e) => pointers.menu(e, win.id)}
    >
      {(shown.background || (shown.borderWidth ?? 0) > 0) && (
        <svg className="art" width={win.width} height={win.height}><rect width={win.width} height={win.height} rx={shown.cornerRadius ?? 0} fill={resolveColor(shown.background, s.theme) ?? 'none'} stroke={shown.borderWidth ? resolveColor(shown.borderColor, s.theme) ?? '#333333' : 'none'} strokeWidth={shown.borderWidth} /></svg>
      )}
      {!win.auto && (
        <span className="win-tag">
          <Icon name={win.type === 'HEADER' ? 'header' : win.type === 'FOOTER' ? 'footer' : win.type === 'TABLE' ? 'table' : win.type === 'TOTALS' ? 'totals' : list ? 'list' : 'section'} size={12} />
          {win.name || t(sectionName(win))}
          {win.repeatOnEveryPage && <small>{t('every page')}</small>}
          {win.lastPageOnly && <small>{t('last page')}</small>}
          {win.locked && <Icon name="lock" size={11} />}
          {(win.visibleIf || win.rules?.length) && <Icon name="condition" size={11} />}
        </span>
      )}
      <div className="win-body">
        {lines.length > 0 && <svg className="art" width={win.width} height={win.height}>{lines.map((l, i) => <path key={i} d={`M${l.x} ${l.y}h${l.w}`} stroke={l.color} strokeWidth={l.thick} />)}</svg>}
        {win.type === 'TABLE' ? <TableView win={win} zoom={zoom} selectedCol={selectedCol} readOnly={readOnly} pointers={pointers} /> : items.map((r) => (
          <ElementView key={r.el.id} win={win} r={r} scope={scope} selected={chosen.includes(r.el.id)} dx={dragged.includes(r.el.id) ? dx : undefined} dy={dragged.includes(r.el.id) ? dy : undefined} editing={editing === r.el.id} readOnly={readOnly} pointers={pointers} />
        ))}
        {empty && <span className="empty-note">{list ? t('Drop the fields of one entry here') : t('Drop something here')}</span>}
        {list && !names && Array.from({ length: count - 1 }, (_, i) => <ItemCopy key={i} win={win} entry={entries[i + 1]} ends={ends[Math.floor((i + 1) / perRow(win))]} x={spot(i + 1).x} y={spot(i + 1).y} />)}
        {list && Array.from({ length: count }, (_, i) => <span key={`l${i}`}>{separator(spot(i))}</span>)}
        {list && perRow(win) > 1 && <i className="item-frame" style={{ width: itemW, height: spot(0).height }} />}
        {list && !readOnly && <span className="item-edge" style={{ top: itemH, width: itemW }} data-tip={t('Drag to change the height of one entry')} onPointerDown={startItemResize} />}
      </div>
      {beyond && <span className="tbl-more bad">{t('No room for more: the last lines are missing in the PDF')}</span>}
      {list && entries.length > count && <span className={`tbl-more${win.grow ? '' : ' bad'}${win.flow ? ' under' : ''}`}>{win.grow ? tn(entries.length - count, '{n} more entry follows in the PDF', '{n} more entries follow in the PDF') : tn(entries.length - count, '{n} more entry does not fit and will be missing', '{n} more entries do not fit and will be missing')}</span>}
    </div>
  );
});

/** The second, third ... entry of a repeating list, as it will be printed. */
const ItemCopy = memo(function ItemCopy({ win, entry, ends, x, y }: { win: LayoutWindow; entry: unknown; ends?: Record<string, number>; x: number; y: number }) {
  const s = useSheet(), items = useMemo(() => withEnds(ready(win, entry, s), ends), [win, entry, s, ends]);
  return (
    <div className="item-copy" style={{ left: x, top: y }}>
      {items.filter((r) => !r.faded && typeof r.el.x === 'number').map((r) => { const { w, h } = artSize(r); return <div key={r.el.id} className="el" style={{ left: r.el.x, top: (r.el.y ?? 0) + r.dy, width: w, height: h, transform: r.el.rotation && r.el.type !== 'POLYGON' ? `rotate(${r.el.rotation}deg)` : undefined }}><ElementArt r={r} scope={entry} /></div>; })}
    </div>
  );
});

/* ── the frame around what is selected, drawn above everything ──────────── */

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
export type Handle = (typeof HANDLES)[number];
const WIDTH_ONLY: readonly Handle[] = ['w', 'e']; // the rows decide how high it is
function handlesFor(el?: LayoutElement): readonly Handle[] {
  if (!el) return HANDLES;
  if (el.type === 'LINE') return el.orientation === 'vertical' ? ['n', 's'] : ['w', 'e'];
  if (isTextual(el.type) && !(isBoxed(el) && el.height)) return ['nw', 'ne', 'e', 'se', 'sw', 'w']; // the height follows from the text; corners change its size
  return HANDLES;
}
/** In page coordinates; x and y are the upper left corner before the rotation. */
type Frame = Box & { turn: number; section: boolean };

function measureFrames(sheet: HTMLElement, keys: string[], zoom: number): Frame[] {
  const base = sheet.getBoundingClientRect();
  return keys.flatMap((k) => {
    const section = k.startsWith('w:'), node = sheet.querySelector<HTMLElement>(section ? `[data-window="${k.slice(2)}"]` : `[data-el="${CSS.escape(k.slice(2)).replace(/\\:/g, ':')}"]`);
    if (!node) return [];
    const r = node.getBoundingClientRect(), cx = (r.left + r.width / 2 - base.left) / zoom, cy = (r.top + r.height / 2 - base.top) / zoom;
    const turn = Number(node.dataset.r ?? 0), w = turn ? Number(node.dataset.w) : r.width / zoom, h = turn ? Number(node.dataset.h) : section ? r.height / zoom : Number(node.dataset.h);
    return [{ x: cx - w / 2, y: turn || section ? cy - h / 2 : (r.top - base.top) / zoom, w, h, turn, section }];
  });
}

export type ResizePatch = { x: number; y: number; width: number; height: number; /** the sides that were dragged */ across: boolean; down: boolean; /** corner of a text: size of the letters */ scale?: number };
type Marquee = { x0: number; y0: number; x1: number; y1: number; additive: boolean; moved: boolean; inside?: string };

export interface CanvasActions {
  /** mouse button went down on an item; returns false if it must not be dragged */
  press: (e: React.PointerEvent, windowId: string, elementId?: string) => boolean;
  double: (windowId: string, elementId?: string) => void;
  menu: (at: { x: number; y: number }, windowId?: string, elementId?: string, col?: number) => void;
  edited: (windowId: string, elementId: string, text: string) => void;
  marquee: (rect: Box, additive: boolean, inside?: string) => void;
  guides: (guides: { v?: number[]; h?: number[] }) => void;
  clear: () => void;
  resize: (windowId: string, elementId: string | undefined, patch: ResizePatch, gesture: string) => void;
  rotate: (windowId: string, elementId: string, angle: number, gesture: string) => void;
  column: (windowId: string, col: number) => void;
  columns: (windowId: string, columns: NonNullable<LayoutWindow['columns']>, gesture: string) => void;
  itemHeight: (windowId: string, height: number, gesture: string) => void;
  zoom: (zoom: number) => void;
  /** pictures from the computer were dropped */
  files: (files: File[], at: { x: number; y: number }) => void;
}

export function Canvas({ layout, zoom, grid, outlines, drag, currentPage, painting, selection, selectedKeys, editKey, readOnly, colTarget, actions, registerSheet, children }: {
  layout: Layout;
  zoom: number;
  grid: boolean;
  /** faint lines around the sections */
  outlines: boolean;
  drag: DragView | null;
  currentPage: number;
  /** the fill tool is on: a click on the empty page colours it */
  painting: (() => void) | null;
  selection: Selection;
  selectedKeys: Set<string>;
  /** element whose text is being typed on the sheet */
  editKey: string | null;
  readOnly: boolean;
  colTarget: { windowId: string; col: number } | null;
  actions: CanvasActions;
  registerSheet: (el: HTMLDivElement | null) => void;
  /** lies above the page, e.g. the first steps on an empty one */
  children?: React.ReactNode;
}) {
  const page = pageDims(layout), margin = pageMargin(layout), unit = useUnit(), theme = layout.theme;
  const watermark = pageWatermark(layout.page);
  const sheetRef = useRef<HTMLDivElement | null>(null), deskRef = useRef<HTMLDivElement | null>(null);
  const [marquee, setMarquee] = useState<Marquee | null>(null);
  const [lines, setLines] = useState<{ v?: number; h?: number } | null>(null); // alignment lines while resizing
  const [busy, setBusy] = useState<'resize' | 'rotate' | null>(null);
  const [guide, setGuide] = useState<{ axis: 'v' | 'h'; pos: number | null; index: number | null } | null>(null);
  const [fileOver, setFileOver] = useState(false);
  const [frames, setFrames] = useState<Frame[]>([]);

  useEffect(() => { registerSheet(sheetRef.current); return () => registerSheet(null); }, [registerSheet]);

  const toPage = useCallback((clientX: number, clientY: number) => {
    const r = sheetRef.current!.getBoundingClientRect();
    return { x: (clientX - r.left) / zoom, y: (clientY - r.top) / zoom };
  }, [zoom]);

  // measured from the page, so the frame is right for stacked elements and for texts that grew
  const keys = [...selectedKeys].join('\n');
  const sheetData = useSheet();
  useLayoutEffect(() => {
    if (!sheetRef.current) return;
    const next = keys && !editKey ? measureFrames(sheetRef.current, keys.split('\n'), zoom) : [];
    setFrames((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
  }, [keys, layout, zoom, drag, currentPage, editKey, sheetData]);

  /* ── resizing and turning ── */
  const selWin = selection ? layout.windows.find((w) => w.id === selection.windowId) : undefined;
  const selEl = selection?.kind === 'element' && selWin ? childrenOf(selWin).find((e) => e.id === selection.elementId) : undefined;
  const startResize = (e: React.PointerEvent, h: Handle, f: Frame) => {
    if (!selWin || e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    const win = selWin, el = selEl, gesture = `resize:${e.timeStamp}`, x0 = e.clientX, y0 = e.clientY;
    const corner = h.length === 2, letters = !!el && corner && isTextual(el.type) && !(isBoxed(el) && el.height);
    const keep = corner && (letters || ['IMAGE', 'QR_CODE', 'ICON'].includes(el?.type ?? '')), ratio = f.h > 0 ? f.w / f.h : 1;
    const min = { w: Math.min(f.w, el ? 3 : 20), h: el?.type === 'LINE' ? 0 : Math.min(f.h, el ? 1 : 10) }, origin = el ? { x: win.x, y: win.y } : { x: 0, y: 0 };
    const area = el && !win.auto ? { x: win.x, y: win.y, w: contentWidth(win), h: contentHeight(win) } : { x: 0, y: pageTop(win, page.height), w: page.width, h: page.height };
    const snapTo = el ? elementLines(layout, win, area.h, new Set([el.id])) : windowLines(layout, page, currentPage, new Set([win.id]));
    const rad = (f.turn * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad), grown = el ? f.y - win.y - (el.y ?? 0) : 0; // moved down by a text above
    setBusy('resize');
    follow((ev) => {
      let dx = (ev.clientX - x0) / zoom, dy = (ev.clientY - y0) / zoom;
      let left = f.x, top = f.y, right = f.x + f.w, bottom = f.y + f.h;
      const hit: { v?: number; h?: number } = {}, tol = 5 / zoom, snap = grid && !ev.altKey;
      if (f.turn) {
        // along the axes of the element; the opposite side stays where it is
        [dx, dy] = [dx * cos + dy * sin, dy * cos - dx * sin];
        if (h.includes('e')) right = Math.max(left + min.w, right + dx);
        if (h.includes('w')) left = Math.min(right - min.w, left + dx);
        if (h.includes('s')) bottom = Math.max(top + min.h, bottom + dy);
        if (h.includes('n')) top = Math.min(bottom - min.h, top + dy);
      } else {
        if (h.includes('e')) { const p = snapEdge(right + dx, snapTo.v, tol, snap, origin.x); right = Math.min(Math.max(area.x + area.w, f.x + f.w), Math.max(left + min.w, p.pos)); hit.v = p.line; }
        if (h.includes('w')) { const p = snapEdge(left + dx, snapTo.v, tol, snap, origin.x); left = Math.max(Math.min(area.x, f.x), Math.min(right - min.w, p.pos)); hit.v = p.line; }
        if (!letters && h.includes('s')) { const p = snapEdge(bottom + dy, snapTo.h, tol, snap, origin.y); bottom = Math.min(Math.max(area.y + area.h, f.y + f.h), Math.max(top + min.h, p.pos)); hit.h = p.line; }
        if (!letters && h.includes('n')) { const p = snapEdge(top + dy, snapTo.h, tol, snap, origin.y); top = Math.max(Math.min(area.y, f.y), Math.min(bottom - min.h, p.pos)); hit.h = p.line; }
      }
      if (corner && keep !== ev.shiftKey) {
        // in proportion, and not higher than there is room
        const room = letters || f.turn ? Infinity : h.includes('n') ? bottom - Math.min(area.y, f.y) : Math.max(area.y + area.h, f.y + f.h) - top;
        const width = Math.max(min.w, min.h * ratio, Math.min(right - left, room * ratio));
        if (h.includes('w')) left = right - width; else right = left + width;
        if (h.includes('n')) top = bottom - width / ratio; else bottom = top + width / ratio;
        hit.h = undefined;
      }
      const w = right - left, height = bottom - top;
      if (f.turn) {
        // the centre moves half as far as the dragged corner, turned back into the page
        const mx = (left + right) / 2 - (f.x + f.w / 2), my = (top + bottom) / 2 - (f.y + f.h / 2);
        left = f.x + f.w / 2 + mx * cos - my * sin - w / 2; top = f.y + f.h / 2 + mx * sin + my * cos - height / 2;
      }
      setLines(hit);
      actions.resize(win.id, el?.id, { x: round2(left - origin.x), y: round2(top - origin.y - grown), width: round2(Math.max(1, w)), height: round2(Math.max(0, height)), across: /[ew]/.test(h), down: /[ns]/.test(h), ...(letters ? { scale: w / f.w } : {}) }, gesture);
    }, () => { setLines(null); setBusy(null); });
  };
  const startRotate = (e: React.PointerEvent, f: Frame) => {
    if (!selWin || !selEl) return;
    e.stopPropagation(); e.preventDefault();
    const gesture = `rotate:${e.timeStamp}`, base = sheetRef.current!.getBoundingClientRect(), cx = base.left + (f.x + f.w / 2) * zoom, cy = base.top + (f.y + f.h / 2) * zoom;
    const start = (selEl.rotation ?? 0) - (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI, winId = selWin.id, elId = selEl.id;
    setBusy('rotate');
    follow((ev) => {
      let a = start + (Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180) / Math.PI;
      const step = ev.shiftKey ? 15 : 45, near = Math.round(a / step) * step;
      a = ev.shiftKey || Math.abs(a - near) < 4 ? near : Math.round(a);
      a = ((a % 360) + 540) % 360 - 180;
      actions.rotate(winId, elId, a === -180 ? 180 : a, gesture);
    }, () => setBusy(null));
  };

  /* ── selection frame with the mouse ── */
  const startMarquee = (e: React.PointerEvent, inside?: string) => {
    if (painting || e.button !== 0 || !sheetRef.current) return;
    const p = toPage(e.clientX, e.clientY);
    const m: Marquee = { x0: p.x, y0: p.y, x1: p.x, y1: p.y, additive: e.ctrlKey || e.metaKey, moved: false, inside };
    follow((ev) => {
      const q = toPage(ev.clientX, ev.clientY);
      m.x1 = q.x; m.y1 = q.y;
      m.moved = m.moved || Math.abs(m.x1 - m.x0) > 2 || Math.abs(m.y1 - m.y0) > 2;
      if (m.moved) setMarquee({ ...m });
    }, () => {
      setMarquee(null);
      if (m.moved) actions.marquee({ x: Math.min(m.x0, m.x1), y: Math.min(m.y0, m.y1), w: Math.abs(m.x1 - m.x0), h: Math.abs(m.y1 - m.y0) }, m.additive, m.inside);
      else if (!m.additive && !m.inside) actions.clear();
    });
  };

  /* ── guides: dragged out of the rulers, moved, and dragged back to remove them ── */
  const guides = layout.page.guides ?? {};
  const startGuide = (axis: 'v' | 'h', e: React.PointerEvent, index: number | null = null) => {
    if (readOnly || e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    let pos: number | null = index === null ? null : guides[axis]![index];
    setGuide({ axis, pos, index });
    follow((ev) => {
      const p = toPage(ev.clientX, ev.clientY), v = axis === 'v' ? p.x : p.y, size = axis === 'v' ? page.width : page.height, d = deskRef.current!.getBoundingClientRect();
      const over = axis === 'v' ? ev.clientX > d.left : ev.clientY > d.top;
      pos = over && v >= 0 && v <= size ? Math.max(0, Math.min(size, toGrid(v, !ev.altKey))) : null;
      setGuide({ axis, pos, index });
    }, () => {
      setGuide(null);
      const list = (guides[axis] ?? []).filter((_, i) => i !== index);
      if (pos !== null && !list.includes(pos)) list.push(pos);
      if (index !== null || pos !== null) actions.guides({ ...guides, [axis]: list });
    });
  };

  /* ── moving the page with the space bar or the middle button ── */
  useEffect(() => {
    const typing = (e: KeyboardEvent) => /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName);
    const down = (e: KeyboardEvent) => { if (e.code === 'Space' && !typing(e) && !document.querySelector('.overlay')) { e.preventDefault(); deskRef.current?.classList.add('hand'); } };
    const up = (e: KeyboardEvent) => { if (e.code === 'Space') deskRef.current?.classList.remove('hand'); };
    const off = () => deskRef.current?.classList.remove('hand');
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', off);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', off); };
  }, []);
  const maybePan = (e: React.PointerEvent) => {
    const desk = deskRef.current!;
    if (e.button !== 1 && !(e.button === 0 && desk.classList.contains('hand'))) return;
    e.preventDefault(); e.stopPropagation();
    const x = e.clientX, y = e.clientY, sl = desk.scrollLeft, st = desk.scrollTop;
    desk.classList.add('grabbing');
    follow((ev) => { desk.scrollLeft = sl - (ev.clientX - x); desk.scrollTop = st - (ev.clientY - y); }, () => desk.classList.remove('grabbing'));
  };

  /* ── what the views report; always the same object, so they are not drawn again ── */
  const latest = useRef<Pointers>(null!);
  latest.current = {
    down: (e, windowId, elementId) => {
      if (e.button !== 0) return false;
      const win = layout.windows.find((w) => w.id === windowId);
      if (!elementId && !painting && (win?.locked || e.shiftKey)) { actions.press(e, windowId); startMarquee(e, windowId); return false; }
      return actions.press(e, windowId, elementId);
    },
    double: actions.double,
    menu: (e, windowId, elementId, col) => { e.preventDefault(); e.stopPropagation(); actions.menu({ x: e.clientX, y: e.clientY }, windowId, elementId, col); },
    edited: actions.edited, column: actions.column, columns: actions.columns, itemHeight: actions.itemHeight
  };
  const pointers = useMemo<Pointers>(() => ({
    down: (...a) => latest.current.down(...a), double: (...a) => latest.current.double(...a), menu: (...a) => latest.current.menu(...a), edited: (...a) => latest.current.edited(...a),
    column: (...a) => latest.current.column(...a), columns: (...a) => latest.current.columns(...a), itemHeight: (...a) => latest.current.itemHeight(...a)
  }), []);

  /* ── zoom at the mouse position ── */
  const zoomNow = useRef({ zoom, set: actions.zoom });
  zoomNow.current = { zoom, set: actions.zoom };
  const anchor = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  useEffect(() => {
    const desk = deskRef.current!;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault(); // React's own handler cannot stop the browser from zooming the whole program
      const r = sheetRef.current!.getBoundingClientRect(), z = zoomNow.current.zoom;
      anchor.current = { x: e.clientX, y: e.clientY, px: (e.clientX - r.left) / z, py: (e.clientY - r.top) / z };
      zoomNow.current.set(z * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) / 450));
    };
    desk.addEventListener('wheel', wheel, { passive: false });
    return () => desk.removeEventListener('wheel', wheel);
  }, []);
  const lastZoom = useRef(zoom);
  useLayoutEffect(() => {
    const desk = deskRef.current!, r = sheetRef.current!.getBoundingClientRect(), d = desk.getBoundingClientRect(), before = lastZoom.current;
    lastZoom.current = zoom;
    let a = anchor.current;
    anchor.current = null;
    if (before === zoom) return;
    if (!a) {
      // buttons zoom around the middle of what is visible
      const x = d.left + d.width / 2, y = d.top + d.height / 2;
      a = { x, y, px: page.width / 2, py: (y - r.top) / before };
      if (r.width <= d.width) desk.scrollLeft = (desk.scrollWidth - desk.clientWidth) / 2;
      else desk.scrollLeft += r.left + a.px * zoom - a.x;
      desk.scrollTop += r.top + a.py * zoom - a.y;
      return;
    }
    desk.scrollLeft += r.left + a.px * zoom - a.x;
    desk.scrollTop += r.top + a.py * zoom - a.y;
  }, [zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── the item under the mouse gets a frame; done without React, the mouse moves all the time ── */
  const hovered = useRef<Element | null>(null);
  const hover = (target: Element | null) => {
    const n = drag || busy ? null : target?.closest('[data-el], [data-window]') ?? null;
    if (n === hovered.current) return;
    hovered.current?.classList.remove('hover');
    n?.classList.add('hover');
    hovered.current = n;
  };

  const move = drag?.moving, alignment = drag?.guides ?? lines;
  const visible = layout.windows.filter((w) => onPage(w, currentPage));
  const inWindow = (w: LayoutWindow, set: Set<string> | undefined) => (set ? [...set].filter((k) => k.startsWith(`e:${w.id}:`)).map((k) => k.slice(w.id.length + 3)).join('|') : '');
  const following = nextPages(layout, currentPage);
  const scopePage = visible.flatMap((w) => (w.elements ?? []).filter((e) => e.type === 'BACKGROUND' || e.type === 'PAGE_BORDER' || (e.type === 'WATERMARK' && e.fullPage)));
  const px = 1 / zoom, outer = frames.length ? { x: Math.min(...frames.map((f) => f.x)), y: Math.min(...frames.map((f) => f.y)), x1: Math.max(...frames.map((f) => f.x + f.w)), y1: Math.max(...frames.map((f) => f.y + f.h)) } : null;
  const marked = outer && { x: outer.x, y: outer.y, w: outer.x1 - outer.x, h: outer.y1 - outer.y };
  const handles = readOnly || frames.length !== 1 || !selWin || (!selEl && selWin.locked) || (selEl && typeof selEl.x !== 'number') || drag ? [] : !selEl && flowLists(layout.windows, selWin.page ?? 1).includes(selWin) ? WIDTH_ONLY : handlesFor(selEl);
  // texts stand close together: the handle would lie on the line below. They are turned in the panel on the right.
  const canTurn = handles.length > 0 && !!selEl && !['BACKGROUND', 'PAGE_BORDER', 'WATERMARK'].includes(selEl.type) && (!isTextual(selEl.type) || !!selEl.rotation);
  const badge = marked && (busy === 'rotate' ? `${fmtNumber(selEl?.rotation ?? 0)}°` : busy === 'resize' ? fmtSize(marked.w, marked.h, unit) : move ? `X ${fmtNumber(toUnit(marked.x, unit))}   Y ${fmtNumber(toUnit(marked.y, unit))} ${unit}` : null);

  return (
    <div className={`canvas${readOnly ? ' readonly' : ''}`}>
      <Rulers desk={deskRef} sheet={sheetRef} zoom={zoom} page={page} marked={marked} onGuide={readOnly ? undefined : (axis, e) => startGuide(axis, e)} />
      <div
        ref={deskRef}
        className={`desk${painting ? ' painting' : ''}${drag ? ' dragging' : ''}${busy ? ` busy-${busy}` : ''}`}
        onPointerDownCapture={maybePan}
        onPointerDown={(e) => { if (e.button === 0) startMarquee(e); }}
        onPointerOver={(e) => hover(e.target as Element)}
        onPointerLeave={() => hover(null)}
        onContextMenu={(e) => { e.preventDefault(); actions.menu({ x: e.clientX, y: e.clientY }); }}
        onDragOver={(e) => { if (!readOnly && e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setFileOver(true); } }}
        onDragLeave={(e) => { if (!deskRef.current?.contains(e.relatedTarget as Node)) setFileOver(false); }}
        onDrop={(e) => { e.preventDefault(); setFileOver(false); if (!readOnly && e.dataTransfer.files.length) actions.files([...e.dataTransfer.files], toPage(e.clientX, e.clientY)); }}
      >
        <div className="desk-inner">
          <div ref={sheetRef} className={`sheet${fileOver ? ' file-over' : ''}`} style={{ width: page.width * zoom, height: page.height * zoom, ...(following.length ? { marginBottom: (following[following.length - 1].top + following[following.length - 1].height - page.height) * zoom } : {}) }} onPointerDown={(e) => { if (painting && e.button === 0) { e.stopPropagation(); painting(); } }}>
            <div className={`paper${outlines ? ' outlines' : ''}`} style={{ width: page.width, height: page.height, transform: `scale(${zoom})`, '--px': `${px}px`, '--px-n': px } as React.CSSProperties}>
              {layout.page.background && <svg className="art" width={page.width} height={page.height}><Painted fill={layout.page.background} theme={theme} w={page.width} h={page.height} draw={(f) => <rect width={page.width} height={page.height} fill={f} />} /></svg>}
              {scopePage.filter((e) => e.type === 'BACKGROUND').map((e) => <svg key={e.id} className="art" width={page.width} height={page.height} style={{ opacity: e.opacity }}><Painted fill={e.fill ?? '#ffffff'} theme={theme} w={page.width} h={page.height} draw={(f) => <rect width={page.width} height={page.height} fill={f} />} /></svg>)}
              {layout.page.picture && (!layout.page.pictureFirstOnly || currentPage === 1) && <img className="page-picture" alt="" draggable={false} src={assetUrl(layout.page.picture)} style={{ width: page.width, height: page.height }} />}
              {grid && <div className="grid-lines" style={{ backgroundSize: `${gridLine(unit)}px ${gridLine(unit)}px` }} />}
              <div className="margins" style={{ left: margin.left, top: margin.top, width: page.width - margin.left - margin.right, height: page.height - margin.top - margin.bottom }} />
              {following.map((n, i) => (
                <div key={n.top} className="next-page" style={{ top: n.top, width: page.width, height: n.height }}>
                  <span>{t('Next page of the PDF: there is no more room above')}</span>
                  <SheetContext.Provider value={{ ...sheetData, page: sheetData.page + i + 1 }}>
                    {visible.filter((w) => w.repeatOnEveryPage && w.y + w.height <= n.height).map((w) => <WindowView key={w.id} win={{ ...w, id: `${w.id}~${i + 1}` }} zoom={zoom} backdrop={false} selected={false} selectedEls="" moving={false} movingEls="" into={false} editing={null} readOnly pointers={pointers} selectedCol={null} />)}
                  </SheetContext.Provider>
                </div>
              ))}
              {visible.map((w) => {
                const whole = !!move?.keys.has(`w:${w.id}`), parts = inWindow(w, move?.keys), moves = whole || parts !== '';
                return (
                  <WindowView
                    key={w.id} win={w} zoom={zoom} backdrop={isBackdrop(layout, w)} selected={selectedKeys.has(`w:${w.id}`)} selectedEls={inWindow(w, selectedKeys)}
                    moving={whole} movingEls={parts} dx={moves ? move!.dx : undefined} dy={moves ? move!.dy : undefined} into={drag?.into === w.id}
                    editing={editKey?.startsWith(`e:${w.id}:`) ? editKey.slice(w.id.length + 3) : null} readOnly={readOnly} pointers={pointers} selectedCol={colTarget?.windowId === w.id ? colTarget.col : null}
                  />
                );
              })}
              {[...(layout.page.border ? [layout.page.border] : []), ...scopePage.filter((e) => e.type === 'PAGE_BORDER')].map((b, i) => {
                const inset = b.inset ?? 12, width = b.borderWidth ?? 1, frame = (o: number) => <rect x={o} y={o} width={Math.max(0, page.width - 2 * o)} height={Math.max(0, page.height - 2 * o)} rx={b.cornerRadius} fill="none" stroke={resolveColor(b.borderColor, theme) ?? '#111827'} strokeWidth={width} strokeDasharray={b.borderStyle === 'dashed' ? `${Math.max(4, width * 3)} ${Math.max(3, width * 2)}` : b.borderStyle === 'dotted' ? `0.1 ${Math.max(3, width * 2)}` : undefined} strokeLinecap={b.borderStyle === 'dotted' ? 'round' : undefined} />;
                return <svg key={i} className="art" width={page.width} height={page.height}>{frame(inset)}{b.borderStyle === 'double' && frame(inset + width + 2)}</svg>;
              })}
              {watermark && <PageWatermarkOverlay watermark={watermark} width={page.width} height={page.height} zoom={1} />}
              {drag?.ghost && <div className="drag-ghost" style={{ left: drag.ghost.x, top: drag.ghost.y, width: drag.ghost.w, height: Math.max(3, drag.ghost.h) }}><span>{drag.ghost.label}</span></div>}
              {alignment?.v !== undefined && <i className="snap-line v" style={{ left: alignment.v }} />}
              {alignment?.h !== undefined && <i className="snap-line h" style={{ top: alignment.h }} />}
              {(['v', 'h'] as const).flatMap((axis) => (guides[axis] ?? []).map((g, i) => (
                <div key={`${axis}${i}`} className={`page-guide ${axis}${guide?.axis === axis && guide.index === i ? ' away' : ''}`} style={axis === 'v' ? { left: g } : { top: g }} data-tip={readOnly ? undefined : t('Guide at {value}. Drag it to the ruler to remove it.', { value: `${fmtNumber(toUnit(g, unit))} ${unit}` })} onPointerDown={(e) => startGuide(axis, e, i)} onDoubleClick={(e) => { e.stopPropagation(); if (!readOnly) actions.guides({ ...guides, [axis]: guides[axis]!.filter((_, j) => j !== i) }); }} />
              )))}
              {guide && guide.pos !== null && <div className={`page-guide ${guide.axis} live`} style={guide.axis === 'v' ? { left: guide.pos } : { top: guide.pos }}><span>{fmtNumber(toUnit(guide.pos, unit))}</span></div>}
            </div>
            <div className="sheet-over">
              {frames.map((f, i) => (
                <div key={i} className={`sel-frame${f.section ? ' of-section' : ''}${frames.length > 1 ? ' one-of-many' : ''}${f.h * zoom < 26 || f.w * zoom < 26 ? ' tiny' : ''}`} style={{ left: f.x * zoom, top: f.y * zoom, width: f.w * zoom, height: f.h * zoom, transform: f.turn ? `rotate(${f.turn}deg)` : undefined }}>
                  {handles.map((h) => <span key={h} className={`handle ${h}${f.h * zoom < 26 && (h === 'e' || h === 'w') ? ' slim' : ''}`} onPointerDown={(e) => startResize(e, h, f)} />)}
                  {canTurn && <span className="turn" data-tip={t('Turn')} onPointerDown={(e) => startRotate(e, f)}><Icon name="rotate" size={11} /></span>}
                </div>
              ))}
              {frames.length > 1 && marked && <div className="sel-frame group" style={{ left: marked.x * zoom, top: marked.y * zoom, width: marked.w * zoom, height: marked.h * zoom }} />}
              {badge && marked && <span className="size-badge" style={{ left: (marked.x + marked.w / 2) * zoom, top: (marked.y + marked.h) * zoom + 8 }}>{badge}</span>}
              {marquee && <div className="marquee" style={{ left: Math.min(marquee.x0, marquee.x1) * zoom, top: Math.min(marquee.y0, marquee.y1) * zoom, width: Math.abs(marquee.x1 - marquee.x0) * zoom, height: Math.abs(marquee.y1 - marquee.y0) * zoom }} />}
              {children}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
