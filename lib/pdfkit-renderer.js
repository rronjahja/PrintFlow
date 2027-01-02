'use strict';

/**
 * pdfkit-renderer.js: draws the layoutJson the designer saves. No browser needed.
 *
 *   renderPdf(layout, data, options)   -> Buffer with the PDF
 *   renderSvg(layout, data, options)   -> { svg: [one string per page], pages, warnings }
 *
 * Both run drawDocument(), so the live preview shows what the PDF will contain.
 *
 * options: locale, currency, metadata, customFonts { name: Buffer },
 *          loadAsset(id) -> Buffer, warnings [] (filled), stamp (text over every page),
 *          pdfa (PDF/A-3b), attachments [{ name, buffer, ... }] and xmp [string] for e-invoices
 */

const zlib = require('zlib');
const crypto = require('crypto');
const QRCode = require('qrcode');
const bwipjs = require('bwip-js');
const { resolvePath, formatValue, fmtOpts, today } = require('./binding-resolver');
const { pageDimensions } = require('./layout-validator');
const { cleanLayout } = require('./clean-layout');
const { resolveElement, resolveWindow, ruleHolds } = require('./element-rules');
const { createDoc, TIE } = require('./pdf-doc');
const { safeGet } = require('./safe-fetch');
const fonts = require('./fonts');
const { fill } = require('./text-fields');
const TL = require('./table-layout');
const { GAP, growsWithText, isPageScope, mayGrow, paginate, perRow, rowsOf } = require('./paginate');
const S = require('./style');

const DEFAULT_ROW_HEIGHT = 16;

/**
 * The "primary" business object for convenience lookups that bypass the
 * resolver (e.g. currency). With multi-source, `data` is a source map
 * ({ default: {...}, orders: {...} }); the primary is its default source.
 * A legacy single payload is returned as-is.
 */
function primaryOf(data) {
  if (data && typeof data === 'object' && !Array.isArray(data) && data.default && typeof data.default === 'object') {
    return data.default;
  }
  return data || {};
}
const CORE_FAMILIES = new Map([
  ['times new roman', ['Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic']],
  ['georgia', ['Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic']],
  ['courier new', ['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique']]
]);
function fontFor(el, doc) {
  if (el.fontFamily && doc && doc._fonts && doc._fonts.has(el.fontFamily)) return el.fontFamily;
  if (el.fontFamily && fonts.has(el.fontFamily)) return doc.useFont(el.fontFamily, fonts.styleFor(el.fontFamily, el.bold, el.italic));
  const fam = el.fontFamily && CORE_FAMILIES.get(String(el.fontFamily).toLowerCase());
  if (fam) return fam[(el.bold ? 1 : 0) + (el.italic ? 2 : 0)];
  if (el.bold && el.italic) return 'Helvetica-BoldOblique';
  if (el.bold) return 'Helvetica-Bold';
  if (el.italic) return 'Helvetica-Oblique';
  return 'Helvetica';
}

/** The text an element shows, whatever its type. */
function resolveText(el, data, ctx) {
  if (el.type === 'PAGE_NUMBER') return fill(ctx.tr(el.text || 'Page {{page}} of {{pages}}'), data, ctx);
  if (el.type === 'CURRENT_DATE') return formatValue(today(), el.format || 'date', fmtOpts(el, ctx));
  if (el.binding) {
    const { found, value } = resolvePath(data, el.binding);
    return found ? formatValue(value, el.format, fmtOpts(el, ctx)) : '';
  }
  const text = fill(ctx.tr(el.text != null ? el.text : ''), data, ctx);
  return CASES.includes(el.format) ? formatValue(text, el.format) : text;
}
const CASES = ['uppercase', 'lowercase', 'capitalize'];

const isAbsolute = (el) => typeof el.x === 'number' || typeof el.y === 'number';
/** A bound watermark shows its value, or nothing when the value is empty. "DRAFT" is only the default of an unbound one. */
const watermarkText = (el, data, ctx) => (el.binding ? resolveText(el, data, ctx) : fill(ctx.tr(el.text), data, ctx) || 'DRAFT');

/* ── async pre-pass: QR codes, barcodes and images ─────────────────────── */

/** Every element as it will be drawn: rules applied, subform templates once per item. */
function* drawnElements(windows, data) {
  for (const win of windows) {
    const scopes = win.type === 'SUBFORM' ? rowsOf(win, data) : [data];
    const els = win.type === 'SUBFORM' ? win.template || win.elements || [] : win.elements || [];
    for (const scope of scopes) {
      for (const orig of els) {
        const { el, visible } = resolveElement(orig, scope);
        if (visible) yield [el, scope];
      }
    }
  }
}

/** The content of a GiroCode (EPC QR code, "scan to pay") from its parts. */
function giroText(el, data) {
  const part = (k) => String(fill(el.giro && el.giro[k], data) ?? '').trim();
  const iban = part('iban').replace(/\s+/g, '').toUpperCase();
  if (!iban) return '';
  const raw = part('amount').replace(/[^\d.,-]/g, '');
  // 1.234,50 and 1,234.50 both mean 1234.50
  const amount = Number(/,\d{1,2}$/.test(raw) ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(/,/g, ''));
  return ['BCD', '002', '1', 'SCT', part('bic').replace(/\s+/g, ''), part('name').slice(0, 70), iban, amount > 0 ? `EUR${amount.toFixed(2)}` : '', '', '', part('text').slice(0, 140)].join('\n').trimEnd();
}

function codeValue(el, data) {
  if (el.type === 'QR_CODE' && el.qrVariant === 'giro') return giroText(el, data);
  if (!el.binding && el.text) return String(fill(String(el.text), data));
  if (!el.binding) return el.text ? String(el.text) : '';
  const { found, value } = resolvePath(data, el.binding);
  return found && value != null ? String(value) : String(el.text || '');
}
// Keyed by content, never by element object: layout steps work on copies of the elements.
const codeKey = (el, value) => JSON.stringify([el.type, el.qrVariant, el.ecLevel, el.margin, el.symbology, el.showText, el.width, el.height, value]);

const QR_VARIANTS = { micro: 'microqrcode', gs1: 'gs1qrcode', swiss: 'swissqrcode' };
async function encode(el, value) {
  if (el.type === 'QR_CODE') {
    const margin = typeof el.margin === 'number' ? el.margin : 1;
    const ec = (el.ecLevel || 'M').toUpperCase();
    if (['qr', 'giro'].includes(el.qrVariant || 'qr')) return QRCode.toBuffer(value, { type: 'png', margin, width: 256, errorCorrectionLevel: ec });
    return bwipjs.toBuffer({ bcid: QR_VARIANTS[el.qrVariant] || 'qrcode', text: value, scale: 4, eclevel: ec, padding: margin, includetext: false });
  }
  const bcid = el.symbology || 'code128', scale = 3;
  const draw = (height) => bwipjs.toBuffer({ bcid, text: value, scale, height, includetext: el.showText !== false, textxalign: 'center' });
  if (SQUARE_CODES.test(bcid) || !el.width || !el.height) return draw(Math.max(6, Math.round((el.height || 14) * 0.5)));
  // As high as the box asks for. Stretching a finished picture would squash the digits below the bars.
  const probe = await draw(10);
  const wide = probe.readUInt32BE(16), digits = probe.readUInt32BE(20) - 10 * MM * scale;
  return draw(Math.max(2, (wide * (el.height / el.width) - Math.max(0, digits)) / (MM * scale)));
}
const MM = 72 / 25.4;
const SQUARE_CODES = /qr|matrix|aztec|maxicode|dotcode|pdf417/i;

async function generateCodes(doc, windows, data, warnings) {
  const codes = new Map();
  const jobs = [];
  for (const [el, scope] of drawnElements(windows, data)) {
    if (el.type !== 'QR_CODE' && el.type !== 'BARCODE') continue;
    const value = codeValue(el, scope);
    const key = codeKey(el, value);
    if (!value || codes.has(key)) continue;
    codes.set(key, null);
    jobs.push(encode(el, value).then((png) => codes.set(key, doc.openPicture(png))).catch((err) => {
      const name = el.type === 'QR_CODE' ? `QR code (${el.qrVariant || 'qr'})` : `Barcode (${el.symbology || 'code128'})`;
      codes.set(key, { error: true });
      warnings.push(`${name} cannot encode "${value.slice(0, 40)}": ${String((err && err.message) || err).replace(/^.*?: /, '').slice(0, 120)}`);
    }));
  }
  await Promise.all(jobs);
  return codes;
}

const ASSET_URL = /\/api\/v1\/assets\/([0-9a-fA-F-]{36})$/;

/** Where an IMAGE gets its picture from: an uploaded file, an address, or a value in the data. */
function imageSource(el, data) {
  if (el.assetId) return `asset:${el.assetId}`;
  let src = String(el.url || el.src || '').trim();
  // "buyer.logoUrl" typed into the URL field is a path into the data, not an address
  if (!/^(https?:|data:|\/)/i.test(src)) {
    const { found, value } = resolvePath(data, src || el.binding || '');
    src = found && typeof value === 'string' ? value.trim() : '';
  }
  const asset = src.match(ASSET_URL);
  return asset ? `asset:${asset[1]}` : src;
}

/** Throws unless pdfkit can draw the picture. A cut-off PNG would otherwise stop the whole server process. */
function checkImage(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return buf;
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('only PNG and JPEG pictures can be printed');
  const idat = [];
  for (let p = 8; p + 8 <= buf.length;) {
    const len = buf.readUInt32BE(p), type = buf.toString('latin1', p + 4, p + 8);
    if (type === 'IDAT') idat.push(buf.subarray(p + 8, p + 8 + len));
    if (type === 'IEND') break;
    p += 12 + len;
  }
  const width = buf.readUInt32BE(16), height = buf.readUInt32BE(20);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[buf[25]] || 1;
  if (width * height > 40e6) throw new Error('the picture is too large (40 megapixels at most)');
  const size = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: 400e6 }).length;
  if (size < height * (1 + Math.ceil((width * channels * buf[24]) / 8)) && !buf[28]) throw new Error('the file is damaged');
  return buf;
}

const remoteImages = new Map(); // url -> { until, buf | error }
async function fetchImage(url) {
  const hit = remoteImages.get(url);
  if (hit && hit.until > Date.now()) { if (hit.error) throw new Error(hit.error); return hit.buf; }
  let entry;
  try {
    const r = await safeGet(url, { timeoutMs: 5000, maxBytes: 5 * 1024 * 1024 });
    if (r.status && r.status >= 400) throw new Error(`the server answered ${r.status}`);
    entry = { until: Date.now() + 10 * 60000, buf: r.body };
  } catch (e) { entry = { until: Date.now() + 60000, error: e.code === 'ENOTFOUND' ? 'the web address was not found' : e.message }; } // do not wait for a dead host on every document
  remoteImages.delete(url);
  remoteImages.set(url, entry);
  if (remoteImages.size > 50) remoteImages.delete(remoteImages.keys().next().value);
  if (entry.error) throw new Error(entry.error);
  return entry.buf;
}

async function loadImages(doc, windows, data, options, warnings, page) {
  const images = new Map();
  const jobs = [];
  // the picture behind the page (a letterhead) is loaded like any other
  const all = function* all() { if (page && page.picture) yield [{ type: 'IMAGE', assetId: page.picture }, data]; yield* drawnElements(windows, data); };
  for (const [el, scope] of all()) {
    if (el.type !== 'IMAGE') continue;
    const src = imageSource(el, scope);
    if (!src || images.has(src) || images.size >= 200) continue;
    images.set(src, null);
    jobs.push((async () => {
      let buf;
      if (src.startsWith('asset:')) buf = options.loadAsset && await options.loadAsset(src.slice(6));
      else if (/^https?:/i.test(src)) buf = await fetchImage(src);
      else buf = Buffer.from(src.replace(/^data:[^,]*,/, ''), 'base64'); // data URI or bare base64, as SAP sends it
      if (!buf || !buf.length) throw new Error('the file was not found');
      images.set(src, doc.openPicture(checkImage(buf)));
    })().catch((e) => warnings.push(`The picture "${src.replace(/^asset:/, '').slice(0, 60)}" was left out: ${e.message.replace(/\.$/, '')}.`)));
  }
  await Promise.all(jobs);
  return images;
}

/* ── element drawing ───────────────────────────────────────────────────── */
/** Sets the font of an element and returns the spacing options for measuring and drawing its text. */
function textSpacing(doc, el, fs = el.fontSize || 10) {
  doc.font(fontFor(el, doc)).fontSize(fs);
  const opts = { lineGap: el.lineHeight > 0 ? fs * el.lineHeight - doc.currentLineHeight(true) : fs * 0.35 };
  if (el.letterSpacing) opts.characterSpacing = el.letterSpacing;
  return opts;
}

/** A text with a box of its own: background, border, inner spacing, fixed height. */
const boxed = (el) => el.type === 'TEXT' && el.label === undefined
  && (el.fill != null || el.borderWidth > 0 || el.padding > 0 || el.valign !== undefined || el.overflow !== undefined);

/** From the top of the first line to the lowest letter of the last one. */
function inkHeight(doc, str, opts, fs) {
  return Math.max(0, doc.heightOfString(str || ' ', opts) - opts.lineGap - fs * 0.231);
}

function drawTextAt(doc, el, str, gx, gy) {
  const fs = el.fontSize || 10;
  const text = str == null ? '' : String(str);
  const opts = textSpacing(doc, el, fs);
  if (el.underline) opts.underline = true;
  if (el.strike) opts.strike = true;
  let y = gy, x = gx, most = Infinity; // lines
  const faded = typeof el.opacity === 'number' && el.opacity < 1;
  if (faded) { doc.save(); doc.opacity(el.opacity); }
  // without a width only the line breaks in the text count, and it is as wide as its longest line
  const free = !(el.width > 0), lines = free ? text.split('\n') : [], long = lines.map((l) => doc.widthOfString(l, opts)), widest = Math.max(0, ...long);
  if (boxed(el)) {
    const pad = el.padding || 0, width = free ? widest + 2 * pad : el.width, cut = !free && el.overflow === 'cut';
    if (!free) { opts.width = Math.max(1, width - 2 * pad); opts.align = el.alignment || 'left'; }
    let ink = free ? textHeight(doc, el, text) : inkHeight(doc, text, opts, fs);
    const h = Math.max(el.height || 0, (cut ? fs : ink) + 2 * pad);
    const r = Math.min(el.cornerRadius || 0, width / 2, h / 2);
    const path = () => (r > 0 ? doc.roundedRect(gx, gy, width, h, r) : doc.rect(gx, gy, width, h));
    S.paintShape(doc, path, S.styleOf(el), { x: gx, y: gy, w: width, h });
    textSpacing(doc, el, fs);
    if (cut) {
      // as many lines as can be seen completely
      const step = doc.currentLineHeight(true) + opts.lineGap, one = textHeight(doc, el, 'Ag');
      most = 1 + Math.max(0, Math.floor((Math.max(fs, h - 2 * pad) - one) / step + 0.001));
      ink = Math.min(ink, one + (most - 1) * step);
    }
    x += pad;
    y += el.valign === 'bottom' ? h - pad - ink : el.valign === 'middle' ? (h - ink) / 2 : pad;
  } else if (!free) { opts.width = el.width; opts.align = el.alignment || 'left'; }
  doc.fillColor(S.resolveColor(el.color, doc._theme) || '#111111');
  if (!free) doc.textCut(text, x, y, opts, most);
  else {
    const step = doc.currentLineHeight(true) + opts.lineGap, part = el.alignment === 'right' ? 1 : el.alignment === 'center' ? 0.5 : 0;
    lines.forEach((l, i) => { if (l) doc.text(l, x + (widest - long[i]) * part, y + i * step, { ...opts, lineBreak: false }); });
  }
  if (faded) doc.restore();
}

/**
 * One line of text that never leaves its box: cut with an ellipsis when too long.
 * (pdfkit's own lineBreak:false still wraps as soon as a width is given.)
 * Font and colour are taken from the document.
 */
function lineText(doc, text, x, y, width, align) {
  let str = String(text ?? '').replace(/\s*\n\s*/g, ' ');
  if (!str) return;
  let w = doc.widthOfString(str);
  if (w > width + 0.1) {
    let lo = 0, hi = str.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (doc.widthOfString(`${str.slice(0, mid).trimEnd()}\u2026`) <= width + TIE) lo = mid; else hi = mid - 1;
    }
    str = `${str.slice(0, lo).trimEnd()}\u2026`;
    w = doc.widthOfString(str);
  }
  doc.text(str, align === 'right' ? x + width - w : align === 'center' ? x + (width - w) / 2 : x, y, { lineBreak: false });
}

/** Watermarks are bold unless the layout says otherwise. */
const markFont = (el, doc) => fontFor({ fontFamily: el.fontFamily, bold: el.bold !== false }, doc);

/** The caption of a value: same family, never bold. */
const labelFont = (el, doc) => (el.fontFamily ? fontFor({ fontFamily: el.fontFamily }, doc) : 'Helvetica');

/** Label on the left, value on the right, on one line. */
function drawLabelled(doc, el, data, ctx, x, y, width) {
  const fs = el.fontSize || 10;
  const label = fill(ctx.tr(el.label), data, ctx);
  doc.font(labelFont(el, doc)).fontSize(fs).fillColor(S.resolveColor(el.labelColor, doc._theme) || '#555555');
  lineText(doc, label, x, y, width);
  const room = width - Math.min(width, doc.widthOfString(String(label ?? ''))) - 4;
  doc.font(fontFor(el, doc)).fontSize(fs).fillColor(S.resolveColor(el.color, doc._theme) || '#111111');
  lineText(doc, resolveText(el, data, ctx), x + width - Math.max(room, 0), y, Math.max(room, 0), 'right');
}

function drawAbsoluteElement(doc, el, win, data, ctx, codes) {
  // a polygon turns its corners itself, a full-page watermark has an angle
  if (!el.rotation || el.type === 'POLYGON') return drawUpright(doc, el, win, data, ctx, codes);
  const { w, h } = drawnSize(doc, el, TEXTS.has(el.type) ? String(resolveText(el, data, ctx) ?? '') : '');
  doc.save();
  doc.rotate(el.rotation, { origin: [win.x + (el.x || 0) + w / 2, win.y + (el.y || 0) + h / 2] });
  drawUpright(doc, el, win, data, ctx, codes);
  doc.restore();
}
const TEXTS = new Set(['TEXT', 'CURRENT_DATE', 'PAGE_NUMBER']);
/** Width and height of an element as it is drawn, a text with the box around it; the same as artSize() in app/designer/src/core/sheet.ts. */
function drawnSize(doc, el, str) {
  const { width: w = 0, height: h = 0 } = el;
  if (TEXTS.has(el.type)) {
    const fs = el.fontSize || 10, pad = boxed(el) ? 2 * (el.padding || 0) : 0;
    if (el.label !== undefined) return { w: w || 120, h: fs * 0.925 };
    const opts = textSpacing(doc, el, fs), ink = w ? inkHeight(doc, str, { ...opts, width: Math.max(1, w - pad) }, fs) : textHeight(doc, el, str);
    return { w: w || Math.max(0, ...str.split('\n').map((l) => doc.widthOfString(l, opts))) + pad, h: boxed(el) ? Math.max(h, (w && el.overflow === 'cut' ? fs : ink) + pad) : ink };
  }
  switch (el.type) {
    case 'LINE': return el.orientation === 'vertical' ? { w: 0, h: h || 40 } : { w: w || 100, h: 0 };
    case 'DIVIDER': return { w: w || 100, h };
    case 'QR_CODE': case 'BARCODE': return { w: w || h || 60, h: h || w || 60 };
    case 'ICON': return { w: w || 24, h: h || w || 24 };
    case 'SIGNATURE': return { w: w || 160, h: h || 40 };
    case 'CALLOUT': return { w: w || 120, h: h || 40 };
    case 'WATERMARK': return { w: w || 200, h: h || 60 };
    default: return { w: w || 60, h: h || 30 };
  }
}

function drawUpright(doc, el, win, data, ctx, codes) {
  const gx = win.x + (el.x || 0);
  const gy = win.y + (el.y || 0);
  switch (el.type) {
    case 'TEXT':
    case 'CURRENT_DATE':
    case 'PAGE_NUMBER': {
      if (el.label !== undefined) drawLabelled(doc, el, data, ctx, gx, gy, el.width || 120);
      else drawTextAt(doc, el, resolveText(el, data, ctx), gx, gy);
      break;
    }
    case 'RECTANGLE': {
      const w = el.width || 0, h = el.height || 0;
      const r = typeof el.cornerRadius === 'number' ? el.cornerRadius : 0;
      const path = () => (r > 0 ? doc.roundedRect(gx, gy, w, h, r) : doc.rect(gx, gy, w, h));
      S.paintShape(doc, path, S.styleOf(el), { x: gx, y: gy, w, h });
      break;
    }
    case 'LINE': {
      const vertical = el.orientation === 'vertical';
      const len = vertical ? (el.height || 0) : (el.width || 0);
      const thick = typeof el.thickness === 'number' ? el.thickness
        : (!vertical && typeof el.height === 'number' && el.height > 0 ? el.height : 1);
      S.drawLine(doc, gx, gy, len, { vertical, thickness: thick, color: el.color, style: el.lineStyle });
      break;
    }
    case 'QR_CODE':
    case 'BARCODE': {
      const png = codes.get(codeKey(el, codeValue(el, data)));
      const w = el.width || el.height || 60;
      const h = el.height || el.width || 60;
      if (png && !png.error) {
        // square codes stay square: a stretched QR code is hard to scan
        if (el.type === 'QR_CODE' || /qr|matrix|aztec|maxicode|dotcode/i.test(el.symbology || '')) {
          doc.image(png, gx, gy, { fit: [w, h], align: 'center', valign: 'center' });
        } else doc.image(png, gx, gy, { width: w, height: h });
      } else if (png) {
        // encoding failed (usually the data doesn't fit this symbology) — show why
        const sym = el.type === 'QR_CODE' ? (el.qrVariant || 'QR') : (el.symbology || 'code128');
        doc.save();
        doc.rect(gx, gy, w, h).lineWidth(0.75).dash(2, { space: 2 }).strokeColor('#b3372b').stroke().undash();
        doc.fillColor('#b3372b').fontSize(6).font('Helvetica');
        lineText(doc, `${sym}: invalid data`, gx + 2, gy + 2, w - 4);
        doc.restore();
      }
      break;
    }
    case 'IMAGE': {
      const buf = doc._images.get(imageSource(el, data));
      if (!buf) break;
      drawPicture(doc, el, buf, gx, gy);
      break;
    }
    case 'ICON': {
      S.drawIcon(doc, { x: gx, y: gy, w: el.width || 24, h: el.height || el.width || 24 }, el);
      break;
    }
    case 'ELLIPSE': {
      const w = el.width || 0, h = el.height || 0;
      S.paintShape(doc, () => doc.ellipse(gx + w / 2, gy + h / 2, w / 2, h / 2), S.styleOf(el), { x: gx, y: gy, w, h });
      break;
    }
    case 'TRIANGLE': {
      S.drawTriangle(doc, { x: gx, y: gy, w: el.width || 0, h: el.height || 0 }, el);
      break;
    }
    case 'POLYGON': {
      S.drawPolygon(doc, { x: gx, y: gy, w: el.width || 0, h: el.height || 0 }, el);
      break;
    }
    case 'ARROW': {
      S.drawArrow(doc, { x: gx, y: gy, w: el.width || 0, h: el.height || 0 }, el);
      break;
    }
    case 'DIVIDER': {
      const label = el.label != null ? fill(ctx.tr(el.label), data, ctx) : (el.text != null ? fill(ctx.tr(el.text), data, ctx) : null);
      S.drawDivider(doc, { x: gx, y: gy, w: el.width || win.width, h: el.height || 0 }, el, label, labelFont(el, doc));
      break;
    }
    case 'CALLOUT': {
      S.drawCallout(doc, { x: gx, y: gy, w: el.width || 120, h: el.height || 40 }, el, resolveText(el, data, ctx), fontFor(el, doc));
      break;
    }
    case 'WATERMARK': {
      if (el.fullPage) break; // handled at page scope in renderPdf
      S.drawWatermark(doc, el, { x: gx, y: gy, w: el.width || 200, h: el.height || 60 }, watermarkText(el, data, ctx), markFont(el, doc));
      break;
    }
    case 'SIGNATURE': {
      S.drawSignature(doc, { x: gx, y: gy, w: el.width || 160, h: el.height || 40 }, el, (t) => fill(ctx.tr(t), data, ctx), labelFont(el, doc));
      break;
    }
    case 'BACKGROUND':
    case 'PAGE_BORDER':
      break; // handled at page scope in renderPdf
    default:
      break;
  }
}

/** A picture with its frame: "contain" shows all of it, "cover" fills the box, otherwise it is stretched. */
function drawPicture(doc, el, pic, x, y) {
  const w = el.width || (el.height ? (pic.width * el.height) / pic.height : pic.width);
  const h = el.height || (pic.height * w) / pic.width;
  // the part of the box that the picture covers
  const k = el.fit === 'contain' ? Math.min(w / pic.width, h / pic.height) : 0;
  const box = k ? { w: pic.width * k, h: pic.height * k } : { w, h };
  box.x = x + (w - box.w) / 2;
  box.y = y + (h - box.h) / 2;
  const r = Math.min(el.cornerRadius || 0, box.w / 2, box.h / 2);
  const path = () => (r > 0 ? doc.roundedRect(box.x, box.y, box.w, box.h, r) : doc.rect(box.x, box.y, box.w, box.h));
  doc.save();
  if (typeof el.opacity === 'number' && el.opacity < 1) doc.opacity(el.opacity);
  if (r > 0 || el.fit === 'cover') { path(); doc.clip(); }
  if (el.fit === 'cover') {
    const s = Math.max(w / pic.width, h / pic.height); // centred, so both sides lose the same amount
    doc.image(pic, x + (w - pic.width * s) / 2, y + (h - pic.height * s) / 2, { width: pic.width * s, height: pic.height * s });
  } else doc.image(pic, box.x, box.y, { width: box.w, height: box.h });
  doc.restore();
  if (el.borderWidth > 0) S.paintShape(doc, path, { ...S.styleOf(el), fill: null }, box);
}

/** Elements without x/y are stacked from top to bottom (addresses, metadata, totals). */
function drawFlowElements(doc, win, flow, data, ctx, codes) {
  const pad = typeof win.padding === 'number' ? win.padding : 0, innerX = win.x + pad, innerW = win.width - 2 * pad;
  stackOf(doc, win, flow, data, ctx).forEach(({ el, top, height, str }, i) => {
    const cy = win.y + top;
    if (str === undefined) drawAbsoluteElement(doc, { ...el, x: pad, y: top, width: el.width || (el.type === 'QR_CODE' ? height : innerW), height }, win, data, ctx, codes);
    else if (el.label === undefined) drawTextAt(doc, { ...el, width: innerW }, str, innerX, cy);
    else {
      drawLabelled(doc, el, data, ctx, innerX, cy, innerW);
      if (win.type !== 'TOTALS') return;
      const last = i === flow.length - 1, y = cy + (el.fontSize || 10) * 1.35 + 1;
      doc.moveTo(innerX, y).lineTo(innerX + innerW, y).lineWidth(last ? 1 : 0.5).strokeColor(last ? '#333333' : '#dddddd').stroke();
    }
  });
}

/** Where the elements without a place of their own stand, one below the other: `top` and `height` inside the section, and the text (`str`) of texts. */
function stackOf(doc, win, flow, data, ctx) {
  const pad = typeof win.padding === 'number' ? win.padding : 0, width = win.width - 2 * pad;
  let cy = pad;
  return flow.map((el) => {
    const top = cy, fs = el.fontSize || 10;
    if (!['TEXT', 'CURRENT_DATE', 'PAGE_NUMBER', undefined].includes(el.type)) {
      const height = el.type === 'LINE' ? el.height || 1 : el.height || el.width || 40;
      cy += height + 4;
      return { el, top, height };
    }
    const str = resolveText(el, data, ctx);
    cy += fs * 1.35 + 2 + (el.label !== undefined && win.type === 'TOTALS' ? 2 : 0);
    if (el.label !== undefined) return { el, top, height: fs, str };
    // a long line wraps and moves the lines below it down
    const more = Math.max(0, doc.font(fontFor(el, doc)).fontSize(fs).heightOfString(str || ' ', { width, lineGap: fs * 0.35 }) - oneLineHeight(doc, fontFor(el, doc), fs));
    cy += more;
    return { el, top, height: fs * 0.925 + more, str };
  });
}

/* ── subform: a repeating container that stamps a child template per array item ── */

/** How wide one of the entries side by side is. */
const itemWidth = (win) => { const n = perRow(win); return Math.max(1, (win.width - (n - 1) * (win.columnGap || 0)) / n); };

/** Effective height of one subform instance (row of the repeating block). */
function subformItemHeight(win) {
  if (typeof win.itemHeight === 'number' && win.itemHeight > 4) return win.itemHeight;
  // fall back to the tallest child extent (y + height) plus a small gap
  let max = 0;
  for (const el of win.template || win.elements || []) {
    const bottom = (el.y || 0) + (el.height || (el.fontSize ? el.fontSize * 1.4 : DEFAULT_ROW_HEIGHT));
    if (bottom > max) max = bottom;
  }
  return Math.max(DEFAULT_ROW_HEIGHT, Math.round(max) + (typeof win.itemGap === 'number' ? win.itemGap : 4));
}

/**
 * Draws a SUBFORM window: for each array item, stamp every child element with
 * its bindings resolved RELATIVE to that item (child binding "name" → item.name).
 * Instances stand side by side (itemsPerRow), then one below the other by itemHeight, and are sliced across pages by paginate().
 * Element render rules are evaluated per item, so conditional styling/placement
 * works inside the repeating block too.
 */
function drawSubform(doc, win, data, ctx, codes, rowsOverride) {
  const template = win.template || win.elements || [];
  const items = rowsOverride !== undefined ? rowsOverride || [] : rowsOf(win, data);

  const n = perRow(win), iw = itemWidth(win), lines = items.lines || Array(Math.ceil(items.length / n)).fill(subformItemHeight(win));
  let sum = 0;
  const tops = lines.map((h) => (sum += h) - h);
  // rules + bindings resolve against the ITEM (relative binding), like table columns;
  // subform children are always placed inside the item box
  const ready = (item) => template.map((own) => ({ own, ...resolveElement(own, item) })).filter((r) => r.visible && isAbsolute(r.el));
  lines.forEach((ih, line) => {
    const row = items.slice(line * n, (line + 1) * n).map((item) => ({ item, els: ready(item) }));
    for (const r of row) r.list = reflow(doc, r.els.map((x) => x.el), r.item, ctx, !!win.flow);
    if (win.flow && row.length > 1) level(doc, row.map((r) => r.list.map((it, i) => ({ ...it, key: r.els[i].own }))));
    row.forEach(({ item, list }, k) => {
      // synthetic window whose origin is this instance's top-left; children keep their own x/y
      const originX = win.x + k * (iw + (win.columnGap || 0)), originY = win.y + tops[line];
      const instanceWin = { ...win, x: originX, y: originY, width: iw };
      for (const { el } of list) drawAbsoluteElement(doc, el, instanceWin, item, ctx, codes);
      if (win.itemSeparator) {
        const sy = originY + ih - 1;
        doc.moveTo(originX, sy).lineTo(originX + iw, sy).lineWidth(0.5).strokeColor(S.resolveColor(win.itemSeparator === true ? '#dddddd' : win.itemSeparator, doc._theme) || '#dddddd').stroke();
      }
    });
  });
  // items that did not fit (a few points over the edge still show)
  return Math.max(0, items.length - lines.filter((h, i) => tops[i] + h * 0.75 <= win.height).length * n);
}

function drawNestedTable(doc, subDef, subRows, cellX, cellW, cellY, ctx) {
  const subCols = subDef.columns || [];
  const padX = 3, fs = 8;
  const srh = TL.subRowHeight(subDef);
  const totalW = subCols.reduce((a, c) => a + (typeof c.width === 'number' ? c.width : 40), 0) || cellW;
  const scale = cellW / totalW;
  const subW = subCols.map((c) => (typeof c.width === 'number' ? c.width : 40) * scale);
  let y = cellY;
  if (subDef.repeatHeader !== false) {
    let cx = cellX;
    doc.font('Helvetica-Bold').fontSize(fs).fillColor('#555555');
    subCols.forEach((c, i) => {
      lineText(doc, headerText(c, null, ctx), cx + padX, y + 3, subW[i] - 2 * padX, c.align);
      cx += subW[i];
    });
    y += srh;
    doc.moveTo(cellX, y).lineTo(cellX + cellW, y).lineWidth(0.4).strokeColor('#bbbbbb').stroke();
  }
  for (const sub of subRows) {
    let cx = cellX;
    subCols.forEach((c, i) => {
      const cell = resolvePath(sub, c.binding);
      const text = cell.found ? formatValue(cell.value, c.format, fmtOpts(c, ctx)) : '';
      const numeric = c.format === 'currency' || c.format === 'number' || c.format === 'percentage';
      const align = c.align || (numeric ? 'right' : 'left');
      doc.font('Helvetica').fontSize(fs).fillColor('#333333');
      lineText(doc, text, cx + padX, y + 3, subW[i] - 2 * padX, align);
      cx += subW[i];
    });
    y += srh;
    doc.moveTo(cellX, y).lineTo(cellX + cellW, y).lineWidth(0.3).strokeColor('#e5e5e5').stroke();
  }
}

const isSubtable = (c) => !!(c.subtable && Array.isArray(c.subtable.columns));
const columnWidths = (win) => {
  const widths = (win.columns || []).map((c) => (typeof c.width === 'number' ? c.width : 60));
  const scale = win.width / (widths.reduce((a, w) => a + w, 0) || win.width);
  return widths.map((w) => w * scale);
};
const NUMERIC = new Set(['currency', 'number', 'percentage']);
const alignOf = (c) => c.align || (NUMERIC.has(c.format) ? 'right' : 'left');

/**
 * Measures one table row with the real font. Pagination and drawing both use this,
 * so a row is never cut off at the bottom of a page or moved to the next one too early.
 */
function measureRow(doc, win, row, ctx) {
  const look = TL.look(win);
  const wrapOn = TL.wrapping(win);
  const colW = columnWidths(win);
  const mark = (win.rowRules || []).find((r) => r && r.when && ruleHolds(r.when, row)) || {};
  let nestedH = 0, extra = 0;
  const cells = (win.columns || []).map((c, i) => {
    const cell = resolvePath(row, c.binding);
    if (isSubtable(c)) {
      const subRows = cell.found && Array.isArray(cell.value) ? cell.value : [];
      nestedH = Math.max(nestedH, TL.nestedCellHeight(c.subtable, subRows) + 4);
      return { subRows };
    }
    const text = cell.found ? String(formatValue(cell.value, c.format, fmtOpts(c, ctx))) : '';
    const width = Math.max(1, colW[i] - 2 * look.pad);
    const font = fontFor({ fontFamily: look.fontFamily, bold: c.bold || mark.bold, italic: c.italic }, doc);
    let fs = look.fs, lines = 0;
    if (wrapOn) {
      // a word or an amount that is wider than the column gets smaller instead of being broken apart
      const widest = (size) => { doc.font(font).fontSize(size); return Math.max(0, ...text.split(/[ \n-]/).map((t) => doc.widthOfString(t))); };
      while (fs > AUTOFIT_MIN_FONT && widest(fs) > width + TIE) fs -= AUTOFIT_STEP;
      doc.font(font).fontSize(fs);
      lines = doc.heightOfString(text || ' ', { width, lineGap: fs * 0.35 }) - oneLineHeight(doc, font, fs);
      extra = Math.max(extra, lines);
    }
    return { text, fs, width, font, lines };
  });
  return { cells, mark, height: Math.max(TL.baseRowHeight(win), nestedH) + extra };
}

/** Sum, average ... of a column over all rows, formatted like the column. */
function columnTotal(c, rows, ctx) {
  if (c.total === 'count') return String(rows.length);
  const values = rows.map((r) => resolvePath(r, c.binding)).filter((v) => v.found && v.value !== null && v.value !== '').map((v) => Number(v.value)).filter(Number.isFinite);
  const sum = values.reduce((a, v) => a + v, 0);
  const value = !values.length ? 0 : c.total === 'avg' ? sum / values.length : c.total === 'min' ? Math.min(...values) : c.total === 'max' ? Math.max(...values) : sum;
  return String(formatValue(Math.round(value * 1e6) / 1e6, c.format || 'number', fmtOpts(c, ctx)));
}

/**
 * Draws the table and returns how many rows did not fit into the window.
 * `part` holds the rows of this page, with `start` (rows before it) and `final`.
 */
function drawTable(doc, win, data, ctx, part) {
  const cols = win.columns || [];
  const all = rowsOf(win, data);
  const rows = part !== undefined ? part || [] : all;
  const first = !rows.start; // not a continuation page
  const colW = columnWidths(win);
  const look = TL.look(win);
  const color = (v, fallback) => S.resolveColor(v, doc._theme) || fallback;
  const x0 = win.x, x1 = win.x + win.width;
  const bottom = win.y + win.height + 1;
  const band = (fill, y, h) => { if (fill) doc.rect(x0, y, win.width, h).fillColor(color(fill, '#ffffff')).fill(); };
  const rule = (y, width, stroke) => doc.moveTo(x0, y).lineTo(x1, y).lineWidth(width).strokeColor(stroke).stroke();
  /** Top of a single line of text inside a row. */
  const lineTop = (y, h, fs) => (look.valign === 'middle' ? y + (h - fs * 0.925) / 2 : y + 4);
  let y = win.y;

  const headH = TL.headerHeight(win, first);
  if (headH) {
    band(look.headerFill, y, headH);
    const font = fontFor({ fontFamily: look.fontFamily, bold: look.headerBold !== false }, doc);
    let cx = x0;
    cols.forEach((c, i) => {
      doc.font(font).fontSize(look.headSize).fillColor(color(look.headerColor, '#111111'));
      const label = look.headerCase === 'uppercase' ? String(headerText(c, data, ctx)).toUpperCase() : headerText(c, data, ctx);
      lineText(doc, label, cx + look.pad, look.headerFill || look.headerHeight ? y + (headH - look.headSize * 0.925) / 2 : y + 4, colW[i] - 2 * look.pad, alignOf(c));
      cx += colW[i];
    });
    y += headH;
    const width = look.headerLineWidth ?? (look.headerFill ? 0 : 1);
    if (width > 0) rule(y, width, color(look.headerLineColor, '#333333'));
  }

  const lineWidth = look.lineWidth ?? 0.5;
  const lineColor = color(look.lineColor, '#cccccc');
  let hidden = 0;
  rows.forEach((row, n) => {
    const { cells, mark, height } = measureRow(doc, win, row, ctx);
    if (y + height > bottom) hidden += 1;
    band(mark.fill || (((rows.start || 0) + n) % 2 ? look.stripe : null), y, height);
    let cx = x0;
    cols.forEach((c, i) => {
      const cell = cells[i];
      if (cell.subRows) drawNestedTable(doc, c.subtable, cell.subRows, cx, colW[i], y + 2, ctx);
      else {
        doc.font(cell.font).fontSize(cell.fs).fillColor(color(mark.color || c.color || look.color, '#111111'));
        const top = look.valign === 'middle' ? y + (height - cell.lines - cell.fs * 0.925) / 2 : y + 4;
        if (TL.wrapping(win)) doc.text(cell.text, cx + look.pad, top, { width: cell.width, align: alignOf(c), lineGap: cell.fs * 0.35 });
        else lineText(doc, cell.text, cx + look.pad, top, cell.width, alignOf(c));
      }
      cx += colW[i];
    });
    y += height;
    if (look.lines !== 'none' && look.lines !== 'outer' && lineWidth > 0) rule(y, lineWidth, lineColor);
  });

  if (TL.hasTotals(win) && (part === undefined || rows.final !== false)) {
    const h = TL.baseRowHeight(win);
    if (y + h > bottom) hidden += 1;
    band(look.totalFill, y, h);
    const font = fontFor({ fontFamily: look.fontFamily, bold: true }, doc);
    const labelAt = cols.findIndex((c) => !c.total);
    let cx = x0;
    cols.forEach((c, i) => {
      const text = c.total ? columnTotal(c, all, ctx) : i === labelAt ? fill(ctx.tr(look.totalLabel ?? 'Total'), data, ctx) : '';
      doc.font(font).fontSize(look.fs).fillColor(color(look.totalColor, '#111111'));
      // the caption may use the empty cells next to it
      let width = colW[i];
      if (!c.total) for (let k = i + 1; k < cols.length && !cols[k].total; k++) width += colW[k];
      if (text) lineText(doc, text, cx + look.pad, lineTop(y, h, look.fs), width - 2 * look.pad, c.total ? c.align || 'right' : 'left');
      cx += colW[i];
    });
    if (!look.totalFill) rule(y, 1, color(look.headerLineColor, '#333333'));
    y += h;
    if (look.lines !== 'none' && look.lines !== 'outer' && lineWidth > 0) rule(y, lineWidth, lineColor);
  }

  if ((look.lines === 'grid' || look.lines === 'outer') && lineWidth > 0) {
    const inset = lineWidth / 2; // the section clips at its edge
    doc.rect(x0 + inset, win.y + inset, win.width - lineWidth, Math.min(y, bottom) - win.y - lineWidth).lineWidth(lineWidth).strokeColor(lineColor).stroke();
    if (look.lines === 'grid') {
      let cx = x0;
      for (const w of colW.slice(0, -1)) { cx += w; doc.moveTo(cx, win.y).lineTo(cx, Math.min(y, bottom)).lineWidth(lineWidth).strokeColor(lineColor).stroke(); }
    }
  }
  return hidden;
}
const headerText = (c, data, ctx) => fill(ctx.tr(c.label ?? c.binding ?? ''), data, ctx); // an empty title stays empty

/** The automatic footer line: texts on the left, page number on the right. */
function drawFooterLine(doc, win, els, data, ctx) {
  const pad = typeof win.padding === 'number' ? win.padding : 0;
  const x0 = win.x + pad;
  const innerW = win.width - 2 * pad;
  if (!win.background) {
    doc.moveTo(win.x, win.y).lineTo(win.x + win.width, win.y).lineWidth(0.5).strokeColor('#999999').stroke();
  }
  const ty = win.y + pad + 4;
  const style = (el) => doc.font(fontFor(el, doc)).fontSize(el.fontSize || 8).fillColor(S.resolveColor(el.color, doc._theme) || '#444444');
  const pageEl = els.find((e) => e.type === 'PAGE_NUMBER');
  const textEls = els.filter((e) => e.type === 'TEXT' || e.type === 'CURRENT_DATE');
  let used = 0;
  if (pageEl) {
    style(pageEl);
    const str = resolveText(pageEl, data, ctx);
    used = doc.widthOfString(str) + 12;
    lineText(doc, str, x0, ty, innerW, 'right');
  }
  if (textEls.length) {
    style(textEls[0]);
    const str = textEls.map((e) => (e.label ? `${fill(ctx.tr(e.label), data, ctx)} ` : '') + resolveText(e, data, ctx)).join('   ');
    const width = innerW - used, room = win.y + win.height - ty;
    // company details can be long: use the lines that fit into the section before cutting text
    if (doc.widthOfString(str) > width && room >= 2 * doc.currentLineHeight(true)) doc.text(str, x0, ty, { width, height: room, ellipsis: '\u2026' });
    else lineText(doc, str, x0, ty, width);
  }
}

/* ── auto-fit + reflow for absolute text ───────────────────────────────────
 * A text that is wider than its box first gets a smaller font (at most
 * AUTOFIT_MAX_SHRINK pt, never below AUTOFIT_MIN_FONT). If that is not enough it
 * wraps in its original size, and every sibling below it that overlaps it
 * horizontally moves down by the extra height. Note boxes grow the same way.
 * el.overflow changes that: 'wrap' never shrinks, 'cut' ends with "…".
 * Works on copies, the layout itself is never changed. */
const AUTOFIT_MAX_SHRINK = 4;   // pt: most we will shrink a font to make it fit
const AUTOFIT_MIN_FONT   = 6;   // pt: absolute floor, never smaller than this
const AUTOFIT_STEP       = 0.5; // pt: shrink granularity

const fittableText = (el) => (el.type === 'TEXT' || el.type === 'CURRENT_DATE') && el.label === undefined && el.width > 0;

function oneLineHeight(doc, font, fs) {
  doc.font(font).fontSize(fs);
  return doc.heightOfString('Ag', { width: 100000, lineGap: fs * 0.35 });
}

/** As many lines as the designer planned: line breaks typed there are part of the layout, those in the data are not. */
const plannedText = (el) => Array(el.binding ? 1 : String(el.text ?? '').split('\n').length).fill('Ag').join('\n');
/** From the top of the first line to the lowest letter of the last one, without wrapping. */
const textHeight = (doc, el, str) => inkHeight(doc, str, { ...textSpacing(doc, el), width: 1e5 }, el.fontSize || 10);

/** Chooses the font size of a text; returns by how much it gets taller than the layout expects. */
function fitText(doc, el, str) {
  const pad = boxed(el) ? el.padding || 0 : 0;
  const width = Math.max(1, el.width - 2 * pad);
  const avail = width - 1 + TIE;
  const fs0 = el.fontSize || 10;
  const widest = (parts, fs) => { const o = textSpacing(doc, el, fs); return Math.max(0, ...parts.map((t) => doc.widthOfString(t, o))); };
  const lines = str.split('\n');
  let fs = fs0;
  if (widest(lines, fs0) > avail) {
    const floor = Math.max(AUTOFIT_MIN_FONT, fs0 - AUTOFIT_MAX_SHRINK);
    if (el.overflow !== 'wrap') while (fs - AUTOFIT_STEP >= floor && widest(lines, fs) > avail) fs -= AUTOFIT_STEP;
    if (widest(lines, fs) > avail) {
      // it has to wrap: back to the readable size, but a single long word still gets smaller instead of being broken apart
      const words = str.split(/[\s-]+/);
      for (fs = fs0; fs > AUTOFIT_MIN_FONT && widest(words, fs) > avail;) fs -= AUTOFIT_STEP;
    }
  }
  el.fontSize = fs;
  const opts = { ...textSpacing(doc, el, fs), width };
  const planText = plannedText(el);
  if (!boxed(el)) return Math.max(0, doc.heightOfString(str, opts) - doc.heightOfString(planText, opts));
  const need = inkHeight(doc, str, opts, fs) + 2 * pad;
  return Math.max(0, need - (el.height || inkHeight(doc, planText, opts, fs) + 2 * pad));
}

/** A note box becomes as tall as its text needs. */
function fitCallout(doc, el, str) {
  const pad = typeof el.padding === 'number' ? el.padding : 8, accent = typeof el.accentWidth === 'number' ? el.accentWidth : 3;
  const before = el.height || 40;
  doc.font(fontFor(el, doc)).fontSize(el.fontSize || 10);
  const text = doc.heightOfString(str, { width: Math.max(1, (el.width || 120) - 2 * pad - accent) });
  if (text + pad <= before) return 0; // the lower spacing may be used before the box grows
  el.height = text + 2 * pad;
  return el.height - before;
}

/**
 * The absolute elements as clones (`el`) with fitted fontSize and reflowed y, how much lower they end (`more`) and where they would end
 * with the planned lines (`end`).
 * Draw order (array order = z-order) is preserved; only geometry/size change.
 * `boxes`: in a section that grows, rectangles grow with the texts in them, too.
 */
function reflow(doc, els, data, ctx, boxes) {
  const items = els.map((own) => ({ own, el: { ...own }, more: 0 }));
  for (const it of items) {
    const { el } = it;
    const text = fittableText(el) && el.overflow !== 'cut', free = boxes && ['TEXT', 'CURRENT_DATE'].includes(el.type) && el.label === undefined && !(el.width > 0); // without a width only line breaks in the data make it higher
    if (!text && !free && el.type !== 'CALLOUT') continue;
    const str = String(resolveText(el, data, ctx) ?? '');
    if (str) it.more = text ? fitText(doc, el, str) : free ? Math.max(0, textHeight(doc, el, str) + (boxed(el) ? 2 * (el.padding || 0) : 0) - (plannedEnd(doc, el) - (el.y || 0))) : fitCallout(doc, el, str);
  }
  for (const it of items) it.end = plannedEnd(doc, { ...it.own, fontSize: it.el.fontSize });
  const textWidth = (el) => { doc.font(fontFor(el, doc)).fontSize(el.fontSize || 10); return doc.widthOfString(String(resolveText(el, data, ctx) ?? '').split('\n')[0]); };
  const grown = items.filter((it) => it.more > 0.01);
  if (!grown.length) return items;
  if (boxes) return spread(doc, items, textWidth);

  // push siblings below each grown element down (same column, cascading)
  const extras = new Map(grown.map((it) => [it, it.more]));
  for (const g of grown.sort((a, b) => (a.el.y || 0) - (b.el.y || 0))) {
    const gY = g.el.y || 0;                 // current top (may already be shifted by a grower above)
    const gx0 = g.el.x || 0, gx1 = gx0 + (g.el.width || 0);
    for (const it of items) {
      if (it === g) continue;
      const iy = it.el.y || 0;
      if (iy <= gY + 1.5) continue;          // only elements positioned BELOW the grown one
      const ix0 = it.el.x || 0, ix1 = ix0 + (it.el.width || 0);
      if (ix0 < gx1 && gx0 < ix1) { it.el.y = iy + extras.get(g); it.more += extras.get(g); } // overlaps horizontally → push down
    }
  }
  return items;
}

/**
 * What stands below something that got taller gives way, and keeps its distance to it up to 12 pt. A rectangle (or a vertical line)
 * contains what lies in it: it ends below the last text, with up to 8 pt of the space that was there, and the ones beside it with
 * the same height stay as high as it is. The same rules as spread() in app/designer/src/utils/measure.ts.
 */
function spread(doc, items, textWidth) {
  const all = items.map((it) => {
    const { own } = it, box = (own.type === 'RECTANGLE' || (own.type === 'LINE' && own.orientation === 'vertical')) && !own.rotation && own.height > 0;
    return { it, box, top: own.y || 0, bottom: it.end, x0: own.x || 0, x1: (own.x || 0) + (own.width || (box ? 1 : ['TEXT', 'CURRENT_DATE', 'PAGE_NUMBER'].includes(own.type) ? textWidth(own) : 0)), extra: it.more };
  });
  const twin = (a, b) => b.box && Math.abs(a.top - b.top) < 1 && Math.abs(a.bottom - b.bottom) < 1;
  const inside = (i, a) => i.top >= a.top - 1 && i.bottom <= a.bottom + 1 && (i.x0 + i.x1) / 2 > a.x0 && (i.x0 + i.x1) / 2 < a.x1 && !twin(a, i);
  const boxesOf = new Map(all.map((i) => [i, all.filter((a) => a.box && a !== i && inside(i, a))]));
  // what stands below a box only looks at the box, not at the texts in it
  const above = (a, b) => a !== b && a.x0 < b.x1 && b.x0 < a.x1 && (a.box ? b.top >= a.bottom - 1.5 && b.top > a.top : b.top > a.top + 1.5) && !boxesOf.get(a).some((r) => b.top >= r.bottom - 1.5);
  const shift = (b) => {
    if (b.shift === undefined) { b.shift = 0; b.shift = Math.max(0, ...all.filter((a) => above(a, b)).map((a) => low(a) + Math.min(GAP, b.top - a.bottom) - b.top)); }
    return b.shift;
  };
  const low = (a) => { // where it ends now
    if (a.low !== undefined) return a.low;
    a.low = a.bottom;
    if (!a.box) return (a.low = a.bottom + shift(a) + a.extra);
    const same = all.filter((b) => twin(a, b)), ends = same.flatMap((t) => {
      const list = all.filter((i) => boxesOf.get(i).includes(t)), space = Math.max(0, Math.min(8, t.bottom - Math.max(...list.map((i) => i.bottom))));
      return [t.bottom + shift(t), ...(list.length ? list.map((i) => low(i) + space) : [])];
    });
    for (const t of same) t.low = Math.max(...ends);
    return a.low;
  };
  for (const a of all) {
    a.it.more = low(a) - a.bottom;
    if (shift(a) > 0.01) a.it.el.y = a.top + shift(a);
    if (a.box && a.it.more - shift(a) > 0.01) a.it.el.height = a.it.own.height + a.it.more - shift(a);
  }
  return items;
}
/** Entries side by side: a box is as high as the highest one in the line, unless something stands below it. */
function level(doc, entries) {
  for (const key of new Set(entries.flat().filter((it) => it.own.type === 'RECTANGLE' && !it.own.rotation && it.own.height > 0).map((it) => it.key))) {
    const same = entries.map((list) => [list.find((it) => it.key === key), list]).filter(([it]) => it), ends = same.map(([{ el }]) => (el.y || 0) + el.height), end = Math.max(...ends);
    same.forEach(([it, list], i) => { if (ends[i] < end - 0.01 && !list.some((o) => (o.own.y || 0) >= (it.own.y || 0) + it.own.height - 1.5)) it.el.height += end - ends[i]; });
  }
}
const fitAndReflowAbsolute = (doc, els, data, ctx, boxes) => reflow(doc, els, data, ctx, boxes).map((it) => it.el);

/** Lower edge of an element as the designer placed it. */
function plannedEnd(doc, el) {
  const fs = el.fontSize || 10, y = el.y || 0;
  if (!TEXTS.has(el.type) || el.label !== undefined) return y + drawnSize(doc, el, '').h;
  if (!boxed(el)) return y + textHeight(doc, el, plannedText(el));
  const pad = 2 * (el.padding || 0);
  return y + (el.width > 0 && el.overflow === 'cut' ? Math.max(el.height || 0, fs + pad) : el.height || textHeight(doc, el, plannedText(el)) + pad);
}

/**
 * How high an area of this `height` has to be with these data. Texts that need more lines than planned count, with the `space` below them,
 * and in an area that grows (`boxes`) everything that reaches over its lower edge. `seen`: without the boxes around texts.
 */
function highEnough(doc, els, data, ctx, height, space, boxes, seen) {
  const items = reflow(doc, els, data, ctx, boxes), now = items.filter((it) => !seen || it.own.type !== 'RECTANGLE').map(({ more, end }) => (more > 0.5 || (boxes && end > height + 0.5) ? end + more : 0));
  return Math.max(height, Math.max(0, ...now) + Math.max(0, Math.min(space, height - Math.max(0, ...items.map((it) => it.end)))));
}
/** The elements of a section or an entry that are visible with these data and have a place of their own. */
const placedElements = (list, data) => (list || []).filter((e) => !isPageScope(e) && isAbsolute(e)).map((e) => resolveElement(e, data)).filter((r) => r.visible).map((r) => r.el);
/** Lower edge of the elements that stand one below the other. */
const stackEnd = (doc, win, data, ctx) => {
  const list = (win.elements || []).filter((e) => !isPageScope(e) && !isAbsolute(e)).map((e) => resolveElement(e, data)).filter((r) => r.visible).map((r) => r.el);
  return win.type === 'FOOTER' ? 0 : Math.max(0, ...stackOf(doc, win, list, data, ctx).map((r) => r.top + r.height));
};
const sectionHeight = (doc, win, data, ctx) => Math.max(stackEnd(doc, win, data, ctx) + 1, highEnough(doc, placedElements(win.elements, data), data, ctx, win.height, win.background || win.borderWidth > 0 ? 8 : 2, true));
/** Where the last thing in a section ends. */
const contentEnd = (doc, win, data, ctx) => Math.max(stackEnd(doc, win, data, ctx), highEnough(doc, placedElements(win.elements, data), data, ctx, 0, 0, true));
const entryHeight = (doc, win, item, ctx) => (win.flow ? highEnough(doc, placedElements(win.template || win.elements, item), item, ctx, subformItemHeight(win), Infinity, true) : subformItemHeight(win));

function drawWindow(doc, win, data, ctx, codes, rowsOverride) {
  const r = typeof win.cornerRadius === 'number' ? win.cornerRadius : 0;
  const path = () => (r > 0 ? doc.roundedRect(win.x, win.y, win.width, win.height, r) : doc.rect(win.x, win.y, win.width, win.height));

  // decorations
  if (win.background) { path(); doc.fillColor(S.resolveColor(win.background, doc._theme)).fill(); }
  if (typeof win.borderWidth === 'number' && win.borderWidth > 0) { path(); doc.lineWidth(win.borderWidth).strokeColor(S.resolveColor(win.borderColor, doc._theme) || '#333333').stroke(); }

  // contents, clipped to the window; the dots of an Ä in the first line may reach out a little.
  // An automatic section has no frame that anybody could see, so nothing is cut off there.
  doc.save();
  if (!win.auto) { if (r > 0) path(); else doc.rect(win.x - 1, win.y - 4, win.width + 2, win.height + 5); doc.clip(); }
  const only = win.auto && (win.elements || [])[0], name = win.name || (only && String(only.binding || only.text || '').slice(0, 40)) || win.id;
  if (win.type === 'TABLE') {
    const hidden = drawTable(doc, win, data, ctx, rowsOverride);
    if (hidden) ctx.warn(win.grow
      ? `"${name}": a row is taller than a whole page and was cut off.`
      : `"${name}": ${hidden} row${hidden === 1 ? '' : 's'} did not fit and ${hidden === 1 ? 'is' : 'are'} missing in the PDF. Turn on "Continue on the next page" or make the table taller.`);
  } else if (win.type === 'SUBFORM') {
    const hidden = drawSubform(doc, win, data, ctx, codes, rowsOverride);
    if (hidden) ctx.warn(`"${name}": ${hidden} ${hidden === 1 ? 'entry' : 'entries'} did not fit and ${hidden === 1 ? 'is' : 'are'} missing in the PDF. Turn on "Continue on the next page" or make the list taller.`);
  } else {
    const flow = [], placed = [];
    for (const orig of win.elements || []) {
      if (isPageScope(orig)) continue;
      const { el, visible } = resolveElement(orig, data);
      // flow or absolute is decided at design time; a rule that sets x/y restyles, it does not reclassify
      if (visible) (isAbsolute(orig) ? placed : flow).push(el);
    }
    if (win.type === 'FOOTER') { if (flow.length) drawFooterLine(doc, win, flow, data, ctx); }
    else drawFlowElements(doc, win, flow, data, ctx, codes);
    // auto-fit long text (shrink up to AUTOFIT_MAX_SHRINK pt), then move the
    // siblings below a wrapped element down so nothing overlaps
    for (const el of fitAndReflowAbsolute(doc, placed, data, ctx, !!(win.flow || win.auto))) drawAbsoluteElement(doc, el, win, data, ctx, codes);
    // never lose a text without a word
    const end = Math.max(highEnough(doc, placed, data, ctx, win.height, 0, !!(win.flow || win.auto), true), win.type === 'FOOTER' ? 0 : stackEnd(doc, win, data, ctx));
    if (win.auto ? win.y + end > ctx.pageHeight + 1 && end > win.height : end > win.height + 3) {
      ctx.warn(win.auto || growsWithText(win) ? `"${name}": a text is longer than the page and was cut off.`
        : `"${name}": a text is longer than its section and was cut off. ${mayGrow(win) ? 'Turn on "Grow with its text" or make the section taller.' : 'Make the section taller.'}`);
    }
  }
  doc.restore();
}

/* ── PDF/A-3 (e-invoices) ──────────────────────────────────────────────── */

/**
 * Embeds a file the PDF/A-3 / ZUGFeRD way: EmbeddedFile stream with mime
 * subtype + Params, a Filespec carrying /AFRelationship, the EmbeddedFiles
 * name tree entry AND the document-level /AF array (pdfkit's own doc.file()
 * writes neither AFRelationship nor /AF, both of which veraPDF requires for
 * an associated Factur-X invoice).
 */
function embedAssociatedFile(doc, att) {
  const data = att.buffer;
  const now = new Date();
  const efRef = doc.ref({
    Type: 'EmbeddedFile',
    Subtype: String(att.mimeType || 'application/octet-stream').replace('/', '#2F'),
    Params: {
      CreationDate: now,
      ModDate: now,
      Size: data.length,
      CheckSum: new String(crypto.createHash('md5').update(data).digest('hex'))
    }
  });
  efRef.end(data);
  const fsRef = doc.ref({
    Type: 'Filespec',
    F: new String(att.name),
    UF: new String(att.name),
    EF: { F: efRef, UF: efRef },
    Desc: new String(att.description || att.name),
    AFRelationship: att.relationship || 'Data'
  });
  fsRef.end();
  doc.addNamedEmbeddedFile(att.name, fsRef);
  if (!doc._root.data.AF) doc._root.data.AF = [];
  doc._root.data.AF.push(fsRef);
}

/**
 * pdfkit writes a hardcoded 5-byte CIDSet into every subset font when a PDF/A
 * subset is active. veraPDF rejects it (ISO 19005-3, 6.2.11.4.2: the CIDSet must
 * list every glyph of the subset). CIDSet is optional in PDF/A-3, so the fonts are
 * finalized with `subset` cleared, then it is restored so that doc.end() still
 * writes the PDF/A identification and the colour profile.
 */
function finalizePdfaFonts(doc) {
  const subset = doc.subset;
  doc.subset = null;
  for (const name in doc._fontFamilies) doc._fontFamilies[name].finalize();
  doc.subset = subset;
}

/* ── document assembly ─────────────────────────────────────────────────── */

/** Draws every page of the document and returns the finished pdfkit (or SVG) document. */
async function drawDocument(given, data, options, svg) {
  const layout = cleanLayout(given), { page } = layout, dim = pageDimensions(page);
  const localeFull = options.locale || 'de-DE';
  const localeShort = String(localeFull).slice(0, 2).toLowerCase();
  const i18n = (layout.i18n && (layout.i18n[localeFull] || layout.i18n[localeShort])) || null;
  const tr = (s) => (i18n && typeof s === 'string' && Object.hasOwn(i18n, s) ? i18n[s] : s);
  const warnings = options.warnings || [];
  const primary = primaryOf(data);
  const base = {
    locale: localeFull,
    currency: options.currency || (primary.invoice && primary.invoice.currency) || (typeof primary.currency === 'string' && primary.currency) || 'EUR',
    tr,
    pageHeight: dim.height,
    warn: (m) => { if (!warnings.includes(m)) warnings.push(m); }
  };

  const meta = { ...(layout.metadata || {}), ...(options.metadata || {}) };
  const info = {};
  for (const [key, field] of [['Title', 'title'], ['Author', 'author'], ['Subject', 'subject'], ['Keywords', 'keywords']]) {
    if (meta[field]) info[key] = String(meta[field]);
  }
  const pdfA = !svg && (!!options.pdfa || !!(layout.output && layout.output.pdfA));
  if (pdfA) { info.Creator = 'PrintFlow'; info.Producer = 'PrintFlow'; }
  const doc = createDoc({
    size: [dim.width, dim.height], info, svg, warnings, pdfA, customFonts: options.customFonts, theme: layout.theme || null
  });

  // rules are applied first, so page breaks use the size and visibility a rule gives a window
  const windows = (layout.windows || []).map((w) => resolveWindow(w, data)).filter((r) => r.visible).map((r) => r.win);
  const [codes, images] = await Promise.all([
    generateCodes(doc, windows, data, warnings), loadImages(doc, windows, data, options, warnings, layout.page)
  ]);
  doc._images = images;
  const once = { ...base, page: 1, pages: 1 };
  let physical = paginate(layout, windows, data, {
    row: (win, row) => measureRow(doc, win, row, base).height, entry: (win, item) => entryHeight(doc, win, item, once), section: (win) => sectionHeight(doc, win, data, once), content: (win) => contentEnd(doc, win, data, once)
  }, dim);
  const total = physical.length;
  if (options.firstPageOnly) physical = physical.slice(0, 1);

  physical.forEach((phys, idx) => {
    doc.newPage();
    const ctx = { ...base, page: idx + 1, pages: total };
    if (page.background) S.paintShape(doc, () => doc.rect(0, 0, dim.width, dim.height), { fill: page.background }, { x: 0, y: 0, w: dim.width, h: dim.height });

    const pageWindows = windows.filter((w) => {
      if (w.repeatOnEveryPage) return true;
      if ((w.page || 1) !== phys.base) return false;
      if (phys.moves.has(w.id)) return phys.moves.get(w.id) !== null; // directly below the last row
      // a table that ended earlier has no slice; on its first page an empty one still shows its header
      if (phys.slices.has(w.id)) return phys.slices.get(w.id) !== null;
      return w.lastPageOnly ? phys.last : !phys.continuation; // totals belong below the last row
    });

    // page-scope elements: BACKGROUND under everything, PAGE_BORDER and full-page WATERMARK over everything
    const pageScope = pageWindows.flatMap((win) => (win.elements || []).filter(isPageScope))
      .map((orig) => resolveElement(orig, data)).filter((r) => r.visible).map((r) => r.el);
    for (const el of pageScope) if (el.type === 'BACKGROUND') S.drawBackground(doc, el, dim);
    const paper = page.picture && (!page.pictureFirstOnly || idx === 0) && images.get(`asset:${page.picture}`);
    if (paper) doc.image(paper, 0, 0, { width: dim.width, height: dim.height });

    for (const win of pageWindows) {
      const part = phys.slices.get(win.id) || undefined, move = phys.moves.get(win.id);
      if (move && win.y + move.by + move.height > dim.height + 1) ctx.warn(`"${win.name || win.id}" does not fit on the page completely, because a text above it is longer than planned.`);
      drawWindow(doc, part ? { ...win, ...part.frame } : move ? { ...win, y: win.y + move.by, height: move.height } : win, data, ctx, codes, part);
    }

    for (const el of pageScope) {
      if (el.type === 'PAGE_BORDER') S.drawPageBorder(doc, el, dim);
      else if (el.type === 'WATERMARK') S.drawWatermark(doc, el, { x: 0, y: 0, w: dim.width, h: dim.height }, watermarkText(el, data, ctx), markFont(el, doc));
    }
    if (page.border) S.drawPageBorder(doc, page.border, dim);
    const mark = page.watermark;
    if (mark && mark.text) S.drawWatermark(doc, mark, { x: 0, y: 0, w: dim.width, h: dim.height }, fill(tr(mark.text), data, ctx), markFont(mark, doc));
    if (options.stamp) S.drawWatermark(doc, { opacity: 0.14, angle: -35, color: '#c0392b' }, { x: 0, y: 0, w: dim.width, h: dim.height }, options.stamp);
  });
  return { doc, dim, pages: total, warnings, pdfA };
}

async function renderPdf(layout, data, options = {}) {
  const { doc, pdfA } = await drawDocument(layout, data, options, false);
  if (pdfA) {
    for (const block of options.xmp || []) doc.appendXML(block);
    for (const att of options.attachments || []) embedAssociatedFile(doc, att);
    finalizePdfaFonts(doc);
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

async function renderSvg(layout, data, options = {}) {
  const { doc, dim, pages, warnings } = await drawDocument(layout, data, options, true);
  return { svg: doc.toSvg(dim.width, dim.height), dim, pages, warnings, fonts: [...doc._families] };
}

module.exports = { renderPdf, renderSvg };