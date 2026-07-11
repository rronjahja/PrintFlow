/**
 * Alignment engine. Everything works on abstract boxes with a `key`, in ONE
 * coordinate space (the caller passes page-space boxes for windows and elements
 * alike). The caller converts the returned {key,x,y} back to window/element
 * patches. The distinctive behavior here is *anti-overlap packing*: aligning to
 * an edge never stacks items on top of each other — when two would collide, the
 * later one slides to sit immediately beside the first.
 */

export interface IBox { key: string; x: number; y: number; w: number; h: number; }

export type AlignOp =
    | 'left' | 'center-h' | 'right'
    | 'top' | 'middle-v' | 'bottom'
    | 'center-both';

export type DistributeOp =
    | 'dist-left' | 'dist-center-h' | 'dist-right'
    | 'dist-top' | 'dist-center-v' | 'dist-bottom';

export type SpacingOp = 'space-h' | 'space-v';
export type AlignTo = 'selection' | 'page' | 'key';

export interface Pos { key: string; x: number; y: number; }

const R = (n: number) => Math.round(n);
const vOverlap = (a: IBox, b: IBox) => a.y < b.y + b.h && b.y < a.y + a.h;
const hOverlap = (a: IBox, b: IBox) => a.x < b.x + b.w && b.x < a.x + a.w;

export function bboxOf(boxes: IBox[]) {
    const left = Math.min(...boxes.map((b) => b.x));
    const top = Math.min(...boxes.map((b) => b.y));
    const right = Math.max(...boxes.map((b) => b.x + b.w));
    const bottom = Math.max(...boxes.map((b) => b.y + b.h));
    return { left, top, right, bottom, cx: (left + right) / 2, cy: (top + bottom) / 2, w: right - left, h: bottom - top };
}

/** A reference frame to align against: the selection bbox, the page, or the key box. */
export interface Ref { left: number; top: number; right: number; bottom: number; cx: number; cy: number; }

/**
 * Edge align (left/right/top/bottom) with anti-overlap packing.
 * Items are moved to the target edge; any that would overlap an already-placed
 * item are slid along the edge to sit flush beside it (with an optional gap).
 * The `keep` key (key-object) never moves and is placed first.
 */
function alignEdge(boxes: IBox[], op: 'left' | 'right' | 'top' | 'bottom', ref: Ref, gap = 0, keep?: string): Pos[] {
    const horizontal = op === 'left' || op === 'right';
    const work = boxes.map((b) => ({ ...b }));

    // order: the key box first (so it anchors), then along the packing direction
    const dir = (b: IBox) => (horizontal ? b.x : b.y);
    work.sort((a, b) => {
        if (keep) { if (a.key === keep) return -1; if (b.key === keep) return 1; }
        if (op === 'right' || op === 'bottom') return dir(b) - dir(a); // pack from the far edge inward
        return dir(a) - dir(b);
    });

    const placed: IBox[] = [];
    for (const b of work) {
        if (b.key !== keep) {
            if (op === 'left') b.x = ref.left;
            else if (op === 'right') b.x = ref.right - b.w;
            else if (op === 'top') b.y = ref.top;
            else b.y = ref.bottom - b.h;
        }
        // resolve collisions against everything already placed
        let moved = true;
        let guard = 0;
        while (moved && guard++ < 1000) {
            moved = false;
            for (const p of placed) {
                if (vOverlap(b, p) && hOverlap(b, p)) {
                    if (op === 'left') b.x = p.x + p.w + gap;
                    else if (op === 'right') b.x = p.x - b.w - gap;
                    else if (op === 'top') b.y = p.y + p.h + gap;
                    else b.y = p.y - b.h - gap;
                    moved = true;
                }
            }
        }
        placed.push(b);
    }
    return work.map((b) => ({ key: b.key, x: R(b.x), y: R(b.y) }));
}

/** Center align: pack items adjacently into a centered row/column so nothing stacks. */
function alignCenter(boxes: IBox[], axis: 'h' | 'v' | 'both', ref: Ref, gap = 0): Pos[] {
    const work = boxes.map((b) => ({ ...b }));
    if (axis === 'v') {
        // packed column centered on cy, keep x
        work.sort((a, b) => a.y - b.y);
        const total = work.reduce((s, b) => s + b.h, 0) + gap * (work.length - 1);
        let cur = ref.cy - total / 2;
        for (const b of work) { b.y = cur; cur += b.h + gap; }
    } else {
        // packed row centered on cx, keep y (h) or center on cy too (both)
        work.sort((a, b) => a.x - b.x);
        const total = work.reduce((s, b) => s + b.w, 0) + gap * (work.length - 1);
        let cur = ref.cx - total / 2;
        for (const b of work) {
            b.x = cur; cur += b.w + gap;
            if (axis === 'both') b.y = ref.cy - b.h / 2;
        }
    }
    return work.map((b) => ({ key: b.key, x: R(b.x), y: R(b.y) }));
}

export function alignBoxes(boxes: IBox[], op: AlignOp, ref: Ref, opts?: { gap?: number; keep?: string }): Pos[] {
    const gap = opts?.gap ?? 0;
    switch (op) {
        case 'left': case 'right': case 'top': case 'bottom':
            return alignEdge(boxes, op, ref, gap, opts?.keep);
        case 'center-h': return alignCenter(boxes, 'h', ref, gap);
        case 'middle-v': return alignCenter(boxes, 'v', ref, gap);
        case 'center-both': return alignCenter(boxes, 'both', ref, gap);
    }
}

/** Distribute Objects: space a chosen anchor evenly between the two extremes (3+ items). */
export function distributeBoxes(boxes: IBox[], op: DistributeOp): Pos[] {
    if (boxes.length < 3) return boxes.map((b) => ({ key: b.key, x: R(b.x), y: R(b.y) }));
    const horizontal = op.endsWith('left') || op.endsWith('center-h') || op.endsWith('right');
    const anchor = (b: IBox): number => {
        switch (op) {
            case 'dist-left': return b.x;
            case 'dist-center-h': return b.x + b.w / 2;
            case 'dist-right': return b.x + b.w;
            case 'dist-top': return b.y;
            case 'dist-center-v': return b.y + b.h / 2;
            case 'dist-bottom': return b.y + b.h;
        }
    };
    const off = (b: IBox): number => {
        switch (op) {
            case 'dist-left': case 'dist-top': return 0;
            case 'dist-center-h': return b.w / 2;
            case 'dist-center-v': return b.h / 2;
            case 'dist-right': return b.w;
            case 'dist-bottom': return b.h;
        }
    };
    const sorted = [...boxes].sort((a, b) => anchor(a) - anchor(b));
    const min = anchor(sorted[0]);
    const max = anchor(sorted[sorted.length - 1]);
    const step = (max - min) / (sorted.length - 1);
    return sorted.map((b, i) => {
        const pos = R(min + i * step - off(b));
        return horizontal ? { key: b.key, x: pos, y: R(b.y) } : { key: b.key, x: R(b.x), y: pos };
    });
}

/**
 * Distribute Spacing: equalize the GAPS between adjacent items (size-aware).
 * With no gap value, the outer span is kept and leftover space split evenly;
 * with a value, that exact gap (pt) is used, packing from the first item.
 */
export function spaceBoxes(boxes: IBox[], op: SpacingOp, gap?: number): Pos[] {
    if (boxes.length < 2) return boxes.map((b) => ({ key: b.key, x: R(b.x), y: R(b.y) }));
    const horizontal = op === 'space-h';
    const size = (b: IBox) => (horizontal ? b.w : b.h);
    const start = (b: IBox) => (horizontal ? b.x : b.y);
    const sorted = [...boxes].sort((a, b) => start(a) - start(b));
    let g: number;
    if (typeof gap === 'number' && Number.isFinite(gap)) {
        g = gap;
    } else {
        const f = sorted[0], l = sorted[sorted.length - 1];
        const span = (start(l) + size(l)) - start(f);
        const sum = sorted.reduce((s, b) => s + size(b), 0);
        g = (span - sum) / (sorted.length - 1);
    }
    const out: Pos[] = [];
    let cur = start(sorted[0]);
    for (const b of sorted) {
        out.push(horizontal ? { key: b.key, x: R(cur), y: R(b.y) } : { key: b.key, x: R(b.x), y: R(cur) });
        cur += size(b) + g;
    }
    return out;
}

/** Rectangles-intersect test for marquee hit-testing. */
export function intersects(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) {
    return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export type MatchDim = 'w' | 'h' | 'both';
export interface Size { key: string; w?: number; h?: number; }

/** Make selected boxes the same width/height/both — matching the reference box (key), else the largest. */
export function matchSize(boxes: IBox[], dim: MatchDim, refKey?: string): Size[] {
    const ref = boxes.find((b) => b.key === refKey)
        ?? { w: Math.max(...boxes.map((b) => b.w)), h: Math.max(...boxes.map((b) => b.h)) };
    return boxes.map((b) => ({
        key: b.key,
        ...(dim === 'w' || dim === 'both' ? { w: R(ref.w) } : {}),
        ...(dim === 'h' || dim === 'both' ? { h: R(ref.h) } : {})
    }));
}