'use strict';

/**
 * html-renderer.js: the document as an HTML page (live preview, version comparison).
 *
 * Every page is the SVG recording of the PDF renderer, so the preview shows the
 * same positions, page breaks, colours and codes as the PDF.
 */

const { renderSvg } = require('./pdfkit-renderer');
const builtIn = require('./fonts');

const esc = (v) => String(v ?? '').replace(/[&<>"'\\]/g, (c) => `&#${c.charCodeAt(0)};`);

/** @returns {Promise<{html: string, pages: number, warnings: string[]}>} */
async function renderDocument(layout, data, options = {}) {
  const { svg, dim, pages, warnings, fonts: families } = await renderSvg(layout, data, options);
  const fonts = builtIn.css(families) + (Array.isArray(layout.fonts) ? layout.fonts : [])
    .filter((f) => f && /^[\w .-]+$/.test(f.name || '') && /^[0-9a-fA-F-]{36}$/.test(f.assetId || ''))
    .map((f) => `@font-face { font-family: '${f.name}'; src: url('/api/v1/assets/${f.assetId}'); }`).join('\n');
  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
<title>${esc((layout.metadata && layout.metadata.title) || 'Preview')}</title>
<style>
${fonts}
@page { size: ${dim.width}pt ${dim.height}pt; margin: 0; }
html, body { margin: 0; padding: 0; }
body { -webkit-print-color-adjust: exact; }
.page { width: ${dim.width}pt; height: ${dim.height}pt; background: #fff; overflow: hidden; page-break-after: always; }
.page:last-child { page-break-after: auto; }
.page svg { display: block; }
.page text { white-space: pre; text-rendering: geometricPrecision; }
</style>
</head>
<body>
${svg.map((s, i) => `<div class="page" data-page="${i + 1}">${s}</div>`).join('\n')}
</body>
</html>`;
  return { html, pages, warnings };
}

module.exports = { renderDocument };
