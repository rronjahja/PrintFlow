import type { Layout } from '../core/types';
import { emptyLayout, LEGACY_WINDOW_ALIASES } from '../core/types';
import { parseData } from './fields';
import { readable } from './readable';
import { normalizedWatermark, pageWatermark, withPageWatermark } from '../core/page-watermark';

/**
 * A full-page watermark used to be an element of some section; now it belongs to the page.
 * One that shows a data field stays an element, because the page watermark is fixed text.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function movePageWatermark(l: any): void {
  const stored = pageWatermark(l.page);
  if (stored) { l.page = withPageWatermark(l.page, normalizedWatermark(stored)); return; }
  for (const w of l.windows) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const el = (w.elements ?? []).find((e: any) => e.type === 'WATERMARK' && e.fullPage && !e.binding);
    if (!el) continue;
    const { text, repeat, opacity, angle, fontSize, color } = el;
    l.page = withPageWatermark(l.page, normalizedWatermark({ text, repeat: repeat === true, opacity, angle, fontSize, color }));
    w.elements = w.elements.filter((e: unknown) => e !== el);
    return;
  }
}

/** Fills in what older or partial layouts lack. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function complete(l: any): Layout {
  if (!l.page || typeof l.page !== 'object') l.page = { ...emptyLayout().page, ...(l.pageFormat ? { format: l.pageFormat, orientation: l.orientation ?? 'portrait' } : {}) };
  readable(l);
  // Fold retired window types (ADDRESS, METADATA) into FREE_SECTION so old templates keep working.
  for (const w of l.windows) {
    const alias = LEGACY_WINDOW_ALIASES[w.type];
    if (alias) w.type = alias;
  }
  movePageWatermark(l);
  return l as Layout;
}

/** Parse a stored layout JSON, tolerating older/partial drafts. */
export function parseLayout(json: string | null): Layout {
  try {
    return json ? complete(JSON.parse(json)) : emptyLayout();
  } catch {
    return emptyLayout();
  }
}

/** A layout as a file, together with its sample data. */
export const layoutFile = (layout: Layout, sampleData: string): string => JSON.stringify({ ...layout, sampleData: parseData(sampleData) }, null, 2);

/** A layout file chosen by the user: says what is wrong with it instead of starting empty. */
export function importLayout(text: string): { layout: Layout; data?: Record<string, unknown> } {
  let l;
  try { l = JSON.parse(text); } catch { throw new Error('This file is not valid JSON. Choose a file that was saved with "Export the layout".'); }
  if (!l || !Array.isArray(l.windows)) throw new Error('This file is not a layout. Choose a file that was saved with "Export the layout".');
  const { sampleData, ...layout } = l;
  return { layout: complete(layout), ...(sampleData && typeof sampleData === 'object' && !Array.isArray(sampleData) ? { data: sampleData } : {}) };
}
