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
const { resolveElement, resolveWindow } = require('./element-rules');
const { createDoc } = require('./pdf-doc');
const { safeGet } = require('./safe-fetch');
const TL = require('./table-layout');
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
const CORE_FAMILIES = {
  'times new roman': ['Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic'],
  georgia: ['Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic'],
  'courier new': ['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique']
};
function fontFor(el, doc) {
  if (el.fontFamily && doc && doc._fonts && doc._fonts.has(el.fontFamily)) return el.fontFamily;
  const fam = el.fontFamily && CORE_FAMILIES[String(el.fontFamily).toLowerCase()];
  if (fam) return fam[(el.bold ? 1 : 0) + (el.italic ? 2 : 0)];
  if (el.bold && el.italic) return 'Helvetica-BoldOblique';
  if (el.bold) return 'Helvetica-Bold';
  if (el.italic) return 'Helvetica-Oblique';
  return 'Helvetica';
}

/** The text an element shows, whatever its type. */
function resolveText(el, data, ctx) {
  if (el.type === 'PAGE_NUMBER') {
    return ctx.tr(el.text || 'Page {{page}} of {{pages}}')
      .replace(/\{\{\s*page\s*\}\}/g, String(ctx.page)).replace(/\{\{\s*pages\s*\}\}/g, String(ctx.pages));
  }
  if (el.type === 'CURRENT_DATE') return formatValue(today(), el.format || 'date', fmtOpts(el, ctx));
  if (el.binding) {
    const { found, value } = resolvePath(data, el.binding);
    return found ? formatValue(value, el.format, fmtOpts(el, ctx)) : '';
  }
  return ctx.tr(el.text != null ? el.text : '');
}

const isAbsolute = (el) => typeof el.x === 'number' || typeof el.y === 'number';
const isPageScope = (el) => el.type === 'BACKGROUND' || el.type === 'PAGE_BORDER' || (el.type === 'WATERMARK' && el.fullPage);
/** A bound watermark shows its value, or nothing when the value is empty. "DRAFT" is only the default of an unbound one. */
const watermarkText = (el, data, ctx) => (el.binding ? resolveText(el, data, ctx) : ctx.tr(el.text) || 'DRAFT');

const rowsOf = (win, data) => {
  const { found, value } = resolvePath(data, win.binding);
  return found && Array.isArray(value) ? value : [];
};

/* ── pagination: fixed pages + growing tables ──────────────────────────── */
/** The window as it is on continuation pages: with continueY a table starts at the top instead of its first-page position. */
function continued(win) {
  const y = win.continueY;
  return typeof y === 'number' && y >= 0 && y < win.y ? { ...win, y, height: win.y + win.height - y } : win;
}

function paginate(layout, windows, data, rowHeight) {
  const basePages = Number.isInteger(layout.pageCount) && layout.pageCount > 0 ? layout.pageCount : 1;
  const physical = [];
  for (let p = 1; p <= basePages; p++) {
    const chunked = windows
      .filter((w) => (w.type === 'TABLE' || w.type === 'SUBFORM') && w.grow && !w.repeatOnEveryPage && (w.page || 1) === p)
      .map((w) => {
        const rows = rowsOf(w, data);
        const next = continued(w);
        if (w.type === 'TABLE') return { win: w, chunks: TL.chunkRows(w, rows, (row) => rowHeight(w, row), next.height) };
        const capacity = (win) => Math.max(1, Math.floor((win.height + 0.5) / subformItemHeight(win)));
        const chunks = [rows.slice(0, capacity(w))];
        for (let i = capacity(w); i < rows.length; i += capacity(next)) chunks.push(rows.slice(i, i + capacity(next)));
        return { win: w, chunks };
      });
    const overflowCount = Math.max(0, ...chunked.map((c) => c.chunks.length - 1));
    for (let k = 0; k <= overflowCount; k++) {
      const slices = new Map();
      for (const { win, chunks } of chunked) slices.set(win.id, chunks[k] || null);
      physical.push({ base: p, continuation: k > 0, last: k === overflowCount, slices });
    }
  }
  return physical;
}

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

function codeValue(el, data) {
  if (!el.binding) return el.text ? String(el.text) : '';
  const { found, value } = resolvePath(data, el.binding);
  return found && value != null ? String(value) : String(el.text || '');
}
// Keyed by content, never by element object: layout steps work on copies of the elements.
const codeKey = (el, value) => JSON.stringify([el.type, el.qrVariant, el.ecLevel, el.margin, el.symbology, el.showText, el.height, value]);

const QR_VARIANTS = { micro: 'microqrcode', gs1: 'gs1qrcode', swiss: 'swissqrcode' };
async function encode(el, value) {
  if (el.type === 'QR_CODE') {
    const margin = typeof el.margin === 'number' ? el.margin : 1;
    const ec = (el.ecLevel || 'M').toUpperCase();
    if ((el.qrVariant || 'qr') === 'qr') return QRCode.toBuffer(value, { type: 'png', margin, width: 256, errorCorrectionLevel: ec });
    return bwipjs.toBuffer({ bcid: QR_VARIANTS[el.qrVariant] || 'qrcode', text: value, scale: 4, eclevel: ec, padding: margin, includetext: false });
  }
  return bwipjs.toBuffer({
    bcid: el.symbology || 'code128', text: value, scale: 3,
    height: Math.max(6, Math.round((el.height || 14) * 0.5)), includetext: el.showText !== false, textxalign: 'center'
  });
}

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

async function loadImages(doc, windows, data, options, warnings) {
  const images = new Map();
  const jobs = [];
  for (const [el, scope] of drawnElements(windows, data)) {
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
    })().catch((e) => warnings.push(`The picture "${src.replace(/^asset:/, '').slice(0, 60)}" was left out: ${e.message}.`)));
  }
  await Promise.all(jobs);
  return images;
}

/* ── element drawing ───────────────────────────────────────────────────── */
function drawTextAt(doc, el, str, gx, gy) {
  const fs = el.fontSize || 10;
  doc.font(fontFor(el, doc)).fontSize(fs).fillColor(S.resolveColor(el.color, doc._theme) || '#111111');
  const opts = { lineGap: fs * 0.35 };
  if (typeof el.width === 'number') { opts.width = el.width; opts.align = el.alignment || 'left'; }
  else { opts.lineBreak = false; if (el.alignment) opts.align = el.alignment; }
  doc.text(str == null ? '' : String(str), gx, gy, opts);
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
      if (doc.widthOfString(`${str.slice(0, mid).trimEnd()}\u2026`) <= width) lo = mid; else hi = mid - 1;
    }
    str = `${str.slice(0, lo).trimEnd()}\u2026`;
    w = doc.widthOfString(str);
  }
  doc.text(str, align === 'right' ? x + width - w : align === 'center' ? x + (width - w) / 2 : x, y, { lineBreak: false });
}

/** Label on the left, value on the right, on one line. */
function drawLabelled(doc, el, data, ctx, x, y, width) {
  const fs = el.fontSize || 10;
  const label = ctx.tr(el.label);
  doc.font('Helvetica').fontSize(fs).fillColor('#555555');
  lineText(doc, label, x, y, width);
  const room = width - Math.min(width, doc.widthOfString(String(label ?? ''))) - 4;
  doc.font(fontFor(el, doc)).fontSize(fs).fillColor(S.resolveColor(el.color, doc._theme) || '#111111');
  lineText(doc, resolveText(el, data, ctx), x + width - Math.max(room, 0), y, Math.max(room, 0), 'right');
}

function drawAbsoluteElement(doc, el, win, data, ctx, codes) {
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
      const box = el.width && el.height ? [el.width, el.height] : null;
      if (el.fit === 'contain' && box) doc.image(buf, gx, gy, { fit: box, align: 'center', valign: 'center' });
      else if (el.fit === 'cover' && box) {
        doc.save(); doc.rect(gx, gy, ...box).clip();
        doc.image(buf, gx, gy, { cover: box });
        doc.restore();
      } else doc.image(buf, gx, gy, { width: el.width, height: el.height });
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
      const label = el.label != null ? ctx.tr(el.label) : (el.text != null ? ctx.tr(el.text) : null);
      S.drawDivider(doc, { x: gx, y: gy, w: el.width || win.width, h: el.height || 0 }, el, label);
      break;
    }
    case 'CALLOUT': {
      S.drawCallout(doc, { x: gx, y: gy, w: el.width || 120, h: el.height || 40 }, el, resolveText(el, data, ctx));
      break;
    }
    case 'WATERMARK': {
      if (el.fullPage) break; // handled at page scope in renderPdf
      S.drawWatermark(doc, el, { x: gx, y: gy, w: el.width || 200, h: el.height || 60 }, watermarkText(el, data, ctx));
      break;
    }
    case 'SIGNATURE': {
      S.drawSignature(doc, { x: gx, y: gy, w: el.width || 160, h: el.height || 40 }, el, (t) => ctx.tr(t));
      break;
    }
    case 'BACKGROUND':
    case 'PAGE_BORDER':
      break; // handled at page scope in renderPdf
    default:
      break;
  }
}

/** Elements without x/y are stacked from top to bottom (addresses, metadata, totals). */
function drawFlowElements(doc, win, flow, data, ctx, codes) {
  const pad = typeof win.padding === 'number' ? win.padding : 0;
  const innerX = win.x + pad;
  const innerW = win.width - 2 * pad;
  const isTotals = win.type === 'TOTALS';
  let cy = win.y + pad;
  flow.forEach((el, i) => {
    const fs = el.fontSize || 10;
    const isText = el.type === 'TEXT' || el.type === 'CURRENT_DATE' || el.type === 'PAGE_NUMBER' || !el.type;
    if (!isText) {
      const height = el.type === 'LINE' ? el.height || 1 : el.height || el.width || 40;
      drawAbsoluteElement(doc, { ...el, x: innerX - win.x, y: cy - win.y, width: el.width || (el.type === 'QR_CODE' ? height : innerW), height }, win, data, ctx, codes);
      cy += height + 4;
    } else if (el.label !== undefined) {
      drawLabelled(doc, el, data, ctx, innerX, cy, innerW);
      cy += fs * 1.35 + 2;
      if (isTotals) {
        const last = i === flow.length - 1;
        doc.moveTo(innerX, cy - 1).lineTo(innerX + innerW, cy - 1).lineWidth(last ? 1 : 0.5).strokeColor(last ? '#333333' : '#dddddd').stroke();
        cy += 2;
      }
    } else {
      const str = resolveText(el, data, ctx);
      drawTextAt(doc, { ...el, width: innerW }, str, innerX, cy);
      // a long line wraps and moves the lines below it down
      cy += fs * 1.35 + 2 + Math.max(0, doc.heightOfString(str || ' ', { width: innerW, lineGap: fs * 0.35 }) - oneLineHeight(doc, fontFor(el, doc), fs));
    }
  });
}

/* ── subform: a repeating container that stamps a child template per array item ── */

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
 * Instances stack vertically by itemHeight and are sliced across pages by paginate().
 * Element render rules are evaluated per item, so conditional styling/placement
 * works inside the repeating block too.
 */
function drawSubform(doc, win, data, ctx, codes, rowsOverride) {
  const template = win.template || win.elements || [];
  const items = rowsOverride !== undefined ? rowsOverride || [] : rowsOf(win, data);

  const ih = subformItemHeight(win);
  let originY = win.y;
  for (const item of items) {
    // synthetic window whose origin is this instance's top-left; children keep their own x/y
    const instanceWin = { ...win, x: win.x, y: originY };
    // rules + bindings resolve against the ITEM (relative binding), like table columns;
    // subform children are always placed inside the item box
    const els = template.map((orig) => resolveElement(orig, item)).filter((r) => r.visible && isAbsolute(r.el)).map((r) => r.el);
    for (const el of fitAndReflowAbsolute(doc, win, els, item, ctx)) drawAbsoluteElement(doc, el, instanceWin, item, ctx, codes);
    if (win.itemSeparator) {
      const sy = originY + ih - 1;
      doc.moveTo(win.x, sy).lineTo(win.x + win.width, sy).lineWidth(0.5).strokeColor(S.resolveColor(win.itemSeparator === true ? '#dddddd' : win.itemSeparator, doc._theme) || '#dddddd').stroke();
    }
    originY += ih;
  }
  return Math.max(0, items.length - Math.floor(win.height / ih + 0.25)); // items that did not fit (a few points over the edge still show)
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
      lineText(doc, ctx.tr(c.label || c.binding || ''), cx + padX, y + 3, subW[i] - 2 * padX, c.align);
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

const TABLE_FS = 9, CELL_PAD = 4;
const isSubtable = (c) => !!(c.subtable && Array.isArray(c.subtable.columns));
const columnWidths = (win) => {
  const widths = (win.columns || []).map((c) => (typeof c.width === 'number' ? c.width : 60));
  const scale = win.width / (widths.reduce((a, w) => a + w, 0) || win.width);
  return widths.map((w) => w * scale);
};

/**
 * Measures one table row with the real font. Pagination and drawing both use this,
 * so a row is never cut off at the bottom of a page or moved to the next one too early.
 */
function measureRow(doc, win, row, ctx) {
  const wrapOn = TL.wrapping(win);
  const colW = columnWidths(win);
  let nestedH = 0, extra = 0;
  const cells = (win.columns || []).map((c, i) => {
    const cell = resolvePath(row, c.binding);
    if (isSubtable(c)) {
      const subRows = cell.found && Array.isArray(cell.value) ? cell.value : [];
      nestedH = Math.max(nestedH, TL.nestedCellHeight(c.subtable, subRows) + 4);
      return { subRows };
    }
    const text = cell.found ? String(formatValue(cell.value, c.format, fmtOpts(c, ctx))) : '';
    const width = colW[i] - 2 * CELL_PAD;
    let fs = TABLE_FS;
    if (wrapOn) {
      // a word or an amount that is wider than the column gets smaller instead of being broken apart
      const widest = (size) => { doc.font('Helvetica').fontSize(size); return Math.max(0, ...text.split(/[ \n-]/).map((t) => doc.widthOfString(t))); };
      while (fs > AUTOFIT_MIN_FONT && widest(fs) > width) fs -= AUTOFIT_STEP;
      doc.font('Helvetica').fontSize(fs);
      extra = Math.max(extra, doc.heightOfString(text || ' ', { width, lineGap: fs * 0.35 }) - oneLineHeight(doc, 'Helvetica', fs));
    }
    return { text, fs, width };
  });
  return { cells, height: Math.max(TL.baseRowHeight(win), nestedH) + extra };
}

/** Draws the table and returns how many rows did not fit into the window. */
function drawTable(doc, win, data, ctx, rowsOverride) {
  const cols = win.columns || [];
  const rows = rowsOverride !== undefined ? rowsOverride || [] : rowsOf(win, data);
  const colW = columnWidths(win);
  const x0 = win.x;
  const bottom = win.y + win.height + 1;
  let y = win.y;

  if (win.repeatHeader !== false) {
    let cx = x0;
    doc.font('Helvetica-Bold').fontSize(TABLE_FS).fillColor('#111111');
    cols.forEach((c, i) => {
      lineText(doc, ctx.tr(c.label || c.binding || ''), cx + CELL_PAD, y + 4, colW[i] - 2 * CELL_PAD, c.align);
      cx += colW[i];
    });
    y += TL.headerHeight(win);
    doc.moveTo(x0, y).lineTo(x0 + win.width, y).lineWidth(1).strokeColor('#333333').stroke();
  }
  let hidden = 0;
  for (const row of rows) {
    const { cells, height } = measureRow(doc, win, row, ctx);
    if (y + height > bottom) hidden += 1;
    let cx = x0;
    cols.forEach((c, i) => {
      const cell = cells[i];
      if (cell.subRows) drawNestedTable(doc, c.subtable, cell.subRows, cx, colW[i], y + 2, ctx);
      else {
        const numeric = c.format === 'currency' || c.format === 'number' || c.format === 'percentage';
        const align = c.align || (numeric ? 'right' : 'left');
        doc.font('Helvetica').fontSize(cell.fs).fillColor('#111111');
        if (TL.wrapping(win)) doc.text(cell.text, cx + CELL_PAD, y + 4, { width: cell.width, align, lineGap: cell.fs * 0.35 });
        else lineText(doc, cell.text, cx + CELL_PAD, y + 4, cell.width, align);
      }
      cx += colW[i];
    });
    y += height;
    doc.moveTo(x0, y).lineTo(x0 + win.width, y).lineWidth(0.5).strokeColor('#cccccc').stroke();
  }
  return hidden;
}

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
    const str = textEls.map((e) => (e.label ? `${ctx.tr(e.label)} ` : '') + resolveText(e, data, ctx)).join('   ');
    const width = innerW - used, room = win.y + win.height - ty;
    // company details can be long: use the lines that fit into the section before cutting text
    if (doc.widthOfString(str) > width && room >= 2 * doc.currentLineHeight(true)) doc.text(str, x0, ty, { width, height: room, ellipsis: '\u2026' });
    else lineText(doc, str, x0, ty, width);
  }
}

/* ── auto-fit + reflow for absolute text ───────────────────────────────────
 * When an absolute TEXT element's string is wider than its box, first try to
 * shrink the font (down to AUTOFIT_MAX_SHRINK pt, never below AUTOFIT_MIN_FONT).
 * If it still doesn't fit on one line it is allowed to wrap, and every sibling
 * that sits below it AND overlaps it horizontally is pushed down by the extra
 * height so nothing overlaps. Shapes/labels never wrap but can be pushed.
 * Works on shallow clones — the original layout objects are never mutated. */
const AUTOFIT_MAX_SHRINK = 4;   // pt: most we will shrink a font to make it fit
const AUTOFIT_MIN_FONT   = 6;   // pt: absolute floor, never smaller than this
const AUTOFIT_STEP       = 0.5; // pt: shrink granularity

function fittableText(el) {
  return (el.type === 'TEXT' || el.type === 'CURRENT_DATE')
    && el.label === undefined
    && typeof el.width === 'number' && el.width > 0;
}

function oneLineHeight(doc, font, fs) {
  doc.font(font).fontSize(fs);
  return doc.heightOfString('Ag', { width: 100000, lineGap: fs * 0.35 });
}

/**
 * Returns the absolute elements (as clones) with fitted fontSize and reflowed y.
 * Draw order (array order = z-order) is preserved; only geometry/size change.
 */
function fitAndReflowAbsolute(doc, win, els, data, ctx) {
  const items = els.map((el) => ({ el: { ...el }, extra: 0 }));

  // 1) per-text: fit by shrinking, else wrap and record the extra height
  for (const it of items) {
    const el = it.el;
    if (!fittableText(el)) continue;
    const str = String(resolveText(el, data, ctx) ?? '');
    if (!str) continue;

    const fs0 = el.fontSize || 10;
    const font = fontFor(el, doc);
    const widthAt = (fs) => { doc.font(font).fontSize(fs); return doc.widthOfString(str); };
    const avail = el.width - 1; // small epsilon vs pdfkit's own wrap decision

    if (widthAt(fs0) <= avail) continue; // already fits — untouched

    let fs = fs0;
    const floor = Math.max(AUTOFIT_MIN_FONT, fs0 - AUTOFIT_MAX_SHRINK);
    while (fs - AUTOFIT_STEP >= floor && widthAt(fs) > avail) fs -= AUTOFIT_STEP;

    if (widthAt(fs) <= avail) { el.fontSize = fs; continue; } // shrinking got it onto one line

    // A line break is unavoidable → keep the ORIGINAL (readable) size, let it wrap,
    // and reflow siblings by the extra height it now occupies.
    el.fontSize = fs0;
    doc.font(font).fontSize(fs0);
    const wrappedH = doc.heightOfString(str, { width: el.width, lineGap: fs0 * 0.35 });
    it.extra = Math.max(0, wrappedH - oneLineHeight(doc, font, fs0));
  }

  // 2) reflow: push siblings below each grown element down (same column, cascading)
  const grown = items.filter((it) => it.extra > 0).sort((a, b) => (a.el.y || 0) - (b.el.y || 0));
  for (const g of grown) {
    const gY = g.el.y || 0;                 // current top (may already be shifted by a grower above)
    const gx0 = g.el.x || 0, gx1 = gx0 + (g.el.width || 0);
    for (const it of items) {
      if (it === g) continue;
      const iy = it.el.y || 0;
      if (iy <= gY + 1.5) continue;          // only elements positioned BELOW the grown one
      const ix0 = it.el.x || 0, ix1 = ix0 + (it.el.width || 0);
      if (ix0 < gx1 && gx0 < ix1) it.el.y = iy + g.extra; // overlaps horizontally → push down
    }
  }

  return items.map((it) => it.el);
}

function drawWindow(doc, win, data, ctx, codes, rowsOverride) {
  const r = typeof win.cornerRadius === 'number' ? win.cornerRadius : 0;
  const path = () => (r > 0 ? doc.roundedRect(win.x, win.y, win.width, win.height, r) : doc.rect(win.x, win.y, win.width, win.height));

  // decorations
  if (win.background) { path(); doc.fillColor(S.resolveColor(win.background, doc._theme)).fill(); }
  if (typeof win.borderWidth === 'number' && win.borderWidth > 0) { path(); doc.lineWidth(win.borderWidth).strokeColor(S.resolveColor(win.borderColor, doc._theme) || '#333333').stroke(); }

  // contents (clipped to the window)
  doc.save();
  path(); doc.clip();
  const name = win.name || win.id;
  if (win.type === 'TABLE') {
    const hidden = drawTable(doc, win, data, ctx, rowsOverride);
    if (hidden) ctx.warn(win.grow
      ? `"${name}": a row is taller than a whole page and was cut off.`
      : `"${name}": ${hidden} row${hidden === 1 ? '' : 's'} did not fit and ${hidden === 1 ? 'is' : 'are'} missing in the PDF. Turn on "grow" or make the window taller.`);
  } else if (win.type === 'SUBFORM') {
    const hidden = drawSubform(doc, win, data, ctx, codes, rowsOverride);
    if (hidden) ctx.warn(`"${name}": ${hidden} item${hidden === 1 ? '' : 's'} did not fit and ${hidden === 1 ? 'is' : 'are'} missing in the PDF. Turn on "grow" or make the window taller.`);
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
    for (const el of fitAndReflowAbsolute(doc, win, placed, data, ctx)) drawAbsoluteElement(doc, el, win, data, ctx, codes);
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
async function drawDocument(layout, data, options, svg) {
  const dim = pageDimensions(layout.page);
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
    generateCodes(doc, windows, data, warnings), loadImages(doc, windows, data, options, warnings)
  ]);
  doc._images = images;
  const physical = paginate(layout, windows, data, (win, row) => measureRow(doc, win, row, base).height);

  physical.forEach((phys, idx) => {
    doc.newPage();
    const ctx = { ...base, page: idx + 1, pages: physical.length };
    if (layout.page && layout.page.background) { doc.rect(0, 0, dim.width, dim.height).fillColor(S.resolveColor(layout.page.background, doc._theme)).fill(); }

    const pageWindows = windows.filter((w) => {
      if (w.repeatOnEveryPage) return true;
      if ((w.page || 1) !== phys.base) return false;
      if (w.lastPageOnly && !phys.slices.has(w.id)) return phys.last; // totals belong below the last row
      // a table that ended earlier has no slice; on its first page an empty one still shows its header
      return phys.slices.has(w.id) ? phys.slices.get(w.id) !== null : !phys.continuation;
    });

    // page-scope elements: BACKGROUND under everything, PAGE_BORDER and full-page WATERMARK over everything
    const pageScope = pageWindows.flatMap((win) => (win.elements || []).filter(isPageScope))
      .map((orig) => resolveElement(orig, data)).filter((r) => r.visible).map((r) => r.el);
    for (const el of pageScope) if (el.type === 'BACKGROUND') S.drawBackground(doc, el, dim);

    for (const win of pageWindows) drawWindow(doc, phys.continuation ? continued(win) : win, data, ctx, codes, phys.slices.get(win.id) || undefined);

    for (const el of pageScope) {
      if (el.type === 'PAGE_BORDER') S.drawPageBorder(doc, el, dim);
      else if (el.type === 'WATERMARK') S.drawWatermark(doc, el, { x: 0, y: 0, w: dim.width, h: dim.height }, watermarkText(el, data, ctx));
    }
    const mark = layout.page && layout.page.watermark;
    if (mark && mark.text) S.drawWatermark(doc, mark, { x: 0, y: 0, w: dim.width, h: dim.height }, tr(mark.text));
    if (options.stamp) S.drawWatermark(doc, { opacity: 0.14, angle: -35, color: '#c0392b' }, { x: 0, y: 0, w: dim.width, h: dim.height }, options.stamp);
  });
  return { doc, dim, pages: physical.length, warnings, pdfA };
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
  return { svg: doc.toSvg(dim.width, dim.height), dim, pages, warnings };
}

module.exports = { renderPdf, renderSvg };