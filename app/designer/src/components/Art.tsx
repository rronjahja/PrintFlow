import { memo, useEffect, useId, useState } from 'react';
import type React from 'react';
import { renderHtml } from '../core/api';
import { t } from '../core/i18n';
import { iconPath } from '../core/kit';
import { artSize, content, filled, useSheet, type Ready, type SheetData } from '../core/sheet';
import type { Theme } from '../core/theme';
import { nameColor, resolveColor } from '../core/theme';
import type { GradientFill, LayoutElement } from '../core/types';
import { isBoxed, isTextual } from '../core/types';
import { resolveValue } from '../core/values';
import { buildOf, fontStack, printedLength, textWidth, type Face } from '../utils/geometry';
import { inkHeight, lineStep, oneLine, type Line } from '../utils/measure';

/**
 * The content of an element, drawn like lib/pdfkit-renderer.js and lib/style.js draw it,
 * in points. The sheet is scaled as a whole, so nothing here knows the zoom.
 */

/** A frame for drawing; lines may reach out of it, as in the PDF. */
const Svg = ({ w, h, opacity, children }: { w: number; h: number; opacity?: number; children: React.ReactNode }) =>
  <svg className="art" width={Math.max(0.1, w)} height={Math.max(0.1, h)} style={opacity === undefined ? undefined : { opacity }}>{children}</svg>;

/** A colour or a gradient: calls `draw` with what goes into the fill attribute. */
export function Painted({ fill, theme, w, h, draw }: { fill: string | GradientFill | null | undefined; theme?: Theme; w: number; h: number; draw: (paint: string) => React.ReactNode }) {
  const id = `f${useId().replace(/\W/g, '')}`;
  if (fill === null || fill === undefined) return <>{draw('none')}</>;
  if (typeof fill === 'string') return <>{draw(resolveColor(fill, theme) ?? 'none')}</>;
  const a = ((fill.angle ?? 0) * Math.PI) / 180, half = Math.hypot(w, h) / 2, dx = Math.cos(a) * half, dy = Math.sin(a) * half;
  return (
    <>
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={w / 2 - dx} y1={h / 2 - dy} x2={w / 2 + dx} y2={h / 2 + dy}>
          {fill.stops.map((s, i) => <stop key={i} offset={Math.min(1, Math.max(0, s.at || 0))} stopColor={resolveColor(s.color, theme) ?? '#000'} />)}
        </linearGradient>
      </defs>
      {draw(`url(#${id})`)}
    </>
  );
}

const dash = (style: string | undefined, width: number): React.SVGAttributes<SVGElement> => {
  const w = Math.max(0.5, width || 1);
  return style === 'dashed' ? { strokeDasharray: `${Math.max(4, w * 3)} ${Math.max(3, w * 2)}` } : style === 'dotted' ? { strokeDasharray: `0.1 ${Math.max(3, w * 2)}`, strokeLinecap: 'round' } : {};
};
const border = (el: LayoutElement, theme?: Theme): React.SVGAttributes<SVGElement> => ((el.borderWidth ?? 0) > 0
  ? { stroke: resolveColor(el.borderColor, theme) ?? '#333333', strokeWidth: el.borderWidth, ...dash(el.borderStyle, el.borderWidth!) } : {});

/** One line of text with its baseline where the PDF puts it. */
function TextLine({ x, y, text, fs, face, color, anchor = 'start', gap, underline, strike, width }: {
  x: number; y: number; text: string; fs: number; face: Face; color: string; anchor?: 'start' | 'middle' | 'end'; gap?: number; underline?: boolean; strike?: boolean; width?: number;
}) {
  const { names } = useSheet();
  if (!text) return null;
  const w = width ?? (underline || strike ? textWidth(text, face, fs) : 0);
  const left = anchor === 'end' ? x - w : anchor === 'middle' ? x - w / 2 : x;
  const { rise, high } = buildOf(face), rule = (ly: number) => <path d={`M${left} ${ly}h${w}`} stroke={color} strokeWidth={Math.max(0.5, fs / 10)} />;
  return (
    <>
      <text x={x} y={y + fs * rise} fill={color} textAnchor={anchor} style={{ fontFamily: fontStack(face.fontFamily), fontSize: fs, fontWeight: face.bold ? 700 : 400, fontStyle: face.italic ? 'italic' : undefined, wordSpacing: gap }} {...printedLength(text, face, fs, width)}>{names && text.includes('{') ? text.split(/(\{[^{}]+\})/).map((part, i) => (i % 2 ? <tspan key={i} fill={nameColor(false, color)}>{part}</tspan> : part)) : text}</text>
      {underline && rule(y + fs * (high - 0.05))}
      {strike && rule(y + (fs * high) / 2)}
    </>
  );
}

/** A justified line: the room that is left goes between the words. The last line of a paragraph and a single word stay as they are. */
function justified(l: Line, face: Face, fs: number, room: number): { text: string; gap?: number; width?: number } {
  const text = l.text.trim().replace(/\s+/g, ' '), gaps = l.last ? 0 : text.split(' ').length - 1;
  return gaps ? { text, gap: Math.max(0, (room - textWidth(text, face, fs)) / gaps), width: room } : { text: l.text };
}

const GHOST = '#8a93a3'; // placeholders, which the PDF does not print
const colorOf = (r: Ready, theme: Theme | undefined, normal: string): string =>
  r.shown.state === 'empty' ? GHOST : r.shown.state === 'missing' || r.shown.state === 'name' ? nameColor(r.shown.state === 'missing', resolveColor(r.el.color, theme)) : resolveColor(r.el.color, theme) ?? normal;

function TextArt({ r }: { r: Ready }) {
  const s = useSheet(), { el, fit } = r, { w, h } = artSize(r), color = colorOf(r, s.theme, '#111111');
  if (el.label !== undefined) {
    const fs = el.fontSize ?? 10, labelFace: Face = { fontFamily: el.fontFamily };
    const label = oneLine(filled(el.label, s.data, s), labelFace, fs, w), face: Face = { ...labelFace, bold: el.bold, italic: el.italic }; // in one line, without letter spacing
    const room = Math.max(0, w - textWidth(label, labelFace, fs) - 4);
    return (
      <Svg w={w} h={h}>
        <TextLine x={0} y={0} text={label} fs={fs} face={labelFace} color={resolveColor(el.labelColor, s.theme) ?? '#555555'} />
        <TextLine x={w} y={0} anchor="end" text={oneLine(r.shown.text, face, fs, room)} fs={fs} face={face} color={color} />
      </Svg>
    );
  }
  if (!fit) return null;
  const fs = fit.fontSize, pad = isBoxed(el) ? el.padding ?? 0 : 0, step = lineStep(fs, el), ink = inkHeight(fit.lines.length, fs, el);
  const top = !isBoxed(el) ? 0 : el.valign === 'bottom' ? h - pad - ink : el.valign === 'middle' ? (h - ink) / 2 : pad;
  const align = el.alignment ?? 'left', anchor = align === 'right' ? 'end' : align === 'center' ? 'middle' : 'start';
  const x = align === 'right' ? w - pad : align === 'center' ? w / 2 : pad;
  return (
    <Svg w={w} h={h} opacity={el.opacity}>
      {isBoxed(el) && <Painted fill={el.fill} theme={s.theme} w={w} h={h} draw={(f) => <rect width={w} height={h} rx={Math.min(el.cornerRadius ?? 0, w / 2, h / 2)} fill={f} {...border(el, s.theme)} />} />}
      {fit.lines.map((l, i) => {
        return <TextLine key={i} x={x} y={top + i * step} {...(align === 'justify' ? justified(l, el, fs, w - 2 * pad) : { text: l.text })} fs={fs} face={el} color={color} anchor={anchor} underline={el.underline} strike={el.strike} />;
      })}
    </Svg>
  );
}

/* ── shapes ─────────────────────────────────────────────────────────────── */

type Points = [number, number][];
function trianglePoints(w: number, h: number, dir = 'up'): Points {
  return dir === 'down' ? [[0, 0], [w, 0], [w / 2, h]] : dir === 'left' ? [[w, 0], [w, h], [0, h / 2]] : dir === 'right' ? [[0, 0], [0, h], [w, h / 2]] : [[w / 2, 0], [w, h], [0, h]];
}
function polygonPoints(w: number, h: number, sides: number, rotation: number): Points {
  const rot = ((rotation - 90) * Math.PI) / 180, r = Math.min(w, h) / 2;
  return Array.from({ length: sides }, (_, i) => { const a = rot + (i * 2 * Math.PI) / sides; return [w / 2 + r * Math.cos(a), h / 2 + r * Math.sin(a)] as [number, number]; });
}
function arrowPoints(w: number, h: number, el: LayoutElement): Points {
  const d = el.direction ?? 'right', vert = d === 'up' || d === 'down';
  const s = Math.min(el.thickness ?? (vert ? w : h) * 0.4, vert ? w : h), hd = Math.min(el.headSize ?? (vert ? h : w) * 0.35, vert ? h : w), cx = w / 2, cy = h / 2;
  if (d === 'right') return [[0, cy - s / 2], [w - hd, cy - s / 2], [w - hd, 0], [w, cy], [w - hd, h], [w - hd, cy + s / 2], [0, cy + s / 2]];
  if (d === 'left') return [[w, cy - s / 2], [hd, cy - s / 2], [hd, 0], [0, cy], [hd, h], [hd, cy + s / 2], [w, cy + s / 2]];
  if (d === 'down') return [[cx - s / 2, 0], [cx - s / 2, h - hd], [0, h - hd], [cx, h], [w, h - hd], [cx + s / 2, h - hd], [cx + s / 2, 0]];
  return [[cx - s / 2, h], [cx - s / 2, hd], [0, hd], [cx, 0], [w, hd], [cx + s / 2, hd], [cx + s / 2, h]];
}

function LineShape({ x, y, length, vertical, thickness, color, style }: { x: number; y: number; length: number; vertical?: boolean; thickness: number; color: string; style?: string }) {
  const d = (o: number) => (vertical ? `M${x + o} ${y}v${length}` : `M${x} ${y + o}h${length}`);
  if (style === 'double') return <path d={d(0) + d(thickness + 1.5)} stroke={color} strokeWidth={thickness} />;
  return <path d={d(0)} stroke={color} strokeWidth={thickness} {...dash(style, thickness)} />;
}

function ShapeArt({ r }: { r: Ready }) {
  const s = useSheet(), { el } = r, { w, h } = artSize(r), th = s.theme;
  switch (el.type) {
    case 'RECTANGLE':
      return <Svg w={w} h={h} opacity={el.opacity}><Painted fill={el.fill} theme={th} w={w} h={h} draw={(f) => <rect width={w} height={h} rx={Math.min(el.cornerRadius ?? 0, w / 2, h / 2)} fill={f} {...border(el, th)} />} /></Svg>;
    case 'ELLIPSE':
      return <Svg w={w} h={h} opacity={el.opacity}><Painted fill={el.fill} theme={th} w={w} h={h} draw={(f) => <ellipse cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} fill={f} {...border(el, th)} />} /></Svg>;
    case 'TRIANGLE': case 'POLYGON': case 'ARROW': {
      const pts = el.type === 'TRIANGLE' ? trianglePoints(w, h, el.direction) : el.type === 'POLYGON' ? polygonPoints(w, h, Number.isInteger(el.sides) && el.sides! >= 3 ? el.sides! : 6, el.rotation ?? 0) : arrowPoints(w, h, el);
      return <Svg w={w} h={h} opacity={el.opacity}><Painted fill={el.type === 'ARROW' ? el.fill ?? el.color ?? '#111827' : el.fill} theme={th} w={w} h={h} draw={(f) => <polygon points={pts.map((p) => p.join()).join(' ')} fill={f} {...border(el, th)} />} /></Svg>;
    }
    case 'LINE': {
      const vertical = el.orientation === 'vertical';
      return <Svg w={w} h={h}><LineShape x={0} y={0} length={vertical ? h : w} vertical={vertical} thickness={el.thickness ?? (!vertical && el.height ? el.height : 1)} color={resolveColor(el.color, th) ?? '#333333'} style={el.lineStyle} /></Svg>;
    }
    case 'DIVIDER': {
      const fs = el.fontSize ?? 8, label = filled(el.label ?? el.text, s.data, s), face: Face = { fontFamily: el.fontFamily }, tw = textWidth(label, face, fs) + 12;
      return (
        <Svg w={w} h={h}>
          <LineShape x={0} y={h / 2} length={w} thickness={el.thickness ?? 1} color={resolveColor(el.color, th) ?? '#D1D5DB'} style={el.lineStyle} />
          {label && <rect x={w / 2 - tw / 2} y={h / 2 - fs} width={tw} height={fs * 2} fill={resolveColor(el.labelBackground, th) ?? '#FFFFFF'} />}
          <TextLine x={w / 2 - tw / 2 + 6} y={h / 2 - fs / 2} text={label} fs={fs} face={face} color={resolveColor(el.color, th) ?? '#6B7280'} />
        </Svg>
      );
    }
    case 'SIGNATURE': {
      const fs = el.fontSize ?? 8, ly = h - fs - 6, main = el.showDate ? w * 0.6 : w, dw = w - main - 16, face: Face = { fontFamily: el.fontFamily };
      const ink = resolveColor(el.color, th) ?? '#111827', label = resolveColor(el.labelColor, th) ?? '#6B7280', thick = el.thickness || 1;
      return (
        <Svg w={w} h={h}>
          <LineShape x={0} y={ly} length={main} thickness={thick} color={ink} />
          <TextLine x={0} y={ly + 4} text={filled(el.label ?? 'Signature', s.data, s)} fs={fs} face={face} color={label} />
          {el.showDate && dw > 20 && <><LineShape x={main + 16} y={ly} length={dw} thickness={thick} color={ink} /><TextLine x={main + 16} y={ly + 4} text={filled(el.dateLabel ?? 'Date', s.data, s)} fs={fs} face={face} color={label} /></>}
        </Svg>
      );
    }
    case 'WATERMARK': {
      const face: Face = { bold: el.bold !== false, fontFamily: el.fontFamily };
      const fs = el.fontSize ?? Math.max(18, Math.min(120, (w * 90) / Math.max(1, textWidth(r.shown.text, face, 100))));
      return <Svg w={w} h={h} opacity={el.opacity ?? 0.14}><g transform={`rotate(${el.angle ?? -30} ${w / 2} ${h / 2})`}><TextLine x={w / 2} y={h / 2 - fs / 2} anchor="middle" text={r.shown.text} fs={fs} face={face} color={colorOf(r, th, '#111111')} /></g></Svg>;
    }
    case 'CALLOUT': {
      const fs = el.fontSize ?? 10, pad = el.padding ?? 8, aw = el.accentWidth ?? 3, radius = Math.min(el.cornerRadius ?? 6, w / 2, h / 2), align = el.alignment ?? 'left', tw = w - 2 * pad - aw, face: Face = { fontFamily: el.fontFamily, bold: el.bold, italic: el.italic };
      const x = align === 'right' ? pad + aw + tw : align === 'center' ? pad + aw + tw / 2 : pad + aw;
      return (
        <Svg w={w} h={h}>
          <g opacity={el.opacity}><Painted fill={el.fill ?? '#F3F4F6'} theme={th} w={w} h={h} draw={(f) => <rect width={w} height={h} rx={radius} fill={f} {...border(el, th)} />} /></g>
          <Clip d={`M${radius} 0H${w - radius}A${radius} ${radius} 0 0 1 ${w} ${radius}V${h - radius}A${radius} ${radius} 0 0 1 ${w - radius} ${h}H${radius}A${radius} ${radius} 0 0 1 0 ${h - radius}V${radius}A${radius} ${radius} 0 0 1 ${radius} 0Z`}><rect width={aw} height={h} fill={resolveColor(el.accentColor, th) ?? '#2563EB'} /></Clip>
          {r.fit?.lines.map((l, i) => {
            return <TextLine key={i} x={x} y={pad + i * fs * buildOf(el).line} {...(align === 'justify' ? justified(l, face, fs, tw) : { text: l.text })} fs={fs} face={face} color={colorOf(r, th, '#111827')} anchor={align === 'right' ? 'end' : align === 'center' ? 'middle' : 'start'} />;
          })}
        </Svg>
      );
    }
    case 'ICON': {
      const size = Math.min(w, h);
      return (
        <Svg w={w} h={h} opacity={el.opacity}>
          <g transform={`translate(${(w - size) / 2} ${(h - size) / 2}) scale(${size / 24})`}>
            <Painted fill={el.fill} theme={th} w={24} h={24} draw={(f) => <path d={iconPath(el.icon) ?? iconPath('star')} fill={f} stroke={resolveColor(el.color, th) ?? '#111827'} strokeWidth={el.thickness || 2} strokeLinecap="round" strokeLinejoin="round" />} />
          </g>
        </Svg>
      );
    }
    default: return null; // page backgrounds and borders are drawn for the whole page
  }
}
function Clip({ d, children }: { d: string; children: React.ReactNode }) {
  const id = `c${useId().replace(/\W/g, '')}`;
  return <><defs><clipPath id={id}><path d={d} /></clipPath></defs><g clipPath={`url(#${id})`}>{children}</g></>;
}

/* ── pictures ───────────────────────────────────────────────────────────── */

/** Where a picture comes from, as imageSource in lib/pdfkit-renderer.js finds it; an address the browser can load. */
function pictureSource(el: LayoutElement, scope: unknown): string {
  if (el.assetId) return `/api/v1/assets/${el.assetId}`;
  let src = (el.url ?? '').trim();
  if (!/^(https?:|data:|\/)/i.test(src)) {
    const v = resolveValue(scope, src || el.binding || '');
    src = typeof v === 'string' ? v.trim() : '';
  }
  return src && !/^(https?:|data:|\/)/i.test(src) ? `data:${src.startsWith('/9j/') ? 'image/jpeg' : 'image/png'};base64,${src}` : src;
}

const sizes = new Map<string, { w: number; h: number } | null>();
function usePicture(src: string): { w: number; h: number } | null | undefined {
  const [, bump] = useState(0);
  useEffect(() => {
    if (!src || sizes.has(src)) return;
    let live = true;
    const img = new Image();
    const done = (v: { w: number; h: number } | null) => { if (sizes.size > 200) sizes.clear(); sizes.set(src, v); if (live) bump((n) => n + 1); };
    img.onload = () => done(img.naturalWidth ? { w: img.naturalWidth, h: img.naturalHeight } : null);
    img.onerror = () => done(null);
    img.src = src;
    return () => { live = false; };
  }, [src]);
  return sizes.get(src);
}

const Placeholder = ({ w, h, icon, text, bad }: { w: number; h: number; icon: string; text: string; bad?: boolean }) => {
  const size = Math.min(18, w * 0.4, h * 0.45), color = bad ? '#b3372b' : GHOST, room = h > size + 14 && w > 46;
  return (
    <Svg w={w} h={h}>
      <rect x={0.4} y={0.4} width={Math.max(0, w - 0.8)} height={Math.max(0, h - 0.8)} rx={2} fill={bad ? '#fdf0ee' : '#f1f3f6'} stroke={bad ? '#e0a79f' : '#c3cad5'} strokeWidth={0.8} strokeDasharray="3 2.5" />
      <g transform={`translate(${w / 2 - size / 2} ${h / 2 - size / 2 - (room ? 5 : 0)}) scale(${size / 24})`}><path d={icon} fill="none" stroke={color} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" /></g>
      {room && <TextLine x={w / 2} y={h / 2 + size / 2 - 1} anchor="middle" text={oneLine(text, {}, 7, w - 6)} fs={7} face={{}} color={color} />}
    </Svg>
  );
};
const PICTURE = 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z M9 7a2 2 0 1 0 0 4a2 2 0 1 0 0-4 M21 15l-3.1-3.1a2 2 0 0 0-2.8 0L6 21';
const WARNING = 'M12 4L21 20H3Z M12 10v4 M12 17v.1';

function PictureArt({ r, scope }: { r: Ready; scope: unknown }) {
  const s = useSheet(), { el } = r, src = pictureSource(el, scope), natural = usePicture(src);
  const w = el.width ?? 60, h = el.height ?? (natural ? (natural.h * w) / natural.w : 30);
  if (!src || natural === null) {
    const field = el.binding || (el.url && !/^(https?:|data:|\/)/i.test(el.url) ? el.url : '');
    return <Placeholder w={w} h={h} icon={PICTURE} text={src ? t('Picture not found') : field ? `{${field}}` : t('Double-click to choose')} bad={!!src} />;
  }
  if (!natural) return <Svg w={w} h={h}><rect width={w} height={h} fill="#f1f3f6" /></Svg>;
  const k = el.fit === 'contain' ? Math.min(w / natural.w, h / natural.h) : 0, bw = k ? natural.w * k : w, bh = k ? natural.h * k : h, x = (w - bw) / 2, y = (h - bh) / 2;
  const radius = Math.min(el.cornerRadius ?? 0, bw / 2, bh / 2);
  const image = <image href={src} x={x} y={y} width={bw} height={bh} preserveAspectRatio={el.fit === 'cover' ? 'xMidYMid slice' : 'none'} />;
  return (
    <Svg w={w} h={h} opacity={el.opacity}>
      {radius > 0 ? <Clip d={`M${x + radius} ${y}h${bw - 2 * radius}a${radius} ${radius} 0 0 1 ${radius} ${radius}v${bh - 2 * radius}a${radius} ${radius} 0 0 1 ${-radius} ${radius}h${-(bw - 2 * radius)}a${radius} ${radius} 0 0 1 ${-radius} ${-radius}v${-(bh - 2 * radius)}a${radius} ${radius} 0 0 1 ${radius} ${-radius}Z`}>{image}</Clip> : image}
      {(el.borderWidth ?? 0) > 0 && <rect x={x} y={y} width={bw} height={bh} rx={radius} fill="none" {...border(el, s.theme)} />}
    </Svg>
  );
}

/* ── QR codes and barcodes: the server draws them, so they are the real ones ── */

const codes = new Map<string, { image?: string; problem?: string }>();
function useCode(el: LayoutElement, value: string, w: number, h: number): { image?: string; problem?: string } | undefined {
  const key = JSON.stringify([el.type, el.qrVariant, el.ecLevel, el.margin, el.symbology, el.showText, w, h, value]);
  const [, bump] = useState(0);
  useEffect(() => {
    if (!value || codes.has(key)) return;
    let live = true;
    const timer = window.setTimeout(async () => {
      let result: { image?: string; problem?: string };
      try {
        const { binding: _b, giro: _g, rotation: _r, visibleIf: _v, rules: _u, ...rest } = el;
        const code: LayoutElement = { ...rest, qrVariant: el.qrVariant === 'giro' ? 'qr' : el.qrVariant, x: 0, y: 0, width: w, height: h, binding: 'v' };
        const pw = Math.max(40, w), ph = Math.max(40, h);
        const res = await renderHtml({ page: { format: 'CUSTOM', width: pw, height: ph }, windows: [{ id: 'A', type: 'FREE_SECTION', x: 0, y: 0, width: pw, height: ph, elements: [code] }] }, { v: value });
        const image = /<image [^>]*\/>/.exec(res.html)?.[0];
        result = image ? { image } : { problem: res.warnings?.[0] ?? t('This content does not fit the code') };
      } catch { return; } // server not reachable: try again with the next change
      if (codes.size > 300) codes.clear();
      codes.set(key, result);
      if (live) bump((n) => n + 1);
    }, 200);
    return () => { live = false; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return codes.get(key);
}

/** What a code contains, as codeValue in lib/pdfkit-renderer.js. */
export function codeValue(el: LayoutElement, scope: unknown, s: SheetData): string {
  const full = { ...s, names: false };
  if (el.type === 'QR_CODE' && el.qrVariant === 'giro') {
    const part = (k: 'name' | 'iban' | 'bic' | 'amount' | 'text') => content(el.giro?.[k], scope, full).trim();
    const iban = part('iban').replace(/\s+/g, '').toUpperCase();
    if (!iban || iban.includes('{')) return '';
    const raw = part('amount').replace(/[^\d.,-]/g, ''), amount = Number(/,\d{1,2}$/.test(raw) ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(/,/g, ''));
    return ['BCD', '002', '1', 'SCT', part('bic').replace(/\s+/g, ''), part('name').slice(0, 70), iban, amount > 0 ? `EUR${amount.toFixed(2)}` : '', '', '', part('text').slice(0, 140)].join('\n').trimEnd();
  }
  if (!el.binding) return content(el.text, scope, full);
  const v = resolveValue(scope, el.binding);
  return v === undefined || v === null ? el.text ?? '' : String(v);
}
function CodeArt({ r, scope }: { r: Ready; scope: unknown }) {
  const s = useSheet(), { el } = r, { w, h } = artSize(r), value = codeValue(el, scope, s), code = useCode(el, value, w, h);
  if (!value || code?.problem) return <Placeholder w={w} h={h} icon={code?.problem ? WARNING : 'M3 3h7v7H3Z M14 3h7v7h-7Z M3 14h7v7H3Z M14 14h3v3 M21 14v7h-7'} text={code?.problem ? t('Content does not fit this code') : el.binding ? `{${el.binding}}` : t('No content yet')} bad={!!code?.problem} />;
  if (!code?.image) return <Svg w={w} h={h}><rect width={w} height={h} fill="#f1f3f6" /></Svg>;
  return <svg className="art" width={w} height={h} dangerouslySetInnerHTML={{ __html: code.image }} />;
}
/** Why a code cannot be drawn, for the settings of the element. */
export const useCodeProblem = (el: LayoutElement, scope: unknown, s: SheetData): string | undefined => useCode(el, codeValue(el, scope, s), el.width ?? el.height ?? 60, el.height ?? el.width ?? 60)?.problem;

export const ElementArt = memo(function ElementArt({ r, scope }: { r: Ready; scope: unknown }) {
  const type = r.el.type;
  return isTextual(type) ? <TextArt r={r} /> : type === 'IMAGE' ? <PictureArt r={r} scope={scope} /> : type === 'QR_CODE' || type === 'BARCODE' ? <CodeArt r={r} scope={scope} /> : <ShapeArt r={r} />;
});
