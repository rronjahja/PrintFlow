import { pointerWithin, rectIntersection, type CollisionDetection } from '@dnd-kit/core';
import type { Layout, LayoutWindow } from '../core/types';
import { emptyLayout, LEGACY_WINDOW_ALIASES } from '../core/types';
import {
  normalizedWatermark,
  pageWatermark,
  withPageWatermark
} from '../core/page-watermark';
/** Parse a stored layout JSON, tolerating older/partial drafts. */
/** Parse a stored layout JSON, tolerating older/partial drafts. */
export function parseLayout(
  json: string | null
): Layout {
  if (!json) return emptyLayout();

  try {
    const l = JSON.parse(json);

    if (!l.page) {
      l.page = emptyLayout().page;
    }

    if (!Array.isArray(l.windows)) {
      l.windows = [];
    }

    let legacyWatermark:
      | Record<string, unknown>
      | undefined;

    for (const w of l.windows) {
      const alias =
        LEGACY_WINDOW_ALIASES[w.type];

      if (alias) {
        w.type = alias;
      }

      if (
        w.type === 'TABLE' &&
        !(
          typeof w.rowHeight === 'number' &&
          w.rowHeight >= 5
        )
      ) {
        w.rowHeight = 16;
      }

      if (Array.isArray(w.elements)) {
        w.elements = w.elements.filter(
          (
            el: Record<string, unknown>
          ) => {
            if (el.type === 'WATERMARK') {
              legacyWatermark ??= el;
              return false;
            }

            return (
              el.type !== 'BACKGROUND' &&
              el.type !== 'PAGE_BORDER'
            );
          }
        );
      }

      if (Array.isArray(w.template)) {
        w.template = w.template.filter(
          (
            el: Record<string, unknown>
          ) =>
            el.type !== 'WATERMARK' &&
            el.type !== 'BACKGROUND' &&
            el.type !== 'PAGE_BORDER'
        );
      }

      for (
        const el of w.elements ?? []
      ) {
        if (
          !(
            typeof el.fontSize ===
            'number' &&
            el.fontSize >= 5
          )
        ) {
          el.fontSize = 10;
        }
      }

      for (
        const el of w.template ?? []
      ) {
        if (
          !(
            typeof el.fontSize ===
            'number' &&
            el.fontSize >= 5
          )
        ) {
          el.fontSize = 10;
        }
      }

      for (
        const col of w.columns ?? []
      ) {
        if (
          col.subtable &&
          !(
            typeof col.subtable
              .rowHeight === 'number' &&
            col.subtable.rowHeight >= 5
          )
        ) {
          col.subtable.rowHeight = 14;
        }
      }
    }

    const storedWatermark =
      pageWatermark(l.page);

    if (storedWatermark) {
      l.page = withPageWatermark(
        l.page,
        normalizedWatermark(
          storedWatermark
        )
      );
    } else if (legacyWatermark) {
      l.page = withPageWatermark(
        l.page,
        normalizedWatermark({
          text: String(
            legacyWatermark.text ||
            'DRAFT'
          ),
          repeat:
            legacyWatermark.repeat !==
            false,
          opacity:
            typeof legacyWatermark.opacity ===
              'number'
              ? legacyWatermark.opacity
              : undefined,
          angle:
            typeof legacyWatermark.angle ===
              'number'
              ? legacyWatermark.angle
              : undefined,
          fontSize:
            typeof legacyWatermark.fontSize ===
              'number'
              ? legacyWatermark.fontSize
              : undefined,
          color:
            typeof legacyWatermark.color ===
              'string'
              ? legacyWatermark.color
              : undefined
        })
      );
    }

    return l as Layout;
  } catch {
    return emptyLayout();
  }
}
/** Prefer window drop zones over the sheet so elements land in the window under the pointer. */
export const collision: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  const wins = within.filter((c) => String(c.id).startsWith('windrop:'));
  if (wins.length) return wins;
  if (within.length) return within;
  return rectIntersection(args);
};

/** Alignment-guide snapping tolerance, in pt. */
export const SNAP = 4;

/** Find alignment lines within tolerance of the dragged window (pure). */
export function computeSnap(
  windows: LayoutWindow[],
  dims: { width: number; height: number },
  currentPage: number,
  winId: string,
  x: number,
  y: number,
  w: number,
  h: number
) {
  const others = windows.filter(
    (o) => o.id !== winId && (o.repeatOnEveryPage || (o.page || 1) === currentPage)
  );
  const vCand = [0, dims.width / 2, dims.width];
  const hCand = [0, dims.height / 2, dims.height];
  for (const o of others) {
    vCand.push(o.x, o.x + o.width / 2, o.x + o.width);
    hCand.push(o.y, o.y + o.height / 2, o.y + o.height);
  }
  const best: { v?: number; h?: number; dx: number; dy: number } = { dx: 0, dy: 0 };
  let bestV = SNAP + 1;
  for (const c of vCand) for (const edge of [x, x + w / 2, x + w]) {
    const d = c - edge;
    if (Math.abs(d) < bestV) { bestV = Math.abs(d); best.v = c; best.dx = d; }
  }
  let bestH = SNAP + 1;
  for (const c of hCand) for (const edge of [y, y + h / 2, y + h]) {
    const d = c - edge;
    if (Math.abs(d) < bestH) { bestH = Math.abs(d); best.h = c; best.dy = d; }
  }
  if (best.v === undefined) best.dx = 0;
  if (best.h === undefined) best.dy = 0;
  return best;
}
