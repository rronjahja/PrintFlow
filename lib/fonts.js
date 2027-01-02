'use strict';

/**
 * fonts.js: the font families that come with PrintFlow.
 *
 * They are ordinary npm packages with complete TTF files (Open Font License, may be
 * embedded in documents). The PDF renderer embeds a subset of the file, the designer
 * loads the same file from /api/v1/fonts/..., so both show exactly the same letters.
 * A family whose package is not installed is simply not offered.
 */

const fs = require('fs');
const path = require('path');

/** [name, package, file prefix, kind] */
const FAMILIES = [
  ['Inter', 'inter', 'Inter', 'sans'],
  ['Roboto', 'roboto', 'Roboto', 'sans'],
  ['Open Sans', 'open-sans', 'OpenSans', 'sans'],
  ['Lato', 'lato', 'Lato', 'sans'],
  ['Montserrat', 'montserrat', 'Montserrat', 'sans'],
  ['Poppins', 'poppins', 'Poppins', 'sans'],
  ['Playfair Display', 'playfair-display', 'PlayfairDisplay', 'serif'],
  ['Lora', 'lora', 'Lora', 'serif'],
  ['EB Garamond', 'eb-garamond', 'EBGaramond', 'serif'],
  ['Roboto Mono', 'roboto-mono', 'RobotoMono', 'mono'],
  ['Dancing Script', 'dancing-script', 'DancingScript', 'script'],
  ['Great Vibes', 'great-vibes', 'GreatVibes', 'script']
];
const STYLES = { regular: '400Regular', bold: '700Bold', italic: '400Regular_Italic', bolditalic: '700Bold_Italic' };

const catalog = new Map(); // name -> { name, kind, files: { regular, bold, ... } }
for (const [name, pkg, prefix, kind] of FAMILIES) {
  let dir;
  try { dir = path.dirname(require.resolve(`@expo-google-fonts/${pkg}/package.json`)); } catch { continue; }
  const files = {};
  for (const [style, folder] of Object.entries(STYLES)) {
    const file = path.join(dir, folder, `${prefix}_${folder}.ttf`);
    if (fs.existsSync(file)) files[style] = file;
  }
  if (files.regular) catalog.set(name, { name, kind, files });
}

/** Steps in for characters that other fonts lack (\u2713 \u2605 \u260e), in the PDF and in the browser. Nobody can choose it. */
const SYMBOLS = 'PrintFlow Symbols';
const dejavu = path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf');
const symbols = { files: { regular: path.join(dejavu, 'DejaVuSans.ttf'), bold: path.join(dejavu, 'DejaVuSans-Bold.ttf') } };
const entryOf = (name) => (name === SYMBOLS ? symbols : catalog.get(name));

const has = (name) => catalog.has(name);
const list = () => [...catalog.values()].map(({ name, kind, files }) => ({ name, kind, styles: Object.keys(files) }));

/** The style to use: a family without an italic or bold cut falls back to the closest one. */
function styleFor(name, bold, italic) {
  const { files } = catalog.get(name);
  const wanted = bold && italic ? ['bolditalic', 'bold', 'italic'] : bold ? ['bold'] : italic ? ['italic'] : [];
  return wanted.find((s) => files[s]) || 'regular';
}

const buffers = new Map();
function file(name, style) {
  const entry = entryOf(name), at = entry && Object.hasOwn(entry.files, style) && entry.files[style];
  if (!at) return null;
  if (!buffers.has(at)) buffers.set(at, fs.readFileSync(at));
  return buffers.get(at);
}

/** @font-face rules for these families (default: all). The browser only loads what a page uses. */
function css(names = [...catalog.keys(), SYMBOLS]) {
  return names.filter(entryOf).flatMap((name) => Object.keys(entryOf(name).files).map((style) =>
    `@font-face { font-family: '${name}'; font-weight: ${style.startsWith('bold') ? 700 : 400}; font-style: ${style.endsWith('italic') ? 'italic' : 'normal'}; font-display: swap;${name === SYMBOLS ? ' unicode-range: U+0250-10FFFF;' : ''} src: url('/api/v1/fonts/${encodeURIComponent(name)}/${style}.ttf') format('truetype'); }`)).join('\n');
}

/* ── the standard fonts of a PDF ───────────────────────────────────────── */

/** What they can print besides Latin-1 (WinAnsi). */
const WINANSI_EXTRA = '\u20ac\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u017d\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u017e\u0178';
let measures = null;
/**
 * Widths, kerning and heights of Helvetica, Times and Courier as pdfkit uses them. With them the designer breaks a line
 * where the PDF does and puts it at the same place, whatever fonts the computer has.
 * { "Helvetica": { "rise": 0.718, "high": 0.925, "line": 1.156, "w": { "A": 667, ... }, "k": { "A": { "-74": "VWY" } } } }
 *   rise   from the top of a text to its first baseline; high, line: a line without and with the space it has by itself
 *   w, k   widths in 1/1000 of the font size, and by how much the next letter moves
 *   as     the font with the same widths, for the slanted ones
 */
function metrics() {
  if (measures) return measures;
  const PDFDocument = require('pdfkit'), doc = new PDFDocument({ autoFirstPage: false });
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => String.fromCharCode(a + i)), chars = [...range(0x20, 0x7e), ...range(0xa0, 0xff), ...WINANSI_EXTRA];
  measures = {};
  const AS = { 'Helvetica-Oblique': 'Helvetica', 'Helvetica-BoldOblique': 'Helvetica-Bold', 'Courier-Bold': 'Courier', 'Courier-Oblique': 'Courier', 'Courier-BoldOblique': 'Courier' };
  for (const name of ['Helvetica', 'Helvetica-Bold', 'Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic', 'Courier', ...Object.keys(AS)]) {
    const own = doc.font(name)._font, { font } = own, heights = { rise: own.ascender / 1000, high: (own.ascender - own.descender) / 1000, line: (own.ascender - own.descender + own.lineGap) / 1000 };
    if (AS[name]) { measures[name] = { ...heights, as: AS[name] }; continue; }
    const glyph = new Map(chars.map((c) => [c, font.glyphsForString(c)[0]])), w = {}, k = {};
    for (const a of chars) {
      w[a] = font.widthOfGlyph(glyph.get(a));
      for (const b of chars) { const by = font.getKernPair(glyph.get(a), glyph.get(b)); if (by) { k[a] = k[a] || {}; k[a][by] = (k[a][by] || '') + b; } }
    }
    measures[name] = { ...heights, w, k };
  }
  return measures;
}

module.exports = { SYMBOLS, WINANSI_EXTRA, has, list, styleFor, file, css, metrics };
