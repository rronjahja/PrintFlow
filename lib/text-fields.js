'use strict';

/**
 * text-fields.js: fields inside a text.
 *
 *   Dear {{customer.name}},
 *   your order {{order.number}} of {{order.date | date_long}}
 *   Total: {{total | currency}}   Quantity: {{qty | number:0}}
 *   {{customer.title?}}           may be missing, prints nothing then
 *   Page {{page}} of {{pages}}, {{today}}
 *
 * utils/text-fields.ts in the designer follows the same rules.
 */

const { resolvePath, formatValue, isValidPath, today } = require('./binding-resolver');

const FIELD = /\{\{\s*([^{}|]+?)\s*(?:\|\s*([^{}]+?)\s*)?\}\}/g;
const BUILT_IN = new Set(['page', 'pages', 'today']);

/** The fields of a text: [{ path, optional, format, decimals }], without page, pages and today. */
function fieldsOf(text) {
  if (typeof text !== 'string' || !text.includes('{{')) return [];
  return [...text.matchAll(FIELD)].map(([, p, f]) => parse(p, f)).filter((x) => !BUILT_IN.has(x.path));
}

function parse(path, format) {
  const optional = path.endsWith('?');
  const [fmt, decimals] = String(format || '').split(':').map((s) => s.trim());
  return { path: optional ? path.slice(0, -1).trim() : path, optional, format: fmt || undefined, decimals: /^\d$/.test(decimals || '') ? Number(decimals) : undefined };
}

const isField = (path) => BUILT_IN.has(path) || isValidPath(path);

/** Replaces the fields with their values. */
function fill(text, data, ctx = {}) {
  if (typeof text !== 'string' || !text.includes('{{')) return text;
  return text.replace(FIELD, (all, p, f) => {
    const { path, format, decimals } = parse(p, f);
    if (path === 'page' || path === 'pages') return ctx[path] === undefined ? all : String(ctx[path]);
    if (path === 'today') return formatValue(today(), format || 'date', ctx);
    if (!isField(path)) return all; // ordinary text that happens to contain braces
    const { found, value } = resolvePath(data, path);
    return found ? formatValue(value, format, decimals === undefined ? ctx : { ...ctx, decimals }) : '';
  });
}

module.exports = { fill, fieldsOf, isField };
