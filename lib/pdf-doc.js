'use strict';

/**
 * pdf-doc.js: the drawing surface for lib/pdfkit-renderer.js.
 *
 *   createDoc({ size, info })             a pdfkit document that becomes a PDF
 *   createDoc({ size, info, svg: true })  the same document, recorded as SVG pages
 *
 * The live preview uses the SVG form. Measuring, wrapping, pagination and drawing
 * are the same code for both, so the preview cannot drift away from the PDF.
 *
 * Both forms also get:
 *  - Unicode text. The 14 standard PDF fonts only know Western European characters;
 *    everything else used to print as garbage. Strings that need more switch to an
 *    embedded font with the same metrics.
 *  - Colour checking. pdfkit ignores a colour it does not understand and silently
 *    keeps the previous one, which could make text invisible.
 */

const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');

/* ── fonts ────────────────────────────────────────────────────────────── */

const packageDir = (name) => path.dirname(require.resolve(`${name}/package.json`));
const files = new Map();
/** Font files that come with the installed packages: Liberation Sans (same widths as Helvetica) and DejaVu. */
const fontFile = (name) => {
  if (!files.has(name)) {
    const dir = name.startsWith('Liberation') ? path.join(packageDir('pdfjs-dist'), 'standard_fonts') : path.join(packageDir('dejavu-fonts-ttf'), 'ttf');
    files.set(name, fs.readFileSync(path.join(dir, name)));
  }
  return files.get(name);
};

const STANDARD = /^(Helvetica|Times|Courier)(-|$)/;
const isBold = (name) => /Bold/.test(name);
const isItalic = (name) => /Italic|Oblique/.test(name);

// what the standard fonts can encode (WinAnsi)
// eslint-disable-next-line no-control-regex
const BEYOND_WINANSI = /[^\x00-\x7e\u00a0-\u00ff\u20ac\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u017d\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u017e\u0178]/u;

/** Typographic spaces and invisible characters that Intl or copy and paste put into text. */
const clean = (s) => s
  .replace(/[\u202f\u2009\u2007]/g, '\u00a0').replace(/\u2011/g, '-').replace(/\u2212/g, '-')
  .replace(/[\u200b-\u200f\u2060\ufeff]/g, '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ');

function installText(doc, { embedAlways, warnings }) {
  const raw = { text: doc.text, width: doc.widthOfString, height: doc.heightOfString };
  const missing = new Set();

  /** The embedded counterpart of a standard font; kind is 'text' (same style) or 'symbols' (knows most characters). */
  function embedded(std, kind) {
    const b = isBold(std.name), i = isItalic(std.name);
    const file = kind === 'symbols' ? `DejaVuSans${b ? '-Bold' : ''}.ttf`
      : std.name.startsWith('Times') ? `DejaVuSerif${b || i ? '-' : ''}${b ? 'Bold' : ''}${i ? 'Italic' : ''}.ttf`
        : std.name.startsWith('Courier') ? `DejaVuSansMono${b || i ? '-' : ''}${b ? 'Bold' : ''}${i ? 'Oblique' : ''}.ttf`
          : `LiberationSans-${b && i ? 'BoldItalic' : b ? 'Bold' : i ? 'Italic' : 'Regular'}.ttf`;
    const name = `pf:${std.name}:${kind}`;
    if (!doc._fontFamilies[name]) {
      const keep = doc._font;
      // a buffer alone is matched by font name, so registering gives every style its own metrics
      doc.registerFont(name, fontFile(file));
      doc.font(name);
      const f = doc._font;
      if (f.ascender !== std.ascender) {
        // same line height and baseline as the font it replaces: nothing moves
        f.ascender = std.ascender; f.descender = std.descender; f.lineGap = std.lineGap;
      }
      f._std = std.name; f._kind = kind;
      doc._font = keep;
    }
    return doc._fontFamilies[name];
  }

  const has = (font, ch) => font.font.hasGlyphForCodePoint(ch.codePointAt(0));

  /** Splits a string into runs of [font, text]; one run in almost every case. */
  function runs(str, std) {
    if (!embedAlways && !BEYOND_WINANSI.test(str)) return [[std, str]];
    const same = embedded(std, 'text');
    if (![...str].some((ch) => ch > ' ' && !has(same, ch))) return [[same, str]];
    const symbols = embedded(std, 'symbols');
    const out = [];
    for (let ch of str) {
      let font = same;
      if (ch > ' ' && !has(same, ch)) {
        if (has(symbols, ch)) font = symbols;
        else if (!missing.has(ch)) {
          missing.add(ch);
          if (warnings && missing.size === 1) warnings.push(`The built-in font has no character "${ch}". Upload a font that contains it under Assets and select it for the text.`);
        }
        if (embedAlways && font === same) ch = '?'; // PDF/A forbids the empty box a font shows for an unknown character
      }
      const last = out[out.length - 1];
      if (last && last[0] === font) last[1] += ch; else out.push([font, ch]);
    }
    return out;
  }

  const using = (font, fn) => { const keep = doc._font; doc._font = font; try { return fn(); } finally { doc._font = keep; } };
  const isStandard = () => doc._font && !doc._font._kind && STANDARD.test(doc._font.name || '');
  const runWidth = (rs, o) => rs.reduce((w, [f, s]) => w + using(f, () => raw.width.call(doc, s, o)), 0);
  /** Mixed runs only work on one line; wrapped text takes the font that covers most. */
  const fits = (rs, str, o) => !str.includes('\n') && (!o || !o.width || runWidth(rs) <= o.width);

  doc.widthOfString = function (str, o) {
    const s = clean(String(str ?? ''));
    return isStandard() ? runWidth(runs(s, doc._font), o) : raw.width.call(doc, s, o);
  };
  doc.heightOfString = function (str, o) {
    const s = clean(String(str ?? ''));
    const call = (t) => raw.height.call(doc, t, o);
    if (!isStandard()) return call(s);
    const rs = runs(s, doc._font);
    if (rs.length === 1) return using(rs[0][0], () => call(s));
    return fits(rs, s, o) ? call('x') : using(embedded(doc._font, 'symbols'), () => call(s));
  };
  doc.text = function (str, x, y, o = {}) {
    const s = clean(String(str ?? ''));
    if (!isStandard()) return raw.text.call(doc, s, x, y, o);
    const std = doc._font;
    const rs = runs(s, std);
    if (rs.length === 1) { using(rs[0][0], () => raw.text.call(doc, rs[0][1], x, y, o)); return doc; }
    if (!fits(rs, s, o)) { using(embedded(std, 'symbols'), () => raw.text.call(doc, rs.map((run) => run[1]).join(''), x, y, o)); return doc; }
    let cx = x;
    if (o.width && o.align === 'right') cx += o.width - runWidth(rs);
    else if (o.width && o.align === 'center') cx += (o.width - runWidth(rs)) / 2;
    for (const [f, part] of rs) {
      using(f, () => { raw.text.call(doc, part, cx, y, { lineBreak: false }); cx += raw.width.call(doc, part); });
    }
    return doc;
  };
}

/* ── colours ──────────────────────────────────────────────────────────── */

const hex2 = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

/** Converts what people type (hex, rgb(), colour names) to something pdfkit understands; null if invalid. */
function normalizeColor(doc, c) {
  if (typeof c !== 'string') return c;
  const s = c.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$|^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{8}$/.test(s)) return s.slice(0, 7);
  if (/^[0-9a-f]{6}$/.test(s)) return `#${s}`;
  const m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/);
  if (m) return `#${hex2(m[1])}${hex2(m[2])}${hex2(m[3])}`;
  return /^[a-z]+$/.test(s) && PDFDocument.prototype._normalizeColor.call(doc, s) ? s : null;
}

function installColors(doc) {
  for (const fn of ['fillColor', 'strokeColor']) {
    const orig = doc[fn];
    doc[fn] = function (c, opacity) { return orig.call(doc, normalizeColor(doc, c) || '#111111', opacity); };
  }
}

/* ── SVG recorder ─────────────────────────────────────────────────────── */

const num = (n) => Number(Number(n).toFixed(3));
const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  // eslint-disable-next-line no-control-regex
  .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
const SVG_FAMILY = { Helvetica: "Helvetica,Arial,'Liberation Sans',sans-serif", Times: "'Times New Roman',Times,'Liberation Serif',serif", Courier: "'Courier New',Courier,'Liberation Mono',monospace" };
const IDENTITY = [1, 0, 0, 1, 0, 0];
const multiply = ([a, b, c, d, e, f], [A, B, C, D, E, F]) => [a * A + c * B, b * A + d * B, a * C + c * D, b * C + d * D, a * E + c * F + e, b * E + d * F + f];

/** A pdfkit document that keeps the layout engine but records the drawing calls as SVG. */
class SvgDocument extends PDFDocument {
  constructor(opts) {
    super(opts);
    this.svgPages = [];
    this._ids = 0;
  }

  addPage(o) {
    super.addPage(o);
    if (this._out) this._closeClip();
    this._out = [];
    this.svgPages.push(this._out);
    this._g = { tf: IDENTITY, fill: '#000', stroke: '#000', fo: 1, so: 1, lw: 1, dash: null, cap: 'butt', clip: null };
    this._stack = [];
    this._path = '';
    this._openClip = null;
    return this;
  }

  addContent() { return this; } // no PDF is written

  /* state */
  save() { this._stack.push({ ...this._g }); return this; }
  restore() { if (this._stack.length) this._g = this._stack.pop(); return this; }
  transform(...m) { if (this._g) this._g.tf = multiply(this._g.tf, m); return this; }
  lineWidth(w) { this._g.lw = w; return this; }
  lineCap(c) { this._g.cap = typeof c === 'string' ? c : ['butt', 'round', 'square'][c]; return this; }
  dash(len, o = {}) { this._g.dash = [].concat(len, o.space ?? (Array.isArray(len) ? [] : len)).map(num).join(' '); return this; }
  undash() { this._g.dash = null; return this; }
  fillColor(c, o) { this._g.fill = c; if (o != null) this._g.fo = o; return this; }
  strokeColor(c, o) { this._g.stroke = c; if (o != null) this._g.so = o; return this; }
  fillOpacity(o) { this._g.fo = o; return this; }
  strokeOpacity(o) { this._g.so = o; return this; }
  opacity(o) { this._g.fo = o; this._g.so = o; return this; }
  linearGradient(x1, y1, x2, y2) {
    const stops = [];
    return { gradient: { x1, y1, x2, y2 }, stops, stop(at, color) { stops.push([at, color]); return this; } };
  }

  /* paths */
  _add(cmd, ...p) { this._path += cmd + p.map(num).join(' '); return this; }
  moveTo(x, y) { return this._add('M', x, y); }
  lineTo(x, y) { return this._add('L', x, y); }
  bezierCurveTo(...p) { return this._add('C', ...p); }
  quadraticCurveTo(...p) { return this._add('Q', ...p); }
  rect(x, y, w, h) { return this._add('M', x, y)._add('h', w)._add('v', h)._add('h', -w)._add('Z'); }
  closePath() { return this._add('Z'); }
  clip() {
    const id = `c${++this._ids}`, { tf, clip } = this._g;
    this._def(`<clipPath id="${id}"${clip ? ` clip-path="url(#${clip})"` : ''}><path d="${this._path}"${this._tf(tf)}/></clipPath>`);
    this._path = '';
    this._g.clip = id;
    return this;
  }
  fill(c) { if (c !== undefined) this.fillColor(c); return this._paint(true, false); }
  stroke(c) { if (c !== undefined) this.strokeColor(c); return this._paint(false, true); }
  fillAndStroke(f = this._g.fill, s = f) { this.fillColor(f).strokeColor(s); return this._paint(true, true); }

  _paint(fill, stroke) {
    const g = this._g;
    const attrs = [`fill="${fill ? this._color(g.fill) : 'none'}"`];
    if (fill && g.fo !== 1) attrs.push(`fill-opacity="${num(g.fo)}"`);
    if (stroke) {
      attrs.push(`stroke="${this._color(g.stroke)}" stroke-width="${num(g.lw)}"`);
      if (g.so !== 1) attrs.push(`stroke-opacity="${num(g.so)}"`);
      if (g.dash) attrs.push(`stroke-dasharray="${g.dash}"`);
      if (g.cap !== 'butt') attrs.push(`stroke-linecap="${g.cap}"`);
    }
    if (this._path) this._emit(`<path d="${this._path}" ${attrs.join(' ')}${this._tf(g.tf)}/>`);
    this._path = '';
    return this;
  }

  /* text: called by pdfkit once per finished line */
  _fragment(text, x, y, o) {
    const str = String(text).replace(/\n/g, '').replace(/\s+$/, '');
    if (!str) return;
    const width = this.widthOfString(str, o);
    if (o.width) {
      if (o.align === 'right') x += o.lineWidth - width;
      else if (o.align === 'center') x += (o.lineWidth - width) / 2;
    }
    const length = o.width && o.align === 'justify' ? o.lineWidth : width;
    const f = this._font, g = this._g, name = f._std || f.name || '';
    const family = f._svgFamily ? `'${f._svgFamily}',sans-serif`
      : f._kind === 'symbols' ? "'DejaVu Sans','Segoe UI Symbol',sans-serif"
        : SVG_FAMILY[(name.match(STANDARD) || [])[1]] || SVG_FAMILY.Helvetica;
    const weight = f._svgFamily ? '' : `${isBold(name) ? ' font-weight="700"' : ''}${isItalic(name) ? ' font-style="italic"' : ''}`;
    this._emit(`<text x="${num(x)}" y="${num(y + (f.ascender / 1000) * this._fontSize)}" font-family="${xml(family)}" font-size="${num(this._fontSize)}"${weight}`
      + ` fill="${this._color(g.fill)}"${g.fo !== 1 ? ` fill-opacity="${num(g.fo)}"` : ''}`
      + `${str.length > 1 ? ` textLength="${num(length)}" lengthAdjust="spacingAndGlyphs"` : ''}${this._tf(g.tf)}>${xml(str)}</text>`);
  }

  image(img, x, y, o = {}) {
    const src = img.source;
    const box = o.fit || o.cover || [o.width || (o.height ? (img.width * o.height) / img.height : img.width), o.height || (o.width ? (img.height * o.width) / img.width : img.height)];
    const mode = o.fit ? 'xMidYMid meet' : o.cover ? 'xMinYMin slice' : 'none';
    const type = src[0] === 0x89 ? 'png' : 'jpeg';
    this._emit(`<image x="${num(x)}" y="${num(y)}" width="${num(box[0])}" height="${num(box[1])}" preserveAspectRatio="${mode}" href="data:image/${type};base64,${src.toString('base64')}"${this._tf(this._g.tf)}/>`);
    return this;
  }

  /* output */
  _tf(m) { return m === IDENTITY || m.every((v, i) => v === IDENTITY[i]) ? '' : ` transform="matrix(${m.map(num).join(' ')})"`; }
  _def(s) { this._closeClip(); this._out.push(`<defs>${s}</defs>`); }
  _closeClip() { if (this._openClip) this._out.push('</g>'); this._openClip = null; }
  _emit(s) {
    if (this._openClip !== this._g.clip) {
      this._closeClip();
      if (this._g.clip) this._out.push(`<g clip-path="url(#${this._g.clip})">`);
      this._openClip = this._g.clip;
    }
    this._out.push(s);
  }
  _color(c) {
    if (c && c.gradient) {
      const id = `g${++this._ids}`, { x1, y1, x2, y2 } = c.gradient;
      this._def(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${num(x1)}" y1="${num(y1)}" x2="${num(x2)}" y2="${num(y2)}">${c.stops.map(([at, col]) => `<stop offset="${num(at)}" stop-color="${xml(col)}"/>`).join('')}</linearGradient>`);
      return `url(#${id})`;
    }
    return xml(c);
  }
  /** One SVG string per page. */
  toSvg(w, h) {
    this._closeClip();
    return this.svgPages.map((p) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}pt" height="${h}pt" viewBox="0 0 ${w} ${h}">${p.join('')}</svg>`);
  }
}

/* ── factory ──────────────────────────────────────────────────────────── */

// Pagination is done by the renderer. Without this margin pdfkit would start a page of
// its own as soon as a text line crosses the bottom edge, and shift everything after it.
const PAGE_MARGINS = { top: 0, left: 0, right: 0, bottom: -1e6 };

function createDoc({ size, info = {}, pdfA = false, svg = false, customFonts = {}, theme = null, warnings = [] }) {
  const Doc = svg ? SvgDocument : PDFDocument;
  const doc = new Doc({
    size, margins: PAGE_MARGINS, autoFirstPage: false, info, displayTitle: !!info.Title,
    ...(pdfA ? { subset: 'PDF/A-3b', pdfVersion: '1.7', font: null } : {})
  });
  doc._theme = theme;
  doc._fonts = new Set();
  for (const [name, buf] of Object.entries(customFonts || {})) {
    try {
      const keep = doc._font;
      doc.registerFont(name, buf);
      doc.font(name); // parse now: a broken file must not fail in the middle of a page
      doc._font._svgFamily = name;
      doc._fonts.add(name);
      doc._font = keep;
    } catch { warnings.push(`The font "${name}" could not be read. Helvetica is used instead.`); }
  }
  installText(doc, { embedAlways: pdfA, warnings });
  installColors(doc);
  // open once, draw often: the file is stored once however many pages show it
  doc.openPicture = (buf) => Object.assign(doc.openImage(buf), { source: buf });
  doc.newPage = () => doc.addPage({ size, margins: PAGE_MARGINS });
  return doc;
}

module.exports = { createDoc };
