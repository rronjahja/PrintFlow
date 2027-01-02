'use strict';

/**
 * Step 6 — Binding resolver (multi-source)
 *
 * Resolves data binding paths such as:
 *   company.name, customer.street, invoice.date, items, items[].material, totals.gross
 *
 * Multi-source: a binding may carry a source prefix "sourceId:path"
 *   orders:BuyerName          → path BuyerName in source "orders"
 *   crm:customer.email        → path customer.email in source "crm"
 *   BuyerName                 → path BuyerName in the "default" source
 *
 * At runtime the payload is a source map: { default: {...}, orders: {...} }.
 * A plain (non-map) payload is treated as the "default" source (back-compat).
 *
 * Supported format types: date, currency, number, text, percentage
 */

const TOKEN_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const SOURCE_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const DEFAULT_SOURCE = 'default';

const DEFAULT_OPTIONS = { locale: 'de-DE', currency: 'EUR' };

/**
 * Splits "sourceId:path" into { source, path }. No prefix → default source.
 * Only splits on a leading `source:` token; leaves "=expr" and paths without
 * a valid source prefix untouched (path keeps its original form).
 */
function splitSource(binding) {
  if (typeof binding !== 'string') return { source: DEFAULT_SOURCE, path: binding };
  // computed expressions are never source-prefixed
  if (binding.startsWith('=')) return { source: DEFAULT_SOURCE, path: binding };
  const idx = binding.indexOf(':');
  if (idx <= 0) return { source: DEFAULT_SOURCE, path: binding };
  const source = binding.slice(0, idx);
  const rest = binding.slice(idx + 1);
  if (!SOURCE_RE.test(source)) return { source: DEFAULT_SOURCE, path: binding }; // not a real prefix
  return { source, path: rest };
}

/**
 * A source map is what toSourceMap() returns: it always has a "default" source.
 * Nothing is guessed from the shape of the data. Treating "all values are objects"
 * as a map made ordinary rows such as { material: {...}, price: {...} } unreadable.
 */
function isSourceMap(payload) {
  return !!payload && typeof payload === 'object' && !Array.isArray(payload)
    && Object.hasOwn(payload, DEFAULT_SOURCE) && payload[DEFAULT_SOURCE] !== null && typeof payload[DEFAULT_SOURCE] === 'object';
}

/**
 * Normalizes any payload into a source map. In a plain payload every top-level
 * object is also reachable as a source of its own ("orders:BuyerName").
 */
function toSourceMap(payload) {
  const p = payload || {};
  if (isSourceMap(p)) return p;
  const map = { [DEFAULT_SOURCE]: p };
  if (typeof p === 'object' && !Array.isArray(p)) {
    for (const [k, v] of Object.entries(p)) if (v !== null && typeof v === 'object' && k !== DEFAULT_SOURCE) map[k] = v;
  }
  return map;
}

/* A field of the document within the rows of a table or the entries of a list: "$doc.invoice.number" */
const DOC = '$doc';
const scopes = new WeakMap();
/** An entry as the scope of its fields: with its own ones and, hidden, the document it belongs to. */
function entryScope(entry, doc) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
  const known = scopes.get(entry);
  if (known && known[DOC] === doc) return known;
  const scope = Object.defineProperty({ ...entry }, DOC, { value: doc });
  scopes.set(entry, scope);
  return scope;
}
/** The rows of a table or the entries of a list. */
function listRows(data, binding) {
  const { found, value } = resolvePath(data, binding);
  const doc = isSourceMap(data) ? data[DEFAULT_SOURCE] : data;
  return found && Array.isArray(value) ? value.map((entry) => entryScope(entry, doc)) : [];
}

/** Returns the sub-payload for a binding's source (from a source map). */
function sourceData(payloadMap, binding) {
  const { source, path } = splitSource(binding);
  const map = isSourceMap(payloadMap) ? payloadMap : { [DEFAULT_SOURCE]: payloadMap || {} };
  return { data: Object.hasOwn(map, source) ? map[source] : undefined, path, source };
}

/**
 * Parses a binding path into its segments.
 * The `[]` array marker (e.g. `items[].material`) is accepted and stripped —
 * array semantics are handled by the table renderer/validator.
 * @returns {string[]|null} segments, or null if the path is syntactically invalid
 */
function parsePath(path) {
  if (typeof path !== 'string') return null;
  const trimmed = path.trim();
  if (!trimmed) return null;
  const segments = trimmed.replace(/\[\]/g, '').split('.').map((s) => s.trim());
  if (segments.some((s) => !TOKEN_RE.test(s))) return null;
  return segments;
}

/** True if the path is a syntactically valid binding path (source prefix allowed). */
function isValidPath(path) {
  // computed bindings ("=expr") are validated at evaluation time, fail-safe
  if (typeof path === 'string' && path.startsWith('=')) return path.length > 1;
  const { path: bare } = splitSource(path);
  return parsePath(bare) !== null;
}

const { evaluate } = require('./expr');

/**
 * Resolves a binding path against data.
 *
 * `data` may be either a single payload (legacy) or a source map. When it's a
 * source map, a "source:" prefix on the binding selects the sub-payload; an
 * unprefixed binding uses "default". A single payload ignores prefixes and
 * resolves against itself, so table column resolution (which passes a single
 * row) keeps working unchanged.
 *
 * @returns {{found: boolean, value: any}}
 */
function resolvePath(data, path) {
  // computed expression: evaluate against the source's data (or the row/plain data)
  if (typeof path === 'string' && path.startsWith('=')) {
    const scope = isSourceMap(data)
      ? (data[DEFAULT_SOURCE] ?? data)
      : data;
    try {
      const value = evaluate(path.slice(1), scope);
      return { found: value !== undefined, value };
    } catch {
      return { found: false, value: undefined };
    }
  }

  // Choose the sub-payload when we were handed a source map; otherwise use data as-is.
  let target = data;
  let barePath = path;
  if (isSourceMap(data)) {
    const picked = sourceData(data, path);
    target = picked.data;
    barePath = picked.path;
  } else {
    // still strip a source prefix if present, so a bare row-resolve works with "src:field"
    barePath = splitSource(path).path;
  }

  const segments = parsePath(barePath);
  if (!segments) return { found: false, value: undefined };
  let current = target;
  for (const segment of segments) {
    if (current === null || current === undefined || typeof current !== 'object' || !Object.hasOwn(current, segment)) {
      return { found: false, value: undefined };
    }
    current = current[segment];
  }
  return { found: true, value: current };
}

/**
 * Formats a value for display. Supports a rich, well-organized catalog:
 *
 *  Dates:   date, date_short, date_medium, date_long, date_full, date_iso,
 *           datetime, datetime_long, time, time_long, month_year, weekday
 *  Numbers: number, number_0, number_1, number_2, integer,
 *           currency, currency_code, accounting, percentage, percent_0, scientific
 *  Text:    text, uppercase, lowercase, capitalize, yes_no (true and false as words)
 *
 * Locale/currency come from `options` (the request/document defaults) but a field
 * may override them via options.fieldLocale / options.fieldCurrency.
 */
/** Formatters are slow to make, and a document needs the same few again and again. */
const formatters = new Map();
function intl(Kind, locale, options) {
  const key = `${Kind.name} ${locale} ${JSON.stringify(options)}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Kind(locale, options);
    if (formatters.size > 300) formatters.clear();
    formatters.set(key, f);
  }
  return f;
}

/**
 * Builds a number string with explicit separators/decimals/symbol — lets a field
 * render exactly "1 000,00 €" or "1,000.00" regardless of locale.
 */
function buildNumber(n, spec) {
  const decimals = Math.max(0, Math.min(6, spec.decimals != null ? spec.decimals : 2));
  // whatever the field leaves open follows the language: 5.140,00 in German, 5,140.00 in English
  const parts = intl(Intl.NumberFormat, spec.locale, { useGrouping: true }).formatToParts(-1234567.5);
  const part = (type) => (parts.find((p) => p.type === type) || {}).value;
  const dsep = spec.decimalSep || part('decimal') || '.';
  let tsep = spec.thousandsSep === 'space' ? '\u00A0' : spec.thousandsSep === 'none' ? '' : (spec.thousandsSep || part('group') || '');
  if (tsep === dsep) tsep = spec.thousandsSep ? '' : (dsep === ',' ? '.' : ','); // separators must differ
  let v = Math.abs(Number(n));
  if (spec.percent) v *= 100;
  const shifted = Number(`${v}e${decimals}`); // decimal shift: 1.005 rounds to 1.01, not 1.00
  const fixed = (Number.isFinite(shifted) ? Math.round(shifted) / 10 ** decimals : v).toFixed(decimals);
  const [ipRaw, dp] = fixed.split('.');
  const ip = tsep ? ipRaw.replace(/\B(?=(\d{3})+(?!\d))/g, tsep) : ipRaw;
  let out = dp ? ip + dsep + dp : ip;
  if (spec.percent) out += '%';
  if (spec.symbol) out = spec.symbolPos === 'after' ? `${out}\u00A0${spec.symbol}` : `${spec.symbol}${out}`;
  return (Number(n) < 0 && /[1-9]/.test(fixed) ? '-' : '') + out; // never -0,00
}

/** True when the field carries any explicit number-format override. */
function hasNumberSpec(o) {
  return o && (o.decimals != null || o.thousandsSep != null || o.decimalSep != null || o.currencySymbol != null);
}

const ZONE = () => process.env.PDF_TIMEZONE || undefined; // undefined = time zone of the server
const DAY = 86400000;

/** Today as YYYY-MM-DD in the configured time zone. */
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: ZONE() }).format(new Date());

/**
 * Reads the date notations that arrive in practice. A value without a time zone is
 * a calendar date or wall-clock time and must print exactly as sent, wherever the
 * server runs; only real instants are converted to the configured zone.
 * @returns {{d: Date, zone: string|undefined}|null}
 */
function parseDate(value, dateOnly) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : { d: value, zone: ZONE() };
  let s = String(value).trim(), zone = 'UTC', ms;
  let m;
  if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) ms = Date.parse(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`); // SAP DATS
  else if ((m = s.match(/^\/Date\((-?\d+)(?:[+-]\d+)?\)\/$/))) ms = Number(m[1]); // OData V2, always UTC
  else if ((m = s.match(/^(\d{2}):?(\d{2}):?(\d{2})$/))) ms = Date.parse(`1970-01-01T${m[1]}:${m[2]}:${m[3]}Z`); // SAP TIMS
  else if ((m = s.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)(?:\.\d+)?S)?$/))) ms = ((+m[1] || 0) * 60 + (+m[2] || 0)) * 60000 + (+m[3] || 0) * 1000; // OData V2 time
  else if (/^\d{4}-\d{2}-\d{2}$/.test(s)) ms = Date.parse(s);
  else if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) ms = Date.parse(`${s.replace(' ', 'T')}Z`);
  else {
    ms = typeof value === 'number' ? value : Date.parse(s);
    // new Date('2026-07-07').toJSON() is a calendar date too
    zone = dateOnly && ms % DAY === 0 ? 'UTC' : ZONE();
  }
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : { d, zone };
}

const YES_NO = { de: ['Ja', 'Nein'], en: ['Yes', 'No'], fr: ['Oui', 'Non'], it: ['Sì', 'No'], es: ['Sí', 'No'], nl: ['Ja', 'Nee'], pl: ['Tak', 'Nie'], sq: ['Po', 'Jo'], tr: ['Evet', 'Hayır'] };
/** true and false as words of the language; also for "X" and "", as SAP writes them. */
function yesNo(value, locale) {
  const s = String(value).trim().toLowerCase(), words = YES_NO[String(locale).slice(0, 2).toLowerCase()] || YES_NO.en;
  return ['true', 'x', '1', 'yes', 'ja', 'y', 'j'].includes(s) ? words[0] : ['false', '', '0', 'no', 'nein', 'n', '-'].includes(s) ? words[1] : String(value);
}

function formatValue(value, format, options = {}) {
  const base = { ...DEFAULT_OPTIONS, ...options };
  const locale = base.fieldLocale || base.locale;
  const currency = base.fieldCurrency || base.currency;
  if (value === null || value === undefined) return '';
  if (format === 'yes_no' && typeof value !== 'object') return yesNo(value, locale);
  if (value === '') return '';
  if (typeof value === 'object' && !(value instanceof Date)) {
    return Array.isArray(value) ? value.filter((v) => v !== null && typeof v !== 'object').join(', ') : '';
  }
  const fmt = String(format || 'text').toLowerCase();

  // ── Dates ──────────────────────────────────────────────────────────
  const DATE_STYLE = { date_short: 'short', date_medium: 'medium', date_long: 'long', date_full: 'full' };
  const isDateFmt = fmt === 'date' || fmt === 'date_iso' || fmt === 'month_year' || fmt === 'weekday'
    || Object.hasOwn(DATE_STYLE, fmt) || fmt.startsWith('datetime') || fmt.startsWith('time');
  if (isDateFmt) {
    if (/^0{8}$|^0000-00-00/.test(String(value))) return ''; // SAP's initial date
    const parsed = parseDate(value, !/time/.test(fmt));
    if (!parsed) return String(value);
    const DTF = (opt, loc = locale) => intl(Intl.DateTimeFormat, loc, { ...opt, timeZone: parsed.zone }).format(parsed.d);
    switch (fmt) {
      case 'date': return DTF({ day: '2-digit', month: '2-digit', year: 'numeric' });
      case 'date_iso': return DTF({}, 'sv-SE');
      case 'datetime': return DTF({ dateStyle: 'medium', timeStyle: 'short' });
      case 'datetime_long': return DTF({ dateStyle: 'long', timeStyle: 'medium' });
      case 'time': return DTF({ timeStyle: 'short' });
      case 'time_long': return DTF({ timeStyle: 'medium' });
      case 'month_year': return DTF({ month: 'long', year: 'numeric' });
      case 'weekday': return DTF({ weekday: 'long' });
      default: return DTF({ dateStyle: DATE_STYLE[fmt] });
    }
  }

  // ── Numbers / currency / percent ───────────────────────────────────
  const NUM_FMTS = ['number', 'decimal', 'number_0', 'number_1', 'number_2', 'integer',
    'currency', 'currency_code', 'accounting', 'percent', 'percentage', 'percent_0', 'scientific'];
  if (NUM_FMTS.includes(fmt)) {
    // ABAP writes the sign at the end: "100.00-"
    const n = Number(typeof value === 'string' ? value.trim().replace(/^([\d.]+)-$/, '-$1') : value);
    if (!Number.isFinite(n)) return String(value);

    // explicit spec (decimals/separators/symbol) → build the string ourselves
    const isCurrency = fmt === 'currency' || fmt === 'currency_code' || fmt === 'accounting';
    const isPercent = fmt === 'percent' || fmt === 'percentage' || fmt === 'percent_0';
    if ((fmt === 'number' || fmt === 'decimal' || isCurrency || isPercent) && hasNumberSpec(base)) {
      return buildNumber(n, {
        locale,
        decimals: base.decimals,
        thousandsSep: base.thousandsSep,
        decimalSep: base.decimalSep,
        symbol: isCurrency ? (base.currencySymbol || '') : '',
        symbolPos: base.symbolPos,
        percent: isPercent
      });
    }

    // otherwise fall back to locale-aware Intl (back-compat)
    const NF = (opt) => {
      // one wrong currency code must not stop the whole document
      try { return intl(Intl.NumberFormat, locale, { signDisplay: 'negative', ...opt }).format(n); }
      catch { return `${intl(Intl.NumberFormat, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)} ${currency}`; }
    };
    switch (fmt) {
      case 'number': case 'decimal': return NF({});
      case 'number_0': case 'integer': return NF({ maximumFractionDigits: 0 });
      case 'number_1': return NF({ minimumFractionDigits: 1, maximumFractionDigits: 1 });
      case 'number_2': return NF({ minimumFractionDigits: 2, maximumFractionDigits: 2 });
      case 'currency': return NF({ style: 'currency', currency });
      case 'currency_code': return NF({ style: 'currency', currency, currencyDisplay: 'code' });
      case 'accounting': return NF({ style: 'currency', currency, currencySign: 'accounting' });
      case 'percent': case 'percentage': return NF({ style: 'percent', maximumFractionDigits: 2 });
      case 'percent_0': return NF({ style: 'percent', maximumFractionDigits: 0 });
      case 'scientific': return NF({ notation: 'scientific' });
      default: return NF({});
    }
  }

  // ── Text ───────────────────────────────────────────────────────────
  switch (fmt) {
    case 'uppercase': return String(value).toUpperCase();
    case 'lowercase': return String(value).toLowerCase();
    case 'capitalize': return String(value).replace(/\b\p{L}/gu, (c) => c.toUpperCase());
    case 'text':
    default:
      return String(value);
  }
}

/**
 * Collects every binding used in a layout, with its element and window context.
 * @returns {Array<{binding: string, elementId: string, windowId: string, kind: 'element'|'table'|'column'}>}
 */
function collectBindings(layout) {
  const bindings = [];
  for (const win of layout.windows || []) {
    if (win.type === 'TABLE' && win.binding) {
      bindings.push({ binding: win.binding, elementId: win.id, windowId: win.id, kind: 'table' });
      for (const col of win.columns || []) {
        if (col.binding) {
          bindings.push({
            binding: `${win.binding}[].${col.binding}`,
            elementId: col.binding,
            windowId: win.id,
            kind: 'column'
          });
        }
      }
    }
    for (const el of win.elements || []) {
      if (el.binding) {
        bindings.push({ binding: el.binding, elementId: el.id, windowId: win.id, kind: 'element' });
      }
    }
  }
  return bindings;
}

/**
 * Validates input data against the bindings of a layout (Steps 6/10).
 * Accepts a single payload (legacy) or a source map — normalized internally.
 * @returns {{valid: boolean, missingFields: Array<{binding,elementId,windowId}>, warnings: string[]}}
 */
function validateData(layout, data) {
  const missingFields = [];
  const warnings = [];
  const payloadMap = toSourceMap(data);

  const { isVisible } = require('./expr');
  const { resolveElement } = require('./element-rules');
  const { fieldsOf } = require('./text-fields');
  /** The fields an element needs. Hidden by a condition or rule it needs none; {{name?}} is optional. */
  const needs = (orig, scope) => {
    const { el, visible } = resolveElement(orig, scope);
    if (!visible) return [];
    const inText = [...(el.binding ? [] : fieldsOf(el.text)), ...fieldsOf(el.label), ...fieldsOf(el.dateLabel), ...(el.qrVariant === 'giro' ? Object.values(el.giro || {}).flatMap(fieldsOf) : [])].filter((f) => !f.optional).map((f) => f.path);
    return el.binding ? [el.binding, ...inText] : inText;
  };
  const nameOf = (win) => win.name || win.id;
  const inList = (win, field) => (field.startsWith(`${DOC}.`) ? field.slice(DOC.length + 1) : `${win.binding}[].${field}`);
  for (const win of layout.windows || []) {
    // windows hidden by their visibility condition don't require their data.
    // visibleIf may itself be source-prefixed; resolve its scope from the map.
    const visScope = win.visibleIf
      ? sourceData(payloadMap, win.visibleIf).data ?? payloadMap[DEFAULT_SOURCE]
      : undefined;
    if (!isVisible(stripVisSource(win.visibleIf), visScope)) continue;

    // Table windows: binding must exist and resolve to an array
    if (win.type === 'TABLE') {
      if (!win.binding) continue; // structural problem, reported by layout validation
      const result = resolvePath(payloadMap, win.binding);
      if (!result.found) {
        missingFields.push({ binding: win.binding, elementId: win.id, windowId: win.id });
      } else if (!Array.isArray(result.value)) {
        missingFields.push({ binding: win.binding, elementId: win.id, windowId: win.id });
        warnings.push(`"${win.binding}" must be a list, because the table "${nameOf(win)}" prints one row per entry.`);
      } else {
        const rows = listRows(payloadMap, win.binding);
        for (const col of win.columns || []) {
          if (!col.binding || rows.length === 0) continue;
          // columns resolve against each row (single payload), so pass the row directly
          const missingCount = rows.filter((row) => !resolvePath(row, col.binding).found).length;
          if (missingCount === rows.length) {
            missingFields.push({
              binding: inList(win, col.binding),
              elementId: col.binding,
              windowId: win.id
            });
          } else if (missingCount > 0) {
            warnings.push(`"${nameOf(win)}": ${missingCount} of ${rows.length} rows have no field "${col.binding}".`);
          }
        }
      }
    }

    // Subforms: children bind relative to each item
    if (win.type === 'SUBFORM') {
      if (!win.binding) continue;
      const result = resolvePath(payloadMap, win.binding);
      if (!result.found || !Array.isArray(result.value)) {
        missingFields.push({ binding: win.binding, elementId: win.id, windowId: win.id });
        continue;
      }
      const entries = listRows(payloadMap, win.binding);
      for (const orig of win.template || win.elements || []) {
        const absent = new Map(); // field -> number of entries without it
        for (const item of entries) for (const f of needs(orig, item)) if (!resolvePath(item, f).found) absent.set(f, (absent.get(f) || 0) + 1);
        for (const [f, count] of absent) {
          if (count === entries.length) missingFields.push({ binding: inList(win, f), elementId: orig.id, windowId: win.id });
          else warnings.push(`"${nameOf(win)}": ${count} of ${entries.length} entries have no field "${f}".`);
        }
      }
      continue;
    }

    // Regular elements
    for (const orig of win.elements || []) {
      for (const f of needs(orig, payloadMap)) {
        if (!resolvePath(payloadMap, f).found) missingFields.push({ binding: f, elementId: orig.id, windowId: win.id });
      }
    }
  }

  return { valid: missingFields.length === 0, missingFields, warnings };
}

/** visibleIf expressions may be written as "source:expr"; strip the prefix for evaluation. */
function stripVisSource(expr) {
  if (typeof expr !== 'string' || !expr) return expr;
  const idx = expr.indexOf(':');
  if (idx > 0 && SOURCE_RE.test(expr.slice(0, idx))) return expr.slice(idx + 1);
  return expr;
}

/**
 * Merges a field's per-field locale/currency overrides onto the base options
 * so `formatValue` honors them. Use at every call site that has an element or column.
 */
function fmtOpts(field, ctx) {
  if (!field) return ctx;
  const hasLoc = field.locale !== undefined || field.currency !== undefined;
  const hasSpec = field.decimals !== undefined || field.thousandsSep !== undefined || field.decimalSep !== undefined || field.currencySymbol !== undefined || field.symbolPos !== undefined;
  if (!hasLoc && !hasSpec) return ctx;
  return {
    ...ctx,
    fieldLocale: field.locale || (ctx && ctx.locale),
    fieldCurrency: field.currency || (ctx && ctx.currency),
    decimals: field.decimals,
    thousandsSep: field.thousandsSep,
    decimalSep: field.decimalSep,
    currencySymbol: field.currencySymbol,
    symbolPos: field.symbolPos
  };
}

module.exports = {
  today,
  listRows,
  parsePath,
  isValidPath,
  resolvePath,
  formatValue,
  fmtOpts,
  collectBindings,
  validateData,
  splitSource,
  toSourceMap,
  isSourceMap,
  DEFAULT_SOURCE,
  DEFAULT_OPTIONS
};