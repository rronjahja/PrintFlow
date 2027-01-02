import { round2 } from '../core/units';

/**
 * Aligning, spacing and sizing of several things. Everything works on boxes with a `key` in the
 * coordinates of the page; the caller writes the new places back.
 */

export interface IBox { key: string; x: number; y: number; w: number; h: number }
export type AlignOp = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export type SpacingOp = 'space-h' | 'space-v';
/** What the others go by: the selection as a whole, the page, or the one that was clicked last. */
export type AlignTo = 'selection' | 'page' | 'key';
export type MatchDim = 'w' | 'h' | 'both';
/** New places or sizes of a box; what is missing stays as it is. */
export interface Change { key: string; x?: number; y?: number; w?: number; h?: number }
export interface Frame { left: number; top: number; right: number; bottom: number }

export function bboxOf(boxes: IBox[]): Frame {
  return { left: Math.min(...boxes.map((b) => b.x)), top: Math.min(...boxes.map((b) => b.y)), right: Math.max(...boxes.map((b) => b.x + b.w)), bottom: Math.max(...boxes.map((b) => b.y + b.h)) };
}

type Axis = 'x' | 'y';
const sizeOf = (b: IBox, axis: Axis) => (axis === 'x' ? b.w : b.h);
/** Whether two boxes share a good part of the smaller one in this direction. */
const shares = (a: IBox, b: IBox, axis: Axis): boolean => Math.min(a[axis] + sizeOf(a, axis), b[axis] + sizeOf(b, axis)) - Math.max(a[axis], b[axis]) > 0.34 * Math.max(0.01, Math.min(sizeOf(a, axis), sizeOf(b, axis)));

/**
 * One line for all, like in every drawing program: texts that stand one below the other get the
 * same edge or the same center, and a text comes into the middle of the area it lies on. What
 * stands side by side would end up in one pile: such a row keeps its distances and moves as a whole.
 */
export function alignBoxes(boxes: IBox[], op: AlignOp, to: Frame, /** this one stays where it is */ keep?: string): Change[] {
  const axis: Axis = op === 'left' || op === 'center' || op === 'right' ? 'x' : 'y', across: Axis = axis === 'x' ? 'y' : 'x';
  const from = axis === 'x' ? to.left : to.top, end = axis === 'x' ? to.right : to.bottom, part = op === 'left' || op === 'top' ? 0 : op === 'center' || op === 'middle' ? 0.5 : 1;
  const place = (length: number) => from + (end - from - length) * part;
  let rows: IBox[][] = [];
  for (const b of boxes) {
    const beside = rows.filter((r) => r.some((o) => shares(o, b, across) && !shares(o, b, axis)));
    rows = [...rows.filter((r) => !beside.includes(r)), [...beside.flat(), b]];
  }
  return rows.flatMap((row) => {
    const start = Math.min(...row.map((b) => b[axis])), length = Math.max(...row.map((b) => b[axis] + sizeOf(b, axis))) - start;
    const by = row.some((b) => b.key === keep) ? 0 : place(length) - start;
    return row.map((b) => ({ key: b.key, [axis]: round2(b[axis] + by) }));
  });
}

/** The same distance between neighbours: the one that is given, or the space there is, divided evenly. */
export function spaceBoxes(boxes: IBox[], op: SpacingOp, gap?: number): Change[] {
  const axis: Axis = op === 'space-h' ? 'x' : 'y', sorted = [...boxes].sort((a, b) => a[axis] - b[axis]);
  if (sorted.length < 2) return [];
  const first = sorted[0], last = sorted[sorted.length - 1];
  const between = gap ?? (last[axis] + sizeOf(last, axis) - first[axis] - sorted.reduce((a, b) => a + sizeOf(b, axis), 0)) / (sorted.length - 1);
  let at = first[axis];
  return sorted.map((b) => { const c = { key: b.key, [axis]: round2(at) }; at += sizeOf(b, axis) + between; return c; });
}

/** As wide or as high as the one that was clicked last, otherwise as the largest. */
export function matchSize(boxes: IBox[], dim: MatchDim, like?: string): Change[] {
  const one = boxes.find((b) => b.key === like) ?? { w: Math.max(...boxes.map((b) => b.w)), h: Math.max(...boxes.map((b) => b.h)) };
  return boxes.map((b) => ({ key: b.key, ...(dim === 'h' ? {} : { w: round2(one.w) }), ...(dim === 'w' ? {} : { h: round2(one.h) }) }));
}

/** Whether two boxes touch, for the selection frame. */
export const intersects = (a: Omit<IBox, 'key'>, b: Omit<IBox, 'key'>): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
