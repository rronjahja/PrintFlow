import type { Layout } from './types';

/** A text behind (or rather over) every page, e.g. DRAFT or COPY. Part of layout.page. */
export interface PageWatermark {
  text: string;
  /** spread over the page; false: once in the middle */
  repeat?: boolean;
  opacity?: number;
  angle?: number;
  fontSize?: number;
  color?: string;
  spacingX?: number;
  spacingY?: number;
}
type PageWithWatermark = Layout['page'] & { watermark?: PageWatermark };

export const DEFAULT_PAGE_WATERMARK: PageWatermark = { text: 'DRAFT', repeat: true, opacity: 0.14, angle: -30, fontSize: 34, color: '#64748b', spacingX: 210, spacingY: 150 };

export const pageWatermark = (page: Layout['page']): PageWatermark | undefined => (page as PageWithWatermark).watermark;

export function withPageWatermark(page: Layout['page'], watermark: PageWatermark | undefined): Layout['page'] {
  const next: PageWithWatermark = { ...page, watermark };
  if (!watermark) delete next.watermark;
  return next;
}

const between = (v: unknown, min: number, max: number) => Math.max(min, Math.min(max, Number(v)));
/** Values the designer can show and the PDF can draw; for layouts from older versions and files. */
export function normalizedWatermark(value: Partial<PageWatermark> | undefined): PageWatermark | undefined {
  if (!value) return undefined;
  const w = { ...DEFAULT_PAGE_WATERMARK, ...Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== null)) } as Required<PageWatermark>;
  return {
    ...w, text: String(w.text || 'DRAFT').slice(0, 80), opacity: between(w.opacity, 0.03, 0.5), angle: between(w.angle, -90, 90), fontSize: between(w.fontSize, 8, 300),
    spacingX: between(w.spacingX, 60, 800), spacingY: between(w.spacingY, 40, 800)
  };
}
