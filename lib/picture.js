'use strict';

/**
 * picture.js: pictures without a native library. Pixels become a PNG file, and drawings
 * (areas and lines, for example a logo inside a PDF) become pixels.
 */

const zlib = require('zlib');

/* ── PNG ──────────────────────────────────────────────────────────────── */

const CRC = Int32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const head = Buffer.alloc(8), end = Buffer.alloc(4);
  head.writeUInt32BE(data.length, 0); head.write(type, 4, 'latin1');
  end.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, end]);
}

/** Rows with the PNG filter that is likely to compress best. */
function filtered(raw, stride, height, bpp) {
  const out = Buffer.alloc((stride + 1) * height), tries = [0, 1, 2, 4].map((type) => ({ type, row: Buffer.alloc(stride) }));
  for (let y = 0; y < height; y++) {
    let best = null, least = Infinity;
    for (const t of tries) {
      let sum = 0;
      for (let i = 0; i < stride; i++) {
        const at = y * stride + i, v = raw[at], left = i >= bpp ? raw[at - bpp] : 0, up = y ? raw[at - stride] : 0, corner = y && i >= bpp ? raw[at - stride - bpp] : 0;
        let guess = 0;
        if (t.type === 1) guess = left;
        else if (t.type === 2) guess = up;
        else if (t.type === 4) { const p = left + up - corner, a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - corner); guess = a <= b && a <= c ? left : b <= c ? up : corner; }
        const d = (v - guess) & 0xff;
        t.row[i] = d; sum += d < 128 ? d : 256 - d;
      }
      if (sum < least) { least = sum; best = t; }
    }
    out[y * (stride + 1)] = best.type;
    best.row.copy(out, y * (stride + 1) + 1);
  }
  return out;
}

/** RGBA pixels as a PNG file, in the smallest way that shows the same. */
function encodePng(width, height, rgba) {
  const count = width * height, palette = new Map();
  let opaque = true, gray = true;
  for (let i = 0; i < count; i++) {
    const at = i * 4;
    if (rgba[at + 3] !== 255) opaque = false;
    if (rgba[at] !== rgba[at + 1] || rgba[at] !== rgba[at + 2]) gray = false;
    if (palette.size <= 256) { const c = rgba.readUInt32BE(at); if (!palette.has(c)) palette.set(c, palette.size); }
  }
  const head = Buffer.alloc(13), parts = [];
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8;
  let data;
  if (palette.size <= 256) {
    head[9] = 3; data = Buffer.alloc((width + 1) * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[y * (width + 1) + 1 + x] = palette.get(rgba.readUInt32BE((y * width + x) * 4));
    const colors = [...palette.keys()];
    parts.push(chunk('PLTE', Buffer.from(colors.flatMap((c) => [c >>> 24, (c >>> 16) & 255, (c >>> 8) & 255]))));
    if (!opaque) parts.push(chunk('tRNS', Buffer.from(colors.map((c) => c & 255))));
  } else {
    const color = gray ? 1 : 3, bpp = color + (opaque ? 0 : 1), raw = Buffer.alloc(count * bpp);
    head[9] = (gray ? 0 : 2) + (opaque ? 0 : 4);
    for (let i = 0; i < count; i++) { for (let k = 0; k < color; k++) raw[i * bpp + k] = rgba[i * 4 + k]; if (!opaque) raw[i * bpp + color] = rgba[i * 4 + 3]; }
    data = filtered(raw, width * bpp, height, bpp);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), ...parts, chunk('IDAT', zlib.deflateSync(data, { level: 8 })), chunk('IEND', Buffer.alloc(0))]);
}

/* ── drawings ─────────────────────────────────────────────────────────── */

const ROWS = 4; // lines that are looked at for each row of pixels

/** How much of each pixel the area covers, 0 to 1. `outlines`: closed lines [x, y, x, y, ...] in pixels. */
function coverage(outlines, width, height, evenOdd) {
  const cover = new Float32Array(width * height), starts = Array.from({ length: height * ROWS }, () => []);
  for (const o of outlines) {
    for (let i = 0, n = o.length; i < n; i += 2) {
      const x0 = o[i], y0 = o[i + 1], x1 = o[(i + 2) % n], y1 = o[(i + 3) % n];
      if (y0 === y1) continue;
      const down = y1 > y0, top = down ? y0 : y1, end = down ? y1 : y0, xTop = down ? x0 : x1, slope = (x1 - x0) / (y1 - y0);
      const first = Math.max(0, Math.ceil(top * ROWS - 0.5)), last = Math.min(height * ROWS - 1, Math.ceil(end * ROWS - 0.5) - 1);
      if (last >= first) starts[first].push({ x: xTop + ((first + 0.5) / ROWS - top) * slope, step: slope / ROWS, last, dir: down ? 1 : -1 });
    }
  }
  let active = [];
  for (let r = 0; r < starts.length; r++) {
    active = active.filter((e) => e.last >= r);
    active.push(...starts[r]);
    if (!active.length) continue;
    active.sort((a, b) => a.x - b.x);
    const row = Math.floor(r / ROWS) * width;
    let winding = 0;
    for (let i = 0; i < active.length - 1; i++) {
      winding += active[i].dir;
      if (evenOdd ? i % 2 : !winding) continue;
      const a = Math.max(0, active[i].x), b = Math.min(width, active[i + 1].x);
      if (b <= a) continue;
      const p = Math.floor(a), q = Math.min(width - 1, Math.floor(b));
      if (p === q) cover[row + p] += (b - a) / ROWS;
      else {
        cover[row + p] += (p + 1 - a) / ROWS;
        for (let x = p + 1; x < q; x++) cover[row + x] += 1 / ROWS;
        cover[row + q] += (b - q) / ROWS;
      }
    }
    for (const e of active) e.x += e.step;
  }
  return cover;
}

/** The outline of a line with a width: a box for each piece, a disc at each bend. */
function lineOutlines(points, closed, w) {
  const out = [], half = w / 2, n = points.length / 2, last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const x0 = points[i * 2], y0 = points[i * 2 + 1], x1 = points[((i + 1) % n) * 2], y1 = points[((i + 1) % n) * 2 + 1], len = Math.hypot(x1 - x0, y1 - y0);
    if (len < 0.001) continue;
    const nx = ((y0 - y1) / len) * half, ny = ((x1 - x0) / len) * half;
    out.push([x0 - nx, y0 - ny, x1 - nx, y1 - ny, x1 + nx, y1 + ny, x0 + nx, y0 + ny]);
    if (w > 1.2 && (closed || i < last - 1)) out.push(Array.from({ length: 16 }, (_, k) => (k % 2 ? y1 + half * Math.sin(((k - 1) * Math.PI) / 8) : x1 + half * Math.cos((k * Math.PI) / 8))));
  }
  return out;
}

/** The points of a path [['M', x, y], ['L', x, y], ['C', x1, y1, x2, y2, x, y], ['Z']] in pixels; curves become short lines. */
function flatten(path, at) {
  const out = [];
  let points = null, closed = false;
  const end = () => { if (points && points.length > 2) out.push({ points, closed }); points = null; closed = false; };
  for (const [op, ...v] of path) {
    if (op === 'M') { end(); points = at(v[0], v[1]); } else if (op === 'Z') { closed = true; const again = points && points.slice(0, 2); end(); points = again; } else if (!points) continue;
    else if (op === 'L') points.push(...at(v[0], v[1]));
    else {
      const [x0, y0] = points.slice(-2), [a, b] = at(v[0], v[1]), [c, d] = at(v[2], v[3]), [x, y] = at(v[4], v[5]), steps = Math.max(3, Math.min(24, Math.ceil((Math.hypot(a - x0, b - y0) + Math.hypot(c - a, d - b) + Math.hypot(x - c, y - d)) / 3)));
      for (let i = 1; i <= steps; i++) { const t = i / steps, u = 1 - t; points.push(u * u * u * x0 + 3 * u * u * t * a + 3 * u * t * t * c + t * t * t * x, u * u * u * y0 + 3 * u * u * t * b + 3 * u * t * t * d + t * t * t * y); }
    }
  }
  end();
  return out;
}

/**
 * Draws shapes into a picture. `box` is the part of the page it shows, `scale` pixels make one point.
 * A shape: { path, fill?, evenOdd?, stroke?, lineWidth?, alpha? }, colors as '#rrggbb'.
 */
function draw(shapes, box, scale) {
  const width = Math.max(1, Math.ceil(box.w * scale)), height = Math.max(1, Math.ceil(box.h * scale)), rgba = Buffer.alloc(width * height * 4);
  const at = (x, y) => [(x - box.x) * scale, (y - box.y) * scale];
  /** Fills the part of the picture that the outlines lie in. */
  const paint = (outlines, evenOdd, color, alpha = 1) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const o of outlines) for (let i = 0; i < o.length; i += 2) { x0 = Math.min(x0, o[i]); x1 = Math.max(x1, o[i]); y0 = Math.min(y0, o[i + 1]); y1 = Math.max(y1, o[i + 1]); }
    const left = Math.max(0, Math.floor(x0)), top = Math.max(0, Math.floor(y0)), w = Math.min(width, Math.ceil(x1)) - left, h = Math.min(height, Math.ceil(y1)) - top;
    if (!(w > 0 && h > 0)) return;
    const cover = coverage(outlines.map((o) => o.map((v, i) => v - (i % 2 ? top : left))), w, h, evenOdd), rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
    for (let i = 0; i < cover.length; i++) {
      const a = Math.min(1, cover[i]) * alpha;
      if (a < 0.004) continue;
      const p = ((top + Math.floor(i / w)) * width + left + (i % w)) * 4, under = rgba[p + 3] / 255, all = a + under * (1 - a);
      for (let k = 0; k < 3; k++) rgba[p + k] = Math.round((rgb[k] * a + rgba[p + k] * under * (1 - a)) / all);
      rgba[p + 3] = Math.round(all * 255);
    }
  };
  for (const s of shapes) {
    const lines = flatten(s.path, at);
    if (s.fill) paint(lines.map((l) => l.points), s.evenOdd, s.fill, s.alpha);
    if (s.stroke) paint(lines.flatMap((l) => lineOutlines(l.points, l.closed, Math.max(0.6, (s.lineWidth || 1) * scale))), false, s.stroke, s.alpha);
  }
  return { width, height, rgba };
}

/**
 * A picture as it stands on the page: turned, mirrored and cut like there, and no finer than needed.
 * `pixel(x, y)` gives [r, g, b, a]; `m` maps the unit square (y upwards) onto the page.
 */
function place({ width, height, pixel }, m, box, maxScale) {
  const across = Math.hypot(m[0], m[1]), down = Math.hypot(m[2], m[3]), scale = Math.min(maxScale, Math.max(width / Math.max(0.1, across), height / Math.max(0.1, down)));
  const w = Math.max(1, Math.round(box.w * scale)), h = Math.max(1, Math.round(box.h * scale)), rgba = Buffer.alloc(w * h * 4), det = m[0] * m[3] - m[1] * m[2];
  if (!det) return null;
  const fine = Math.max(1, Math.min(4, Math.round(Math.max(width / (across * scale), height / (down * scale)))));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let j = 0; j < fine; j++) for (let i = 0; i < fine; i++) {
      const px = box.x + ((x + (i + 0.5) / fine) / w) * box.w - m[4], py = box.y + ((y + (j + 0.5) / fine) / h) * box.h - m[5];
      const u = (m[3] * px - m[2] * py) / det, v = 1 - (m[0] * py - m[1] * px) / det;
      if (u < -0.001 || v < -0.001 || u > 1.001 || v > 1.001) continue;
      const c = pixel(Math.max(0, Math.min(width - 1, Math.floor(u * width))), Math.max(0, Math.min(height - 1, Math.floor(v * height))));
      r += c[0] * c[3]; g += c[1] * c[3]; b += c[2] * c[3]; a += c[3];
    }
    const p = (y * w + x) * 4;
    if (a) { rgba[p] = Math.round(r / a); rgba[p + 1] = Math.round(g / a); rgba[p + 2] = Math.round(b / a); rgba[p + 3] = Math.round(a / (fine * fine)); }
  }
  return { width: w, height: h, rgba };
}

module.exports = { encodePng, draw, place };
