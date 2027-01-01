import { useDraggable } from '@dnd-kit/core';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Layout, LayoutElement, LayoutWindow, Selection } from '../core/types';
import { childrenOf, contentHeight, isTextual, pageDims, subformItemHeight, typeName } from '../core/types';
import type { Theme } from '../core/theme';
import { fillToCss, resolveColor } from '../core/theme';
import { pageWatermark } from '../core/page-watermark';
import { PageWatermarkOverlay } from './PageWatermarkOverlay';
import type { DragView } from '../hooks/useDesignerDnd';
import { elementLines, fitText, fontStack, onPage, snapEdge, textWidth, windowLines } from '../utils/geometry';

/* ── shape previews (client-side mirror of the pdfkit shapes) ───────── */
const SHAPE_TYPES = ['ELLIPSE', 'TRIANGLE', 'POLYGON', 'ARROW', 'DIVIDER', 'CALLOUT', 'WATERMARK', 'SIGNATURE', 'BACKGROUND', 'PAGE_BORDER'];

function ShapePreview({ el, zoom, theme }: { el: LayoutElement; zoom: number; theme?: Theme }) {
  const w = (el.width ?? 80) * zoom;
  const h = (el.height ?? (el.type === 'DIVIDER' ? 0 : 40)) * zoom;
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
      <span className="divider-prev" style={{ width: w, height: h, opacity: op }}>
        <i style={{ borderTop: `${t}px ${st === 'double' ? 'double' : st ?? 'solid'} ${c}`, ...(st === 'double' ? { borderTopWidth: t * 3 } : {}) }} />
        {(el.label || el.text) && <em style={{ fontFamily: fontStack(), fontSize: (el.fontSize ?? 8) * zoom, padding: `0 ${6 * zoom}px`, background: resolveColor(el.labelBackground, theme) ?? '#fff', color: resolveColor(el.color, theme) ?? '#6B7280' }}>{el.label || el.text}</em>}
      </span>
    );
  }
  const textStyle = (size: number): React.CSSProperties => ({ fontFamily: fontStack(), fontSize: size * zoom, lineHeight: 1.156 });
  if (el.type === 'CALLOUT')
    return (
      <span
        className="callout-prev"
        style={{
          ...textStyle(el.fontSize ?? 10),
          width: w, height: h, opacity: op,
          background: fill ?? '#F3F4F6',
          border: sw ? `${sw}px solid ${stroke}` : undefined,
          borderRadius: (el.cornerRadius ?? 6) * zoom,
          borderLeft: `${(el.accentWidth ?? 3) * zoom}px solid ${resolveColor(el.accentColor, theme) ?? '#2563EB'}`,
          padding: (el.padding ?? 8) * zoom,
          color: resolveColor(el.color, theme) ?? '#111827',
          fontWeight: el.bold ? 700 : 400,
          textAlign: el.alignment
        }}
      >
        {el.binding ? `{${el.binding}}` : el.text || <span className="el-empty">Double-click to type</span>}
      </span>
    );
  if (el.type === 'WATERMARK' && !el.fullPage) {
    const str = el.binding ? `{${el.binding}}` : el.text || 'DRAFT';
    const auto = Math.max(18, Math.min(120, ((el.width ?? 200) * 90) / Math.max(1, textWidth(str, { bold: el.bold !== false }, 100))));
    return (
      <span className="wm-prev" style={{ ...textStyle(el.fontSize ?? auto), width: w, height: h, opacity: Math.max(0.15, el.opacity ?? 0), color: resolveColor(el.color, theme) ?? '#111', transform: `rotate(${el.angle ?? -30}deg)` }}>
        {str}
      </span>
    );
  }
  if (el.type === 'SIGNATURE') {
    const fs = el.fontSize ?? 8;
    const line = (left: number, width: number, label: string) => (
      <span style={{ position: 'absolute', left, width, top: h - (fs + 6) * zoom, borderTop: `${Math.max(1, (el.thickness ?? 1) * zoom)}px solid ${resolveColor(el.color, theme) ?? '#111827'}`, paddingTop: 3 * zoom, color: resolveColor(el.labelColor, theme) ?? '#6B7280' }}>{label}</span>
    );
    const main = el.showDate ? w * 0.6 : w;
    return (
      <span className="sig-prev" style={{ ...textStyle(fs), width: w, height: h, opacity: op }}>
        {line(0, main, el.label ?? 'Signature')}
        {el.showDate && w - main - 16 * zoom > 20 * zoom && line(main + 16 * zoom, w - main - 16 * zoom, el.dateLabel ?? 'Date')}
      </span>
    );
  }
  // BACKGROUND / PAGE_BORDER: page-scope — show a labeled chip on the canvas
  return (
    <span className="chip-prev">
      <i style={{ background: fill ?? (el.type === 'PAGE_BORDER' ? 'transparent' : '#fff'), borderColor: resolveColor(el.borderColor, theme) ?? '#94a3b8' }} />
      {el.type === 'BACKGROUND' ? 'Page background' : el.type === 'WATERMARK' ? `Page watermark: ${el.binding ? `{${el.binding}}` : el.text || 'DRAFT'}` : 'Page border'}
    </span>
  );
}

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

/* ── Elements ───────────────────────────────────────────────────────── */

/** Text at the size and position the PDF prints it (drawTextAt / drawLabelled in lib/pdfkit-renderer.js). */
function TextContent({ el, zoom, theme, stacked }: { el: LayoutElement; zoom: number; theme?: Theme; stacked: boolean }) {
  const bound = !!el.binding || el.type === 'CURRENT_DATE';
  const value = el.type === 'CURRENT_DATE' ? '{today}'
    : el.type === 'PAGE_NUMBER' ? (el.text || 'Page {{page}} of {{pages}}').replace(/\{\{\s*(page|pages)\s*\}\}/g, 'n')
      : el.binding ? `{${el.binding}}` : el.text ?? '';
  const fit = bound || stacked || el.label !== undefined ? { fontSize: el.fontSize ?? 10, wrap: stacked && !bound } : fitText(value, el);
  const style: React.CSSProperties = {
    fontFamily: fontStack(el.fontFamily),
    fontSize: fit.fontSize * zoom,
    fontWeight: el.bold ? 700 : 400,
    fontStyle: el.italic ? 'italic' : undefined,
    color: resolveColor(el.color, theme) ?? '#111111',
    textAlign: el.alignment,
    whiteSpace: fit.wrap ? 'pre-wrap' : 'pre'
  };
  const shown = bound ? <span className="b">{value}</span> : value || <span className="el-empty">Double-click to type</span>;
  if (el.label !== undefined) {
    return (
      <span className="el-text labelled" style={style}>
        <span style={{ color: '#555555', fontWeight: 400, fontStyle: 'normal', fontFamily: fontStack() }}>{el.label}</span>
        <span className="el-value">{shown}</span>
      </span>
    );
  }
  return <span className={`el-text${bound ? ' clip' : ''}`} style={style}>{shown}</span>;
}

/** Typing directly on the sheet: Enter or Esc finishes, Shift+Enter starts a new line. Undo brings the old text back. */
function InlineEditor({ el, zoom, theme, onDone }: { el: LayoutElement; zoom: number; theme?: Theme; onDone: (text: string) => void }) {
  const [text, setText] = useState(el.text ?? '');
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const done = useRef(false);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const finish = () => { if (!done.current) { done.current = true; onDone(text); } };
  return (
    <textarea
      ref={ref}
      className="inline-edit"
      rows={Math.max(1, text.split('\n').length)}
      value={text}
      style={{
        fontFamily: fontStack(el.fontFamily), fontSize: (el.fontSize ?? 10) * zoom, fontWeight: el.bold ? 700 : 400,
        fontStyle: el.italic ? 'italic' : undefined, color: resolveColor(el.color, theme) ?? '#111111', textAlign: el.alignment,
        minWidth: Math.max(60, (el.width ?? 60) * zoom)
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onChange={(e) => setText(e.target.value)}
      onBlur={finish}
      onKeyDown={(e) => {
        e.stopPropagation();
        if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Escape') { e.preventDefault(); finish(); }
      }}
    />
  );
}

/** What the pointer does on the sheet. The canvas decides, the views only report. */
interface Pointers {
  /** returns true when the item may be dragged */
  down: (e: React.PointerEvent, windowId: string, elementId?: string) => boolean;
  double: (windowId: string, elementId?: string) => void;
  menu: (e: React.MouseEvent, windowId: string, elementId?: string, col?: number) => void;
}

const ElementView = memo(function ElementView({ win, el, zoom, theme, selected, moving, editing, readOnly, pointers, onEdited }: {
  win: LayoutWindow;
  el: LayoutElement;
  zoom: number;
  theme?: Theme;
  selected: boolean;
  moving?: { dx: number; dy: number };
  editing: boolean;
  readOnly: boolean;
  pointers: Pointers;
  onEdited: (text: string) => void;
}) {
  const abs = typeof el.x === 'number' && typeof el.y === 'number';
  const { listeners, setNodeRef } = useDraggable({ id: `el:${win.id}:${el.id}`, disabled: readOnly || editing });
  const text = isTextual(el.type);
  const fs = (el.fontSize ?? 10) * zoom;
  const style: React.CSSProperties = {
    ...(abs
      ? { left: (el.x as number) * zoom, top: (el.y as number) * zoom, width: el.width ? el.width * zoom : undefined }
      : text
        ? { height: fs * 1.35, marginBottom: (win.type === 'TOTALS' && el.label !== undefined ? 4 : 2) * zoom }
        : { marginBottom: 4 * zoom, width: el.width ? el.width * zoom : undefined }),
    transform: moving ? `translate(${moving.dx * zoom}px, ${moving.dy * zoom}px)` : undefined
  };
  const box = { width: (el.width ?? 60) * zoom, height: (el.height ?? 30) * zoom };
  return (
    <div
      ref={setNodeRef}
      data-el={`${win.id}:${el.id}`}
      data-type={el.type}
      className={`el${abs ? ' abs' : ''}${readOnly ? '' : ' draggable'}${selected ? ' selected' : ''}${moving ? ' moving' : ''}`}
      style={style}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (pointers.down(e, win.id, el.id)) listeners?.onPointerDown(e);
      }}
      onDoubleClick={(e) => { e.stopPropagation(); pointers.double(win.id, el.id); }}
      onContextMenu={(e) => pointers.menu(e, win.id, el.id)}
    >
      {editing ? (
        <InlineEditor el={el} zoom={zoom} theme={theme} onDone={onEdited} />
      ) : SHAPE_TYPES.includes(el.type) ? (
        <ShapePreview el={el} zoom={zoom} theme={theme} />
      ) : el.type === 'RECTANGLE' ? (
        <div
          className="rect-preview"
          style={{
            ...box,
            border: el.borderWidth ? `${el.borderWidth * zoom}px ${el.borderStyle ?? 'solid'} ${resolveColor(el.borderColor, theme) ?? '#333'}` : undefined,
            background: fillToCss(el.fill, theme),
            borderRadius: (el.cornerRadius ?? 0) * zoom,
            opacity: el.opacity
          }}
        />
      ) : el.type === 'QR_CODE' || el.type === 'BARCODE' ? (
        <span className={`code-ph ${el.type === 'QR_CODE' ? 'qr' : 'bar'}`} style={{ width: (el.width ?? el.height ?? 60) * zoom, height: (el.height ?? el.width ?? 60) * zoom }}>
          <i aria-hidden="true" />
          <span>{el.binding ? `{${el.binding}}` : el.text || (el.type === 'QR_CODE' ? 'QR code' : 'Barcode')}</span>
        </span>
      ) : el.type === 'IMAGE' ? (
        el.assetId ? (
          <img className="img-preview" draggable={false} src={`/api/v1/assets/${el.assetId}`} alt="" style={{ width: box.width, height: el.height ? box.height : undefined, objectFit: el.fit ?? 'fill', opacity: el.opacity }} />
        ) : (
          <span className="img-ph" style={box}><span>{el.binding || el.url ? `{${el.binding || el.url}}` : 'Image'}</span></span>
        )
      ) : el.type === 'LINE' ? (
        <LinePreview el={el} zoom={zoom} theme={theme} />
      ) : (
        <TextContent el={el} zoom={zoom} theme={theme} stacked={!abs} />
      )}
    </div>
  );
});

function LinePreview({ el, zoom, theme }: { el: LayoutElement; zoom: number; theme?: Theme }) {
  const vertical = el.orientation === 'vertical';
  const thick = Math.max(1, (el.thickness ?? (!vertical && el.height ? el.height : 1)) * zoom);
  const line = `${thick}px ${el.lineStyle ?? 'solid'} ${resolveColor(el.color, theme) ?? '#333333'}`;
  return <span className="line-prev" style={vertical ? { height: (el.height ?? 40) * zoom, borderLeft: line } : { width: (el.width ?? 100) * zoom, borderTop: line }} />;
}

/* ── Tables ─────────────────────────────────────────────────────────── */
function TableView({ win, zoom, selectedCol, readOnly, pointers, onSelectColumn, onColumns }: {
  win: LayoutWindow;
  zoom: number;
  selectedCol: number | null;
  readOnly: boolean;
  pointers: Pointers;
  onSelectColumn: (windowId: string, col: number) => void;
  onColumns: (windowId: string, columns: NonNullable<LayoutWindow['columns']>, gesture: string) => void;
}) {
  const cols = win.columns ?? [];
  const total = cols.reduce((a, c) => a + (c.width || 60), 0) || 1;
  const [renaming, setRenaming] = useState<number | null>(null);
  const row = (win.rowHeight ?? 16) * zoom;
  const cell = { height: row, padding: `${4 * zoom}px ${4 * zoom}px 0`, fontSize: 9 * zoom, fontFamily: fontStack() };

  /** Drags the border between column i and i+1. */
  const startColResize = (e: React.PointerEvent, i: number) => {
    e.stopPropagation();
    e.preventDefault();
    const x0 = e.clientX, a = cols[i].width || 60, b = cols[i + 1].width || 60;
    const perPx = total / (win.width * zoom);
    const gesture = `col:${win.id}:${i}:${e.timeStamp}`;
    const move = (ev: PointerEvent) => {
      const d = Math.round(Math.max(10 - a, Math.min(b - 10, (ev.clientX - x0) * perPx)));
      onColumns(win.id, cols.map((c, j) => (j === i ? { ...c, width: a + d } : j === i + 1 ? { ...c, width: b - d } : c)), gesture);
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  let edge = 0;
  return (
    <>
      <table className="tbl-preview">
        <colgroup>{cols.map((c, i) => <col key={i} style={{ width: `${((c.width || 60) / total) * 100}%` }} />)}</colgroup>
        <thead>
          <tr>
            {cols.map((c, i) => (
              <th
                key={i}
                data-col={i}
                style={{ ...cell, textAlign: c.align }}
                className={selectedCol === i ? 'col-sel' : 'col-click'}
                title={readOnly ? undefined : 'Click to select the column, double-click to rename it. Drag a field from the Data tab here to show it.'}
                onClick={(e) => { e.stopPropagation(); onSelectColumn(win.id, i); }}
                onDoubleClick={(e) => { e.stopPropagation(); if (!readOnly) setRenaming(i); }}
                onContextMenu={(e) => pointers.menu(e, win.id, undefined, i)}
              >
                {renaming === i ? (
                  <input
                    className="col-rename"
                    autoFocus
                    defaultValue={c.label}
                    onFocus={(e) => e.target.select()}
                    onPointerDown={(e) => e.stopPropagation()}
                    onBlur={(e) => { setRenaming(null); if (e.target.value !== c.label) onColumns(win.id, cols.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)), `rename:${e.timeStamp}`); }}
                    onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') (e.target as HTMLInputElement).value = c.label; if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }}
                  />
                ) : c.label || <span className="el-empty">Column {i + 1}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            {cols.map((c, i) => (
              <td
                key={i}
                data-col={i}
                style={{ ...cell, textAlign: c.align ?? (/^(currency|number|percentage)$/.test(c.format ?? '') ? 'right' : undefined) }}
                className={selectedCol === i ? 'col-sel' : 'col-click'}
                onClick={(e) => { e.stopPropagation(); onSelectColumn(win.id, i); }}
                onContextMenu={(e) => pointers.menu(e, win.id, undefined, i)}
              >{c.subtable ? '⊞ ' : ''}{c.binding ? `{${c.binding}}` : <span className="el-empty">no field</span>}</td>
            ))}
          </tr>
        </tbody>
      </table>
      {!readOnly && cols.slice(0, -1).map((c, i) => {
        edge += ((c.width || 60) / total) * 100;
        return <span key={i} className="col-edge" style={{ left: `${edge}%`, height: 2 * row }} title="Drag to change the column widths" onPointerDown={(e) => startColResize(e, i)} />;
      })}
    </>
  );
}

/* ── Window on the sheet ────────────────────────────────────────────── */
function WindowView({ win, zoom, theme, selected, selectedKeys, drag, editKey, readOnly, pointers, onEdited, selectedCol, onSelectColumn, onColumns, onItemHeight }: {
  win: LayoutWindow;
  zoom: number;
  theme?: Theme;
  selected: boolean;
  selectedKeys: Set<string>;
  drag: DragView | null;
  editKey: string | null;
  readOnly: boolean;
  pointers: Pointers;
  onEdited: (windowId: string, elementId: string, text: string) => void;
  selectedCol: number | null;
  onSelectColumn: (windowId: string, col: number) => void;
  onColumns: (windowId: string, columns: NonNullable<LayoutWindow['columns']>, gesture: string) => void;
  onItemHeight: (windowId: string, height: number, gesture: string) => void;
}) {
  const { listeners, setNodeRef } = useDraggable({ id: `win:${win.id}`, disabled: readOnly || !!win.locked });
  const move = drag?.moving;
  const moving = move?.keys.has(`w:${win.id}`) ? move : undefined;
  const holdsMoving = !!move && childrenOf(win).some((e) => move.keys.has(`e:${win.id}:${e.id}`));
  const itemH = win.type === 'SUBFORM' ? subformItemHeight(win) * zoom : 0;
  const pad = win.type === 'TABLE' || win.type === 'SUBFORM' ? 0 : (win.padding ?? 0) * zoom;

  const startItemResize = (e: React.PointerEvent) => {
    e.stopPropagation();
    const y0 = e.clientY, h0 = subformItemHeight(win), gesture = `item:${win.id}:${e.timeStamp}`;
    const onMove = (ev: PointerEvent) => onItemHeight(win.id, Math.max(8, Math.min(win.height, Math.round(h0 + (ev.clientY - y0) / zoom))), gesture);
    const up = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', up);
  };

  return (
    <div
      ref={setNodeRef}
      data-window={win.id}
      className={`win t-${win.type}${selected ? ' selected' : ''}${win.type !== 'TABLE' && !childrenOf(win).length ? ' is-empty' : ''}${moving ? ' moving' : ''}${holdsMoving ? ' holds-moving' : ''}${drag?.into === win.id ? ' drop-into' : ''}${win.locked ? ' locked' : ''}`}
      style={{
        left: win.x * zoom,
        top: win.y * zoom,
        width: win.width * zoom,
        height: win.height * zoom,
        background: resolveColor(win.background, theme),
        borderRadius: win.cornerRadius ? win.cornerRadius * zoom : undefined,
        transform: moving ? `translate(${moving.dx * zoom}px, ${moving.dy * zoom}px)` : undefined
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (pointers.down(e, win.id)) listeners?.onPointerDown(e);
      }}
      onDoubleClick={(e) => { e.stopPropagation(); pointers.double(win.id); }}
      onContextMenu={(e) => pointers.menu(e, win.id)}
    >
      {win.borderWidth ? <span className="win-frame" style={{ boxShadow: `inset 0 0 0 ${Math.max(1, win.borderWidth * zoom)}px ${resolveColor(win.borderColor, theme) ?? '#333'}`, borderRadius: 'inherit' }} /> : null}
      <span className="win-tag">
        {win.id} · {win.name || typeName(win.type)}
        {win.repeatOnEveryPage ? ' · every page' : win.lastPageOnly ? ' · last page' : ''}
        {win.locked ? ' 🔒' : ''}
        {win.visibleIf ? ' 👁' : ''}
      </span>
      <div className={`win-body${win.type === 'FOOTER' ? ' one-line' : ''}`} style={{ padding: pad, paddingTop: win.type === 'FOOTER' ? pad + 4 * zoom : pad }}>
        {win.type === 'TABLE' ? (
          <TableView win={win} zoom={zoom} selectedCol={selectedCol} readOnly={readOnly} pointers={pointers} onSelectColumn={onSelectColumn} onColumns={onColumns} />
        ) : (
          childrenOf(win).map((el) => {
            const key = `e:${win.id}:${el.id}`;
            return (
              <ElementView
                key={el.id}
                win={win}
                el={el}
                zoom={zoom}
                theme={theme}
                selected={selectedKeys.has(key)}
                moving={move?.keys.has(key) ? move : undefined}
                editing={editKey === key}
                readOnly={readOnly}
                pointers={pointers}
                onEdited={(text) => onEdited(win.id, el.id, text)}
              />
            );
          })
        )}
        {win.type === 'SUBFORM' && (
          <>
            {Array.from({ length: Math.max(0, Math.min(30, Math.ceil((win.height * zoom) / itemH) - 1)) }, (_, i) => (
              <span key={i} className="item-rest" style={{ top: itemH * (i + 1), height: itemH }}>{i === 0 ? `repeats for every entry in {${win.binding ?? '…'}}` : ''}</span>
            ))}
            {!readOnly && <span className="item-edge" style={{ top: itemH }} title="Drag to change the height of one item" onPointerDown={startItemResize} />}
          </>
        )}
      </div>
    </div>
  );
}

/* ── Selection frame with handles, drawn above everything ───────────── */
type Rect = { left: number; top: number; width: number; height: number };
const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
export type Handle = (typeof HANDLES)[number];

function handlesFor(el?: LayoutElement): readonly Handle[] {
  if (!el) return HANDLES;
  if (el.type === 'LINE') return el.orientation === 'vertical' ? ['n', 's'] : ['w', 'e'];
  if (isTextual(el.type)) return ['w', 'e']; // the height follows from the text
  return HANDLES;
}

function SelectionFrames({ sheet, keys, handles, deps, onResizeStart }: {
  sheet: React.RefObject<HTMLDivElement>;
  keys: string[];
  handles: readonly Handle[];
  deps: unknown[];
  onResizeStart: (e: React.PointerEvent, h: Handle, rect: Rect) => void;
}) {
  const [rects, setRects] = useState<Rect[]>([]);
  // measured from the page, so it is right for stacked elements and texts without a size, too
  useLayoutEffect(() => {
    const base = sheet.current?.getBoundingClientRect();
    if (!base) return;
    const next = keys.flatMap((k) => {
      const node = sheet.current!.querySelector(k.startsWith('w:') ? `[data-window="${k.slice(2)}"]` : `[data-el="${k.slice(2)}"]`);
      if (!node) return [];
      const r = node.getBoundingClientRect();
      return [{ left: r.left - base.left, top: r.top - base.top, width: r.width, height: r.height }];
    });
    setRects((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys.join(), ...deps]);
  return (
    <>
      {rects.map((r, i) => (
        <div key={i} className={`sel-frame${keys[i]?.startsWith('w:') ? ' of-window' : ''}`} style={r}>
          {rects.length === 1 && handles.map((h) => (
            <span key={h} className={`resize-handle ${h}`} title="Drag to resize (Shift keeps or frees the proportions)" onPointerDown={(e) => { e.stopPropagation(); e.preventDefault(); onResizeStart(e, h, r); }} />
          ))}
        </div>
      ))}
    </>
  );
}

/* ── Canvas ─────────────────────────────────────────────────────────── */
export type ResizePatch = { x: number; y: number; width: number; height: number };
type Marquee = { x0: number; y0: number; x1: number; y1: number; additive: boolean; moved: boolean; inside?: string };

export function Canvas({
  layout, zoom, grid, drag, currentPage, paintMode, repositionMode, selection, selectedKeys, editKey, readOnly, colTarget,
  onPress, onDouble, onMenu, onEdited, onMarquee, onGuidesChange, onSheetClick, onClear, onResize, onSelectColumn, onColumns, onItemHeight, onZoom, onMoveSheet, registerSheet
}: {
  layout: Layout;
  zoom: number;
  grid: boolean;
  drag: DragView | null;
  currentPage: number;
  paintMode?: boolean;
  repositionMode?: boolean;
  selection: Selection;
  selectedKeys: Set<string>;
  /** element whose text is being typed on the sheet */
  editKey: string | null;
  readOnly: boolean;
  colTarget: { windowId: string; col: number } | null;
  /** mouse button went down on an item; returns false if it must not be dragged */
  onPress: (e: React.PointerEvent, windowId: string, elementId?: string) => boolean;
  onDouble: (windowId: string, elementId?: string) => void;
  onMenu: (at: { x: number; y: number }, windowId?: string, elementId?: string, col?: number) => void;
  onEdited: (windowId: string, elementId: string, text: string) => void;
  onMarquee: (rect: { x: number; y: number; w: number; h: number }, additive: boolean, inside?: string) => void;
  onGuidesChange: (guides: { v?: number[]; h?: number[] }) => void;
  onSheetClick?: () => void;
  onClear: () => void;
  onResize: (windowId: string, elementId: string | undefined, patch: ResizePatch, gesture: string) => void;
  onSelectColumn: (windowId: string, col: number) => void;
  onColumns: (windowId: string, columns: NonNullable<LayoutWindow['columns']>, gesture: string) => void;
  onItemHeight: (windowId: string, height: number, gesture: string) => void;
  onZoom: (zoom: number) => void;
  onMoveSheet: (x: number, y: number) => void;
  registerSheet: (el: HTMLDivElement | null) => void;
}) {
  const page = pageDims(layout);
  const watermark = pageWatermark(layout.page);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const deskRef = useRef<HTMLDivElement | null>(null);
  const panning = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const [marquee, setMarquee] = useState<Marquee | null>(null);
  const marqueeRef = useRef<Marquee | null>(null);
  const [lines, setLines] = useState<{ v?: number; h?: number } | null>(null); // alignment lines while resizing

  useEffect(() => { registerSheet(sheetRef.current); return () => registerSheet(null); }, [registerSheet]);

  // uploaded fonts, so the sheet shows them like the PDF
  useEffect(() => {
    for (const f of layout.fonts ?? []) {
      if ([...document.fonts].some((x) => x.family.replace(/['"]/g, '') === f.name)) continue;
      const face = new FontFace(f.name, `url(/api/v1/assets/${f.assetId})`);
      document.fonts.add(face);
      face.load().catch(() => document.fonts.delete(face));
    }
  }, [layout.fonts]);

  const toPage = (clientX: number, clientY: number) => {
    const r = sheetRef.current!.getBoundingClientRect();
    return { x: (clientX - r.left) / zoom, y: (clientY - r.top) / zoom };
  };

  /* Resizing from any side. Edges snap to the grid and to other edges. */
  const selWin = selection ? layout.windows.find((w) => w.id === selection.windowId) : undefined;
  const selEl = selection?.kind === 'element' && selWin ? childrenOf(selWin).find((e) => e.id === selection.elementId) : undefined;
  const startResize = (e: React.PointerEvent, h: Handle, rect: Rect) => {
    if (!selWin) return;
    const win = selWin, el = selEl;
    const area = el ? { x: win.x, y: win.y, w: win.width, h: contentHeight(win) } : { x: 0, y: 0, w: page.width, h: page.height };
    const start = { x: rect.left / zoom, y: rect.top / zoom, w: rect.width / zoom, h: rect.height / zoom };
    const snapTo = el ? elementLines(layout, win, area.h, new Set([el.id])) : windowLines(layout, page, currentPage, new Set([win.id]));
    const origin = el ? win : { x: 0, y: 0 };
    const min = el ? { w: 5, h: 1 } : { w: 20, h: 15 };
    const ratio = start.h > 0 ? start.w / start.h : 1;
    const corner = h.length === 2;
    const proportional = corner && (el?.type === 'IMAGE' || el?.type === 'QR_CODE');
    const gesture = `resize:${e.timeStamp}`;
    const x0 = e.clientX, y0 = e.clientY;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0) / zoom, dy = (ev.clientY - y0) / zoom;
      let { x, y } = start;
      let right = start.x + start.w, bottom = start.y + start.h;
      const hit: { v?: number; h?: number } = {};
      const tol = 5 / zoom;
      if (h.includes('e')) { const s = snapEdge(right + dx, snapTo.v, tol, grid, origin.x); right = Math.min(area.x + area.w, Math.max(x + min.w, s.pos)); hit.v = s.line; }
      if (h.includes('w')) { const s = snapEdge(x + dx, snapTo.v, tol, grid, origin.x); x = Math.max(area.x, Math.min(right - min.w, s.pos)); hit.v = s.line; }
      if (h.includes('s')) { const s = snapEdge(bottom + dy, snapTo.h, tol, grid, origin.y); bottom = Math.min(area.y + area.h, Math.max(y + min.h, s.pos)); hit.h = s.line; }
      if (h.includes('n')) { const s = snapEdge(y + dy, snapTo.h, tol, grid, origin.y); y = Math.max(area.y, Math.min(bottom - min.h, s.pos)); hit.h = s.line; }
      if (corner && proportional !== ev.shiftKey) {
        const w = right - x, height = Math.min(w / ratio, h.includes('n') ? bottom - area.y : area.y + area.h - y);
        if (h.includes('n')) y = bottom - height; else bottom = y + height;
        if (h.includes('w')) x = right - height * ratio; else right = x + height * ratio;
        hit.h = undefined;
      }
      setLines(hit);
      onResize(win.id, el?.id, { x: Math.round(x - origin.x), y: Math.round(y - origin.y), width: Math.round(right - x), height: Math.round(bottom - y) }, gesture);
    };
    const up = () => { setLines(null); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // Drag-to-move the sheet: repositions the sheet's corner on the pasteboard (pt), persisted on the page
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const p = panning.current;
      if (p) onMoveSheet(Math.max(0, Math.round(p.ox + (e.clientX - p.x) / zoom)), Math.max(0, Math.round(p.oy + (e.clientY - p.y) / zoom)));
    };
    const up = () => { panning.current = null; deskRef.current?.classList.remove('panning-active'); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, [zoom, onMoveSheet]);

  // Rubber band: drag on an empty area (or with Shift, or in a locked section) to select what it touches
  const startMarquee = (e: React.PointerEvent, inside?: string) => {
    if (paintMode || repositionMode || e.button !== 0 || !sheetRef.current) return;
    const p = toPage(e.clientX, e.clientY);
    marqueeRef.current = { x0: p.x, y0: p.y, x1: p.x, y1: p.y, additive: e.ctrlKey || e.metaKey, moved: false, inside };
    const move = (ev: PointerEvent) => {
      const m = marqueeRef.current;
      if (!m) return;
      const q = toPage(ev.clientX, ev.clientY);
      m.x1 = q.x; m.y1 = q.y;
      m.moved = m.moved || Math.abs(m.x1 - m.x0) > 2 || Math.abs(m.y1 - m.y0) > 2;
      if (m.moved) setMarquee({ ...m });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const m = marqueeRef.current;
      marqueeRef.current = null;
      setMarquee(null);
      if (m?.moved) onMarquee({ x: Math.min(m.x0, m.x1), y: Math.min(m.y0, m.y1), w: Math.abs(m.x1 - m.x0), h: Math.abs(m.y1 - m.y0) }, m.additive, m.inside);
      else if (m && !m.additive && !m.inside) onClear();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const pointers: Pointers = {
    down: (e, windowId, elementId) => {
      if (e.button !== 0) return false;
      const win = layout.windows.find((w) => w.id === windowId);
      if (!elementId && !paintMode && (win?.locked || e.shiftKey)) {
        onPress(e, windowId);
        startMarquee(e, windowId);
        return false;
      }
      return onPress(e, windowId, elementId);
    },
    double: onDouble,
    menu: (e, windowId, elementId, col) => { e.preventDefault(); e.stopPropagation(); onMenu({ x: e.clientX, y: e.clientY }, windowId, elementId, col); }
  };

  // Ctrl+wheel zooms at the mouse position. React's own wheel handler cannot stop the browser from zooming the page.
  const zoomState = useRef({ zoom, onZoom });
  zoomState.current = { zoom, onZoom };
  const anchor = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  useEffect(() => {
    const desk = deskRef.current;
    if (!desk) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = sheetRef.current!.getBoundingClientRect();
      const z = zoomState.current.zoom;
      anchor.current = { x: e.clientX, y: e.clientY, px: (e.clientX - r.left) / z, py: (e.clientY - r.top) / z };
      zoomState.current.onZoom(z * (e.deltaY > 0 ? 0.92 : 1.08));
    };
    desk.addEventListener('wheel', wheel, { passive: false });
    return () => desk.removeEventListener('wheel', wheel);
  }, []);
  useLayoutEffect(() => {
    const a = anchor.current, desk = deskRef.current, r = sheetRef.current?.getBoundingClientRect();
    anchor.current = null;
    if (!a || !desk || !r) return;
    desk.scrollLeft += r.left + a.px * zoom - a.x;
    desk.scrollTop += r.top + a.py * zoom - a.y;
  }, [zoom]);

  // Fixed 0,0 origin at the far-left top corner. The rulers stay put; the sheet is
  // placed within the workspace at (sheetX, sheetY), so moving it doesn't move the rulers.
  const sheetXpt = layout.page.sheetX ?? SHEET_X0;
  const sheetYpt = layout.page.sheetY ?? 0;
  const originY = RULER + 14;
  const hRulerLeft = V_RULER_LEFT + RULER;
  const hRulerLen = (layout.page.canvasWidth ?? 750) + sheetXpt;
  const vRulerLen = (layout.page.canvasHeight ?? 900) + sheetYpt;
  const guides = drag?.guides ?? lines;

  return (
    <div
      ref={deskRef}
      className={`desk${paintMode ? ' painting' : ''}${repositionMode ? ' reposition' : ''}${drag ? ' dragging' : ''}`}
      onPointerDown={(e) => { if (e.target === deskRef.current || (e.target as HTMLElement).classList?.contains('desk-inner')) startMarquee(e); else onClear(); }}
      onContextMenu={(e) => { e.preventDefault(); onMenu({ x: e.clientX, y: e.clientY }); }}
    >
      <div className="desk-inner" style={{ paddingTop: RULER + 14, paddingLeft: RULER + 14, minWidth: ((layout.page.canvasWidth ?? 750) + 80 + sheetXpt) * zoom, minHeight: ((layout.page.canvasHeight ?? 900) + 80 + sheetYpt) * zoom }}>
        <Ruler length={hRulerLen} zoom={zoom} axis="h" posLeft={hRulerLeft} posTop={originY - RULER} onAddGuide={readOnly ? undefined : (_ax, pt) => onGuidesChange({ v: [...(layout.page.guides?.v ?? []), pt - sheetXpt], h: layout.page.guides?.h })} />
        <Ruler length={vRulerLen} zoom={zoom} axis="v" posLeft={V_RULER_LEFT} posTop={originY} onAddGuide={readOnly ? undefined : (_ax, pt) => onGuidesChange({ v: layout.page.guides?.v, h: [...(layout.page.guides?.h ?? []), pt - sheetYpt] })} />
        <div
          ref={sheetRef}
          className={`sheet${readOnly ? ' readonly' : ''}${grid ? ' grid' : ''}${repositionMode ? ' movable' : ''}`}
          style={{
            marginLeft: sheetXpt * zoom,
            marginTop: sheetYpt * zoom,
            width: page.width * zoom,
            height: page.height * zoom,
            backgroundColor: resolveColor(layout.page.background, layout.theme) ?? '#ffffff',
            ...(grid ? { backgroundSize: `${10 * zoom}px ${10 * zoom}px` } : {})
          }}
          onPointerDown={(e) => {
            e.stopPropagation();
            if (e.button !== 0) return;
            if (repositionMode) {
              e.preventDefault();
              panning.current = { x: e.clientX, y: e.clientY, ox: sheetXpt, oy: sheetYpt };
              deskRef.current?.classList.add('panning-active');
            } else if (onSheetClick) onSheetClick();
            else startMarquee(e);
          }}
        >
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
          {layout.windows.filter((w) => onPage(w, currentPage)).map((w) => (
            <WindowView
              key={w.id}
              win={w}
              zoom={zoom}
              theme={layout.theme}
              selected={selectedKeys.has(`w:${w.id}`)}
              selectedKeys={selectedKeys}
              drag={drag}
              editKey={editKey}
              readOnly={readOnly}
              pointers={pointers}
              onEdited={onEdited}
              selectedCol={colTarget && colTarget.windowId === w.id ? colTarget.col : null}
              onSelectColumn={onSelectColumn}
              onColumns={onColumns}
              onItemHeight={onItemHeight}
            />
          ))}
          {watermark && <PageWatermarkOverlay watermark={watermark} width={page.width} height={page.height} zoom={zoom} />}
          {drag?.ghost && (
            <div className="drag-ghost" style={{ left: drag.ghost.x * zoom, top: drag.ghost.y * zoom, width: drag.ghost.w * zoom, height: Math.max(4, drag.ghost.h * zoom) }}>
              <span>{drag.ghost.label}</span>
            </div>
          )}
          {guides?.v !== undefined && <div className="guide v" style={{ left: guides.v * zoom }} />}
          {guides?.h !== undefined && <div className="guide h" style={{ top: guides.h * zoom }} />}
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
        </div>
        {!editKey && (
          <div className="sel-layer" style={{ left: RULER + 14 + sheetXpt * zoom, top: originY + sheetYpt * zoom }}>
            <SelectionFrames
              sheet={sheetRef}
              keys={[...selectedKeys]}
              handles={readOnly || (!selEl && selWin?.locked) || drag ? [] : handlesFor(selEl)}
              deps={[layout, zoom, drag, currentPage]}
              onResizeStart={startResize}
            />
          </div>
        )}
      </div>
    </div>
  );
}
