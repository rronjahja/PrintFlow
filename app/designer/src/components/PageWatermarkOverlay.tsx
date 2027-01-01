import type { PageWatermark } from '../core/page-watermark';
import { fontStack, textWidth } from '../utils/geometry';

/** The watermark of every page on the canvas: the same grid as drawWatermark() in lib/style.js. */
export function PageWatermarkOverlay({ watermark, width, height, zoom }: {
  watermark: PageWatermark;
  width: number;
  height: number;
  zoom: number;
}) {
  const text = watermark.text || 'DRAFT';
  const size = watermark.fontSize ?? 34;
  const spots: [number, number][] = [];

  if (watermark.repeat === false) spots.push([0, 0]);
  else {
    const gapX = Math.max(textWidth(text, { bold: true }, size) + 56, watermark.spacingX ?? 210);
    const gapY = Math.max(size * 2.8, watermark.spacingY ?? 150);
    const reach = Math.hypot(width, height) / 2 + 100; // covers the page at every angle
    const rows = Math.ceil(reach / gapY), cols = Math.ceil(reach / gapX);
    for (let row = -rows; row <= rows; row++) {
      for (let col = -cols; col <= cols; col++) spots.push([col * gapX + (row % 2 ? gapX / 2 : 0), row * gapY]);
    }
  }

  return (
    <div className="page-watermark-overlay" aria-hidden="true">
      <div style={{ transform: `rotate(${watermark.angle ?? -30}deg)`, opacity: watermark.opacity ?? 0.14, color: watermark.color ?? '#64748b', fontFamily: fontStack(), fontSize: size * zoom }}>
        {spots.map(([x, y]) => (
          <span key={`${x}:${y}`} style={{ left: x * zoom, top: y * zoom }}>{text}</span>
        ))}
      </div>
    </div>
  );
}
