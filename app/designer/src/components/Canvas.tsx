import { useDraggable, useDroppable } from '@dnd-kit/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Layout, LayoutElement, LayoutWindow, Selection } from '../core/types';
import type { Theme } from '../core/theme';
import { fillToCss, resolveColor } from '../core/theme';
import {
  pageWatermark
} from '../core/page-watermark';

import {
  PageWatermarkOverlay
} from './PageWatermarkOverlay';
/* ── shape previews (client-side mirror of the pdfkit shapes) ───────── */
const SHAPE_TYPES = ['ELLIPSE', 'TRIANGLE', 'POLYGON', 'ARROW', 'DIVIDER', 'CALLOUT', 'WATERMARK', 'SIGNATURE', 'BACKGROUND', 'PAGE_BORDER'];

function ShapePreview({ el, zoom, theme }: { el: LayoutElement; zoom: number; theme?: Theme }) {
  const w = (el.width ?? 80) * zoom;
  const h = (el.height ?? 40) * zoom;
  const fill = fillToCss(el.fill, theme);
  const stroke = resolveColor(el.borderColor, theme) ?? '#333';
  const sw = Math.max(0, (el.borderWidth ?? 0) * zoom);
  const solid = typeof el.fill === 'string' || el.fill === undefined ? resolveColor(el.fill as string | undefined, theme) : undefined;
  const svgFill = solid ?? (typeof el.fill === 'object' ? resolveColor(el.fill.stops?.[0]?.color, theme) : undefined) ?? 'none';
  const dash = (st?: string) => (st === 'dashed' ? '6 4' : st === 'dotted' ? '1 4' : undefined);
  const op = el.opacity;

  if (el.type === 'ELLIPSE')
    return (
      <svg className="shape-prev" width={w} height={h} style={{ opacity: op }}>
        <ellipse cx={w / 2} cy={h / 2} rx={Math.max(1, w / 2 - sw / 2)} ry={Math.max(1, h / 2 - sw / 2)} fill={svgFill} stroke={sw ? stroke : 'none'} strokeWidth={sw} strokeDasharray={dash(el.borderStyle)} />
      </svg>
    );
  if (el.type === 'TRIANGLE' || el.type === 'POLYGON' || el.type === 'ARROW') {
    let pts: [number, number][] = [];
    if (el.type === 'TRIANGLE') {
      const d = el.direction ?? 'up';
      pts = d === 'down' ? [[0, 0], [w, 0], [w / 2, h]] : d === 'left' ? [[w, 0], [w, h], [0, h / 2]] : d === 'right' ? [[0, 0], [0, h], [w, h / 2]] : [[w / 2, 0], [w, h], [0, h]];
    } else if (el.type === 'POLYGON') {
      const n = el.sides && el.sides >= 3 ? el.sides : 6;
      const rot = (((el.rotation ?? 0) - 90) * Math.PI) / 180;
      const r = Math.min(w, h) / 2;
      for (let i = 0; i < n; i++) {
        const a = rot + (i * 2 * Math.PI) / n;
        pts.push([w / 2 + r * Math.cos(a), h / 2 + r * Math.sin(a)]);
      }
    } else {
      const d = el.direction ?? 'right';
      const vert = d === 'up' || d === 'down';
      const s = Math.min((el.thickness ?? (vert ? el.width ?? 26 : el.height ?? 26) * 0.4) * zoom, vert ? w : h);
      const hd = Math.min((el.headSize ?? (vert ? el.height ?? 90 : el.width ?? 90) * 0.35) * zoom, vert ? h : w);
      const cx = w / 2, cy = h / 2;
      if (d === 'right') pts = [[0, cy - s / 2], [w - hd, cy - s / 2], [w - hd, 0], [w, cy], [w - hd, h], [w - hd, cy + s / 2], [0, cy + s / 2]];
      else if (d === 'left') pts = [[w, cy - s / 2], [hd, cy - s / 2], [hd, 0], [0, cy], [hd, h], [hd, cy + s / 2], [w, cy + s / 2]];
      else if (d === 'down') pts = [[cx - s / 2, 0], [cx - s / 2, h - hd], [0, h - hd], [cx, h], [w, h - hd], [cx + s / 2, h - hd], [cx + s / 2, 0]];
      else pts = [[cx - s / 2, h], [cx - s / 2, hd], [0, hd], [cx, 0], [w, hd], [cx + s / 2, hd], [cx + s / 2, h]];
    }
    const arrowFill = el.type === 'ARROW' ? (svgFill !== 'none' ? svgFill : resolveColor(el.color, theme) ?? '#111827') : svgFill;
    return (
      <svg className="shape-prev" width={w} height={h} style={{ opacity: op }}>
        <polygon points={pts.map((p) => p.join(',')).join(' ')} fill={arrowFill} stroke={sw ? stroke : 'none'} strokeWidth={sw} strokeDasharray={dash(el.borderStyle)} />
      </svg>
    );
  }
  if (el.type === 'DIVIDER') {
    const c = resolveColor(el.color, theme) ?? '#D1D5DB';
    const st = el.lineStyle;
    const t = Math.max(1, (el.thickness ?? 1) * zoom);
    return (
      <span className="divider-prev" style={{ width: w, opacity: op }}>
        <i style={{ borderTop: `${t}px ${st === 'double' ? 'double' : st ?? 'solid'} ${c}`, ...(st === 'double' ? { borderTopWidth: t * 3 } : {}) }} />
        {(el.label || el.text) && <em style={{ background: resolveColor(el.labelBackground, theme) ?? '#fff', color: c }}>{el.label || el.text}</em>}
      </span>
    );
  }
  if (el.type === 'CALLOUT')
    return (
      <span
        className="callout-prev"
        style={{
          width: w, height: h, opacity: op,
          background: fill ?? '#F3F4F6',
          borderRadius: (el.cornerRadius ?? 6) * zoom,
          borderLeft: `${Math.max(2, (el.accentWidth ?? 3) * zoom)}px solid ${resolveColor(el.accentColor, theme) ?? '#2563EB'}`,
          padding: (el.padding ?? 8) * zoom,
          color: resolveColor(el.color, theme) ?? '#111827',
          fontWeight: el.bold ? 600 : 400
        }}
      >
        {el.text || (el.binding ? `{${el.binding}}` : 'Callout')}
      </span>
    );
  if (el.type === 'WATERMARK')
    return (
      <span className="wm-prev" style={{ width: w, height: h, opacity: el.opacity ?? 0.15, color: resolveColor(el.color, theme) ?? '#111', transform: `rotate(${el.angle ?? -30}deg)` }}>
        {el.text || 'DRAFT'}{el.fullPage ? ' (full page)' : ''}
      </span>
    );
  if (el.type === 'SIGNATURE')
    return (
      <span className="sig-prev" style={{ width: w, height: h, opacity: op }}>
        <i style={{ borderColor: resolveColor(el.color, theme) ?? '#111827', width: el.showDate ? '58%' : '100%' }} />
        {el.showDate && <i style={{ borderColor: resolveColor(el.color, theme) ?? '#111827', width: '32%' }} />}
        <em style={{ color: resolveColor(el.labelColor, theme) ?? '#6B7280' }}>{el.label ?? 'Signature'}{el.showDate ? ` · ${el.dateLabel ?? 'Date'}` : ''}</em>
      </span>
    );
  // BACKGROUND / PAGE_BORDER: page-scope — show a labeled chip on the canvas
  return (
    <span className="chip-prev">
      <i style={{ background: fill ?? (el.type === 'PAGE_BORDER' ? 'transparent' : '#fff'), borderColor: resolveColor(el.borderColor, theme) ?? '#94a3b8' }} />
      {el.type === 'BACKGROUND' ? 'Page background' : 'Page border'}
    </span>
  );
}

export type Guides = { v?: number; h?: number } | null;
import { pageDims } from '../core/types';

const RULER = 22; // px width of the rulers
const SHEET_X0 = 250; // default sheet-corner X (pt): centers the sheet for the eye; pasteboard extends around it
const V_RULER_LEFT = 14; // vertical ruler is pinned to the far-left edge of the workspace

/* ── Rulers (the drafting signature: pt ticks along the sheet) ──────── */
function Ruler({ length, zoom, axis, posLeft, posTop, onAddGuide }: { length: number; zoom: number; axis: 'h' | 'v'; posLeft: number; posTop: number; onAddGuide?: (axis: 'h' | 'v', pt: number) => void }) {
  const ticks = [];
  for (let pt = 0; pt <= length; pt += 10) {
    const major = pt % 50 === 0;
    const pos = pt * zoom;
    ticks.push(
      <span
        key={pt}
        className={`tick${major ? ' major' : ''}`}
        style={axis === 'h' ? { left: pos } : { top: pos }}
      />
    );
    if (major && pt > 0) {
      ticks.push(
        <span
          key={`l${pt}`}
          className="tick-label"
          style={axis === 'h' ? { left: pos } : { top: pos }}
        >
          {pt}
        </span>
      );
    }
  }
  const style =
    axis === 'h'
      ? { left: posLeft, width: length * zoom, top: posTop }
      : { top: posTop, height: length * zoom, left: posLeft };
  return (
    <div
      className={`ruler ${axis}${onAddGuide ? ' addable' : ''}`}
      style={style}
      title={onAddGuide ? 'Double-click to add a guide' : undefined}
      onDoubleClick={(e) => {
        if (!onAddGuide) return;
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const pt = axis === 'h' ? (e.clientX - r.left) / zoom : (e.clientY - r.top) / zoom;
        onAddGuide(axis, Math.round(pt));
      }}
    >
      {ticks}
      <span className="axis-label">{axis === 'h' ? 'X→' : 'Y↓'}</span>
    </div>
  );
}

/* ── Element rendering inside a window ──────────────────────────────── */
function elementCaption(el: LayoutElement): JSX.Element {
  const bind = el.binding ? <span className="b">{`{${el.binding}}`}</span> : null;
  switch (el.type) {
    case 'TEXT':
      return (
        <>
          {el.label ? `${el.label}: ` : ''}
          {el.text || bind || <span className="b">empty text</span>}
        </>
      );
    case 'PAGE_NUMBER':
      return <span className="b">Page n of m</span>;
    case 'LINE':
      return <span className="b">───────</span>;
    default:
      return (
        <>
          <span className="b">{el.type}</span> {bind}
        </>
      );
  }
}

function ElementView({
  win,
  el,
  zoom,
  theme,
  selected,
  multi,
  readOnly,
  onSelect,
  onToggleMulti,
  onInspect,
  onResizeElStart
}: {
  win: LayoutWindow;
  el: LayoutElement;
  zoom: number;
  theme?: Theme;
  selected: boolean;
  multi: boolean;
  readOnly: boolean;
  onSelect: () => void;
  onToggleMulti: () => void;
  onInspect: () => void;
  onResizeElStart: (e: React.PointerEvent, win: LayoutWindow, el: LayoutElement) => void;
}) {
  const abs = typeof el.x === 'number' && typeof el.y === 'number';
  const lastDown = useRef(0);
  const { attributes, listeners, setNodeRef, transform } = useDraggable({
    id: `el:${win.id}:${el.id}`,
    disabled: readOnly || !abs
  });
  const style: React.CSSProperties = abs
    ? {
      left: (el.x as number) * zoom,
      top: (el.y as number) * zoom,
      ...(el.width ? { width: el.width * zoom } : {}),
      fontSize: Math.max(7, (el.fontSize ?? 9) * zoom * 0.9),
      fontWeight: el.bold ? 600 : 400,
      textAlign: el.alignment,
      fontStyle: el.italic ? "italic" : undefined,
      color: resolveColor(el.color, theme),
      transform: transform ? `translate(${transform.x}px, ${transform.y}px)` : undefined
    }
    : {
      fontSize: Math.max(7, (el.fontSize ?? 9) * zoom * 0.9),
      fontWeight: el.bold ? 600 : 400,
      textAlign: el.alignment,
      fontStyle: el.italic ? "italic" : undefined,
      color: resolveColor(el.color, theme)
    };
  return (
    <div
      ref={setNodeRef}
      className={`el${abs ? ' abs' : ''}${abs && !readOnly ? ' draggable' : ''}${selected ? ' selected' : ''}${multi ? ' multi' : ''}${el.groupId ? ' grouped' : ''}`}
      style={style}
      {...(abs && !readOnly ? attributes : {})}
      onPointerDown={(e) => {
        e.stopPropagation();
        // Ctrl/Cmd+click toggles this element in a multi-selection (align/distribute)
        if ((e.ctrlKey || e.metaKey) && abs) {
          onToggleMulti();
          return;
        }
        const now = Date.now();
        if (now - lastDown.current < 350) onInspect();
        else onSelect();
        lastDown.current = now;
        if (abs && !readOnly) (listeners?.onPointerDown as ((ev: React.PointerEvent) => void) | undefined)?.(e);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onInspect();
      }}
    >
      {SHAPE_TYPES.includes(el.type) ? (
        <ShapePreview el={el} zoom={zoom} theme={theme} />
      ) : el.type === 'RECTANGLE' ? (
        <div
          className="rect-preview"
          style={{
            width: (el.width ?? 60) * zoom,
            height: (el.height ?? 30) * zoom,
            border: `${Math.max(1, (el.borderWidth ?? 1) * zoom)}px ${el.borderStyle === 'double' ? 'double' : el.borderStyle ?? 'solid'} ${resolveColor(el.borderColor, theme) ?? '#333'}`,
            background: fillToCss(el.fill, theme),
            borderRadius: (el.cornerRadius ?? 0) * zoom,
            opacity: el.opacity
          }}
        />
      ) : el.type === 'QR_CODE' || el.type === 'BARCODE' ? (
        <span className={el.type === 'QR_CODE' ? 'code-ph qr' : 'code-ph bar'}>
          {el.type === 'QR_CODE' ? '▦' : '∥∥∥'} {el.binding ? <span className="b">{`{${el.binding}}`}</span> : el.text ?? ''}
        </span>
      ) : el.type === 'IMAGE' && el.assetId ? (
        <img className="img-preview" src={`/api/v1/assets/${el.assetId}`} alt=""
          style={{ width: (el.width ?? 60) * zoom, height: el.height ? el.height * zoom : undefined, objectFit: el.fit ?? 'contain' }} />
      ) : el.type === 'CURRENT_DATE' ? (
        <span>{el.label ? `${el.label}: ` : ''}<span className="b">{'{today}'}</span></span>
      ) : (
        elementCaption(el)
      )}
      {selected && !readOnly && abs && typeof el.width === 'number' && (
        <span
          className="resize-handle el"
          title="Drag to resize (images keep their aspect ratio — hold Shift to free it)"
          onPointerDown={(e) => {
            e.stopPropagation();
            onResizeElStart(e, win, el);
          }}
        />
      )}
    </div>
  );
}

/* ── Window on the sheet ────────────────────────────────────────────── */
function WindowView({
  win,
  zoom,
  theme,
  selection,
  multiKeys,
  readOnly,
  onSelect,
  onToggleMulti,
  onInspect,
  onResizeStart,
  onResizeElStart,
  selectedCol,
  onSelectColumn
}: {
  win: LayoutWindow;
  zoom: number;
  theme?: Theme;
  selection: Selection;
  multiKeys: Set<string>;
  readOnly: boolean;
  onSelect: (sel: Selection) => void;
  onToggleMulti: (key: string) => void;
  onInspect: (sel: Selection) => void;
  onResizeStart: (e: React.PointerEvent, win: LayoutWindow) => void;
  onResizeElStart: (e: React.PointerEvent, win: LayoutWindow, el: LayoutElement) => void;
  selectedCol: number | null;
  onSelectColumn: (windowId: string, col: number) => void;
}) {
  const selected = selection?.windowId === win.id && selection.kind === 'window';
  const winMulti = multiKeys.has(`w:${win.id}`);
  const lastDown = useRef(0);
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `win:${win.id}`,
    disabled: readOnly || !!win.locked
  });
  const { setNodeRef: setDropRef } = useDroppable({ id: `windrop:${win.id}` });

  const style: React.CSSProperties = {
    left: win.x * zoom,
    top: win.y * zoom,
    width: win.width * zoom,
    height: win.height * zoom,
    background: resolveColor(win.background, theme),
    ...(win.borderWidth
      ? { boxShadow: `inset 0 0 0 ${Math.max(1, win.borderWidth * zoom)}px ${resolveColor(win.borderColor, theme) ?? '#333'}` }
      : {}),
    borderRadius: win.cornerRadius ? win.cornerRadius * zoom : undefined,
    transform: transform ? `translate(${transform.x}px, ${transform.y}px)` : undefined
  };

  return (
    <div
      ref={setNodeRef}
      data-window={win.id}
      className={`win t-${win.type}${selected ? ' selected' : ''}${winMulti ? ' multi' : ''}${isDragging ? ' dragging' : ''}`}
      style={style}
      {...(!readOnly ? attributes : {})}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.ctrlKey || e.metaKey) { onToggleMulti(`w:${win.id}`); return; }
        const now = Date.now();
        if (now - lastDown.current < 350) onInspect({ kind: 'window', windowId: win.id });
        else onSelect({ kind: 'window', windowId: win.id });
        lastDown.current = now;
        if (!readOnly) (listeners?.onPointerDown as ((ev: React.PointerEvent) => void) | undefined)?.(e);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onInspect({ kind: 'window', windowId: win.id });
      }}
    >
      <span className="win-tag">
        {win.id} · {win.name || win.type}
        {win.repeatOnEveryPage ? ' ∀' : ''}
        {win.locked ? ' 🔒' : ''}
        {win.visibleIf ? ' 👁' : ''}
      </span>
      <div className="win-body" ref={setDropRef}>
        {win.type === 'TABLE' ? (
          <table className="tbl-preview">
            <thead>
              <tr>
                {(win.columns ?? []).map((c, i) => (
                  <th
                    key={i}
                    style={{ width: c.width * zoom }}
                    className={selectedCol === i ? 'col-sel' : 'col-click'}
                    title="Click to select this column, then click a field in the Data tree to map it"
                    onClick={(e) => { e.stopPropagation(); onSelectColumn(win.id, i); }}
                  >
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {(win.columns ?? []).map((c, i) => (
                  <td
                    key={i}
                    style={{ textAlign: c.align }}
                    className={selectedCol === i ? 'col-sel' : 'col-click'}
                    onClick={(e) => { e.stopPropagation(); onSelectColumn(win.id, i); }}
                  >{c.binding ? `{${c.binding}}` : '—'}</td>
                ))}
              </tr>
            </tbody>
          </table>
        ) : (
          (win.elements ?? []).map((el) => (
            <ElementView
              theme={theme}
              onResizeElStart={onResizeElStart}
              key={el.id}
              win={win}
              el={el}
              zoom={zoom}
              readOnly={readOnly}
              selected={selection?.kind === 'element' && selection.elementId === el.id}
              multi={multiKeys.has(`e:${win.id}:${el.id}`)}
              onSelect={() => onSelect({ kind: 'element', windowId: win.id, elementId: el.id })}
              onToggleMulti={() => onToggleMulti(`e:${win.id}:${el.id}`)}
              onInspect={() => onInspect({ kind: 'element', windowId: win.id, elementId: el.id })}
            />
          ))
        )}
      </div>
      {selected && !readOnly && !win.locked && (
        <span
          className="resize-handle"
          onPointerDown={(e) => {
            e.stopPropagation();
            onResizeStart(e, win);
          }}
        />
      )}
    </div>
  );
}

/* ── Canvas ─────────────────────────────────────────────────────────── */
export function Canvas({
  layout,
  zoom,
  grid,
  guides,
  currentPage,
  paintMode,
  repositionMode,
  multiKeys,
  onToggleMulti,
  onMarquee,
  onGuidesChange,
  onSheetClick,
  selection,
  readOnly,
  onSelect,
  onInspect,
  onResize,
  onResizeElement,
  colTarget,
  onSelectColumn,
  onZoomDelta,
  onMoveSheet,
  registerSheet
}: {
  layout: Layout;
  zoom: number;
  grid: boolean;
  guides: Guides;
  currentPage: number;
  paintMode?: boolean;
  repositionMode?: boolean;
  multiKeys: Set<string>;
  onToggleMulti: (key: string) => void;
  onMarquee: (rect: { x: number; y: number; w: number; h: number }, additive: boolean) => void;
  onGuidesChange: (guides: { v?: number[]; h?: number[] }) => void;
  onSheetClick?: () => void;
  selection: Selection;
  readOnly: boolean;
  onSelect: (sel: Selection) => void;
  onInspect: (sel: Selection) => void;
  onResize: (windowId: string, width: number, height: number) => void;
  onResizeElement: (windowId: string, elementId: string, width: number, height: number) => void;
  colTarget: { windowId: string; col: number } | null;
  onSelectColumn: (windowId: string, col: number) => void;
  onZoomDelta: (deltaY: number) => void;
  onMoveSheet: (x: number, y: number) => void;
  registerSheet: (el: HTMLDivElement | null) => void;
}) {
  const page = pageDims(layout);

  const documentWatermark =
    pageWatermark(layout.page);
  const { setNodeRef } = useDroppable({ id: 'sheet' });
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const deskRef = useRef<HTMLDivElement | null>(null);
  const panning = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number; additive: boolean } | null>(null);
  const marqueeRef = useRef<{ x0: number; y0: number; x1: number; y1: number; additive: boolean; moved: boolean } | null>(null);

  const setRefs = useCallback(
    (el: HTMLDivElement | null) => {
      sheetRef.current = el;
      setNodeRef(el);
      registerSheet(el);
    },
    [setNodeRef, registerSheet]
  );

  // Resize via pointer events (dnd-kit handles moving, not resizing)
  const resizing = useRef<{ id: string; startX: number; startY: number; w: number; h: number } | null>(null);

  const onResizeStart = (e: React.PointerEvent, win: LayoutWindow) => {
    resizing.current = { id: win.id, startX: e.clientX, startY: e.clientY, w: win.width, h: win.height };
    (e.target as Element).setPointerCapture(e.pointerId);
  };

  const resizingEl = useRef<{ winId: string; elId: string; startX: number; startY: number; w: number; h: number; ratio: number | null } | null>(null);
  const onResizeElStart = (e: React.PointerEvent, win: LayoutWindow, el: LayoutElement) => {
    const w = el.width ?? 60;
    const h = el.height ?? (el.fontSize ? el.fontSize * 1.2 : 30);
    resizingEl.current = {
      winId: win.id, elId: el.id, startX: e.clientX, startY: e.clientY, w, h,
      ratio: el.type === 'IMAGE' && h > 0 ? w / h : null
    };
    (e.target as Element).setPointerCapture(e.pointerId);
  };

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const r = resizing.current;
      if (r) {
        const w = Math.max(20, r.w + (e.clientX - r.startX) / zoom);
        const h = Math.max(15, r.h + (e.clientY - r.startY) / zoom);
        onResize(r.id, Math.round(w / 5) * 5, Math.round(h / 5) * 5);
        return;
      }
      const re = resizingEl.current;
      if (!re) return;
      let w = Math.max(6, re.w + (e.clientX - re.startX) / zoom);
      let h = Math.max(6, re.h + (e.clientY - re.startY) / zoom);
      const startRatio = re.h > 0 ? re.w / re.h : null;
      if (re.ratio && !e.shiftKey) h = w / re.ratio;            // images keep aspect ratio by default
      else if (e.shiftKey && startRatio) h = w / startRatio;    // Shift locks aspect ratio for any element
      onResizeElement(re.winId, re.elId, Math.round(w), Math.round(h));
    };
    const up = () => { resizing.current = null; resizingEl.current = null; };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [zoom, onResize, onResizeElement]);

  // Drag-to-move the sheet: repositions the sheet's corner on the pasteboard (pt), persisted on the page
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const p = panning.current;
      if (!p) return;
      const nx = Math.round(p.ox + (e.clientX - p.x) / zoom);
      const ny = Math.round(p.oy + (e.clientY - p.y) / zoom);
      onMoveSheet(Math.max(0, nx), Math.max(0, ny));
    };
    const up = () => {
      panning.current = null;
      if (deskRef.current) deskRef.current.classList.remove('panning-active');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [zoom, onMoveSheet]);

  // Rubber-band marquee: drag on empty canvas to select windows/elements it touches.
  useEffect(() => {
    const toPage = (clientX: number, clientY: number) => {
      const r = sheetRef.current?.getBoundingClientRect();
      if (!r) return { x: 0, y: 0 };
      return { x: (clientX - r.left) / zoom, y: (clientY - r.top) / zoom };
    };
    const move = (e: PointerEvent) => {
      const m = marqueeRef.current;
      if (!m) return;
      const p = toPage(e.clientX, e.clientY);
      m.x1 = p.x; m.y1 = p.y;
      if (Math.abs(m.x1 - m.x0) > 2 || Math.abs(m.y1 - m.y0) > 2) m.moved = true;
      setMarquee({ x0: m.x0, y0: m.y0, x1: m.x1, y1: m.y1, additive: m.additive });
    };
    const up = () => {
      const m = marqueeRef.current;
      marqueeRef.current = null;
      setMarquee(null);
      if (!m) return;
      if (m.moved) {
        const rect = { x: Math.min(m.x0, m.x1), y: Math.min(m.y0, m.y1), w: Math.abs(m.x1 - m.x0), h: Math.abs(m.y1 - m.y0) };
        onMarquee(rect, m.additive);
      } else if (!m.additive) {
        onSelect(null);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [zoom, onMarquee, onSelect]);

  const startMarquee = (e: React.PointerEvent) => {
    if (paintMode || repositionMode) return;
    const r = sheetRef.current?.getBoundingClientRect();
    if (!r) { onSelect(null); return; }
    const x = (e.clientX - r.left) / zoom;
    const y = (e.clientY - r.top) / zoom;
    marqueeRef.current = { x0: x, y0: y, x1: x, y1: y, additive: e.ctrlKey || e.metaKey, moved: false };
  };

  // Fixed 0,0 origin at the far-left top corner. The rulers stay put; the sheet is
  // placed within the workspace at (sheetX, sheetY), so moving it doesn't move the rulers.
  const sheetXpt = layout.page.sheetX ?? SHEET_X0;
  const sheetYpt = layout.page.sheetY ?? 0;
  const originY = RULER + 14;
  const hRulerLeft = V_RULER_LEFT + RULER;
  const hRulerLen = (layout.page.canvasWidth ?? 750) + sheetXpt;
  const vRulerLen = (layout.page.canvasHeight ?? 900) + sheetYpt;

  return (
    <div
      ref={deskRef}
      className={`desk${paintMode ? ' painting' : ''}${repositionMode ? ' reposition' : ''}`}
      onPointerDown={(e) => { if (e.target === deskRef.current || (e.target as HTMLElement).classList?.contains('desk-inner')) startMarquee(e); else onSelect(null); }}
      onWheel={(e) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          onZoomDelta(e.deltaY);
        }
      }}
    >
      <div className="desk-inner" style={{ paddingTop: RULER + 14, paddingLeft: RULER + 14, minWidth: ((layout.page.canvasWidth ?? 750) + 80 + (layout.page.sheetX ?? SHEET_X0)) * zoom, minHeight: ((layout.page.canvasHeight ?? 900) + 80 + (layout.page.sheetY ?? 0)) * zoom }}>
        <Ruler length={hRulerLen} zoom={zoom} axis="h" posLeft={hRulerLeft} posTop={originY - RULER} onAddGuide={readOnly ? undefined : (ax, pt) => onGuidesChange({ v: [...(layout.page.guides?.v ?? []), pt - sheetXpt], h: layout.page.guides?.h })} />
        <Ruler length={vRulerLen} zoom={zoom} axis="v" posLeft={V_RULER_LEFT} posTop={originY} onAddGuide={readOnly ? undefined : (ax, pt) => onGuidesChange({ v: layout.page.guides?.v, h: [...(layout.page.guides?.h ?? []), pt - sheetYpt] })} />
        <div
          ref={setRefs}
          className={`sheet${readOnly ? ' readonly' : ''}${grid ? ' grid' : ''}${repositionMode ? ' movable' : ''}`}
          style={{
            marginLeft: (layout.page.sheetX ?? SHEET_X0) * zoom,
            marginTop: (layout.page.sheetY ?? 0) * zoom,
            width: page.width * zoom,
            height: page.height * zoom,
            backgroundColor: layout.page.background ?? '#ffffff',
            ...(grid ? { backgroundSize: `${10 * zoom}px ${10 * zoom}px` } : {})
          }}
          onPointerDown={(e) => {
            if (repositionMode) {
              e.stopPropagation();
              e.preventDefault();
              panning.current = { x: e.clientX, y: e.clientY, ox: layout.page.sheetX ?? 0, oy: layout.page.sheetY ?? 0 };
              if (deskRef.current) deskRef.current.classList.add('panning-active');
              return;
            }
            if (onSheetClick) {
              e.stopPropagation();
              onSheetClick();
              return;
            }
            // empty area of the sheet → begin a marquee selection
            e.stopPropagation();
            startMarquee(e);
          }}
        >
          {marquee && (
            <div
              className="marquee"
              style={{
                left: Math.min(marquee.x0, marquee.x1) * zoom,
                top: Math.min(marquee.y0, marquee.y1) * zoom,
                width: Math.abs(marquee.x1 - marquee.x0) * zoom,
                height: Math.abs(marquee.y1 - marquee.y0) * zoom
              }}
            />
          )}
          {(layout.page.guides?.v ?? []).map((gx, i) => (
            <div
              key={`gv${i}`}
              className="page-guide v"
              style={{ left: gx * zoom }}
              title={`Guide x=${gx}pt · double-click to remove`}
              onDoubleClick={(e) => { e.stopPropagation(); onGuidesChange({ v: (layout.page.guides?.v ?? []).filter((_, j) => j !== i), h: layout.page.guides?.h }); }}
            />
          ))}
          {(layout.page.guides?.h ?? []).map((gy, i) => (
            <div
              key={`gh${i}`}
              className="page-guide h"
              style={{ top: gy * zoom }}
              title={`Guide y=${gy}pt · double-click to remove`}
              onDoubleClick={(e) => { e.stopPropagation(); onGuidesChange({ v: layout.page.guides?.v, h: (layout.page.guides?.h ?? []).filter((_, j) => j !== i) }); }}
            />
          ))}
          {layout.windows
            .filter((w) => w.repeatOnEveryPage || (w.page || 1) === currentPage)
            .map((w) => (
              <WindowView
                theme={layout.theme}
                onResizeElStart={onResizeElStart}
                selectedCol={colTarget && colTarget.windowId === w.id ? colTarget.col : null}
                onSelectColumn={onSelectColumn}
                key={w.id}
                win={w}
                zoom={zoom}
                selection={selection}
                multiKeys={multiKeys}
                readOnly={readOnly}
                onSelect={onSelect}
                onToggleMulti={onToggleMulti}
                onInspect={onInspect}
                onResizeStart={onResizeStart}
              />
            ))}
            {documentWatermark && (
  <PageWatermarkOverlay
    watermark={documentWatermark}
    width={page.width}
    height={page.height}
    zoom={zoom}
  />
)}
          {guides?.v !== undefined && <div className="guide v" style={{ left: guides.v * zoom }} />}
          {guides?.h !== undefined && <div className="guide h" style={{ top: guides.h * zoom }} />}
        </div>
      </div>
    </div>
  );
}