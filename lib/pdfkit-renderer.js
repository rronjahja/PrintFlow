'use strict';

/**
 * pdfkit-renderer.js
 *
 * A Chromium-free PDF backend for the same layoutJson the designer saves.
 * It mirrors html-renderer.js semantics (windows, absolute + flow elements,
 * labeled rows, totals borders, tables with growing/pagination, QR + barcode,
 * footer) but draws with pdfkit instead of HTML + headless Chrome — so it runs
 * inside SAP BAS (non-root, no system libraries).
 *
 * Reuses the project's own binding-resolver / expr / layout-validator, so
 * binding resolution, value formatting (de-DE etc.) and page geometry are
 * identical to the HTML pipeline.
 *
 * Exports: async renderPdf(layout, data, options) -> Buffer
 */

const PDFDocument = require('pdfkit');
const crypto = require('crypto');
const path = require('path');
const QRCode = require('qrcode');
const bwipjs = require('bwip-js');
const { resolvePath, formatValue, fmtOpts } = require('./binding-resolver');
const { pageDimensions } = require('./layout-validator');
const { resolveElement, resolveWindow, evalVisibleIf } = require('./element-rules');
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

function resolveText(el, data, ctx) {
  if (el.binding) {
    const { found, value } = resolvePath(data, el.binding);
    return found ? formatValue(value, el.format, fmtOpts(el, ctx)) : '';
  }
  return ctx.tr(el.text != null ? el.text : '');
}

/* ── pagination: fixed pages + growing tables (ported from html-renderer) ── */
function paginate(layout, data) {
  const basePages = Number.isInteger(layout.pageCount) && layout.pageCount > 0 ? layout.pageCount : 1;
  const windows = layout.windows || [];
  const physical = [];
  for (let p = 1; p <= basePages; p++) {
    const growTables = windows.filter(
      (w) => (w.type === 'TABLE' || w.type === 'SUBFORM') && w.grow && !w.repeatOnEveryPage && (w.page || 1) === p && evalVisibleIf(w.visibleIf, data)
    );
    const chunked = growTables.map((w) => {
      const { found, value } = resolvePath(data, w.binding);
      const rows = found && Array.isArray(value) ? value : [];
      let chunks;
      if (w.type === 'TABLE' && (TL.hasNested(w) || TL.wrapping(w))) {
        // variable row heights (nested sub-tables) → measured, keep-together chunking
        chunks = TL.chunkRows(w, rows);
      } else {
        let capacity;
        if (w.type === 'SUBFORM') {
          const ih = subformItemHeight(w);
          capacity = Math.max(1, Math.floor(w.height / ih));
        } else {
          const rowH = typeof w.rowHeight === 'number' && w.rowHeight > 4 ? w.rowHeight : DEFAULT_ROW_HEIGHT;
          const headerH = w.repeatHeader === false ? 0 : rowH + 4;
          capacity = Math.max(1, Math.floor((w.height - headerH) / rowH));
        }
        chunks = [];
        for (let i = 0; i < Math.max(rows.length, 1); i += capacity) chunks.push(rows.slice(i, i + capacity));
      }
      return { win: w, chunks };
    });
    const overflowCount = Math.max(0, ...chunked.map((c) => c.chunks.length - 1), 0);
    for (let k = 0; k <= overflowCount; k++) {
      const slices = new Map();
      for (const { win, chunks } of chunked) slices.set(win.id, chunks[k] || null);
      physical.push({ base: p, continuation: k > 0, slices });
    }
  }
  return physical;
}

/* ── async pre-pass: QR codes and barcodes as PNG buffers ──────────────── */
async function generateCodes(layout, data) {
  const codes = new Map();
  const jobs = [];
  for (const win of layout.windows || []) {
    for (const el of win.elements || []) {
      if (el.type !== 'QR_CODE' && el.type !== 'BARCODE') continue;
      let value = el.text || '';
      if (el.binding) {
        const { found, value: v } = resolvePath(data, el.binding);
        if (found) value = String(v);
      }
      if (!value) continue;
      jobs.push(
        (async () => {
          try {
            if (el.type === 'QR_CODE') {
              const margin = typeof el.margin === 'number' ? el.margin : 1;
              const ec = (el.ecLevel || 'M').toUpperCase();
              const variant = el.qrVariant || 'qr';
              if (variant === 'qr') {
                codes.set(el, await QRCode.toBuffer(value, { type: 'png', margin, width: 256, errorCorrectionLevel: ec }));
              } else {
                const bcid = variant === 'micro' ? 'microqrcode' : variant === 'gs1' ? 'gs1qrcode' : variant === 'swiss' ? 'swissqrcode' : 'qrcode';
                codes.set(el, await bwipjs.toBuffer({ bcid, text: value, scale: 4, eclevel: ec, padding: margin, includetext: false }));
              }
            } else {
              codes.set(el, await bwipjs.toBuffer({
                bcid: el.symbology || 'code128',
                text: value,
                scale: 3,
                height: Math.max(6, Math.round((el.height || 14) * 0.5)),
                includetext: el.showText !== false,
                textxalign: 'center'
              }));
            }
          } catch (err) {
            codes.set(el, { error: String((err && err.message) || err) });
          }
        })()
      );
    }
  }
  await Promise.all(jobs);
  return codes;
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

function drawAbsoluteElement(doc, el, win, data, ctx, codes) {
  const gx = win.x + (el.x || 0);
  const gy = win.y + (el.y || 0);
  switch (el.type) {
    case 'TEXT': {
      if (el.label !== undefined) {
        const w = el.width || 120;
        doc.font('Helvetica').fontSize(el.fontSize || 10).fillColor('#555555').text(ctx.tr(el.label), gx, gy, { lineBreak: false });
        doc.font(fontFor(el, doc)).fontSize(el.fontSize || 10).fillColor(S.resolveColor(el.color, doc._theme) || '#111111').text(resolveText(el, data, ctx), gx, gy, { width: w, align: 'right', lineBreak: false });
      } else {
        drawTextAt(doc, el, resolveText(el, data, ctx), gx, gy);
      }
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
      const png = codes.get(el);
      const w = el.width || el.height || 60;
      const h = el.height || el.width || 60;
      if (png && Buffer.isBuffer(png)) {
        doc.image(png, gx, gy, { width: w, height: h });
      } else if (png && png.error) {
        // encoding failed (usually the data doesn't fit this symbology) — show why
        const sym = el.type === 'QR_CODE' ? (el.qrVariant || 'QR') : (el.symbology || 'code128');
        doc.save();
        doc.rect(gx, gy, w, h).lineWidth(0.75).dash(2, { space: 2 }).strokeColor('#b3372b').stroke().undash();
        doc.fillColor('#b3372b').fontSize(6).font('Helvetica');
        doc.text(`${sym}: invalid data`, gx + 2, gy + 2, { width: w - 4, height: h - 4, ellipsis: true });
        doc.restore();
      }
      break;
    }
    case 'PAGE_NUMBER': {
      const pattern = ctx.tr(el.text || 'Page {{page}} of {{pages}}');
      const str = pattern.replace(/\{\{\s*page\s*\}\}/g, String(ctx.page)).replace(/\{\{\s*pages\s*\}\}/g, String(ctx.pages));
      drawTextAt(doc, el, str, gx, gy);
      break;
    }
    case 'CURRENT_DATE': {
      drawTextAt(doc, el, formatValue(new Date().toISOString().slice(0, 10), el.format || "date", fmtOpts(el, ctx)), gx, gy);
      break;
    }
    case 'IMAGE': {
      const assetBuf = el.assetId && doc._assets[el.assetId];
      if (assetBuf) {
        try {
          if (el.fit === 'contain' && el.width && el.height) doc.image(assetBuf, gx, gy, { fit: [el.width, el.height], align: 'center', valign: 'center' });
          else if (el.fit === 'cover' && el.width && el.height) {
            doc.save(); doc.rect(gx, gy, el.width, el.height).clip();
            doc.image(assetBuf, gx, gy, { cover: [el.width, el.height] });
            doc.restore();
          } else doc.image(assetBuf, gx, gy, { width: el.width, height: el.height });
        } catch { /* unsupported image format */ }
        break;
      }
      let src = el.url || el.src || '';
      if (!src && el.binding) { const { found, value } = resolvePath(data, el.binding); if (found) src = String(value); }
      if (src && src.startsWith('data:image')) {
        try {
          const buf = Buffer.from(src.split(',')[1], 'base64');
          if (el.fit === 'contain' && el.width && el.height) doc.image(buf, gx, gy, { fit: [el.width, el.height], align: 'center', valign: 'center' });
          else if (el.fit === 'cover' && el.width && el.height) {
            doc.save(); doc.rect(gx, gy, el.width, el.height).clip();
            doc.image(buf, gx, gy, { cover: [el.width, el.height] });
            doc.restore();
          } else doc.image(buf, gx, gy, { width: el.width, height: el.height });
        } catch { /* ignore */ }
      }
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
      S.drawWatermark(doc, el, { x: gx, y: gy, w: el.width || 200, h: el.height || 60 }, resolveText(el, data, ctx) || el.text || 'DRAFT');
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

function drawFlowElements(doc, win, data, ctx) {
  const pad = typeof win.padding === 'number' ? win.padding : 0;
  const innerX = win.x + pad;
  const innerW = win.width - 2 * pad;
  // Flow/absolute classification is design-time (original x/y); rules restyle but
  // do not reclassify. Resolve each candidate's rules, then keep only the visible.
  const flow = (win.elements || [])
    .filter((orig) => typeof orig.x !== 'number' && typeof orig.y !== 'number'
      && orig.type !== 'BACKGROUND' && orig.type !== 'PAGE_BORDER' && !(orig.type === 'WATERMARK' && orig.fullPage))
    .map((orig) => resolveElement(orig, data))
    .filter((r) => r.visible)
    .map((r) => r.el);
  const isTotals = win.type === 'TOTALS';
  let cy = win.y + pad;
  flow.forEach((el, i) => {
    const fs = el.fontSize || 10;
    const lineH = fs * 1.35;
    if (el.label !== undefined) {
      doc.font('Helvetica').fontSize(fs).fillColor('#555555').text(ctx.tr(el.label), innerX, cy, { lineBreak: false });
      doc.font(fontFor(el, doc)).fontSize(fs).fillColor(el.color || '#111111').text(resolveText(el, data, ctx), innerX, cy, { width: innerW, align: 'right', lineBreak: false });
      cy += lineH + 2;
      if (isTotals) {
        const last = i === flow.length - 1;
        doc.moveTo(innerX, cy - 1).lineTo(innerX + innerW, cy - 1).lineWidth(last ? 1 : 0.5).strokeColor(last ? '#333333' : '#dddddd').stroke();
        cy += 2;
      }
    } else {
      doc.font(fontFor(el, doc)).fontSize(fs).fillColor(el.color || '#111111').text(resolveText(el, data, ctx), innerX, cy, { width: innerW, align: el.alignment || 'left', lineBreak: false });
      cy += lineH + 2;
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
  let items;
  if (rowsOverride !== undefined) items = rowsOverride || [];
  else { const { found, value } = resolvePath(data, win.binding); items = found && Array.isArray(value) ? value : []; }

  const ih = subformItemHeight(win);
  let originY = win.y;
  for (const item of items) {
    // synthetic window whose origin is this instance's top-left; children keep their own x/y
    const instanceWin = { ...win, x: win.x, y: originY };
    for (const orig of template) {
      // rules + bindings resolve against the ITEM (relative binding), like table columns
      const { el, visible } = resolveElement(orig, item);
      if (!visible) continue;
      if (typeof el.x !== 'number' && typeof el.y !== 'number') continue; // subform children are absolute within the item box
      drawAbsoluteElement(doc, el, instanceWin, item, ctx, codes);
    }
    if (win.itemSeparator) {
      const sy = originY + ih - 1;
      doc.moveTo(win.x, sy).lineTo(win.x + win.width, sy).lineWidth(0.5).strokeColor(S.resolveColor(win.itemSeparator === true ? '#dddddd' : win.itemSeparator, doc._theme) || '#dddddd').stroke();
    }
    originY += ih;
  }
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
      doc.text(ctx.tr(c.label || c.binding || ''), cx + padX, y + 3, { width: subW[i] - 2 * padX, align: c.align || 'left', lineBreak: false });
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
      doc.font('Helvetica').fontSize(fs).fillColor('#333333').text(String(text), cx + padX, y + 3, { width: subW[i] - 2 * padX, align, lineBreak: false });
      cx += subW[i];
    });
    y += srh;
    doc.moveTo(cellX, y).lineTo(cellX + cellW, y).lineWidth(0.3).strokeColor('#e5e5e5').stroke();
  }
}

function drawTable(doc, win, data, ctx, rowsOverride) {
  const cols = win.columns || [];
  let rows;
  if (rowsOverride !== undefined) rows = rowsOverride || [];
  else { const { found, value } = resolvePath(data, win.binding); rows = found && Array.isArray(value) ? value : []; }

  const totalW = cols.reduce((a, c) => a + (typeof c.width === 'number' ? c.width : 60), 0) || win.width;
  const scale = win.width / totalW;
  const colW = cols.map((c) => (typeof c.width === 'number' ? c.width : 60) * scale);
  const fs = 9, padX = 4;
  const x0 = win.x;
  let y = win.y;

  if (win.repeatHeader !== false) {
    let cx = x0;
    doc.font('Helvetica-Bold').fontSize(fs).fillColor('#111111');
    cols.forEach((c, i) => {
      doc.text(ctx.tr(c.label || c.binding || ''), cx + padX, y + 4, { width: colW[i] - 2 * padX, align: c.align || 'left', lineBreak: false });
      cx += colW[i];
    });
    y += TL.baseRowHeight(win);
    doc.moveTo(x0, y).lineTo(x0 + win.width, y).lineWidth(1).strokeColor('#333333').stroke();
  }
  const wrapOn = TL.wrapping(win);
  for (const row of rows) {
    // nested sub-table height for this row (unchanged geometry)
    let nestedH = 0;
    for (const c of TL.nestedColumns(win)) {
      const r = resolvePath(row, c.binding);
      const subRows = r.found && Array.isArray(r.value) ? r.value : [];
      const nh = TL.nestedCellHeight(c.subtable, subRows) + 4;
      if (nh > nestedH) nestedH = nh;
    }
    // extra height beyond one line for the tallest wrapped cell (measured with pdfkit,
    // so rows grow to fit exactly while single-line rows keep their base height)
    let extra = 0;
    if (wrapOn) {
      doc.font('Helvetica').fontSize(fs);
      const oneLineH = doc.heightOfString('Ag', { width: 100000, lineGap: fs * 0.35 });
      cols.forEach((c, i) => {
        if (c.subtable && Array.isArray(c.subtable.columns)) return;
        const cell = resolvePath(row, c.binding);
        const text = cell.found ? formatValue(cell.value, c.format, fmtOpts(c, ctx)) : '';
        doc.font('Helvetica').fontSize(fs);
        const h = doc.heightOfString(String(text), { width: colW[i] - 2 * padX, lineGap: fs * 0.35 });
        if (h - oneLineH > extra) extra = h - oneLineH;
      });
    }
    const rh = Math.max(TL.baseRowHeight(win), nestedH) + Math.max(0, extra);
    let cx = x0;
    cols.forEach((c, i) => {
      if (c.subtable && Array.isArray(c.subtable.columns)) {
        const r = resolvePath(row, c.binding);
        const subRows = r.found && Array.isArray(r.value) ? r.value : [];
        drawNestedTable(doc, c.subtable, subRows, cx, colW[i], y + 2, ctx);
      } else {
        const cell = resolvePath(row, c.binding);
        const text = cell.found ? formatValue(cell.value, c.format, fmtOpts(c, ctx)) : '';
        const numeric = c.format === 'currency' || c.format === 'number' || c.format === 'percentage';
        const align = c.align || (numeric ? 'right' : 'left');
        // wrap (grow the row) when wrapping is on; otherwise keep the old single-line truncation
        const opts = wrapOn
          ? { width: colW[i] - 2 * padX, align, lineBreak: true, height: rh - 6, ellipsis: true }
          : { width: colW[i] - 2 * padX, align, lineBreak: false };
        doc.font('Helvetica').fontSize(fs).fillColor('#111111').text(String(text), cx + padX, y + 4, opts);
      }
      cx += colW[i];
    });
    y += rh;
    doc.moveTo(x0, y).lineTo(x0 + win.width, y).lineWidth(0.5).strokeColor('#cccccc').stroke();
  }
}

function drawFooter(doc, win, data, ctx) {
  const pad = typeof win.padding === 'number' ? win.padding : 0;
  const x0 = win.x + pad;
  const innerW = win.width - 2 * pad;
  if (!win.background) {
    doc.moveTo(win.x, win.y).lineTo(win.x + win.width, win.y).lineWidth(0.5).strokeColor('#999999').stroke();
  }
  const ty = win.y + pad + 4;
  const els = (win.elements || [])
    .map((orig) => resolveElement(orig, data))
    .filter((r) => r.visible)
    .map((r) => r.el);
  const pageEl = els.find((e) => e.type === 'PAGE_NUMBER');
  const textEls = els.filter((e) => e.type !== 'PAGE_NUMBER');
  if (textEls.length) {
    const leftStr = textEls.map((e) => resolveText(e, data, ctx)).join('   ');
    const c = textEls[0].color || '#444444';
    doc.font('Helvetica').fontSize(textEls[0].fontSize || 8).fillColor(c).text(leftStr, x0, ty, { width: innerW * 0.72, lineBreak: false });
  }
  if (pageEl) {
    const pattern = ctx.tr(pageEl.text || 'Page {{page}} of {{pages}}');
    const str = pattern.replace(/\{\{\s*page\s*\}\}/g, String(ctx.page)).replace(/\{\{\s*pages\s*\}\}/g, String(ctx.pages));
    doc.font('Helvetica').fontSize(pageEl.fontSize || 8).fillColor(pageEl.color || '#444444').text(str, x0, ty, { width: innerW, align: 'right', lineBreak: false });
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
const AUTOFIT_MIN_FONT = 6;   // pt: absolute floor, never smaller than this
const AUTOFIT_STEP = 0.5; // pt: shrink granularity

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
    const str = el.type === 'CURRENT_DATE'
      ? String(formatValue(new Date().toISOString().slice(0, 10), el.format || 'date', fmtOpts(el, ctx)))
      : String(resolveText(el, data, ctx) ?? '');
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
  if (win.type === 'TABLE') drawTable(doc, win, data, ctx, rowsOverride);
  else if (win.type === 'SUBFORM') drawSubform(doc, win, data, ctx, codes, rowsOverride);
  else if (win.type === 'FOOTER') drawFooter(doc, win, data, ctx);
  else {
    drawFlowElements(doc, win, data, ctx);
    // Absolute elements: auto-fit long text (shrink up to AUTOFIT_MAX_SHRINK pt),
    // then reflow siblings below a wrapped element downward so nothing overlaps.
    const absEls = (win.elements || [])
      .filter((orig) => typeof orig.x === 'number' || typeof orig.y === 'number')
      .map((orig) => resolveElement(orig, data))
      .filter((r) => r.visible)
      .map((r) => r.el);
    const laidOut = fitAndReflowAbsolute(doc, win, absEls, data, ctx);
    for (const el of laidOut) drawAbsoluteElement(doc, el, win, data, ctx, codes);
  }
  doc.restore();
}

/* ── PDF/A-3 support ───────────────────────────────────────────────────── */

/**
 * PDF/A forbids non-embedded fonts, so the 14 standard fonts are replaced by
 * DejaVu TTFs (installed via the `dejavu-fonts-ttf` package) registered under
 * the same names — every existing layout keeps working unchanged.
 */
function pdfaFontPaths() {
  const dir = path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf');
  const f = (n) => path.join(dir, n);
  return {
    'Helvetica': f('DejaVuSans.ttf'),
    'Helvetica-Bold': f('DejaVuSans-Bold.ttf'),
    'Helvetica-Oblique': f('DejaVuSans-Oblique.ttf'),
    'Helvetica-BoldOblique': f('DejaVuSans-BoldOblique.ttf'),
    'Times-Roman': f('DejaVuSerif.ttf'),
    'Times-Bold': f('DejaVuSerif-Bold.ttf'),
    'Times-Italic': f('DejaVuSerif-Italic.ttf'),
    'Times-BoldItalic': f('DejaVuSerif-BoldItalic.ttf'),
    'Courier': f('DejaVuSansMono.ttf'),
    'Courier-Bold': f('DejaVuSansMono-Bold.ttf'),
    'Courier-Oblique': f('DejaVuSansMono-Oblique.ttf'),
    'Courier-BoldOblique': f('DejaVuSansMono-BoldOblique.ttf')
  };
}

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

/* ── document assembly ─────────────────────────────────────────────────── */
async function renderPdf(layout, data, options = {}) {
  const dim = pageDimensions(layout.page);
  const localeFull = options.locale || 'de-DE';
  const localeShort = String(localeFull).slice(0, 2).toLowerCase();
  const i18n = (layout.i18n && (layout.i18n[localeFull] || layout.i18n[localeShort])) || null;
  const tr = (s) => (i18n && typeof s === 'string' && i18n[s] !== undefined ? i18n[s] : s);

  const codes = await generateCodes(layout, data);
  const physical = paginate(layout, data);
  const windows = layout.windows || [];

  const meta = { ...(layout.metadata || {}), ...(options.metadata || {}) };
  const info = {};
  if (meta.title) info.Title = String(meta.title);
  if (meta.author) info.Author = String(meta.author);
  if (meta.subject) info.Subject = String(meta.subject);
  if (meta.keywords) info.Keywords = String(meta.keywords);
  const pdfA = !!(layout.output && layout.output.pdfA) || !!options.pdfa;
  if (pdfA) {
    info.Creator = 'PrintFlow';
    info.Producer = 'PrintFlow';
  }
  const pdfaFonts = pdfA ? pdfaFontPaths() : null;
  const doc = new PDFDocument({
    size: [dim.width, dim.height], margin: 0, info,
    displayTitle: !!info.Title,
    // PDF/A: never touch the standard-14 fonts — boot with an embedded TTF
    ...(pdfA ? { subset: 'PDF/A-3b', pdfVersion: '1.7', font: pdfaFonts['Helvetica'] } : {})
  });
  if (pdfaFonts) {
    for (const [name, ttf] of Object.entries(pdfaFonts)) doc.registerFont(name, ttf);
    doc.font('Helvetica');
  }
  if (pdfA && Array.isArray(options.xmp)) {
    for (const block of options.xmp) doc.appendXML(block);
  }
  if (pdfA && Array.isArray(options.attachments)) {
    for (const att of options.attachments) embedAssociatedFile(doc, att);
  }
  doc._theme = layout.theme || null;
  doc._fonts = new Set();
  doc._assets = options.assetImages || {};
  for (const [name, buf] of Object.entries(options.customFonts || {})) {
    try { doc.registerFont(name, buf); doc._fonts.add(name); } catch { /* invalid font file — fall back to Helvetica */ }
  }
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  physical.forEach((phys, idx) => {
    if (idx > 0) doc.addPage({ size: [dim.width, dim.height], margin: 0 });
    const ctx = {
      locale: localeFull,
      currency: options.currency || (() => { const p = primaryOf(data); return p.invoice && p.invoice.currency; })() || 'EUR',
      resolveAssetUrl: options.resolveAssetUrl,
      page: idx + 1,
      pages: physical.length,
      tr,
      codes
    };
    if (layout.page && layout.page.background) { doc.rect(0, 0, dim.width, dim.height).fillColor(S.resolveColor(layout.page.background, doc._theme)).fill(); }

    const pageWindows = windows.filter((w) => {
      if (!resolveWindow(w, data).visible) return false;
      if (w.repeatOnEveryPage) return true;
      if ((w.page || 1) !== phys.base) return false;
      if (phys.continuation) return phys.slices.has(w.id) && phys.slices.get(w.id) !== null;
      return true;
    });

    // Page-scope elements: BACKGROUND under everything, PAGE_BORDER / full-page WATERMARK over everything
    const pageScope = [];
    for (const win of pageWindows) {
      for (const orig of win.elements || []) {
        if (!(orig.type === 'BACKGROUND' || orig.type === 'PAGE_BORDER' || (orig.type === 'WATERMARK' && orig.fullPage))) continue;
        const { el, visible } = resolveElement(orig, data);
        if (visible) pageScope.push(el);
      }
    }
    for (const el of pageScope) if (el.type === 'BACKGROUND') S.drawBackground(doc, el, dim);

    for (const win of pageWindows) {
      const slice = phys.slices.get(win.id);
      const isGrow = (win.type === 'TABLE' || win.type === 'SUBFORM') && win.grow;
      if (isGrow && slice === null) continue;
      // effective window (rule-driven position/background/border); geometry for
      // grow pagination already resolved against the original window in paginate().
      const effWin = resolveWindow(win, data).win;
      drawWindow(doc, effWin, data, ctx, codes, isGrow ? slice || [] : undefined);
    }

    for (const el of pageScope) {
      if (el.type === 'PAGE_BORDER') S.drawPageBorder(doc, el, dim);
      else if (el.type === 'WATERMARK') S.drawWatermark(doc, el, { x: 0, y: 0, w: dim.width, h: dim.height }, el.text || 'DRAFT');
    }
    const documentWatermark =
      layout.page &&
      layout.page.watermark;

    if (
      documentWatermark &&
      documentWatermark.text
    ) {
      S.drawWatermark(
        doc,
        documentWatermark,
        {
          x: 0,
          y: 0,
          w: dim.width,
          h: dim.height
        },
        documentWatermark.text
      );
    }
  });

  if (pdfA) {
    // pdfkit writes a hardcoded 5-byte CIDSet into every subset font when a
    // PDF/A subset is active — veraPDF rejects it (ISO 19005-3, 6.2.11.4.2:
    // the CIDSet must list every glyph of the subset). CIDSet is OPTIONAL in
    // PDF/A-2/3, so: finalize the fonts with `subset` cleared (no CIDSet is
    // emitted), then restore it so endSubset() still writes the PDF/A XMP
    // identification and the sRGB OutputIntent. font.finalize() is guarded
    // by `embedded`, so doc.end() won't re-embed.
    const subset = doc.subset;
    doc.subset = null;
    for (const name in doc._fontFamilies) doc._fontFamilies[name].finalize();
    doc.subset = subset;
  }
  doc.end();
  return done;
}

module.exports = { renderPdf, fitAndReflowAbsolute };