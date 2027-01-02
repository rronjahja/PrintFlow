import { evaluate, renamePaths } from './expr';
import type { LayoutElement } from './types';

/**
 * What a field shows: the same rules as lib/binding-resolver.js and lib/text-fields.js
 * on the server, so the sheet shows the texts the PDF will print.
 */
const TOKEN_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const SOURCE_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const own = (o: unknown, k: string) => Object.prototype.hasOwnProperty.call(o, k);
/** Data of several sources: { default: {...}, orders: {...} }. Only older templates have it. */
export const isMap = (v: unknown): v is { default: Obj } & Record<string, unknown> => isObj(v) && own(v, 'default') && v.default !== null && typeof v.default === 'object';

/** The object that holds the fields without a source in front of them. */
export const mainSource = (data: Obj): Obj => (isMap(data) ? data.default : data);

/** { default: payload, <every object in it>: ... }, as the server does it. */
export function toSourceMap(payload: unknown): Obj {
  const p = payload ?? {};
  if (isMap(p)) return p;
  const map: Obj = { default: p };
  if (isObj(p)) for (const [k, v] of Object.entries(p)) if (v !== null && typeof v === 'object' && k !== 'default') map[k] = v;
  return map;
}

/** A field of the document within the rows of a table or the entries of a list: "$doc.invoice.number". */
export const DOC = '$doc.';
/** Its name without that, for people. */
export const withoutDoc = (path: string): string => (path.startsWith(DOC) ? path.slice(DOC.length) : path);
const scopes = new WeakMap<object, { doc: unknown; scope: object }>();
/** An entry as the scope of its fields: with its own ones and, hidden, the document it belongs to; entryScope() in lib/binding-resolver.js. */
export function entryScope(entry: unknown, doc: unknown): unknown {
  if (!isObj(entry)) return entry;
  const known = scopes.get(entry);
  if (known && known.doc === doc) return known.scope;
  const scope = Object.defineProperty({ ...entry }, '$doc', { value: doc });
  scopes.set(entry, { doc, scope });
  return scope;
}

function split(binding: string): [string, string] {
  const i = binding.startsWith('=') ? -1 : binding.indexOf(':');
  return i > 0 && SOURCE_RE.test(binding.slice(0, i)) ? [binding.slice(0, i), binding.slice(i + 1)] : ['default', binding];
}
const segments = (path: string): string[] | null => {
  const parts = path.trim().replace(/\[\]/g, '').split('.').map((x) => x.trim());
  return path.trim() && parts.every((x) => TOKEN_RE.test(x)) ? parts : null;
};
export const isValidPath = (path: string): boolean => (path.startsWith('=') ? path.length > 1 : segments(split(path)[1]) !== null);

/** The value of a field; undefined when the data does not have it. */
export function resolveValue(data: unknown, path: string): unknown {
  if (path.startsWith('=')) { try { return evaluate(path.slice(1), isMap(data) ? data.default : data); } catch { return undefined; } }
  const [source, bare] = split(path);
  let cur: unknown = isMap(data) ? (own(data, source) ? data[source] : undefined) : data;
  for (const part of segments(bare) ?? ['\u0000']) {
    if (cur === null || cur === undefined || typeof cur !== 'object' || !own(cur, part)) return undefined;
    cur = (cur as Obj)[part];
  }
  return cur;
}

export interface FormatSpec {
  format?: string; locale?: string; currency?: string;
  decimals?: number; thousandsSep?: string; decimalSep?: string; currencySymbol?: string; symbolPos?: string;
}
export interface FormatContext { locale: string; currency: string }

/** Formatters are slow to make, and a page needs the same few again and again. */
function kept<O, F>(make: (locale: string, o: O) => F): (locale: string, o: O) => F {
  const known = new Map<string, F>();
  return (locale, o) => {
    const key = `${locale} ${JSON.stringify(o)}`;
    let f = known.get(key);
    if (!f) { f = make(locale, o); if (known.size > 300) known.clear(); known.set(key, f); }
    return f;
  };
}
const numbers = kept((l, o: Intl.NumberFormatOptions) => new Intl.NumberFormat(l, o)), dates = kept((l, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(l, o));


function buildNumber(n: number, f: FormatSpec, locale: string, symbol: string, percent: boolean): string {
  const decimals = Math.max(0, Math.min(6, f.decimals ?? 2));
  const parts = numbers(locale, { useGrouping: true }).formatToParts(-1234567.5);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  const dsep = f.decimalSep || part('decimal') || '.';
  let tsep = f.thousandsSep === 'space' ? '\u00A0' : f.thousandsSep === 'none' ? '' : f.thousandsSep || part('group') || '';
  if (tsep === dsep) tsep = f.thousandsSep ? '' : dsep === ',' ? '.' : ',';
  let v = Math.abs(n);
  if (percent) v *= 100;
  const shifted = Number(`${v}e${decimals}`);
  const fixed = (Number.isFinite(shifted) ? Math.round(shifted) / 10 ** decimals : v).toFixed(decimals);
  const [whole, dp] = fixed.split('.');
  let out = tsep ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, tsep) : whole;
  if (dp) out += dsep + dp;
  if (percent) out += '%';
  if (symbol) out = f.symbolPos === 'after' ? `${out}\u00A0${symbol}` : `${symbol}${out}`;
  return (n < 0 && /[1-9]/.test(fixed) ? '-' : '') + out;
}

const DAY = 86400000;
function parseDate(value: unknown, dateOnly: boolean): { d: Date; zone?: string } | null {
  const str = String(value).trim();
  let zone: string | undefined = 'UTC', ms: number, m: RegExpMatchArray | null;
  if ((m = str.match(/^(\d{4})(\d{2})(\d{2})$/))) ms = Date.parse(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
  else if ((m = str.match(/^\/Date\((-?\d+)(?:[+-]\d+)?\)\/$/))) ms = Number(m[1]);
  else if ((m = str.match(/^(\d{2}):?(\d{2}):?(\d{2})$/))) ms = Date.parse(`1970-01-01T${m[1]}:${m[2]}:${m[3]}Z`);
  else if ((m = str.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)(?:\.\d+)?S)?$/))) ms = ((Number(m[1]) || 0) * 60 + (Number(m[2]) || 0)) * 60000 + (Number(m[3]) || 0) * 1000;
  else if (/^\d{4}-\d{2}-\d{2}$/.test(str)) ms = Date.parse(str);
  else if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(str)) ms = Date.parse(`${str.replace(' ', 'T')}Z`);
  else {
    ms = typeof value === 'number' ? value : Date.parse(str);
    zone = dateOnly && ms % DAY === 0 ? 'UTC' : undefined;
  }
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : { d, zone };
}

const STYLE: Record<string, 'short' | 'medium' | 'long' | 'full'> = { date_short: 'short', date_medium: 'medium', date_long: 'long', date_full: 'full' };
const NUMBERS = ['number', 'decimal', 'number_0', 'number_1', 'number_2', 'integer', 'currency', 'currency_code', 'accounting', 'percent', 'percentage', 'percent_0', 'scientific'];

const YES_NO: Record<string, [string, string]> = { de: ['Ja', 'Nein'], en: ['Yes', 'No'], fr: ['Oui', 'Non'], it: ['Sì', 'No'], es: ['Sí', 'No'], nl: ['Ja', 'Nee'], pl: ['Tak', 'Nie'], sq: ['Po', 'Jo'], tr: ['Evet', 'Hayır'] };
function yesNo(value: unknown, locale: string): string {
  const s = String(value).trim().toLowerCase(), words = YES_NO[locale.slice(0, 2).toLowerCase()] ?? YES_NO.en;
  return ['true', 'x', '1', 'yes', 'ja', 'y', 'j'].includes(s) ? words[0] : ['false', '', '0', 'no', 'nein', 'n', '-'].includes(s) ? words[1] : String(value);
}

export function formatValue(value: unknown, f: FormatSpec, ctx: FormatContext): string {
  const currency = f.currency || ctx.currency;
  let locale = f.locale || ctx.locale;
  try { Intl.getCanonicalLocales(locale); } catch { locale = ctx.locale; }
  if (value === null || value === undefined) return '';
  if (f.format === 'yes_no' && typeof value !== 'object') return yesNo(value, locale);
  if (value === '') return '';
  if (typeof value === 'object') return Array.isArray(value) ? value.filter((v) => v !== null && typeof v !== 'object').join(', ') : '';
  const fmt = (f.format || 'text').toLowerCase();

  if (fmt === 'date' || fmt === 'date_iso' || fmt === 'month_year' || fmt === 'weekday' || own(STYLE, fmt) || fmt.startsWith('datetime') || fmt.startsWith('time')) {
    if (/^0{8}$|^0000-00-00/.test(String(value))) return '';
    const parsed = parseDate(value, !/time/.test(fmt));
    if (!parsed) return String(value);
    const show = (o: Intl.DateTimeFormatOptions, loc = locale) => dates(loc, { ...o, timeZone: parsed.zone }).format(parsed.d);
    switch (fmt) {
      case 'date': return show({ day: '2-digit', month: '2-digit', year: 'numeric' });
      case 'date_iso': return show({}, 'sv-SE');
      case 'datetime': return show({ dateStyle: 'medium', timeStyle: 'short' });
      case 'datetime_long': return show({ dateStyle: 'long', timeStyle: 'medium' });
      case 'time': return show({ timeStyle: 'short' });
      case 'time_long': return show({ timeStyle: 'medium' });
      case 'month_year': return show({ month: 'long', year: 'numeric' });
      case 'weekday': return show({ weekday: 'long' });
      default: return show({ dateStyle: STYLE[fmt] });
    }
  }

  if (NUMBERS.includes(fmt)) {
    const n = Number(typeof value === 'string' ? value.trim().replace(/^([\d.]+)-$/, '-$1') : value);
    if (!Number.isFinite(n)) return String(value);
    const isCurrency = fmt.startsWith('currency') || fmt === 'accounting', isPercent = fmt.startsWith('percent');
    if ((fmt === 'number' || fmt === 'decimal' || isCurrency || isPercent) && (f.decimals != null || f.thousandsSep != null || f.decimalSep != null || f.currencySymbol != null)) {
      return buildNumber(n, f, locale, isCurrency ? f.currencySymbol || '' : '', isPercent);
    }
    const show = (o: Intl.NumberFormatOptions) => {
      try { return numbers(locale, { signDisplay: 'negative', ...o } as Intl.NumberFormatOptions).format(n); }
      catch { return `${numbers(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)} ${currency}`; }
    };
    switch (fmt) {
      case 'number_0': case 'integer': return show({ maximumFractionDigits: 0 });
      case 'number_1': return show({ minimumFractionDigits: 1, maximumFractionDigits: 1 });
      case 'number_2': return show({ minimumFractionDigits: 2, maximumFractionDigits: 2 });
      case 'currency': return show({ style: 'currency', currency });
      case 'currency_code': return show({ style: 'currency', currency, currencyDisplay: 'code' });
      case 'accounting': return show({ style: 'currency', currency, currencySign: 'accounting' });
      case 'percent': case 'percentage': return show({ style: 'percent', maximumFractionDigits: 2 });
      case 'percent_0': return show({ style: 'percent', maximumFractionDigits: 0 });
      case 'scientific': return show({ notation: 'scientific' });
      default: return show({});
    }
  }
  return changeCase(String(value), fmt);
}

export const changeCase = (text: string, format?: string): string =>
  format === 'uppercase' ? text.toUpperCase() : format === 'lowercase' ? text.toLowerCase()
    : format === 'capitalize' ? text.replace(/\b\p{L}/gu, (c) => c.toUpperCase()) : text;

/* ── fields inside a text: "Dear {{customer.name}}" ─────────────────────── */

const FIELD = /\{\{\s*([^{}|]+?)\s*(?:\|\s*([^{}]+?)\s*)?\}\}/g;
export const BUILT_IN = ['page', 'pages', 'today'];
export const todayIso = (): string => new Intl.DateTimeFormat('sv-SE').format(new Date());

export interface TextField { path: string; optional: boolean; format?: string; decimals?: number }
function parse(p: string, f?: string): TextField {
  const optional = p.endsWith('?');
  const [format, decimals] = (f ?? '').split(':').map((x) => x.trim());
  return { path: optional ? p.slice(0, -1).trim() : p, optional, format: format || undefined, decimals: /^\d$/.test(decimals ?? '') ? Number(decimals) : undefined };
}
/** The data fields of a text, without page, pages and today. */
export const fieldsOf = (text?: string): TextField[] =>
  (text?.includes('{{') ? [...text.matchAll(FIELD)].map((m) => parse(m[1], m[2])).filter((x) => !BUILT_IN.includes(x.path)) : []);

/** The fields an element shows, as needs() in lib/binding-resolver.js. */
export const elementFields = (el: LayoutElement): { path: string; format?: string; optional: boolean }[] => [
  ...(el.binding ? (el.binding.startsWith('=') ? [] : [{ path: el.binding, format: el.format, optional: false }]) : fieldsOf(el.text)),
  ...fieldsOf(el.label), ...fieldsOf(el.dateLabel), ...(el.qrVariant === 'giro' ? Object.values(el.giro ?? {}).flatMap((x) => fieldsOf(x as string)) : [])
];
/** The ones it cannot do without. {{name?}} is optional. */
export const neededFields = (el: LayoutElement) => elementFields(el).filter((f) => !f.optional);

/** Replaces the fields. A missing one stays visible as {path}, so nobody overlooks it while designing. */
export function fillText(text: string, data: unknown, ctx: FormatContext & { page?: number; pages?: number }): string {
  if (!text.includes('{{')) return text;
  return text.replace(FIELD, (all, p: string, f?: string) => {
    const { path, optional, format, decimals } = parse(p, f);
    if (path === 'page' || path === 'pages') return String(ctx[path] ?? all);
    if (path === 'today') return formatValue(todayIso(), { format: format || 'date' }, ctx);
    if (!isValidPath(path)) return all;
    const v = resolveValue(data, path);
    return v === undefined ? (optional ? '' : `{${withoutDoc(path)}}`) : formatValue(v, { format, decimals }, ctx);
  });
}
/** A text as the PDF prints it: no characters that only a computer sees, and simple ones for those that most fonts lack. The same as clean() in lib/pdf-doc.js. */
export const printable = (s: string): string => s
  .replace(/[\u202f\u2009\u2007]/g, '\u00a0').replace(/[\u2011\u2212]/g, '-')
  .replace(/[\u200b-\u200f\u2060\ufeff]/g, '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ');
/** A text with the names of its fields instead of their values: "Dear {customer.name}". */
export const withNames = (text: string): string => text.replace(FIELD, (_, p: string) => `{${withoutDoc(parse(p).path)}}`);
/** A text with other names for its fields. */
export const renameFields = (text: string, name: (path: string) => string): string => text.replace(FIELD, (all, p: string) => { const { path } = parse(p); return BUILT_IN.includes(path) ? all : all.replace(path, () => name(path)); });
/** Renames a field in a text; used when the field in the data gets another name. */
export const renameInText = (text: string, from: string, to: string): string => renameFields(text, (p) => (p === from ? to : p));

/**
 * An element that goes from the page into the entries of a list, or back: the fields of the document are called "$doc.…" there.
 * `has`: is it a field of the document? One that is not stays as it is.
 */
export function rescope(el: LayoutElement, intoList: boolean, has: (path: string) => boolean = () => true): LayoutElement {
  const name = (p: string) => (!intoList ? withoutDoc(p) : p.startsWith(DOC) || !has(p) ? p : DOC + p);
  const binding = (b: string) => (b.startsWith('=') ? `=${renamePaths(b.slice(1), name)}` : name(b)), text = (s: string) => renameFields(s, name);
  const out: LayoutElement = { ...el };
  if (el.binding) out.binding = binding(el.binding);
  for (const k of ['text', 'label', 'dateLabel'] as const) if (el[k]) out[k] = text(el[k]!);
  if (el.giro) out.giro = Object.fromEntries(Object.entries(el.giro).map(([k, v]) => [k, v && text(v)]));
  if (el.visibleIf) out.visibleIf = renamePaths(el.visibleIf, name);
  if (el.rules) out.rules = el.rules.map((r) => ({ ...r, when: r.when && renamePaths(r.when, name), set: r.set && (Object.fromEntries(Object.entries(r.set).map(([k, v]) => [k, typeof v !== 'string' ? v : v.startsWith('=') ? binding(v) : k === 'text' || k === 'label' ? text(v) : v])) as typeof r.set) }));
  return out;
}
