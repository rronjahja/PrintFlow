'use strict';

/**
 * HTML renderer (Step 8, extended).
 *
 * Pipeline: layoutJson + inputData → resolve bindings (incl. computed "=expr")
 * → apply visibility conditions → paginate (fixed pages + growing tables)
 * → generate HTML per page → apply CSS.
 *
 * Coordinates are PDF points (pt) on e.g. a 595×842pt A4 page.
 * Features: multi-page with correct page numbers, growing tables that flow
 * onto continuation pages, real QR codes (SVG) and barcodes (PNG), i18n label
 * translation, window decorations, asset images, conditional visibility.
 */

const { resolvePath, formatValue, fmtOpts } = require('./binding-resolver');
const { pageDimensions } = require('./layout-validator');
const { resolveElement, resolveWindow, evalVisibleIf } = require('./element-rules');
const TL = require('./table-layout');

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function textStyle(el) {
  const parts = [];
  if (el.fontSize) parts.push(`font-size:${el.fontSize}pt`);
  if (el.bold) parts.push('font-weight:bold');
  if (el.italic) parts.push('font-style:italic');
  if (el.alignment) parts.push(`text-align:${esc(el.alignment)}`);
  if (el.color) parts.push(`color:${esc(el.color)}`);
  if (el.fontFamily) parts.push(`font-family:${esc(el.fontFamily)}, sans-serif`);
  return parts.join(';');
}

function boxStyle(el) {
  if (typeof el.x !== 'number' && typeof el.y !== 'number') return '';
  const parts = ['position:absolute'];
  if (typeof el.x === 'number') parts.push(`left:${el.x}pt`);
  if (typeof el.y === 'number') parts.push(`top:${el.y}pt`);
  if (typeof el.width === 'number') parts.push(`width:${el.width}pt`);
  if (typeof el.height === 'number') parts.push(`height:${el.height}pt`);
  return parts.join(';');
}

function resolveText(el, data, ctx) {
  if (el.binding) {
    const { found, value } = resolvePath(data, el.binding);
    return found ? formatValue(value, el.format, fmtOpts(el, ctx)) : '';
  }
  return ctx.tr(el.text ?? '');
}

/* ── element renderers ─────────────────────────────────────────────── */

function renderTextElement(el, data, ctx) {
  const value = esc(resolveText(el, data, ctx));
  const style = [boxStyle(el), textStyle(el)].filter(Boolean).join(';');
  if (el.label) {
    return (
      `<div class="el el-text labeled" data-element="${esc(el.id)}" style="${style}">` +
      `<span class="lbl">${esc(ctx.tr(el.label))}</span><span class="val">${value}</span></div>`
    );
  }
  return `<div class="el el-text" data-element="${esc(el.id)}" style="${style}">${value}</div>`;
}

function renderImageElement(el, data, ctx) {
  let src = el.url || el.src || '';
  if (!src && el.binding) {
    const { found, value } = resolvePath(data, el.binding);
    if (found) src = String(value);
  }
  if (!src && el.assetId && ctx.resolveAssetUrl) src = ctx.resolveAssetUrl(el.assetId) || '';
  if (!src) return '';
  const style = boxStyle(el);
  const fit = el.fit === 'cover' || el.fit === 'contain'
    ? `width:100%;height:100%;object-fit:${el.fit}`
    : [
      typeof el.width === 'number' ? `width:${el.width}pt` : '',
      typeof el.height === 'number' ? `height:${el.height}pt` : ''
    ].filter(Boolean).join(';');
  return `<div class="el el-image" data-element="${esc(el.id)}" style="${style}"><img src="${esc(src)}" style="${fit}" alt=""/></div>`;
}

function renderLineElement(el) {
  const style = [
    boxStyle(el) || 'position:relative',
    `border-top:${typeof el.height === 'number' && el.height > 0 ? el.height : 1}pt ${esc(el.borderStyle || 'solid')} ${esc(el.color || '#333')}`
  ].join(';');
  return `<div class="el el-line" data-element="${esc(el.id)}" style="${style}"></div>`;
}

function renderRectangleElement(el) {
  const style = [
    boxStyle(el) || 'position:relative',
    `border:${typeof el.borderWidth === 'number' ? el.borderWidth : 1}pt ${esc(el.borderStyle || 'solid')} ${esc(el.borderColor || '#333')}`,
    el.fill ? `background:${esc(el.fill)}` : '',
    typeof el.cornerRadius === 'number' ? `border-radius:${el.cornerRadius}pt` : ''
  ].filter(Boolean).join(';');
  return `<div class="el el-rect" data-element="${esc(el.id)}" style="${style}"></div>`;
}

function renderCurrentDateElement(el, ctx) {
  const value = esc(formatValue(new Date().toISOString().slice(0, 10), el.format || "date", fmtOpts(el, ctx)));
  const style = [boxStyle(el), textStyle(el)].filter(Boolean).join(';');
  if (el.label) {
    return `<div class="el el-text labeled" data-element="${esc(el.id)}" style="${style}"><span class="lbl">${esc(ctx.tr(el.label))}</span><span class="val">${value}</span></div>`;
  }
  return `<div class="el el-text" data-element="${esc(el.id)}" style="${style}">${value}</div>`;
}

function renderPageNumberElement(el, ctx) {
  const pattern = ctx.tr(el.text || 'Page {{page}} of {{pages}}');
  const value = esc(pattern)
    .replace(/\{\{\s*page\s*\}\}/g, String(ctx.page || 1))
    .replace(/\{\{\s*pages\s*\}\}/g, String(ctx.pages || 1));
  const style = [boxStyle(el), textStyle(el)].filter(Boolean).join(';');
  return `<div class="el el-pagenumber" data-element="${esc(el.id)}" style="${style}">${value}</div>`;
}
function renderSignatureElement(
  el,
  ctx
) {
  const style = [
    boxStyle(el),
    textStyle(el)
  ]
    .filter(Boolean)
    .join(';');

  const color = esc(
    el.color || '#111827'
  );

  const labelColor = esc(
    el.labelColor || '#6B7280'
  );

  const thickness =
    typeof el.thickness === 'number'
      ? el.thickness
      : 1;

  const signatureLabel = esc(
    ctx.tr(
      el.label || 'Signature'
    )
  );

  const dateLabel = esc(
    ctx.tr(
      el.dateLabel || 'Date'
    )
  );

  return `
    <div
      class="el el-signature"
      data-element="${esc(el.id)}"
      style="${style};
        --sig-color:${color};
        --sig-label:${labelColor};
        --sig-thickness:${thickness}pt"
    >
      <span class="sig-line">
        <i></i>
        <em>${signatureLabel}</em>
      </span>

      ${el.showDate
      ? `
            <span class="sig-line sig-date">
              <i></i>
              <em>${dateLabel}</em>
            </span>
          `
      : ''
    }
    </div>
  `;
}
function renderCodeElement(el, ctx) {
  // pre-generated in the async pre-pass; key by element identity
  const markup = ctx.codes.get(el);
  if (!markup) return '';
  const style = boxStyle(el) || 'position:relative';
  return `<div class="el el-code" data-element="${esc(el.id)}" style="${style}">${markup}</div>`;
}

function renderElement(orig, data, ctx) {
  const resolved = resolveElement(orig, data);
  if (!resolved.visible) return '';
  const el = resolved.el;
  switch (el.type) {
    case 'TEXT': return renderTextElement(el, data, ctx);
    case 'IMAGE': return renderImageElement(el, data, ctx);
    case 'LINE': return renderLineElement(el);
    case 'RECTANGLE': return renderRectangleElement(el);
    case 'CURRENT_DATE': return renderCurrentDateElement(el, ctx);
    case 'PAGE_NUMBER': return renderPageNumberElement(el, ctx);
    case 'QR_CODE':
    case 'BARCODE': return renderCodeElement(el, ctx);
    case 'SIGNATURE':
      return renderSignatureElement(
        el,
        ctx
      );
    default: return '';
  }
}

/* ── table rendering (supports row chunks for growing tables) ──────── */
function renderDocumentWatermark(
  watermark,
  dim
) {
  if (
    !watermark ||
    !watermark.text
  ) {
    return '';
  }

  const text = esc(
    watermark.text
  );

  const opacity = Math.max(
    0.03,
    Math.min(
      0.5,
      Number(
        watermark.opacity ?? 0.14
      )
    )
  );

  const angle = Math.max(
    -75,
    Math.min(
      75,
      Number(
        watermark.angle ?? -30
      )
    )
  );

  const fontSize = Math.max(
    12,
    Math.min(
      120,
      Number(
        watermark.fontSize ?? 34
      )
    )
  );

  const color = esc(
    watermark.color || '#64748b'
  );

  const repeat =
    watermark.repeat !== false;

  const marks = [];

  if (repeat) {
    const gapX = Math.max(
      100,
      Number(
        watermark.spacingX ?? 210
      )
    );

    const gapY = Math.max(
      80,
      Number(
        watermark.spacingY ?? 150
      )
    );

    let row = 0;

    for (
      let y = -gapY / 2;
      y <= dim.height + gapY / 2;
      y += gapY
    ) {
      const offset =
        row % 2
          ? gapX / 2
          : 0;

      for (
        let x = -gapX / 2;
        x <=
        dim.width + gapX / 2;
        x += gapX
      ) {
        marks.push(`
          <span
            style="
              left:${x + offset}pt;
              top:${y}pt;
              font-size:${fontSize}pt;
              transform:
                translate(-50%, -50%)
                rotate(${angle}deg)
            "
          >
            ${text}
          </span>
        `);
      }

      row += 1;
    }
  } else {
    marks.push(`
      <span
        style="
          left:50%;
          top:50%;
          font-size:${Math.max(
      fontSize,
      54
    )}pt;
          transform:
            translate(-50%, -50%)
            rotate(${angle}deg)
        "
      >
        ${text}
      </span>
    `);
  }

  return `
    <div
      class="document-watermark"
      style="
        opacity:${opacity};
        color:${color}
      "
    >
      ${marks.join('')}
    </div>
  `;
}
/** Renders a nested sub-table inside a parent cell. */
function renderNestedTable(subDef, subRows, ctx) {
  const subCols = subDef.columns || [];
  const colgroup = `<colgroup>${subCols.map((c) => `<col style="width:${typeof c.width === 'number' ? `${c.width}pt` : 'auto'}"/>`).join('')}</colgroup>`;
  const thead = subDef.repeatHeader === false ? '' :
    `<thead><tr>${subCols.map((c) => `<th${c.align ? ` style="text-align:${esc(c.align)}"` : ''}>${esc(ctx.tr(c.label || c.binding))}</th>`).join('')}</tr></thead>`;
  const tbody = `<tbody>${(subRows || [])
    .map((sub) => `<tr>${subCols
      .map((c) => {
        const cell = resolvePath(sub, c.binding);
        const text = cell.found ? formatValue(cell.value, c.format, fmtOpts(c, ctx)) : '';
        const numeric = c.format === 'currency' || c.format === 'number' || c.format === 'percentage';
        const align = c.align ? ` style="text-align:${esc(c.align)}"` : '';
        return `<td class="${numeric && !c.align ? 'num' : ''}"${align}>${esc(text)}</td>`;
      })
      .join('')}</tr>`)
    .join('')}</tbody>`;
  return `<table class="subitems">${colgroup}${thead}${tbody}</table>`;
}

function renderTableWindow(win, data, ctx, rowsOverride) {
  let rows;
  if (rowsOverride) {
    rows = rowsOverride;
  } else {
    const { found, value } = resolvePath(data, win.binding);
    rows = found && Array.isArray(value) ? value : [];
  }
  const columns = win.columns || [];

  const colgroup = `<colgroup>${columns.map((c) => `<col style="width:${typeof c.width === 'number' ? `${c.width}pt` : 'auto'}"/>`).join('')}</colgroup>`;
  const thead = `<thead><tr>${columns.map((c) => `<th${c.align ? ` style="text-align:${esc(c.align)}"` : ''}>${esc(ctx.tr(c.label || c.binding))}</th>`).join('')}</tr></thead>`;
  const tbody = `<tbody>${rows
    .map((row) => `<tr>${columns
      .map((c) => {
        if (c.subtable && Array.isArray(c.subtable.columns)) {
          const r = resolvePath(row, c.binding);
          const subRows = r.found && Array.isArray(r.value) ? r.value : [];
          return `<td class="nested">${renderNestedTable(c.subtable, subRows, ctx)}</td>`;
        }
        const cell = resolvePath(row, c.binding);
        const text = cell.found ? formatValue(cell.value, c.format, fmtOpts(c, ctx)) : '';
        const numeric = c.format === 'currency' || c.format === 'number' || c.format === 'percentage';
        const align = c.align ? ` style="text-align:${esc(c.align)}"` : '';
        return `<td class="${numeric && !c.align ? 'num' : ''}"${align}>${esc(text)}</td>`;
      })
      .join('')}</tr>`)
    .join('')}</tbody>`;

  return `<table class="items">${colgroup}${thead}${tbody}</table>`;
}

function subformItemHeight(win) {
  if (typeof win.itemHeight === 'number' && win.itemHeight > 4) return win.itemHeight;
  let max = 0;
  for (const el of win.template || win.elements || []) {
    const bottom = (el.y || 0) + (el.height || (el.fontSize ? el.fontSize * 1.4 : 16));
    if (bottom > max) max = bottom;
  }
  return Math.max(16, Math.round(max) + (typeof win.itemGap === 'number' ? win.itemGap : 4));
}

/** Stamps the child template once per array item; child bindings resolve against the item. */
function renderSubformWindow(win, data, ctx, rowsOverride) {
  const template = win.template || win.elements || [];
  let items;
  if (rowsOverride) items = rowsOverride;
  else { const { found, value } = resolvePath(data, win.binding); items = found && Array.isArray(value) ? value : []; }
  const ih = subformItemHeight(win);
  const sep = win.itemSeparator ? `border-bottom:0.5pt solid ${esc(win.itemSeparator === true ? '#ddd' : win.itemSeparator)}` : '';

  return items.map((item, i) => {
    const children = template.map((el) => renderElement(el, item, ctx)).join('\n');
    return `<div class="subform-item" data-item="${i}" style="position:absolute;left:0;top:${i * ih}pt;width:100%;height:${ih}pt;${sep}">\n${children}\n</div>`;
  }).join('\n');
}

function renderWindow(win, data, ctx, rowsOverride) {
  const decorations = [
    win.background ? `background:${esc(win.background)}` : '',
    typeof win.borderWidth === 'number' && win.borderWidth > 0
      ? `border:${win.borderWidth}pt solid ${esc(win.borderColor || '#333')}`
      : '',
    typeof win.padding === 'number' ? `padding:${win.padding}pt` : '',
    typeof win.cornerRadius === 'number' ? `border-radius:${win.cornerRadius}pt` : ''
  ].filter(Boolean).join(';');
  const style = `position:absolute;left:${win.x}pt;top:${win.y}pt;width:${win.width}pt;height:${win.height}pt;${decorations ? decorations + ';' : ''}`;
  const typeClass = `window-${String(win.type || 'free_section').toLowerCase()}`;
  let inner;
  if (win.type === 'TABLE') {
    inner = renderTableWindow(win, data, ctx, rowsOverride);
  } else if (win.type === 'SUBFORM') {
    inner = renderSubformWindow(win, data, ctx, rowsOverride);
  } else {
    inner = (win.elements || []).map((el) => renderElement(el, data, ctx)).join('\n');
  }
  return `<div class="window ${typeClass}" data-window="${esc(win.id)}" style="${style}">\n${inner}\n</div>`;
}

/* ── pagination: fixed pages + growing tables ──────────────────────── */

const DEFAULT_ROW_HEIGHT = 16; // pt, includes cell padding

/**
 * Builds the final list of physical pages. Each physical page knows its base
 * layout page and, for growing tables, which slice of rows to render.
 * @returns {Array<{base:number, slices: Map<windowId, rows[]>}>}
 */
function paginate(layout, data) {
  const basePages = Number.isInteger(layout.pageCount) && layout.pageCount > 0 ? layout.pageCount : 1;
  const windows = layout.windows || [];
  const physical = [];

  for (let p = 1; p <= basePages; p++) {
    const growTables = windows.filter(
      (w) => (w.type === 'TABLE' || w.type === 'SUBFORM') && w.grow && !w.repeatOnEveryPage && (w.page || 1) === p && evalVisibleIf(w.visibleIf, data)
    );

    // Split each growing window's rows/items into page-sized chunks
    const chunked = growTables.map((w) => {
      const { found, value } = resolvePath(data, w.binding);
      const rows = found && Array.isArray(value) ? value : [];
      let chunks;
      if (w.type === 'TABLE' && (TL.hasNested(w) || TL.wrapping(w))) {
        chunks = TL.chunkRows(w, rows); // variable-height, keep-together (parity with pdfkit)
      } else {
        let capacity;
        if (w.type === 'SUBFORM') {
          capacity = Math.max(1, Math.floor(w.height / subformItemHeight(w)));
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
      for (const { win, chunks } of chunked) {
        if (chunks[k]) slices.set(win.id, chunks[k]);
        else slices.set(win.id, null); // table exhausted: hide on this continuation page
      }
      physical.push({ base: p, continuation: k > 0, slices });
    }
  }
  return physical;
}

/* ── async pre-pass: QR codes and barcodes ─────────────────────────── */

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
              const size = el.width || el.height || 60;
              const margin = typeof el.margin === 'number' ? el.margin : 0;
              const ec = (el.ecLevel || 'M').toUpperCase();
              const variant = el.qrVariant || 'qr';
              if (variant === 'qr') {
                const QRCode = require('qrcode');
                const svg = await QRCode.toString(value, { type: 'svg', margin, width: 256, errorCorrectionLevel: ec });
                codes.set(el, `<div style="width:${size}pt;height:${size}pt">${svg.replace('<svg ', '<svg style="width:100%;height:100%" ')}</div>`);
              } else {
                const bwipjs = require('bwip-js');
                const bcid = variant === 'micro' ? 'microqrcode' : variant === 'gs1' ? 'gs1qrcode' : variant === 'swiss' ? 'swissqrcode' : 'qrcode';
                const png = await bwipjs.toBuffer({ bcid, text: value, scale: 4, eclevel: ec, padding: margin, includetext: false });
                codes.set(el, `<img src="data:image/png;base64,${png.toString('base64')}" style="width:${size}pt;height:${size}pt" alt=""/>`);
              }
            } else {
              const bwipjs = require('bwip-js');
              const png = await bwipjs.toBuffer({
                bcid: el.symbology || 'code128',
                text: value,
                scale: 2,
                height: Math.max(6, Math.round((el.height || 14) * 0.6)),
                includetext: el.showText !== false,
                textxalign: 'center'
              });
              const w = el.width ? `width:${el.width}pt;` : '';
              const h = el.height ? `height:${el.height}pt;` : '';
              codes.set(el, `<img src="data:image/png;base64,${png.toString('base64')}" style="${w}${h}" alt=""/>`);
            }
          } catch (err) {
            const sym = el.type === 'QR_CODE' ? (el.qrVariant || 'QR') : (el.symbology || 'code128');
            const reason = esc(String((err && err.message) || err)).slice(0, 80);
            codes.set(el, `<span class="code-error" title="${reason}">${esc(sym)}: invalid data (${esc(value)})</span>`);
          }
        })()
      );
    }
  }
  await Promise.all(jobs);
  return codes;
}

/* ── document assembly ─────────────────────────────────────────────── */

function baseCss(dim) {
  return `
@page { size: ${dim.width}pt ${dim.height}pt; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: Helvetica, Arial, sans-serif; font-size: 10pt; color: #111; -webkit-print-color-adjust: exact; }
.page { width: ${dim.width}pt; min-height: ${dim.height}pt; position: relative; page-break-after: always; overflow: hidden; background: #fff; }
.page:last-child { page-break-after: auto; }
.window { overflow: hidden; }
.el { line-height: 1.35; }
.el.labeled { display: flex; justify-content: space-between; gap: 8pt; }
.el .lbl { color: #555; }
.window-address .el, .window-metadata .el, .window-totals .el { margin-bottom: 2pt; }
.window-totals .el.labeled { border-bottom: 0.5pt solid #ddd; padding-bottom: 1pt; }
.window-totals .el.labeled:last-child { border-bottom: 1pt solid #333; }
table.items { width: 100%; border-collapse: collapse; font-size: 9pt; table-layout: fixed; }
table.items th { text-align: left; border-bottom: 1pt solid #333; padding: 3pt 4pt; font-weight: bold; }
table.items td { border-bottom: 0.5pt solid #ccc; padding: 3pt 4pt; word-wrap: break-word; }
table.items td.num { text-align: right; }
table.items td.nested { padding: 2pt; }
table.subitems { width: 100%; border-collapse: collapse; font-size: 8pt; table-layout: fixed; }
table.subitems th { text-align: left; border-bottom: 0.4pt solid #bbb; padding: 2pt 3pt; font-weight: bold; color: #555; }
table.subitems td { border-bottom: 0.3pt solid #e5e5e5; padding: 2pt 3pt; color: #333; word-wrap: break-word; }
.window-footer { border-top: 0.5pt solid #999; padding-top: 4pt; font-size: 8pt; color: #444; display: flex; justify-content: space-between; align-items: flex-start; gap: 8pt; }
.window-footer .el { position: static; }
.el-code svg, .el-code img { display: block; }
`.trim();
}

/**
 * Renders a complete HTML document from a layout and business data.
 * Now async (QR/barcode generation). Returns {html, pages}.
 */
async function renderDocument(layout, data, options = {}) {
  const dim = pageDimensions(layout.page);
  const localeFull = options.locale || 'de-DE';
  const localeShort = String(localeFull).slice(0, 2).toLowerCase();
  const i18n = (layout.i18n && (layout.i18n[localeFull] || layout.i18n[localeShort])) || null;
  const tr = (s) => (i18n && typeof s === 'string' && i18n[s] !== undefined ? i18n[s] : s);

  const codes = await generateCodes(layout, data);
  const physical = paginate(layout, data);
  const windows = layout.windows || [];

  const pagesHtml = physical.map((phys, idx) => {
    const ctx = {
      locale: localeFull,
      currency: options.currency || (data && data.invoice && data.invoice.currency) || 'EUR',
      resolveAssetUrl: options.resolveAssetUrl,
      page: idx + 1,
      pages: physical.length,
      tr,
      codes
    };
    const pageWindows = windows.filter((w) => {
      if (!resolveWindow(w, data).visible) return false;
      if (w.repeatOnEveryPage) return true;
      if ((w.page || 1) !== phys.base) return false;
      if (phys.continuation) return phys.slices.has(w.id) && phys.slices.get(w.id) !== null; // only continued tables
      return true;
    });
    const inner = pageWindows
      .map((w) => {
        const slice = phys.slices.get(w.id);
        const isGrow = (w.type === 'TABLE' || w.type === 'SUBFORM') && w.grow;
        if (isGrow && slice === null) return ''; // exhausted on this page
        // effective window (rule-driven position/background/border); pagination
        // geometry already computed from the original window in paginate().
        const effWin = resolveWindow(w, data).win;
        return renderWindow(effWin, data, ctx, isGrow ? slice || undefined : undefined);
      })
      .join('\n');
    const pageBg = layout.page && layout.page.background ? `;background:${esc(layout.page.background)}` : '';
    return `<div class="page" data-page="${idx + 1}" style="height:${dim.height}pt${pageBg}">\n${inner}\n</div>`;
  });

  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
<style>
${baseCss(dim)}
</style>
</head>
<body>
${pagesHtml.join('\n')}
</body>
</html>`;

  return { html, pages: physical.length };
}

module.exports = { renderDocument };