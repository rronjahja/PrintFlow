import { useMemo } from 'react';
import type React from 'react';
import { t } from '../core/i18n';
import { alignOf, tableLook, tableRows } from '../core/rows';
import { filled, useSheet, type SheetData } from '../core/sheet';
import { nameColor, resolveColor } from '../core/theme';
import type { LayoutWindow, TableColumn } from '../core/types';
import { formatValue, printable, resolveValue, withoutDoc } from '../core/values';
import { buildOf, fontStack, printedLength, type Face } from '../utils/geometry';
import { lineStep, oneLine } from '../utils/measure';

/** A table on the sheet: drawTable of lib/pdfkit-renderer.js and lib/table-layout.js, in points. */

function total(c: TableColumn, rows: unknown[], s: SheetData): string {
  if (c.total === 'count') return String(rows.length);
  const v = rows.map((r) => resolveValue(r, c.binding)).filter((x) => x !== undefined && x !== null && x !== '').map(Number).filter(Number.isFinite), sum = v.reduce((a, b) => a + b, 0);
  const value = !v.length ? 0 : c.total === 'avg' ? sum / v.length : c.total === 'min' ? Math.min(...v) : c.total === 'max' ? Math.max(...v) : sum;
  return printable(formatValue(Math.round(value * 1e6) / 1e6, { ...c, format: c.format || 'number' }, s));
}

/** The rows of the first page, and how many follow on the next ones. */
export function useTable(win: LayoutWindow) {
  const s = useSheet();
  return useMemo(() => tableRows(win, s), [win, s]);
}

export function TableArt({ win, table }: { win: LayoutWindow; table: ReturnType<typeof useTable> }) {
  const s = useSheet(), { look, base } = tableLook(win), cols = win.columns ?? [], { widths, head } = table, W = win.width;
  const color = (v: string | undefined, fallback: string) => resolveColor(v, s.theme) ?? fallback;
  const out: React.ReactNode[] = [];
  const put = (n: React.ReactNode) => out.push(<g key={out.length}>{n}</g>);
  const band = (fill: string | undefined, y: number, h: number) => { if (fill) put(<rect y={y} width={W} height={h} fill={color(fill, '#ffffff')} />); };
  const rule = (y: number, width: number, stroke: string) => put(<path d={`M0 ${y}H${W}`} stroke={stroke} strokeWidth={width} />);
  const text = (x: number, y: number, w: number, str: string, fs: number, face: Face, fill: string, align: string) => {
    if (!str) return;
    put(<text x={align === 'right' ? x + w : align === 'center' ? x + w / 2 : x} y={y + fs * buildOf(face).rise} fill={fill} textAnchor={align === 'right' ? 'end' : align === 'center' ? 'middle' : 'start'} style={{ fontFamily: fontStack(face.fontFamily), fontSize: fs, fontWeight: face.bold ? 700 : 400, fontStyle: face.italic ? 'italic' : undefined }} {...printedLength(str, face, fs)}>{str}</text>);
  };
  let y = 0;
  if (head) {
    band(look.headerFill, 0, head);
    const face: Face = { fontFamily: look.fontFamily, bold: look.headerBold !== false }, ty = look.headerFill || look.headerHeight ? (head - look.headSize * 0.925) / 2 : 4;
    let x = 0;
    cols.forEach((c, i) => {
      const label = filled(c.label ?? c.binding ?? '', s.data, s), w = widths[i] - 2 * look.pad;
      text(x + look.pad, ty, w, oneLine(look.headerCase === 'uppercase' ? label.toUpperCase() : label, face, look.headSize, w), look.headSize, face, color(look.headerColor, '#111111'), alignOf(c));
      x += widths[i];
    });
    y = head;
    const width = look.headerLineWidth ?? (look.headerFill ? 0 : 1);
    if (width > 0) rule(y, width, color(look.headerLineColor, '#333333'));
  }
  const lineWidth = look.lineWidth ?? 0.5, lineColor = color(look.lineColor, '#cccccc'), perRow = look.lines !== 'none' && look.lines !== 'outer' && lineWidth > 0;
  table.rows.forEach((row, n) => {
    band(row.mark.fill || (n % 2 ? look.stripe : undefined), y, row.height);
    let x = 0;
    cols.forEach((c, i) => {
      const cell = row.cells[i];
      if (cell.sub) nestedTable(c, cell.sub, x, widths[i], y + 2);
      else {
        const own = color(row.mark.color || c.color || look.color, '#111111'), fill = cell.state ? nameColor(cell.state === 'missing', own) : own;
        const top = look.valign === 'middle' ? y + (row.height - cell.extra - cell.fs * 0.925) / 2 : y + 4, w = widths[i] - 2 * look.pad;
        if (win.wrap === false) text(x + look.pad, top, w, cell.text, cell.fs, cell.face, fill, alignOf(c));
        else cell.lines.forEach((l, k) => text(x + look.pad, top + k * lineStep(cell.fs, cell.face), w, l.text, cell.fs, cell.face, fill, alignOf(c)));
      }
      x += widths[i];
    });
    y += row.height;
    if (perRow) rule(y, lineWidth, lineColor);
  });
  function nestedTable(c: TableColumn, rows: unknown[], x0: number, w0: number, top: number) {
    const sub = c.subtable!, sw = sub.columns.map((k) => k.width || 40), k = w0 / (sw.reduce((a, b) => a + b, 0) || w0), h = (sub.rowHeight ?? 0) > 4 ? sub.rowHeight! : 16;
    let cy = top;
    const line = (value: (col: TableColumn) => string, face: Face, fill: string, align: (col: TableColumn) => string) => {
      let x = x0;
      sub.columns.forEach((col, i) => { const w = sw[i] * k - 6; text(x + 3, cy + 3, w, oneLine(value(col), face, 8, w), 8, face, fill, align(col)); x += sw[i] * k; });
      cy += h;
    };
    if (sub.repeatHeader !== false) { line((col) => filled(col.label ?? col.binding ?? '', s.data, s), { bold: true }, '#555555', (col) => col.align ?? 'left'); put(<path d={`M${x0} ${cy}h${w0}`} stroke="#bbbbbb" strokeWidth={0.4} />); }
    for (const r of rows) { line((col) => (s.names ? `{${withoutDoc(col.binding)}}` : printable(formatValue(resolveValue(r, col.binding), col, s))), {}, '#333333', alignOf); put(<path d={`M${x0} ${cy}h${w0}`} stroke="#e5e5e5" strokeWidth={0.3} />); }
  }
  if (table.totals) {
    band(look.totalFill, y, base);
    const face: Face = { fontFamily: look.fontFamily, bold: true }, labelAt = cols.findIndex((c) => !c.total), top = look.valign === 'middle' ? y + (base - look.fs * 0.925) / 2 : y + 4;
    let x = 0;
    cols.forEach((c, i) => {
      const str = c.total ? total(c, table.all, s) : i === labelAt ? filled(look.totalLabel ?? 'Total', s.data, s) : '';
      let w = widths[i];
      if (!c.total) for (let k = i + 1; k < cols.length && !cols[k].total; k++) w += widths[k];
      text(x + look.pad, top, w - 2 * look.pad, oneLine(str, face, look.fs, w - 2 * look.pad), look.fs, face, color(look.totalColor, '#111111'), c.total ? c.align ?? 'right' : 'left');
      x += widths[i];
    });
    if (!look.totalFill) rule(y, 1, color(look.headerLineColor, '#333333'));
    y += base;
    if (perRow) rule(y, lineWidth, lineColor);
  }
  if ((look.lines === 'grid' || look.lines === 'outer') && lineWidth > 0) {
    const inset = lineWidth / 2, end = Math.min(y, win.height + 1);
    put(<rect x={inset} y={inset} width={Math.max(0, W - lineWidth)} height={Math.max(0, end - lineWidth)} fill="none" stroke={lineColor} strokeWidth={lineWidth} />);
    if (look.lines === 'grid') { let x = 0; for (const w of widths.slice(0, -1)) { x += w; put(<path d={`M${x} 0V${end}`} stroke={lineColor} strokeWidth={lineWidth} />); } }
  }
  return (
    <svg className="art table-art" width={W} height={win.height}>
      {out}
      {!cols.length && <text x={W / 2} y={24} textAnchor="middle" fill="#8a93a3" style={{ fontFamily: fontStack(), fontSize: 10 }}>{t('Drag fields from the left onto this table')}</text>}
    </svg>
  );
}
