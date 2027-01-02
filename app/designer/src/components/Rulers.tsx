import { useEffect, useRef } from 'react';
import { t } from '../core/i18n';
import { fmtNumber, rulerStep, useUnit } from '../core/units';
import type { Box } from '../utils/geometry';

export const RULER = 20;

/**
 * Rulers along the top and the left side. They start at the corner of the page, show the
 * unit of the user, mark what is selected, and a guide can be dragged out of them.
 */
export function Rulers({ desk, sheet, zoom, page, marked, onGuide }: {
  desk: React.RefObject<HTMLDivElement>;
  sheet: React.RefObject<HTMLDivElement>;
  zoom: number;
  page: { width: number; height: number };
  marked: Box | null;
  onGuide?: (axis: 'v' | 'h', e: React.PointerEvent) => void;
}) {
  const top = useRef<HTMLCanvasElement | null>(null), left = useRef<HTMLCanvasElement | null>(null);
  const mouseX = useRef<HTMLElement | null>(null), mouseY = useRef<HTMLElement | null>(null);
  const unit = useUnit();
  const draw = useRef(() => {});
  draw.current = () => {
    const d = desk.current?.getBoundingClientRect(), s = sheet.current?.getBoundingClientRect();
    if (!d || !s) return;
    const css = getComputedStyle(document.documentElement), color = (n: string) => css.getPropertyValue(n).trim();
    const { tick, label, per } = rulerStep(unit, zoom), dpr = window.devicePixelRatio || 1;
    const one = (c: HTMLCanvasElement | null, along: number, from: number, size: number, mark: [number, number] | null, vertical: boolean) => {
      const g = c?.getContext('2d');
      if (!c || !g) return;
      const w = vertical ? RULER : along, h = vertical ? along : RULER;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.width = `${w}px`; c.style.height = `${h}px`; }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = color('--panel-3'); g.fillRect(0, 0, w, h);
      const bar = (a: number, b: number, fill: string) => { g.fillStyle = fill; if (vertical) g.fillRect(0, a, RULER, b - a); else g.fillRect(a, 0, b - a, RULER); };
      bar(from, from + size * zoom, color('--panel'));
      if (mark) bar(from + mark[0] * zoom, from + mark[1] * zoom, color('--accent-soft'));
      g.fillStyle = color('--muted'); g.strokeStyle = color('--line-2'); g.lineWidth = 1; g.font = `10px ${css.getPropertyValue('--sans')}`; g.textBaseline = 'top';
      g.beginPath();
      const first = Math.floor(-from / zoom / tick), last = Math.ceil((along - from) / zoom / tick);
      for (let i = first; i <= last; i++) {
        const pt = i * tick, at = Math.round(from + pt * zoom) + 0.5, big = Math.abs(pt / label - Math.round(pt / label)) < 1e-6, len = big ? RULER : 5;
        if (vertical) { g.moveTo(RULER - len, at); g.lineTo(RULER, at); } else { g.moveTo(at, RULER - len); g.lineTo(at, RULER); }
        if (!big) continue;
        const text = fmtNumber(Math.round((pt / per) * 100) / 100);
        if (vertical) { g.save(); g.translate(3, at + 3); g.rotate(-Math.PI / 2); g.textAlign = 'right'; g.fillText(text, 0, 0); g.restore(); } else g.fillText(text, at + 3, 3);
      }
      g.stroke();
      g.strokeStyle = color('--line'); g.beginPath();
      if (vertical) { g.moveTo(RULER - 0.5, 0); g.lineTo(RULER - 0.5, along); } else { g.moveTo(0, RULER - 0.5); g.lineTo(along, RULER - 0.5); }
      g.stroke();
    };
    one(top.current, d.width, s.left - d.left, page.width, marked ? [marked.x, marked.x + marked.w] : null, false);
    one(left.current, d.height, s.top - d.top, page.height, marked ? [marked.y, marked.y + marked.h] : null, true);
  };
  useEffect(() => { draw.current(); });
  useEffect(() => {
    const el = desk.current;
    if (!el) return;
    const again = () => draw.current();
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      if (mouseX.current) mouseX.current.style.transform = `translateX(${e.clientX - r.left}px)`;
      if (mouseY.current) mouseY.current.style.transform = `translateY(${e.clientY - r.top}px)`;
    };
    const size = new ResizeObserver(again), look = new MutationObserver(again);
    size.observe(el);
    look.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    el.addEventListener('scroll', again, { passive: true });
    window.addEventListener('pointermove', move, { passive: true });
    return () => { size.disconnect(); look.disconnect(); el.removeEventListener('scroll', again); window.removeEventListener('pointermove', move); };
  }, [desk]);
  const tip = onGuide && t('Drag a guide line onto the page');
  return (
    <>
      <div className="ruler corner">{unit}</div>
      <div className={`ruler top${onGuide ? ' usable' : ''}`} data-tip={tip} onPointerDown={(e) => { if (e.button === 0) onGuide?.('h', e); }}><canvas ref={top} /><i ref={mouseX} /></div>
      <div className={`ruler left${onGuide ? ' usable' : ''}`} data-tip={tip} onPointerDown={(e) => { if (e.button === 0) onGuide?.('v', e); }}><canvas ref={left} /><i ref={mouseY} /></div>
    </>
  );
}
