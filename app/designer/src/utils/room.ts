import { ready, type SheetData } from '../core/sheet';
import { childrenOf, elementSize, growsWithText, isList, isTextual, withChildren, type Layout, type LayoutElement, type LayoutWindow } from '../core/types';
import { round2 } from '../core/units';
import { textWidth } from './geometry';
import { plannedHeight, spread } from './measure';

const TALLER: (keyof LayoutElement)[] = ['text', 'fontSize', 'lineHeight', 'fontFamily', 'bold'];
/** Can this change make a text higher? Not when it is dragged larger by hand. */
export const mayGrow = (patch: Partial<LayoutElement>): boolean => TALLER.some((k) => k in patch) && !('width' in patch);

/** Is this the same design, apart from one element and from what gave way to it? */
export const onlyDiffers = (a: Layout, b: Layout, windowId: string, elementId: string): boolean => a.windows.length === b.windows.length && a.windows.every((w, i) => {
  const o = b.windows[i];
  if (w.id !== o.id || w.columns !== o.columns) return false;
  if (w.id !== windowId) return w.elements === o.elements && w.template === o.template;
  const x = childrenOf(w), y = childrenOf(o);
  return x.length === y.length && x.every((e, n) => e.id === y[n].id && (e.id === elementId || (e.x === y[n].x && e.text === y[n].text && e.binding === y[n].binding)));
});

/**
 * Somebody wrote more lines or chose bigger letters in a section that grows: what stands below the text gives way,
 * and a box around it gets higher. Lines that only certain data need are no part of the layout, they are added when it is drawn.
 */
export function makeRoom(before: LayoutWindow, after: LayoutWindow, id: string): LayoutWindow {
  const old = childrenOf(before).find((e) => e.id === id), now = childrenOf(after).find((e) => e.id === id);
  if (!old || !now || !(growsWithText(after) || (after.type === 'SUBFORM' && after.flow)) || !isTextual(now.type) || now.label !== undefined || typeof now.y !== 'number') return after;
  const extra = plannedHeight(now) - plannedHeight(old);
  if (extra < 0.5) return after;
  const there = childrenOf(before).filter((e) => typeof e.x === 'number' && typeof e.y === 'number' && !['BACKGROUND', 'PAGE_BORDER'].includes(e.type));
  const moves = spread(there.map((el) => {
    const text = isTextual(el.type) && el.label === undefined;
    return { el, extra: el.id === id ? extra : 0, width: text ? textWidth((el.text ?? '').split('\n')[0], el, el.fontSize ?? 10) : elementSize(el).w, height: text ? plannedHeight(el) : elementSize(el).h };
  }));
  const by = new Map(there.map((e, i) => [e.id, moves[i]]));
  return withChildren(after, childrenOf(after).map((e) => {
    const m = e.id === id ? undefined : by.get(e.id);
    return !m || (!m.dy && !m.grow) ? e : { ...e, y: round2(e.y! + m.dy), ...(m.grow ? { height: round2((e.height ?? 0) + m.grow) } : {}) };
  }));
}

/**
 * Where elements have to stand in the design so that they are seen at the places in `seen` (ID -> y): a text above them may need more
 * lines than planned and push them down. `w` is the section with all of them in it.
 */
export function landing(w: LayoutWindow, seen: Map<string, number>, s: SheetData): Map<string, number> {
  let at = seen;
  if (isList(w)) return at;
  for (let i = 0; i < 4; i++) {
    const here = at, pushed = new Map(ready(withChildren(w, childrenOf(w).map((e) => (here.has(e.id) ? { ...e, y: here.get(e.id) } : e))), s.data, s).map((r) => [r.el.id, r.dy]));
    const next = new Map([...seen].map(([id, y]) => [id, round2(y - (pushed.get(id) ?? 0))]));
    if ([...next].every(([id, y]) => Math.abs(y - here.get(id)!) < 0.05)) break;
    at = next;
  }
  return at;
}
