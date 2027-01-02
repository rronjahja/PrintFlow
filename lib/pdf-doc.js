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
const fonts = require('./fonts');

/* ── fonts ────────────────────────────────────────────────────────────── */

const packageDir = (name) => path.dirname(require.resolve(`${name}/package.json`));
const files = new Map();
/** A font file of an installed package. */
const fontFile = (pkg, ...at) => {
  const key = [pkg, ...at].join('/');
  if (!files.has(key)) files.set(key, fs.readFileSync(path.join(packageDir(pkg), ...at)));
  return files.get(key);
};

const STANDARD = /^(Helvetica|Times|Courier)(-|$)/;
/** Points by which a line may be wider than its box. Sums of widths differ in the last decimal, depending on the order. */
const TIE = 0.0003;
const isBold = (name) => /Bold/.test(name);
const isItalic = (name) => /Italic|Oblique/.test(name);
/** The font that is embedded in place of a standard one. It looks the same and has the same widths: Liberation Sans, Tinos, Cousine. */
function twinOf(name) {
  const b = isBold(name), i = isItalic(name), google = `${b ? '700Bold' : '400Regular'}${i ? '_Italic' : ''}`;
  if (name.startsWith('Helvetica')) return fontFile('pdfjs-dist', 'standard_fonts', `LiberationSans-${b && i ? 'BoldItalic' : b ? 'Bold' : i ? 'Italic' : 'Regular'}.ttf`);
  const serif = name.startsWith('Times');
  try { return serif ? fontFile('@expo-google-fonts/tinos', google, `Tinos_${google}.ttf`) : fontFile('@expo-google-fonts/cousine', google, `Cousine_${google}.ttf`); } catch {
    // not installed: DejaVu is wider, but it has every letter
    return fontFile('dejavu-fonts-ttf', 'ttf', serif ? `DejaVuSerif${b || i ? '-' : ''}${b ? 'Bold' : ''}${i ? 'Italic' : ''}.ttf` : `DejaVuSansMono${b || i ? '-' : ''}${b ? 'Bold' : ''}${i ? 'Oblique' : ''}.ttf`);
  }
}

/** Opens a font for one name only: pdfkit would take another one of the same file that is already open, with the metrics of that one. */
function openFont(doc, name, buf) {
  const { _font: keep, _fontSize: size, _fontFamilies: known } = doc;
  doc.registerFont(name, buf);
  doc._fontFamilies = Object.create(null);
  try { doc.font(name); known[name] = doc._font; return doc._font; } finally { Object.assign(doc, { _fontFamilies: known, _font: keep, _fontSize: size }); }
}

// what the standard fonts cannot encode
// eslint-disable-next-line no-control-regex
const BEYOND_WINANSI = new RegExp(`[^\\x00-\\x7e\\u00a0-\\u00ff${fonts.WINANSI_EXTRA}]`, 'u');

/** Typographic spaces and invisible characters that Intl or copy and paste put into text. */
// eslint-disable-next-line no-misleading-character-class
const ODD = /[\t\r\u2007\u2009\u200b-\u200f\u2011\u202f\u2060\u2212\ufeff]/;
const clean = (s) => (!ODD.test(s) ? s : s
  .replace(/[\u202f\u2009\u2007]/g, '\u00a0').replace(/\u2011/g, '-').replace(/\u2212/g, '-')
  .replace(/[\u200b-\u200f\u2060\ufeff]/g, '').replace(/\r\n?/g, '\n').replace(/\t/g, '    '));

function installText(doc, { embedAlways, warnings }) {
  const raw = { text: doc.text, width: doc.widthOfString, height: doc.heightOfString, lines: doc._text };
  // a line that fills its width exactly fits, here as in the designer, however the widths of its words were added up
  doc._text = (str, x, y, o, each) => raw.lines.call(doc, str, x, y, o && o.width ? { ...o, width: o.width + TIE } : o, each);
  const missing = new Set();

  /** The embedded counterpart of a standard font; kind is 'text' (same style) or 'symbols' (knows most characters). */
  function embedded(std, kind) {
    const name = `pf:${std.name}:${kind}:${Math.round(std.ascender)}`;
    if (!doc._fontFamilies[name]) {
      const f = openFont(doc, name, kind === 'symbols' ? fontFile('dejavu-fonts-ttf', 'ttf', `DejaVuSans${isBold(std.name) ? '-Bold' : ''}.ttf`) : twinOf(std.name));
      if (f.ascender !== std.ascender) {
        // same line height and baseline as the font it replaces: nothing moves
        f.ascender = std.ascender; f.descender = std.descender; f.lineGap = std.lineGap;
      }
      f._std = std.name; f._kind = kind;
      if (kind === 'text') {
        // text that the standard font could print keeps its widths and kerning as well: every line breaks and ends at the same place
        const width = f.widthOfString, encode = f.encode, same = (s) => !BEYOND_WINANSI.test(s);
        f.widthOfString = function (s, size, features) { return same(s) ? std.widthOfString(s, size) : width.call(this, s, size, features); };
        f.encode = function (s, features) {
          if (!same(s)) return encode.call(this, s, features);
          const [codes, at] = encode.call(this, s, { liga: false, ...features }), advances = std.font.advancesForGlyphs(std.font.glyphsForString(s));
          return [codes, at.length === advances.length ? at.map((p, k) => ({ ...p, xAdvance: advances[k] })) : at];
        };
      }
    }
    return doc._fontFamilies[name];
  }

  /** Spaces and soft hyphens are not drawn. */
  const has = (font, ch) => {
    const known = font._known || (font._known = new Map([['\u00ad', true]]));
    let is = known.get(ch);
    if (is === undefined) known.set(ch, is = ch <= ' ' || font.font.hasGlyphForCodePoint(ch.codePointAt(0)));
    return is;
  };
  const hasAll = (font, str) => { for (const ch of str) if (!has(font, ch)) return false; return true; };

  /** A standard font with the heights of another one. */
  const standardLike = (name, f) => {
    if (!doc._fontFamilies[name]) { const keep = doc._font; doc.font(name); doc._font = keep; }
    return Object.assign(Object.create(doc._fontFamilies[name]), { ascender: f.ascender, descender: f.descender, lineGap: f.lineGap });
  };

  /**
   * Splits a string into runs of [font, text]; one run in almost every case. A character that the font lacks comes from Helvetica,
   * and from DejaVu Sans when that one lacks it, too: the designer names the fonts in the same order.
   */
  function runs(str, std) {
    const standard = isStandard(std);
    if (standard && !embedAlways && !BEYOND_WINANSI.test(str)) return [[std, str]];
    const same = standard ? embedded(std, 'text') : std;
    if (hasAll(same, str)) return [[same, str]];
    const like = standard ? std : standardLike(`Helvetica${std._bold || std._italic ? '-' : ''}${std._bold ? 'Bold' : ''}${std._italic ? 'Oblique' : ''}`, std);
    const others = [...(standard ? [] : [embedded(like, 'text')]), embedded(like, 'symbols')], out = [];
    for (let ch of str) {
      let font = same;
      if (!has(same, ch)) {
        font = others.find((f) => has(f, ch));
        if (!font) {
          font = same;
          if (!missing.has(ch)) {
            missing.add(ch);
            if (warnings && missing.size === 1) warnings.push(`The font of a text has no character "${ch}". Choose another font for this text, or add one of your own under "Fonts" in the settings of the page.`);
          }
          if (embedAlways || !standard) ch = '?'; // PDF/A forbids the empty box a font shows for an unknown character
        }
      }
      const last = out[out.length - 1];
      if (last && last[0] === font) last[1] += ch; else out.push([font, ch]);
    }
    return out;
  }

  const using = (font, fn) => { const keep = doc._font; doc._font = font; try { return fn(); } finally { doc._font = keep; } };
  const isStandard = (f) => !f._kind && !f._svgFamily && STANDARD.test(f.name || '');
  /** Fonts that were already chosen by runs() draw directly. */
  const plain = () => !doc._font || !!doc._font._kind;
  const runWidth = (rs, o) => rs.reduce((w, [f, s]) => w + using(f, () => raw.width.call(doc, s, o)), 0) + (rs.length - 1) * ((o && o.characterSpacing) || 0);

  const fragment = doc._fragment;
  /**
   * Draws a finished line. The space at its end does not count, neither for the middle nor for a line under the text. A soft hyphen is
   * a place where a word may break: only the one at the end of a line is printed. With several fonts in it a line is drawn part by part.
   */
  doc._fragment = function (str, x, y, o) {
    const { align, lineWidth, characterSpacing: gap = 0 } = o, whole = str.replace(/\u00ad/g, '').trimEnd(), s = o.width && align === 'justify' ? whole.trimStart().replace(/\s+/g, ' ') : whole;
    const rs = plain() ? [[doc._font, s]] : runs(s, doc._font);
    if (!s) return;
    const width = doc.widthOfString(s, o), pure = width - gap * (s.length - 1);
    let at = x;
    if (o.width && align === 'center') at += (lineWidth - width) / 2;
    if (rs.length === 1) { using(rs[0][0], () => fragment.call(doc, rs[0][1], at, y, { ...o, align: align === 'center' ? 'left' : align, textWidth: pure })); return; }
    const spaces = (t) => (t.match(/\s/g) || []).length, more = o.width && align === 'justify' && spaces(s) ? Math.max(0, (lineWidth - width) / spaces(s)) : 0;
    if (o.width && align === 'right') at += lineWidth - width;
    let ruled = width + more * spaces(s); // the line under the text is drawn in one piece
    for (const [f, part] of rs) {
      using(f, () => {
        const long = (t) => (t ? raw.width.call(doc, t) + gap * t.length + more * spaces(t) : 0), text = part.trim(), lead = long(part.slice(0, part.length - part.trimStart().length));
        if (text) fragment.call(doc, text, at + lead, y, { ...o, width: undefined, align: 'left', wordSpacing: more, underline: o.underline && ruled > 0, strike: o.strike && ruled > 0, ruled: ruled - lead, textWidth: ruled - lead - gap * (text.length - 1), wordCount: 1 });
        if (text) ruled = 0;
        at += long(part);
      });
    }
  };
  doc.widthOfString = function (str, o) {
    // some fonts give the line break a width: the last word of a line would wrap although it fits
    const s = clean(String(str ?? '')).replace(/[\r\n\u00ad]+/g, '');
    return plain() ? raw.width.call(doc, s, o) : runWidth(runs(s, doc._font), o);
  };
  /** Calls `fn` with the text and its font. With several fonts in a text every word is measured with its own. */
  const wrapped = (str, fn) => {
    const s = clean(String(str ?? '')), rs = plain() ? [] : runs(s, doc._font);
    return rs.length === 1 ? using(rs[0][0], () => fn(rs[0][1])) : fn(s);
  };
  doc.heightOfString = (str, o) => wrapped(str, (s) => raw.height.call(doc, s, o));
  /** Number of lines a text with a width breaks into. */
  doc.linesOfString = (str, o) => wrapped(str, (s) => { const { x, y } = doc; let n = 0; doc._text(s, x, y, o, () => { n += 1; }); doc.x = x; doc.y = y; return n; });
  /** Draws the first `n` lines of a text with a width, the last one with "\u2026". */
  doc.textCut = (str, x, y, o, n) => {
    if (n === Infinity || doc.linesOfString(str, o) <= n) return doc.text(str, x, y, o);
    const line = doc._line; // bound to the document by pdfkit
    let i = 0;
    doc._line = (s, opts, wrapper) => {
      i += 1;
      if (i > n) return doc;
      if (i < n) return line(s, opts, wrapper);
      const width = (t) => doc.widthOfString(t, opts) + (opts.characterSpacing || 0);
      let end = s.trimEnd();
      while (end && width(`${end}\u2026`) > opts.lineWidth) end = end.slice(0, -1).trimEnd();
      end += '\u2026';
      return line(end, { ...opts, align: opts.align === 'justify' ? 'left' : opts.align, textWidth: doc.widthOfString(end, opts) }, wrapper);
    };
    try { return doc.text(str, x, y, o); } finally { doc._line = line; }
  };
  /** Without a width pdfkit does not know how long a line is: underlining it would fail, and every line of the text would stand behind the other. */
  const draw = (str, x, y, o) => {
    if (o.width || !(o.underline || o.strike || str.includes('\n'))) return raw.text.call(doc, str, x, y, o);
    const step = doc.currentLineHeight(true) + (o.lineGap || 0);
    str.split(/\r?\n/).forEach((line, i) => { if (line) raw.text.call(doc, line, x, y + i * step, { ...o, wordCount: 1 }); });
    return doc;
  };
  doc.text = function (str, x, y, o = {}) { wrapped(str, (s) => draw(s, x, y, o)); return doc; };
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
    this._g = { tf: IDENTITY, fill: '#000', stroke: '#000', fo: 1, so: 1, lw: 1, dash: null, cap: 'butt', join: 'miter', clip: null };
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
  lineJoin(j) { this._g.join = typeof j === 'string' ? j : ['miter', 'round', 'bevel'][j]; return this; }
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
      if (g.join !== 'miter') attrs.push(`stroke-linejoin="${g.join}"`);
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
    const spaces = (str.match(/\s/g) || []).length, length = o.width && o.align === 'justify' && spaces ? o.lineWidth : width + (o.wordSpacing || 0) * spaces; // a word alone in its line is not stretched
    const f = this._font, g = this._g, name = f._std || f.name || '';
    const family = f._svgFamily ? `'${f._svgFamily}',sans-serif`
      : f._kind === 'symbols' ? `'${fonts.SYMBOLS}','DejaVu Sans',sans-serif`
        : SVG_FAMILY[(name.match(STANDARD) || [])[1]] || SVG_FAMILY.Helvetica;
    const bold = f._svgFamily ? f._bold : isBold(name), italic = f._svgFamily ? f._italic : f._kind !== 'symbols' && isItalic(name);
    const weight = `${bold ? ' font-weight="700"' : ''}${italic ? ' font-style="italic"' : ''}`;
    if (f._kind === 'symbols') this._families.add(fonts.SYMBOLS);
    const adjust = o.characterSpacing || o.wordSpacing || o.align === 'justify' ? 'spacing' : 'spacingAndGlyphs';
    const gaps = length > width ? spaces : 0; // justified: the space goes between the words
    this._emit(`<text x="${num(x)}" y="${num(y + (f.ascender / 1000) * this._fontSize)}" font-family="${xml(family)}" font-size="${num(this._fontSize)}"${weight}${gaps ? ` word-spacing="${num((length - width) / gaps)}"` : ''}`
      + ` fill="${this._color(g.fill)}"${g.fo !== 1 ? ` fill-opacity="${num(g.fo)}"` : ''}`
      + `${str.length > 1 ? ` textLength="${num(length)}" lengthAdjust="${adjust}"` : ''}${this._tf(g.tf)}>${xml(str)}</text>`);
    const line = (ly) => this._emit(`<path d="M${num(x)} ${num(ly)}h${num(o.ruled || length)}" stroke="${this._color(g.fill)}" stroke-width="${num(Math.max(0.5, this._fontSize / 10))}"${g.fo !== 1 ? ` stroke-opacity="${num(g.fo)}"` : ''}${this._tf(g.tf)}/>`);
    if (o.underline) line(y + this.currentLineHeight() - this._fontSize / 20);
    if (o.strike) line(y + this.currentLineHeight() / 2);
  }

  image(img, x, y, o = {}) {
    const src = img.source;
    const box = o.fit || o.cover || [o.width || (o.height ? (img.width * o.height) / img.height : img.width), o.height || (o.width ? (img.height * o.width) / img.width : img.height)];
    const mode = o.fit ? 'xMidYMid meet' : o.cover ? 'xMinYMin slice' : 'none';
    const type = src[0] === 0x89 ? 'png' : 'jpeg';
    this._emit(`<image x="${num(x)}" y="${num(y)}" width="${num(box[0])}" height="${num(box[1])}" preserveAspectRatio="${mode}" href="data:image/${type};base64,${src.toString('base64')}"${this._g.fo !== 1 ? ` opacity="${num(this._g.fo)}"` : ''}${this._tf(this._g.tf)}/>`);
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

/** Some fonts (Inter) name their kerning twice for digits. Browsers count it once, fontkit would move the letters twice as far. */
function kernOnce(font) {
  for (const table of ['GPOS', 'GSUB']) {
    try { for (const { feature } of font[table].featureList) if (feature.lookupListIndexes) feature.lookupListIndexes = [...new Set(feature.lookupListIndexes)]; } catch { /* the font has no such table */ }
  }
}

function createDoc({ size, info = {}, pdfA = false, svg = false, customFonts = {}, theme = null, warnings = [] }) {
  const Doc = svg ? SvgDocument : PDFDocument;
  const doc = new Doc({
    size, margins: PAGE_MARGINS, autoFirstPage: false, info, displayTitle: !!info.Title,
    ...(pdfA ? { subset: 'PDF/A-3b', pdfVersion: '1.7', font: null } : {})
  });
  doc._theme = theme;
  doc._fontFamilies = Object.assign(Object.create(null), doc._fontFamilies);
  doc._registeredFonts = Object.create(null);
  doc._fonts = new Set();
  for (const [name, buf] of Object.entries(customFonts || {})) {
    try {
      const font = openFont(doc, name, buf); // now: a broken file must not fail in the middle of a page
      kernOnce(font.font);
      font._svgFamily = name;
      doc._fonts.add(name);
    } catch { warnings.push(`The font "${name}" could not be read. Helvetica is used instead.`); }
  }
  /** A style of a built-in family (lib/fonts.js); returns the name to pass to doc.font(). */
  doc.useFont = (family, style) => {
    const name = `ff:${family}:${style}`;
    if (!doc._fontFamilies[name]) {
      const font = openFont(doc, name, fonts.file(family, style));
      kernOnce(font.font);
      // the same line height and baseline for every family: changing the font moves nothing
      Object.assign(font, { ascender: 718, descender: -207, lineGap: 231, _svgFamily: family, _bold: style.startsWith('bold'), _italic: style.endsWith('italic') });
      doc._families.add(family);
    }
    return name;
  };
  doc._families = new Set(); // built-in families this document really uses
  installText(doc, { embedAlways: pdfA, warnings });
  installColors(doc);
  // open once, draw often: the file is stored once however many pages show it
  doc.openPicture = (buf) => Object.assign(doc.openImage(buf), { source: buf });
  doc.newPage = () => doc.addPage({ size, margins: PAGE_MARGINS });
  return doc;
}

module.exports = { createDoc, TIE };
