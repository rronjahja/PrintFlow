'use strict';

/**
 * pdf-read.js: what is on the pages of a PDF, in points from the upper left corner of the page as it is shown.
 *
 *   text     { x, base, w, size, str, font, bold, italic, color, angle, spacing, apart }   base: the line the letters stand on, apart: after a space
 *   rect     { x, y, w, h, fill?, stroke?, lw?, dash?, radius?, alpha? }
 *   ellipse  the same without a radius
 *   line     { x, y, len, vertical, color, lw, dash?, alpha? }
 *   drawing  { shapes, x, y, w, h }          everything that is not one of the simple shapes
 *   image    { x, y, w, h, picture }         picture: { width, height, rgba }
 *
 * Everything has a `seq`: what comes later lies on top.
 */

const pdfjs = quietly(() => require('pdfjs-dist/legacy/build/pdf.js'));
const { place } = require('./picture');

/** pdfjs writes into the log that there is no canvas. Nothing is drawn on one here. */
function quietly(f) { const { log, warn } = console; console.log = console.warn = () => {}; try { return f(); } finally { console.log = log; console.warn = warn; } }

const { OPS } = pdfjs;
const r2 = (v) => Math.round(v * 100) / 100;
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const hex = (c) => `#${[0, 1, 2].map((i) => Math.max(0, Math.min(255, Math.round(c[i]))).toString(16).padStart(2, '0')).join('')}`;
const meet = (a, b) => (!a ? b : !b ? a : { x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });
const around = (pts) => { const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]); return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }; };
const boxOf = (m, [x0, y0, x1, y1]) => around([apply(m, x0, y0), apply(m, x1, y0), apply(m, x0, y1), apply(m, x1, y1)]);

/* ── shapes ───────────────────────────────────────────────────────────── */

/** The parts of a path, each with its end points, the number of curves and its box. */
function partsOf(path) {
  const out = [];
  let cur = null;
  for (const c of path) {
    if (c[0] === 'M') { cur = { cmds: [c], ends: [[c[1], c[2]]], curves: 0, closed: false }; out.push(cur); continue; }
    if (!cur) continue;
    cur.cmds.push(c);
    if (c[0] === 'L') cur.ends.push([c[1], c[2]]); else if (c[0] === 'C') { cur.ends.push([c[5], c[6]]); cur.curves += 1; } else cur.closed = true;
  }
  return out.filter((p) => p.cmds.length > 1).map((p) => ({ ...p, box: around(p.ends.concat(p.cmds.filter((c) => c[0] === 'C').flatMap((c) => [[(c[1] + c[3]) / 2, (c[2] + c[4]) / 2]]))) }));
}

const near = (a, b, t = 0.35) => Math.abs(a - b) <= t;
/** rect (with the radius of its corners), ellipse, or null. */
function kindOf(p) {
  const e = p.ends.slice(), again = near(e[0][0], e[e.length - 1][0]) && near(e[0][1], e[e.length - 1][1]);
  if (again && e.length > 2) e.pop();
  const b = around(e);
  if (!p.curves) {
    const corner = ([x, y]) => (near(x, b.x0) || near(x, b.x1)) && (near(y, b.y0) || near(y, b.y1)), straight = e.every((a, i) => { const n = e[(i + 1) % e.length]; return near(a[0], n[0]) || near(a[1], n[1]); });
    return e.length >= 4 && e.length <= 5 && (p.closed || again || e.length >= 4) && e.every(corner) && straight ? { kind: 'rect', radius: 0, box: b } : null;
  }
  const w = b.x1 - b.x0, h = b.y1 - b.y0, cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, top = e.filter(([, y]) => near(y, b.y0, 0.06)).map(([x]) => x), left = e.filter(([x]) => near(x, b.x0, 0.06)).map(([, y]) => y);
  if (w < 0.5 || h < 0.5) return null;
  if (e.length >= 4 && e.every(([x, y]) => Math.abs(Math.hypot((x - cx) / (w / 2), (y - cy) / (h / 2)) - 1) < 0.03)) return { kind: 'ellipse', box: b };
  const rest = [b.x1 - Math.max(...top), Math.min(...left) - b.y0, b.y1 - Math.max(...left)], radius = Math.min(...top) - b.x0;
  if (!(radius > 0.2) || radius > Math.min(w, h) / 2 + 0.5 || rest.some((r) => Math.abs(r - radius) > 0.6)) return null;
  const round = e.every(([x, y]) => { const dx = Math.max(0, Math.abs(x - cx) - w / 2 + radius), dy = Math.max(0, Math.abs(y - cy) - h / 2 + radius); return dx && dy ? Math.abs(Math.hypot(dx, dy) - radius) < 0.3 + radius * 0.04 : near(dx || dy, radius); });
  return round ? { kind: 'rect', radius: r2(radius), box: b } : null;
}

/* ── a page ───────────────────────────────────────────────────────────── */

/** Letters of symbol fonts that everybody knows, and letters that are joined. */
const SYMBOL = { '\uf0b7': '•', '\uf0a7': '▪', '\uf0fc': '✓', '\uf0d8': '➢', '\uf0e0': '→', '\uf0a8': '☐', '\uf0fe': '☒', '\uf02d': '-', '\uf0be': '-' };
const clean = (s) => s.replace(/[\uf000-\uf0ff]/g, (c) => SYMBOL[c] ?? c).replace(/[\ufb00-\ufb06]/g, (c) => c.normalize('NFKC')).replace(/[\u00a0\u2007\u202f]/g, ' ').replace(/[\u00ad\u200b-\u200f\ufeff]/g, '');
const unknown = (s) => /[\u0000-\u001f\ue000-\uf8ff\ufffd]/.test(s);

async function readPage(page) {
  const view = page.getViewport({ scale: 1 }), base = view.transform, list = await page.getOperatorList(), items = [], lost = { texts: 0, pictures: 0 };
  // pictures and blends may arrive later than the list
  const shelf = (id) => (id.startsWith('g_') ? page.commonObjs : page.objs), ready = new Map();
  const ids = list.fnArray.flatMap((fn, i) => { const a = list.argsArray[i] || []; return [OPS.paintImageXObject, OPS.paintImageXObjectRepeat, OPS.shadingFill].includes(fn) ? [a[0]] : [OPS.paintImageMaskXObject, OPS.paintImageMaskXObjectRepeat].includes(fn) ? [a[0]?.data] : fn === OPS.paintImageMaskXObjectGroup ? (a[0] || []).map((m) => m.data) : fn === OPS.setFillColorN || fn === OPS.setStrokeColorN ? [a[1]] : []; }).filter((id) => typeof id === 'string');
  await Promise.all([...new Set(ids)].map((id) => new Promise((done) => { const late = setTimeout(done, 5000); shelf(id).get(id, (o) => { clearTimeout(late); ready.set(id, o); done(); }); })));
  const object = (id) => { if (ready.has(id)) return ready.get(id); try { return shelf(String(id)).get(id); } catch { return null; } };
  const first = () => ({ ctm: base, fill: '#000000', stroke: '#000000', lw: 1, dash: null, ca: 1, CA: 1, clip: null, font: null, size: 10, cs: 0, ws: 0, hs: 1, rise: 0, lead: 0, mode: 0 });
  let gs = first(), path = [], clipNext = false, tm = [1, 0, 0, 1, 0, 0], x = 0, y = 0, lineX = 0, lineY = 0, seq = 0, apart = false;
  const stack = [], add = (kind, o) => items.push({ kind, seq, ...o });
  const save = () => stack.push({ ...gs }), restore = () => { gs = stack.pop() || gs; };
  const move = (dx, dy) => { lineX += dx; lineY += dy; x = lineX; y = lineY; };
  /** the visible part of a box */
  const seen = (b) => { const c = meet(meet(b, gs.clip), { x0: 0, y0: 0, x1: view.width, y1: view.height }); return c.x1 - c.x0 > 0.05 || c.y1 - c.y0 > 0.05 ? (c.x1 >= c.x0 && c.y1 >= c.y0 ? c : null) : null; };

  /** Colors, or the blend between two of them. */
  const paintOf = (args, m) => {
    if (args[0] !== 'Shading') return Array.isArray(args[1]) || ArrayBuffer.isView(args[1]) ? hex(args[1]) : null;
    const ir = object(args[1]);
    if (!ir || ir[0] !== 'RadialAxial' || !ir[3]?.length) return null;
    const color = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : '#808080'), stops = ir[3].map(([at, c]) => ({ at: r2(at), color: color(c) }));
    if (ir[1] !== 'axial' || stops.length < 2) return stops[Math.floor(stops.length / 2)].color;
    const t = args[2] ? mul(m, args[2]) : m, a = apply(t, ...ir[4]), b = apply(t, ...ir[5]), few = stops.length > 5 ? [0, 0.25, 0.5, 0.75, 1].map((k) => stops[Math.round(k * (stops.length - 1))]) : stops;
    return { type: 'linear', angle: Math.round((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI), stops: few };
  };

  const paint = (fills, strokes, evenOdd) => {
    const parts = partsOf(path);
    if (!parts.length) return;
    const look = (kind) => ({ ...(kind.fill ? { fill: kind.fill } : {}), ...(kind.stroke ? { stroke: kind.stroke, lw: kind.lw, ...(gs.dash ? { dash: gs.dash } : {}) } : {}), ...((kind.fill ? gs.ca : gs.CA) < 0.99 ? { alpha: r2(kind.fill ? gs.ca : gs.CA) } : {}) });
    const lw = r2(gs.lw * Math.sqrt(Math.abs(gs.ctm[0] * gs.ctm[3] - gs.ctm[1] * gs.ctm[2])) || 0.5), fill = fills ? gs.fill : null, stroke = strokes ? gs.stroke : null;
    const plain = typeof fill === 'string' || !fill, kinds = parts.map(kindOf);
    const put = (k, part, o) => { const b = seen(k.box); if (!b) return; const w = b.x1 - b.x0, h = b.y1 - b.y0;
      if (o.fill && !o.stroke && plain && (w < 2.2 || h < 2.2) && Math.max(w, h) > 3 * Math.min(w, h)) return add('line', h < w ? { x: r2(b.x0), y: r2((b.y0 + b.y1) / 2), len: r2(w), vertical: false, color: o.fill, lw: r2(Math.max(0.25, h)), ...(o.alpha ? { alpha: o.alpha } : {}) } : { x: r2((b.x0 + b.x1) / 2), y: r2(b.y0), len: r2(h), vertical: true, color: o.fill, lw: r2(Math.max(0.25, w)), ...(o.alpha ? { alpha: o.alpha } : {}) });
      add(k.kind, { x: r2(b.x0), y: r2(b.y0), w: r2(w), h: r2(h), ...look(o), ...(k.radius > 0.4 ? { radius: k.radius } : {}) }); };
    // a frame that is drawn as the area between two boxes
    if (fill && plain && !stroke && parts.length === 2 && kinds.every(Boolean)) {
      const [a, b] = kinds[0].box.x1 - kinds[0].box.x0 > kinds[1].box.x1 - kinds[1].box.x0 ? kinds : [kinds[1], kinds[0]], d = [b.box.x0 - a.box.x0, b.box.y0 - a.box.y0, a.box.x1 - b.box.x1, a.box.y1 - b.box.y1];
      if (d.every((v) => v > 0.05 && v < 12) && Math.max(...d) - Math.min(...d) < 0.3) { const t = (d[0] + d[1] + d[2] + d[3]) / 4; return put({ ...a, box: { x0: a.box.x0 + t / 2, y0: a.box.y0 + t / 2, x1: a.box.x1 - t / 2, y1: a.box.y1 - t / 2 } }, parts[0], { stroke: fill, lw: r2(t) }); }
    }
    // a circle that is cut off at the edge is no circle any more
    const cut = (k) => { const b = k.kind === 'rect' && !(k.radius > 0.4) ? null : seen(k.box); return !!b && ['x0', 'y0', 'x1', 'y1'].some((e) => Math.abs(b[e] - k.box[e]) > 1); };
    if (kinds.every((k) => k && !cut(k)) && parts.length <= 12 && !(evenOdd && parts.length > 1)) return parts.forEach((p, i) => put(kinds[i], p, { ...(fill ? { fill } : {}), ...(stroke ? { stroke, lw } : {}) }));
    // straight lines from left to right and from top to bottom
    if (stroke && !fill && parts.every((p) => !p.curves)) {
      const lines = parts.flatMap((p) => { const e = p.closed ? [...p.ends, p.ends[0]] : p.ends; return e.slice(1).map((b, i) => [e[i], b]); }).filter(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]) > 0.5);
      if (lines.every(([a, b]) => near(a[0], b[0], 0.6) || near(a[1], b[1], 0.6))) {
        for (const [a, b] of lines) { const vertical = near(a[0], b[0], 0.6) && !near(a[1], b[1], 0.6), s = seen(around([a, b])); if (s) add('line', { x: r2(s.x0), y: r2(s.y0), len: r2(vertical ? s.y1 - s.y0 : s.x1 - s.x0), vertical, color: stroke, lw, ...(gs.dash ? { dash: gs.dash } : {}), ...(gs.CA < 0.99 ? { alpha: r2(gs.CA) } : {}) }); }
        return;
      }
    }
    const b = seen(around(parts.flatMap((p) => [[p.box.x0, p.box.y0], [p.box.x1, p.box.y1]])));
    if (!b) return;
    const grow = stroke ? lw / 2 : 0, color = plain ? fill : fill.stops[0].color;
    add('drawing', { x: b.x0 - grow, y: b.y0 - grow, w: b.x1 - b.x0 + 2 * grow, h: b.y1 - b.y0 + 2 * grow, shapes: [{ path, ...(color ? { fill: color, evenOdd } : {}), ...(stroke ? { stroke, lineWidth: lw } : {}), alpha: fill ? gs.ca : gs.CA }] });
  };
  const endPath = () => { if (clipNext && path.length) { const p = partsOf(path); if (p.length) gs.clip = meet(gs.clip, around(p.flatMap((q) => [[q.box.x0, q.box.y0], [q.box.x1, q.box.y1]]))); } clipNext = false; path = []; };

  const image = (img, mask) => {
    const src = typeof img === 'string' ? object(img) : img && typeof img.data === 'string' ? { ...img, ...object(img.data) } : img, m = gs.ctm, b = seen(boxOf(m, [0, 0, 1, 1]));
    if (!b || b.x1 - b.x0 < 0.5 || b.y1 - b.y0 < 0.5) return;
    if (!src || !src.data || !src.width) { lost.pictures += 1; return; }
    const { width, height, data } = src, row = Math.ceil(width / 8), ink = typeof gs.fill === 'string' ? [1, 3, 5].map((i) => parseInt(gs.fill.slice(i, i + 2), 16)) : [0, 0, 0], alpha = Math.round(gs.ca * 255), bit = (px, py) => (data[py * row + (px >> 3)] >> (7 - (px & 7))) & 1;
    const pixel = mask ? (px, py) => [...ink, bit(px, py) ? 0 : alpha]
      : src.kind === 1 ? (px, py) => { const v = bit(px, py) ? 255 : 0; return [v, v, v, alpha]; }
        : src.kind === 2 ? (px, py) => { const i = (py * width + px) * 3; return [data[i], data[i + 1], data[i + 2], alpha]; }
          : (px, py) => { const i = (py * width + px) * 4; return [data[i], data[i + 1], data[i + 2], (data[i + 3] * alpha) / 255]; };
    const box = { x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 };
    const picture = place({ width, height, pixel }, m, box, box.w * box.h > 60000 ? 2.5 : box.w * box.h > 12000 ? 3.5 : 5); // 180 to 360 dots per inch
    if (picture) add('image', { x: r2(box.x), y: r2(box.y), w: r2(box.w), h: r2(box.h), picture });
  };

  /** The outline of a letter, for fonts whose letters cannot be read. */
  const outline = (font, glyph, m) => {
    const out = []; let t = m; const keep = [];
    const pen = { save: () => keep.push(t), restore: () => { t = keep.pop() || t; }, scale: (a, b) => { t = mul(t, [a, 0, 0, b, 0, 0]); }, transform: (...a) => { t = mul(t, a); }, translate: (a, b) => { t = mul(t, [1, 0, 0, 1, a, b]); },
      moveTo: (a, b) => out.push(['M', ...apply(t, a, b)]), lineTo: (a, b) => out.push(['L', ...apply(t, a, b)]), bezierCurveTo: (a, b, c, d, e, f) => out.push(['C', ...apply(t, a, b), ...apply(t, c, d), ...apply(t, e, f)]), closePath: () => out.push(['Z']), beginPath: () => {},
      quadraticCurveTo: (a, b, c, d) => { const l = out[out.length - 1]; if (!l || l[0] === 'Z') return; const [cx, cy] = apply(t, a, b), [ex, ey] = apply(t, c, d), [sx, sy] = l.slice(-2); out.push(['C', sx + (2 * (cx - sx)) / 3, sy + (2 * (cy - sy)) / 3, ex + (2 * (cx - ex)) / 3, ey + (2 * (cy - ey)) / 3, ex, ey]); } };
    try { for (const c of page.commonObjs.get(`${font.loadedName}_path_${glyph.fontChar}`)) pen[c.cmd]?.(...(c.cmd === 'scale' ? [gs.size, -gs.size] : c.args || [])); } catch { return []; }
    return out;
  };

  const text = (glyphs) => {
    const font = gs.font, m = mul(gs.ctm, tm), dir = gs.size < 0 ? -1 : 1, size = Math.abs(gs.size), unit = (font?.fontMatrix || [0.001])[0] * size, tall = Math.hypot(m[2], m[3]) * size, hs = gs.hs * dir, wide = Math.hypot(m[0], m[1]) * Math.abs(hs);
    let at = 0, run = null;
    const angle = Math.round((Math.atan2(m[1] * hs, m[0] * hs) * 1800) / Math.PI) / 10, hidden = !font || gs.mode === 3 || gs.mode === 7 || tall < 1 || (gs.ca < 0.02 && gs.mode === 0);
    const close = () => { if (run && run.str.trim()) { const s = clean(run.str), [px, py] = apply(m, x + run.from * hs, y + gs.rise);
      if (!hidden && px > -20 && px < view.width + 5 && py > -5 && py < view.height + 20 && (!gs.clip || angle || (px < gs.clip.x1 + 1 && px + (run.to - run.from) * wide > gs.clip.x0 - 1 && py > gs.clip.y0 - 2 && py - tall * 0.7 < gs.clip.y1 + 2))) {
        add('text', { x: px, base: py, w: (run.to - run.from) * wide, size: r2(tall), str: s.trim(), font: font.name || '', bold: !!(font.bold || font.black || (gs.mode === 2 && gs.lw > 0)) || /bold|black|heavy|semibold|demi/i.test(font.name || ''), italic: !!font.italic || /italic|oblique/i.test(font.name || ''), serif: !!font.isSerifFont, mono: !!font.isMonospace, color: typeof gs.fill === 'string' ? gs.fill : gs.fill ? gs.fill.stops[0].color : '#000000', angle, spacing: r2(gs.cs * wide), ...(apart || /^\s/.test(s) ? { apart: true } : {}), ...(gs.ca < 0.99 ? { alpha: r2(gs.ca) } : {}) });
      } apart = /\s$/.test(run.str); } run = null; };
    for (const g of glyphs || []) {
      if (typeof g === 'number') { const by = (-g * size) / 1000; if (run && by > size * 0.16) { if (by > size * 1.2) close(); else if (!run.str.endsWith(' ')) run.str += ' '; } at += by; continue; }
      if (!g) continue;
      const w = g.width * unit + ((g.isSpace ? gs.ws : 0) + gs.cs) * dir, str = g.unicode ?? '', shown = clean(str);
      if (font && !font.isType3Font && str && unknown(shown) && !hidden) {
        // a symbol or a font without names for its letters: its shape is kept
        close();
        const shape = outline(font, g, mul(m, [hs, 0, 0, 1, x + at * hs, y + gs.rise])), parts = partsOf(shape);
        if (parts.length) { const b = around(parts.flatMap((p) => [[p.box.x0, p.box.y0], [p.box.x1, p.box.y1]])); add('drawing', { x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0, letters: true, shapes: [{ path: shape, fill: typeof gs.fill === 'string' ? gs.fill : '#000000', alpha: gs.ca }] }); } else if (str.trim()) lost.texts += 1;
      } else if (str) {
        // old programs put columns side by side with many spaces
        if (!str.trim() && !run) apart = true;
        if (str.trim() || run) { run ??= { str: '', from: at, to: at }; run.str += str; if (str.trim()) run.to = at + w - gs.cs * dir; }
        if (run && / {3}$/.test(run.str)) close();
      }
      at += w;
    }
    close();
    x += at * hs;
  };

  for (let i = 0; i < list.fnArray.length; i++) {
    const a = list.argsArray[i] || [];
    seq = i;
    switch (list.fnArray[i]) {
      case OPS.save: save(); break;
      case OPS.restore: restore(); break;
      case OPS.transform: gs.ctm = mul(gs.ctm, a); break;
      case OPS.paintFormXObjectBegin: save(); if (Array.isArray(a[0]) && a[0].length === 6) gs.ctm = mul(gs.ctm, a[0]); if (a[1]) gs.clip = meet(gs.clip, boxOf(gs.ctm, a[1])); break;
      case OPS.beginGroup: save(); if (a[0]?.matrix) gs.ctm = mul(gs.ctm, a[0].matrix); break;
      case OPS.beginAnnotation: save(); gs = { ...first(), ctm: mul(mul(base, a[2] || [1, 0, 0, 1, 0, 0]), a[3] || [1, 0, 0, 1, 0, 0]) }; break;
      case OPS.paintFormXObjectEnd: case OPS.endGroup: case OPS.endAnnotation: restore(); break;
      case OPS.setLineWidth: gs.lw = a[0]; break;
      case OPS.setDash: gs.dash = a[0]?.length && Math.max(...a[0]) > 0 ? (Math.max(...a[0]) <= 2.2 * Math.max(0.5, gs.lw) ? 'dotted' : 'dashed') : null; break;
      case OPS.setGState: for (const [k, v] of a[0] || []) { if (k === 'ca') gs.ca = v; else if (k === 'CA') gs.CA = v; else if (k === 'LW') gs.lw = v; else if (k === 'Font') { gs.font = object(v[0]); gs.size = v[1]; } } break;
      case OPS.setFillRGBColor: gs.fill = hex(a); break;
      case OPS.setStrokeRGBColor: gs.stroke = hex(a); break;
      case OPS.setFillColorN: gs.fill = paintOf(a, base); break;
      case OPS.setStrokeColorN: { const c = paintOf(a, base); gs.stroke = c && typeof c === 'object' ? c.stops[0].color : c || '#808080'; break; }
      case OPS.constructPath: {
        const [ops, v] = a, p = (k) => apply(gs.ctm, v[k], v[k + 1]);
        let k = 0;
        for (const op of ops) {
          if (op === OPS.rectangle) { const [x0, y0, w, h] = v.slice(k, k + 4); k += 4; const q = (px, py) => apply(gs.ctm, px, py); path.push(['M', ...q(x0, y0)], ['L', ...q(x0 + w, y0)], ['L', ...q(x0 + w, y0 + h)], ['L', ...q(x0, y0 + h)], ['Z']); }
          else if (op === OPS.moveTo) { path.push(['M', ...p(k)]); k += 2; }
          else if (op === OPS.lineTo) { path.push(['L', ...p(k)]); k += 2; }
          else if (op === OPS.curveTo) { path.push(['C', ...p(k), ...p(k + 2), ...p(k + 4)]); k += 6; }
          else if (op === OPS.curveTo2) { const l = path[path.length - 1]; path.push(['C', ...(l ? l.slice(-2) : p(k)), ...p(k), ...p(k + 2)]); k += 4; }
          else if (op === OPS.curveTo3) { path.push(['C', ...p(k), ...p(k + 2), ...p(k + 2)]); k += 4; }
          else if (op === OPS.closePath) path.push(['Z']);
        }
        break;
      }
      case OPS.clip: case OPS.eoClip: clipNext = true; break;
      case OPS.endPath: endPath(); break;
      case OPS.fill: paint(true, false, false); endPath(); break;
      case OPS.eoFill: paint(true, false, true); endPath(); break;
      case OPS.stroke: paint(false, true, false); endPath(); break;
      case OPS.closeStroke: path.push(['Z']); paint(false, true, false); endPath(); break;
      case OPS.fillStroke: paint(true, true, false); endPath(); break;
      case OPS.eoFillStroke: paint(true, true, true); endPath(); break;
      case OPS.closeFillStroke: path.push(['Z']); paint(true, true, false); endPath(); break;
      case OPS.closeEOFillStroke: path.push(['Z']); paint(true, true, true); endPath(); break;
      case OPS.shadingFill: { const f = paintOf(['Shading', a[0]], gs.ctm), b = seen(gs.clip || { x0: 0, y0: 0, x1: view.width, y1: view.height }); if (f && b) add('rect', { x: r2(b.x0), y: r2(b.y0), w: r2(b.x1 - b.x0), h: r2(b.y1 - b.y0), fill: f }); break; }
      case OPS.paintImageXObject: image(a[0]); break;
      case OPS.paintInlineImageXObject: image(a[0]); break;
      case OPS.paintImageMaskXObject: image(a[0], true); break;
      case OPS.paintImageXObjectRepeat: { const [id, sx, sy, at] = a; for (let k = 0; k < at.length; k += 2) { save(); gs.ctm = mul(gs.ctm, [sx, 0, 0, sy, at[k], at[k + 1]]); image(id); restore(); } break; }
      case OPS.paintImageMaskXObjectRepeat: { const [img, sx, kx, ky, sy, at] = a; for (let k = 0; k < at.length; k += 2) { save(); gs.ctm = mul(gs.ctm, [sx, kx, ky, sy, at[k], at[k + 1]]); image(img, true); restore(); } break; }
      case OPS.paintImageMaskXObjectGroup: for (const img of a[0] || []) { save(); gs.ctm = mul(gs.ctm, img.transform); image(img, true); restore(); } break;
      case OPS.paintSolidColorImageMask: { const b = seen(boxOf(gs.ctm, [0, 0, 1, 1])); if (b && typeof gs.fill === 'string') add('rect', { x: r2(b.x0), y: r2(b.y0), w: r2(b.x1 - b.x0), h: r2(b.y1 - b.y0), fill: gs.fill }); break; }
      case OPS.beginText: tm = [1, 0, 0, 1, 0, 0]; x = y = lineX = lineY = 0; break;
      case OPS.setCharSpacing: gs.cs = a[0]; break;
      case OPS.setWordSpacing: gs.ws = a[0]; break;
      case OPS.setHScale: gs.hs = a[0] / 100; break;
      case OPS.setLeading: gs.lead = -a[0]; break;
      case OPS.setFont: gs.font = object(a[0]); gs.size = a[1]; break;
      case OPS.setTextRenderingMode: gs.mode = a[0]; break;
      case OPS.setTextRise: gs.rise = a[0]; break;
      case OPS.moveText: move(a[0], a[1]); break;
      case OPS.setLeadingMoveText: gs.lead = a[1]; move(a[0], a[1]); break;
      case OPS.setTextMatrix: tm = Array.from(a); x = y = lineX = lineY = 0; break;
      case OPS.nextLine: move(0, gs.lead); break;
      case OPS.showText: text(a[0]); break;
      default: break;
    }
  }
  return { width: view.width, height: view.height, items, lost };
}

/** The pages of a PDF, at most `most` of them, and no more when it takes too long: others wait for the server, too. */
async function readPdf(buffer, most = 10) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
  try {
    const pages = [], start = Date.now();
    for (let n = 1; n <= Math.min(most, doc.numPages) && Date.now() - start < 5000; n++) { pages.push(await readPage(await doc.getPage(n))); await new Promise(setImmediate); }
    return { count: doc.numPages, pages };
  } finally { doc.destroy().catch(() => undefined); }
}

module.exports = { readPdf };
