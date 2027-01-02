'use strict';

/**
 * pdf-import.js: makes a template out of a PDF, the way somebody would have drawn it.
 *
 *   letters       -> lines and paragraphs, aligned like in the original
 *   a list        -> a table with columns; its rows become sample data
 *   known labels  -> fields ("Datum: 14.12.2026" -> "Datum: {{invoice.date | date}}"), their values become sample data
 *   boxes, lines  -> shapes; logos and other drawings -> pictures; a scan -> the letterhead behind the page
 *
 * importPdf(buffer, keep) -> { layout, data, locale, documentType, fileNamePattern, stats }. `keep(name, png)` stores a picture and returns its ID;
 * without it pictures are part of the layout.
 */

const { readPdf } = require('./pdf-read');
const { encodePng, draw } = require('./picture');
const { PAGE_FORMATS } = require('./layout-validator');
const { formatValue } = require('./binding-resolver');
const fonts = require('./fonts');

const RISE = 0.718; // from the top of a text to the line the letters stand on, for every font (pdf-doc.js)
const MAX_ELEMENTS = 600; // per page
const MM = 72 / 25.4;
const r2 = (v) => Math.round(v * 100) / 100;
const near = (a, b, t = 0.8) => Math.abs(a - b) <= t;
const median = (l) => l.slice().sort((a, b) => a - b)[Math.floor(l.length / 2)];
const most = (l) => { const n = new Map(); for (const v of l) n.set(v, (n.get(v) || 0) + 1); return [...n].sort((a, b) => b[1] - a[1])[0]?.[0]; };
const boxOf = (l) => { const x = Math.min(...l.map((b) => b.x)), y = Math.min(...l.map((b) => b.y)); return { x, y, w: Math.max(...l.map((b) => b.x + b.w)) - x, h: Math.max(...l.map((b) => b.y + b.h)) - y }; };
/** Groups of things that have to do with each other. */
function groups(list, together) {
  let out = [];
  for (const a of list) { const hit = out.filter((g) => g.some((b) => together(a, b))); out = [...out.filter((g) => !hit.includes(g)), [...hit.flat(), a]]; }
  return out;
}
const touch = (a, b, gap) => a.x <= b.x + b.w + gap && b.x <= a.x + a.w + gap && a.y <= b.y + b.h + gap && b.y <= a.y + a.h + gap;
const inside = (a, b, t = 1) => a.x >= b.x - t && a.y >= b.y - t && a.x + a.w <= b.x + b.w + t && a.y + a.h <= b.y + b.h + t;

/* ── letters -> lines ─────────────────────────────────────────────────── */

const LOOKS = [
  [/calibri|carlito/, 'Lato'], [/segoe|notosans|verdana|dejavusans(?!mono)|tahoma|sourcesans|frutiger|myriad|trebuchet/, 'Open Sans'], [/avenir|proxima|gotham|centurygothic|futura|nunito/, 'Montserrat'],
  [/garamond|minion|palatino|bookantiqua/, 'EB Garamond'], [/georgia|cambria|merriweather|charter|sourceserif|notoserif/, 'Lora'], [/didot|bodoni/, 'Playfair Display'],
  [/consolas|menlo|monaco|sansmono|sourcecode|jetbrains/, 'Roboto Mono'], [/courier|nimbusmono|liberationmono|cousine/, 'Courier New'], [/times|nimbusrom|liberationserif|tinos|cmr\d/, 'Times New Roman'], [/arial|helvetica|liberationsans|nimbussan|arimo|univers|swiss/, undefined]
];
/** The font of the designer that looks like the one in the PDF; undefined is the standard one. */
function familyOf(t) {
  const name = t.font.replace(/^[A-Z]{6}\+/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const own = fonts.list().map((f) => f.family || f.name || f).filter((f) => name.startsWith(f.toLowerCase().replace(/ /g, ''))).sort((a, b) => b.length - a.length)[0];
  if (own) return own;
  const like = LOOKS.find(([re]) => re.test(name));
  return like ? like[1] : t.mono ? 'Courier New' : t.serif ? 'Times New Roman' : undefined;
}

/** Puts together what stands on one line. Turned texts are looked at from their own direction. */
function linesOf(items) {
  const out = [];
  for (const angle of new Set(items.map((t) => t.angle))) {
    const rad = (angle * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    const list = items.filter((t) => t.angle === angle).map((t) => ({ ...t, u: t.x * cos + t.base * sin, v: t.base * cos - t.x * sin, family: familyOf(t) })).sort((a, b) => (near(a.v, b.v, 0.25 * Math.min(a.size, b.size)) ? a.u - b.u : a.v - b.v));
    const lines = [];
    for (const t of list) {
      const last = lines[lines.length - 1], gap = last ? t.u - last.u - last.w : 0;
      const same = last && near(last.v, t.v, 0.12 * t.size) && near(last.size, t.size, 0.6) && last.bold === t.bold && last.italic === t.italic && last.color === t.color && last.family === t.family;
      if (same && gap > -0.35 * t.size && gap < (t.apart ? 1.3 : 0.45) * t.size + Math.max(0, t.spacing)) {
        last.str += (gap > 0.13 * t.size + Math.max(0, t.spacing) || (t.apart && gap > 0.05 * t.size) ? ' ' : '') + t.str;
        last.w = t.u + t.w - last.u; last.seq = Math.max(last.seq, t.seq);
      } else if (same && near(t.u, last.u, 0.6) && t.str === last.str) last.bold = true; // printed twice, a little beside: bold
      else lines.push({ ...t });
    }
    for (const t of lines) out.push({ ...t, x: t.u * cos - t.v * sin, base: t.v * cos + t.u * sin, y: t.base - RISE * t.size, h: t.size * 0.925 });
  }
  return out.map((t) => (t.angle ? t : { ...t, y: t.base - RISE * t.size }));
}

/* ── values ───────────────────────────────────────────────────────────── */

const MONTHS = ['jan', 'feb', 'm[aä]r', 'apr', 'ma[iy]', 'jun', 'jul', 'aug', 'sep', 'o[ck]t', 'nov', 'de[cz]'];
/** Reads a value the way it is printed. Only what prints exactly the same again counts: { value, format, decimals? ... } or null. */
function valueOf(text, o) {
  const s = text.trim(), same = (value, format, more = {}) => { let p; try { p = formatValue(value, format, { ...o, ...more }); } catch { return null; } return String(p).replace(/[\u00a0\u202f]/g, ' ') === s ? { value, format, ...more } : null; };
  const comma = o.locale === 'de-DE', amount = s.match(/^(-?)\s*(€|\$|£|EUR|USD|GBP|CHF)?\s*(-?)(\d{1,3}(?:[.,' ]\d{3})+|\d+)([.,]\d+)?\s*(€|EUR|USD|GBP|CHF|%)?$/);
  if (amount) {
    const [, m1, before, m2, whole, part = '', after] = amount, n = Number(`${m1 || m2 ? '-' : ''}${whole.replace(/[.,' ]/g, '')}${part ? `.${part.slice(1)}` : ''}`), sign = before || after, decimals = part ? part.length - 1 : 0;
    if (!Number.isFinite(n) || (part && part[0] !== (comma ? ',' : '.'))) return null;
    if (sign === '%') return same(r2(n * 100) / 10000, 'percent') || same(n, 'number', { decimals });
    if (sign) return same(n, 'currency') || same(n, 'currency', { currencySymbol: sign, symbolPos: after ? 'after' : 'before' });
    return /^0\d/.test(whole) ? null : same(n, 'number', { decimals }) || null;
  }
  let d = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
  if (d) { const [day, month] = o.locale === 'en-US' ? [d[2], d[1]] : [d[1], d[2]]; return same(`${d[3]}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`, 'date'); }
  d = s.match(/^(?:(\d{1,2})\.? )?([A-Za-zä]+)\.? (?:(\d{1,2}), )?(\d{4})$/);
  const month = d ? MONTHS.findIndex((m) => new RegExp(`^${m}`, 'i').test(d[2])) : -1;
  if (month >= 0 && (d[1] || d[3])) return same(`${d[4]}-${String(month + 1).padStart(2, '0')}-${String(d[1] || d[3]).padStart(2, '0')}`, 'date_long');
  return null;
}

/** Language and currency of the document. */
function placeOf(lines) {
  const all = lines.map((l) => l.str).join('\n'), count = (re) => (all.match(re) || []).length;
  const de = count(/\b(Rechnung|Lieferschein|Angebot|Datum|Menge|Betrag|Seite|Kunden\w*|Bestell\w*|und|für|der|die)\b/gi), en = count(/\b(Invoice|Delivery|Quotation|Date|Quantity|Qty|Amount|Page|Customer|Order|and|for|the)\b/gi);
  // how numbers and dates are written says more than the words
  const german = 3 * count(/\d{1,3}(\.\d{3})*,\d{2}\b/g) + 3 * count(/\b\d{2}\.\d{2}\.\d{4}\b/g) + de, english = 3 * count(/\d{1,3}(,\d{3})*\.\d{2}\b/g) + 3 * count(/\b\d{1,2}\/\d{1,2}\/\d{4}\b/g) + en;
  const currency = [['EUR', /€|\bEUR\b/g], ['USD', /\$|\bUSD\b/g], ['GBP', /£|\bGBP\b/g], ['CHF', /\bCHF\b/g]].map(([c, re]) => [c, count(re)]).sort((a, b) => b[1] - a[1])[0];
  return { locale: german >= english && german ? 'de-DE' : currency[0] === 'USD' && currency[1] ? 'en-US' : 'en-GB', currency: currency[1] ? currency[0] : 'EUR', german: de > en };
}

/* ── tables ───────────────────────────────────────────────────────────── */

const COLUMNS = [
  [/^(pos(ition)?\.?|nr\.?|no\.?|#|lfd.*|line|zeile)$/i, 'pos'], [/^((art(ikel)?|mat(erial)?|prod(u[ck]t)?|item|part)\.?[ -]*(nr|nummer|no|number|code|id)\.?|sku|code|material)$/i, 'number'],
  [/^(artikel)?(bezeichnung|beschreibung)|^(artikel|leistung.*|description.*|item|items|product|produkt|service.*|details|text|waren?.*|goods.*)$/i, 'description'], [/^(menge|anz(ahl)?\.?|qty\.?|quantity|stück|stk\.?|units)$/i, 'quantity'],
  [/^(einheit|einh\.?|eh|me|unit|uom)$/i, 'unitLabel'], [/^(einzel-?\s*preis|e-?preis|ep|stückpreis|preis\b|unit price|price|rate)/i, 'unitPrice'], [/^(ust|mwst|steuer|vat|tax)\b/i, 'taxPercent'], [/^(rabatt|disc)/i, 'discount'],
  [/^(gesamt(preis|betrag)?|betrag|summe|gp|g-?preis|amount|total|line total|net(to)?)\b/i, 'amount'], [/^(datum|date)$/i, 'date'], [/^(fällig( am)?|fälligkeit|due( date)?)$/i, 'dueDate'], [/^(offen|offener betrag|open|open amount|outstanding)$/i, 'openAmount'], [/^(rechnung|rechnungsnr\.?|invoice( no\.?)?|beleg(nr\.?)?)$/i, 'invoiceNumber'],
  [/^(gewicht|weight)/i, 'weight'], [/^(std\.?|stunden|hours|hrs)$/i, 'hours']
];
/** Columns that only a list of goods or services has. */
const GOODS = new Set(['pos', 'number', 'description', 'quantity', 'unitLabel', 'unitPrice', 'amount', 'hours']);
const SUMS = /^(summe|gesamt|netto|brutto|zwischensumme|rechnungsbetrag|endbetrag|offener betrag|total|sub-?\s?total|net( amount| total| value)?$|gross|grand|amount due|balance|(zzgl\.?|incl\.?|inkl\.?|plus)? ?(\d+ ?%? ?)?(ust|mwst|mehrwertsteuer|umsatzsteuer|vat|tax))/i;
const slug = (s) => { const w = s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean); return w.map((p, i) => (i ? p[0].toUpperCase() + p.slice(1) : p)).join('').replace(/^\d+/, '').slice(0, 30); };

/** Lines of text that stand on the same height. */
const rowsOf = (lines) => { const out = []; for (const t of lines.slice().sort((a, b) => a.base - b.base || a.x - b.x)) { const r = out[out.length - 1]; if (r && near(r.base, t.base, 0.3 * t.size)) r.cells.push(t); else out.push({ base: t.base, cells: [t] }); } for (const r of out) r.cells.sort((a, b) => a.x - b.x); return out; };
const spanOf = (t) => [t.x, t.x + t.w];
const overlap = (a, b) => Math.min(a[1], b[1]) - Math.max(a[0], b[0]);

/** The tables of a page: a headline with titles that are common in one, or that looks different from the rows that stand below it. Takes what it uses out of the lists. */
function tablesOf(lines, shapes, o, names, skip = null) {
  const out = [], rows = rowsOf(lines.filter((t) => !t.angle)), used = new Set(), free = (t) => !used.has(t);
  const known = (t) => COLUMNS.find(([re]) => re.test(t.str))?.[1];
  for (let i = 0; i < rows.length; i++) {
    let head = rows[i].cells.filter(free);
    // what stands beside the table in another look is no part of it
    const lead = head.find(known) || head[0], alike = (t) => t.bold === lead.bold && t.color === lead.color && near(t.size, lead.size, 0.6);
    if (!lead) continue;
    head = head.slice(head.findIndex(alike), head.length - [...head].reverse().findIndex(alike));
    const size = lead.size, keys = head.filter(known).length, goods = head.filter((t) => GOODS.has(known(t))).length, zone = [head[0].x - 14, head[head.length - 1].x + head[head.length - 1].w + 14], inZone = (t) => free(t) && t.x + t.w / 2 > zone[0] && t.x + t.w / 2 < zone[1];
    if (head.length < 2 || (keys < 2 && head.length < 3) || head.some((t, k) => k && t.x < head[k - 1].x + head[k - 1].w)) continue;
    // titles in two lines
    let first = i + 1;
    if (rows[first] && rows[first].base - rows[i].base < 1.45 * size && rows[first].cells.filter(inZone).length && rows[first].cells.filter(inZone).every((t) => alike(t) && head.filter((h) => overlap(spanOf(h), spanOf(t)) > 0).length === 1) && rows[first].cells.filter(inZone).length < head.length) {
      head = head.map((h) => { const more = rows[first].cells.filter(inZone).find((t) => overlap(spanOf(h), spanOf(t)) > 0); return more ? { ...h, parts: [h, more], str: h.str.endsWith('-') && /^[a-zäöü]/.test(more.str) ? h.str.slice(0, -1) + more.str : `${h.str} ${more.str}`, x: Math.min(h.x, more.x), w: Math.max(h.x + h.w, more.x + more.w) - Math.min(h.x, more.x), base: more.base } : h; });
      first += 1;
    }
    const edges = head.map(spanOf), columnOf = (t) => {
      const s = spanOf(t), c = (s[0] + s[1]) / 2, off = edges.map((e) => Math.min(Math.abs(e[0] - s[0]), Math.abs(e[1] - s[1]), Math.abs((e[0] + e[1]) / 2 - c))), best = off.indexOf(Math.min(...off)), hit = edges.map((e, k) => (overlap(e, s) > 1 ? k : -1)).filter((k) => k >= 0);
      if (hit.length > 1) return -1;
      if (off[best] <= 2.5 && (!hit.length || hit[0] === best)) return best;
      if (hit.length) return hit[0];
      let k = -1; for (let q = 0; q < edges.length; q++) if (edges[q][0] <= s[0] + 2) k = q;
      return k < 0 ? 0 : k;
    };
    const items = [];
    /** a row with what it fills; null when something does not belong to a table */
    const read = (j) => {
      const cells = rows[j] ? rows[j].cells.filter(inZone) : [], at = cells.map(columnOf), filled = new Set(at), item = items[items.length - 1], above = item?.cells[0][0], start = cells[at.indexOf(0)];
      if (!cells.length || at.some((k) => k < 0) || cells.some((t) => SUMS.test(t.str) || t.size > size * 1.5 + 1)) return null;
      if (above && start && (!near(above.size, start.size, 0.6) || (items.length > 1 && above.bold !== start.bold && above.color !== start.color))) return null;
      return { base: rows[j].base, cells, at, filled, whole: filled.size >= Math.max(2, Math.ceil(head.length / 2)) && (filled.has(0) || (item ? !item.cells[0].length : filled.size >= head.length - 1)) };
    };
    let last = Math.max(...head.map((h) => h.base)), pitch = 0, before = [];
    for (let j = first; j < rows.length; j++) {
      if (!rows[j].cells.some(inZone)) continue;
      const r = read(j), d = rows[j].base - last, item = items[items.length - 1];
      if (!r || d > Math.max(4.2 * size, 2.3 * pitch)) break;
      if (!r.whole) {
        // a cell with several lines next to cells in the middle of the row: its first lines stand above them
        const next = read(j + 1) || {}, later = next.whole ? next : read(j + 2) || {};
        if (later.whole && later.base - r.base < Math.min(2.6 * size, d - 0.2 * size)) { before.push(r); last = r.base; continue; }
        // more lines of the entry above it
        if (before.length || !item || d > 1.9 * size || r.filled.size > Math.max(1, head.length / 2)) break;
        r.cells.forEach((t, k) => item.cells[r.at[k]].push(t)); item.end = last = r.base;
        continue;
      }
      if (r.filled.size < r.cells.length && r.cells.some((t, k) => k && r.at[k] === r.at[k - 1] && t.x - r.cells[k - 1].x - r.cells[k - 1].w > 1.6 * t.size)) break;
      if (item) pitch = pitch || r.base - item.base;
      const all = [...before, r];
      items.push({ start: all[0].base, base: r.base, end: r.base, cells: head.map((_, k) => all.flatMap((q) => q.cells.filter((_t, n) => q.at[n] === k))) });
      last = r.base; before = [];
    }
    if (skip?.has(head.map((t) => t.str).join('|'))) continue;
    const row1 = items[0]?.cells.flat() || [], styled = row1.length > 0 && ((head.every((t) => t.bold) && !row1.every((t) => t.bold)) || !row1.some((t) => t.color === lead.color) || shapes.some((s) => s.kind === 'rect' && s.fill && s.y < lead.base - 0.5 * size && s.y + s.h > lead.base && s.h < 5 * size && s.x <= head[0].x && s.x + s.w > head[head.length - 1].x));
    if (!items.length || (items.length < 2 && goods < 3)) continue;
    // without known titles only a list with numbers or dates in it, under titles that are none themselves
    if (keys < 2 && (!styled || head.some((t) => valueOf(t.str, o)) || !head.some((_, k) => items.every((it) => it.cells[k].length === 1 && valueOf(it.cells[k][0].str, o))))) continue;

    /* where it stands, and what belongs to it */
    const all = items.flatMap((it) => it.cells.flat()), texts = [...head.flatMap((h) => h.parts || [h]), ...all], bodySize = most(all.map((t) => t.size)), inner = [Math.min(...texts.map((t) => t.x)), Math.max(...texts.map((t) => t.x + t.w))], headBase = head[0].base;
    const back = shapes.filter((s) => s.kind === 'rect' && s.fill && s.h < 6 * size && s.y <= headBase - 0.4 * size && s.y + s.h >= headBase - 0.1 * size && head.some((h) => overlap(spanOf(h), [s.x, s.x + s.w]) > 0)), plate = back.length && boxOf(back).w > (inner[1] - inner[0]) * 0.8 ? boxOf(back) : null;
    const steps = items.slice(1).map((it, k) => it.start - items[k].end), step = steps.length ? Math.min(...steps) : 2.2 * bodySize;
    const bottom = items[items.length - 1].end + Math.max(step / 2 - 0.2555 * bodySize, 0.3 * bodySize), flat = shapes.filter((s) => s.kind === 'line' && !s.vertical && s.len > 3 && s.y > headBase - 2.4 * size && s.y < bottom + 6 && s.x >= inner[0] - 14 && s.x + s.len <= inner[1] + 14);
    const lineRows = groups(flat, (a, b) => near(a.y, b.y, 1)).map((g) => ({ y: median(g.map((s) => s.y)), x0: Math.min(...g.map((s) => s.x)), x1: Math.max(...g.map((s) => s.x + s.len)), color: most(g.map((s) => s.color)), lw: median(g.map((s) => s.lw)), g })).filter((l) => l.x1 - l.x0 > (inner[1] - inner[0]) * 0.75).sort((a, b) => a.y - b.y);
    const posts = shapes.filter((s) => s.kind === 'line' && s.vertical && s.len > 3 && s.y > headBase - 3 * size && s.y + s.len < bottom + 8 && s.x >= inner[0] - 14 && s.x <= inner[1] + 14), cells = shapes.filter((s) => s.kind === 'rect' && s.stroke && !back.includes(s) && s.y > headBase - 3 * size && s.y + s.h < bottom + 8 && s.h < 6 * step && s.x >= inner[0] - 14 && s.x + s.w <= inner[1] + 14 && texts.some((t) => inside(t, s, 2)));
    const wide = [plate, ...lineRows.map((l) => ({ x: l.x0, w: l.x1 - l.x0 })), cells.length ? boxOf(cells) : null].filter(Boolean), x0 = wide.length ? Math.min(inner[0], ...wide.map((w) => w.x)) : inner[0] - 4, x1 = wide.length ? Math.max(inner[1], ...wide.map((w) => w.x + w.w)) : inner[1] + 4;

    /* columns */
    const body = head.map((_, k) => items.flatMap((it) => it.cells[k])), lefts = head.map((h, k) => Math.min(h.x, ...body[k].map((t) => t.x))), rights = head.map((h, k) => Math.max(h.x + h.w, ...body[k].map((t) => t.x + t.w)));
    const align = head.map((h, k) => {
      const l = items.map((it) => it.cells[k][0]).filter(Boolean);
      if (!l.length) return 'left';
      const spread = (f) => Math.max(...l.map(f)) - Math.min(...l.map(f)), left = spread((t) => t.x), right = spread((t) => t.x + t.w), center = spread((t) => t.x + t.w / 2), fits = [['left', left, Math.abs(h.x - l[0].x)], ['right', right, Math.abs(h.x + h.w - l[0].x - l[0].w)], ['center', center, Math.abs(h.x + h.w / 2 - l[0].x - l[0].w / 2)]].filter(([, s]) => s < 1.2);
      return fits.length ? fits.sort((a, b) => a[2] - b[2])[0][0] : left <= right ? 'left' : 'right';
    });
    const postX = groups([...posts.map((s) => s.x), ...cells.flatMap((c) => [c.x, c.x + c.w])], (a, b) => near(a, b, 1.2)).map(median).sort((a, b) => a - b), pad = Math.max(2, Math.min(12, r2(align[0] === 'left' && wide.length ? lefts[0] - x0 : align[head.length - 1] === 'right' && wide.length ? x1 - rights[head.length - 1] : 4)));
    const cuts = [x0];
    for (let k = 1; k < head.length; k++) {
      const a = rights[k - 1], b = lefts[k], post = postX.find((p) => p > a - 2 && p < b + 2);
      cuts.push(post ?? (a + 2 * pad <= b ? (align[k] === 'left' ? b - pad : align[k - 1] === 'right' ? a + pad : (a + b) / 2) : (a + b) / 2));
    }
    cuts.push(x1);
    const taken = new Set(), columns = head.map((h, k) => {
      let name = known(h) || slug(h.str) || `column${k + 1}`;
      for (let n = 2; taken.has(name); n++) name = `${name.replace(/\d+$/, '')}${n}`;
      taken.add(name);
      const own = body[k], typed = items.map((it) => { const s = it.cells[k].map((t) => t.str).join(' '); return s ? valueOf(s, o) : null; }), some = typed.filter(Boolean), one = some[0], full = one && items.every((it, q) => !it.cells[k].length || (typed[q] && typed[q].format === one.format && typed[q].decimals === one.decimals && typed[q].currencySymbol === one.currencySymbol));
      items.forEach((it, q) => { const v = full ? typed[q]?.value : it.cells[k].reduce((s, t, n, l) => s + (n ? (near(t.base, l[n - 1].base, 0.3 * t.size) ? ' ' : '\n') : '') + t.str, ''); if (v !== undefined && v !== '') (it.data ??= {})[name] = v; });
      const { value: _v, ...format } = full ? one : {}, color = own.length && own.every((t) => t.color === own[0].color) ? own[0].color : null;
      return { label: h.str, binding: name, width: r2(cuts[k + 1] - cuts[k]), align: align[k], ...format, ...(own.length && own.every((t) => t.bold) ? { bold: true } : {}), color };
    });
    // the same lines in one cell: a description that was broken to fit is one text
    for (const c of columns) for (const it of items) if (typeof it.data?.[c.binding] === 'string' && it.data[c.binding].includes('\n')) { const l = it.data[c.binding].split('\n'), k = columns.indexOf(c), long = Math.max(...it.cells[k].map((t) => t.w)); if (it.cells[k].slice(0, -1).every((t) => t.w > long * 0.7) && l.length === it.cells[k].length) it.data[c.binding] = l.join(' '); }

    /* the look */
    const color = most([...all].reverse().map((t) => t.color)), family = most(all.map((t) => t.family)), bands = shapes.filter((s) => s.kind === 'rect' && s.fill && !back.includes(s) && s.y > headBase && s.y + s.h < bottom + 4 && s.h < 3.5 * step && s.h > 0.6 * bodySize && s.x >= x0 - 2 && s.x + s.w <= x1 + 2);
    const striped = bands.length && items.filter((it) => bands.some((b) => b.y < it.base - 0.3 * bodySize && b.y + b.h > it.base)).length, below = lineRows.filter((l) => l.y > headBase && l.y < items[0].start), between = lineRows.filter((l) => l.y > items[0].end && l.y < bottom + 4), rowLines = items.length > 1 ? between.length >= items.length - 1 : between.length > 0, grid = postX.length >= head.length - 1 && postX.length > 1;
    const rowHeight = r2(Math.max(bodySize * 1.25, step)), headHeight = plate ? plate.h : below.length ? 2 * (below[below.length - 1].y - headBase + 0.2555 * size) : rowHeight, top = plate ? plate.y : items[0].start - 0.2555 * bodySize - rowHeight / 2 - headHeight;
    const style = {
      ...(family ? { fontFamily: family } : {}), fontSize: bodySize, ...(color && color !== '#000000' ? { color } : {}), padding: pad, valign: 'middle', headerBold: head.every((h) => h.bold), headerSize: head[0].size, headerHeight: r2(Math.max(8, headHeight)),
      ...(back.length && typeof back[0].fill === 'string' ? { headerFill: back[0].fill } : {}), headerColor: head[0].color, ...(striped && striped < items.length ? { stripe: bands[0].fill } : {}),
      lines: grid || cells.length > head.length ? 'grid' : rowLines ? 'rows' : 'none', ...(rowLines || grid || cells.length ? { lineColor: (between[0] || lineRows[0] || {}).color || cells[0]?.stroke || posts[0]?.color || '#999999', lineWidth: Math.max(0.25, (between[0] || lineRows[0] || {}).lw || cells[0]?.lw || posts[0]?.lw || 0.5) } : {}),
      ...((!rowLines || grid) && below.length ? { headerLineWidth: Math.max(0.25, below[0].lw), headerLineColor: below[0].color } : {})
    };
    const binding = names.has('items') ? `items${names.size + 1}` : 'items';
    names.add(binding);
    const h = Math.max(...items.map((it) => it.end)) - items[0].start + rowHeight + headHeight;
    out.push({
      box: { x: x0, y: top, w: x1 - x0, h }, rows: items.map((it) => it.data || {}), binding, titles: head.map((t) => t.str).join('|'),
      window: { type: 'TABLE', binding, flow: true, grow: true, repeatHeader: true, x: r2(x0), y: r2(top), width: r2(x1 - x0), height: r2(h), rowHeight, tableStyle: style, columns: columns.map(({ color: c, ...col }) => ({ ...col, ...(c && c !== color ? { color: c } : {}) })) }
    });
    for (const t of texts) used.add(t);
    const gone = new Set([...back, ...bands, ...posts, ...cells, ...lineRows.filter((l) => l.y <= bottom + 4).flatMap((l) => l.g), ...flat.filter((s) => s.y < bottom - 1)]);
    for (let k = shapes.length - 1; k >= 0; k--) if (gone.has(shapes[k])) shapes.splice(k, 1);
  }
  for (let k = lines.length - 1; k >= 0; k--) if (used.has(lines[k])) lines.splice(k, 1);
  return out;
}

/* ── lines -> blocks ──────────────────────────────────────────────────── */

/** Lines below each other that look the same and stand at the same edge are one text. */
function blocksOf(lines, room) {
  const open = [], edge = { left: (t) => t.x, right: (t) => t.x + t.w, center: (t) => t.x + t.w / 2 };
  for (const t of lines.filter((l) => !l.angle).sort((a, b) => a.base - b.base || a.x - b.x)) {
    const fits = open.map((b) => {
      const l = b.lines[b.lines.length - 1], d = t.base - l.base;
      if (b.family !== t.family || !near(b.size, t.size, 0.3) || b.bold !== t.bold || b.italic !== t.italic || b.color !== t.color || d < 0.9 * t.size || d > 1.9 * t.size || (b.step && !near(d, b.step, 0.1 * t.size + 0.3))) return null;
      const sides = b.sides.filter((s) => near(edge[s](b.lines[0]), edge[s](t), s === 'center' ? 1 : 0.9));
      return sides.length ? { b, d, sides } : null;
    }).filter(Boolean).sort((a, b) => a.d - b.d)[0];
    if (fits) { fits.b.lines.push(t); fits.b.step = fits.b.step || fits.d; fits.b.sides = fits.sides; fits.b.seq = Math.max(fits.b.seq, t.seq); } else open.push({ ...t, lines: [t], sides: ['left', 'right', 'center'], step: 0 });
  }
  const all = open.map((b) => ({ ...b, ...boxOf(b.lines), y: b.lines[0].y, h: b.lines[b.lines.length - 1].base - b.lines[0].base + b.size * 0.925 }));
  return all.map((b) => {
    const others = all.filter((o) => o !== b), count = (f, v, t) => others.filter((o) => near(f(o), v, t)).length + room.filter((s) => near(f(s), v, t)).length, right = (o) => o.x + o.w;
    let align = b.lines.length > 1 ? b.sides[0] : 'left';
    if (b.lines.length === 1 && !others.some((o) => near(o.x, b.x, 0.9))) {
      const box = room.filter((s) => s.area && inside(b, s, 0.5) && near(s.x + s.w / 2, b.x + b.w / 2, 1.2) && b.x - s.x > 4).length || near(b.x + b.w / 2, room.width / 2, 1.2);
      align = box ? 'center' : count(right, right(b), 0.9) ? 'right' : 'left';
    }
    const long = Math.max(...b.lines.map((l) => l.w)), body = b.lines.slice(0, -1), ends = body.filter((l) => /[.!?:,]$/.test(l.str)).length, flows = body.length > 0 && align === 'left' && long > 170 && body.every((l) => l.w > long * 0.8) && ends <= body.length / 3 && !b.lines.some((l) => /^[•▪\-–*]|^\d+[.)] /.test(l.str));
    return { ...b, align, flows, long, justified: flows && body.length > 1 && body.every((l) => near(l.w, long, 1.2)) };
  });
}

/* ── fields ───────────────────────────────────────────────────────────── */

/** What it is: [words, where its fields are, kind of the template]. */
const KINDS = [
  [/^(zahlungserinnerung|mahnung|(payment )?reminder)\b/i, 'invoice', 'REMINDER'], [/^((commercial |proforma |tax )?invoice|(proforma-?)?rechnung|gutschrift|credit note)\b/i, 'invoice', 'INVOICE'], [/^(lieferschein|delivery note|packing (slip|list))\b/i, 'delivery', 'DELIVERY_NOTE'],
  [/^(angebot|quotation|quote|offer)\b/i, 'quotation', 'QUOTATION'], [/^(auftragsbestätigung|order confirmation)\b/i, 'order', 'ORDER_CONFIRMATION'], [/^(bestellung|purchase order)\b/i, 'order', 'PURCHASE_ORDER']
];
const FILES = { invoice: ['Rechnung', 'Invoice'], delivery: ['Lieferschein', 'Delivery-note'], quotation: ['Angebot', 'Quotation'], order: ['Bestellung', 'Order'] };
const kindOf = (lines) => lines.slice().sort((a, b) => b.size - a.size).map((l) => KINDS.find(([re]) => re.test(l.str))).find(Boolean) || [null, 'document', null];
const WORDS = [
  [/^(rechnungs|beleg|lieferschein|angebots|dokument)?-?(nummer|nr\.?|no\.?)$|^(rechnung|lieferschein|angebot|beleg)s?[ -]*(nr|no|nummer)\.?$|^(invoice|document|quotation|quote|delivery note|receipt)( (no|number|nr)\.?| ?#)$/i, 'DOC.number'],
  [/^(rechnungs|beleg|angebots|liefers?chein|druck)?-?datum$|^((invoice|document|issue|quotation) )?date$|^date of issue$/i, 'DOC.date'], [/^(fällig(keit)?( am)?|fälligkeits-?datum|zahlbar bis|zahlungsziel|due( date)?|payable (by|until)|payment due)$/i, 'DOC.dueDate'],
  [/^(liefer|leistungs)-?datum$|^(delivery|service) date$|^geliefert am$/i, 'DOC.deliveryDate'], [/^(kunden|kd\.?|debitoren)[ -]*(nummer|nr|no)\.?$|^customer( (no|number|id)\.?)?$|^client (no|number|id)\.?$/i, 'buyer.number'],
  [/^(ihre )?bestell(ung|nummer|-?nr\.?)?$|^bestellung (nr\.?|vom)$|^(your |purchase )?order( (no|number)\.?)?$|^po( (no|number)\.?| ?#)?$|^(ihre|your) (referenz|reference)$/i, 'DOC.poNumber'], [/^auftrags?[ -]*(nummer|nr)\.?$|^(sales )?order (no|number)\.?$/i, 'order.number'],
  [/^(ihr )?(ansprechpartner(in)?|sachbearbeiter(in)?)$|^(your )?contact( person)?$/i, 'seller.contactName'], [/^projekt(nummer|nr\.?)?$|^project( (no|number)\.?)?$/i, 'project.number'],
  [/^(netto(betrag|summe)?|summe netto|gesamt netto|zwischensumme|net( amount| total)?|total net|sub-?\s?total)$/i, 'totals.net'], [/^(zzgl\.? |plus )?(\d+([.,]\d+)? ?% ?)?(ust|mwst|mehrwertsteuer|umsatzsteuer|vat|tax|sales tax)\.?( ?\(?\d+([.,]\d+)? ?%\)?)?$/i, 'totals.tax'],
  [/^(gesamt(betrag|summe)?|rechnungs(betrag|summe)|endbetrag|brutto(betrag)?|summe( brutto)?|zahlbetrag|(grand |invoice )?total( amount| due| gross)?|gross( amount)?|amount due|balance due)$/i, 'totals.gross']
];
const ZIP = [/^(?:[A-Z]{1,2}-)?(\d{5}) ([\p{L}][\p{L} .\-()/]+)$/u, /^([A-Z]{1,2}\d[\dA-Z]? \d[A-Z]{2}) ([\p{L}][\p{L} .-]+)$/u, /^(\d{4}) ([\p{L}][\p{L} .-]+)$/u];

/** Turns known labels into fields. Everything prints the same as before, now from the sample data. */
function fieldsIn(blocks, data, o, limit) {
  const { doc, taken, who } = o, pathOf = (label) => { const hit = WORDS.find(([re]) => re.test(label.replace(/[:\s]+$/, '').trim())); return hit ? (who === 'supplier' && hit[1] === 'DOC.poNumber' ? 'order.number' : hit[1].replace('DOC', doc)) : null; };
  const put = (path, text) => {
    if (taken.has(path)) return null;
    const v = valueOf(text, o), number = /(\.n|N)(umber|ame)$/.test(path); // "10422" is a name, not an amount
    if (number ? !(/ame$/.test(path) ? /^[\p{Lu}][^\d]{3,40}$/u : /^(?=.*\d)[\w./-]+( [\w./-]+)?$/).test(text) : !v) return null;
    taken.add(path);
    path.split('.').reduce((at, k, i, l) => (i === l.length - 1 ? (at[k] = number ? text : v.value) : (at[k] ??= {})), data);
    const f = number ? '' : v.format === 'number' ? ` | number:${v.decimals}` : ` | ${v.format}`;
    return number || !v.currencySymbol ? `{{${path}${f}}}` : null;
  };
  // who it is for: the lowest address in the upper part of the page
  const zipIn = (b) => b.lines.findIndex((l) => ZIP.some((re) => re.test(l.str)));
  /** the name may stand above the rest in another look */
  const nameOver = (b) => blocks.find((n) => n !== b && n.lines.length === 1 && near(n.x, b.x, 1.2) && b.lines[0].base - n.base > 0.8 * b.size && b.lines[0].base - n.base < 2.2 * Math.max(b.size, n.size) && /\p{L}{2}/u.test(n.lines[0].str) && !/:$/.test(n.lines[0].str) && n.size >= b.size - 0.3);
  /** "Bill to" and "Ship from" say who it is */
  const score = ({ b, over }) => {
    const top = over || b, label = blocks.filter((n) => n !== b && n !== over && n.lines.length === 1 && n.y < top.y && top.y - n.y < 3.2 * b.size && n.x < top.x + 60 && n.x + n.w > top.x - 24).sort((a, c) => c.y - a.y)[0]?.lines[0].str || '', supplier = /^(supplier|vendor|lieferant)\b/i.test(label);
    return who === 'supplier' && supplier ? 3 : supplier || /^(ship(ped)? from|from|absender|sender|seller|verkäufer)\b/i.test(label) ? -9 : /^(bill|billed|invoiced?|sold) to\b|^(rechnung|kunde|empfänger|customer|recipient)/i.test(label) ? 2 : /^(ship|deliver|liefer)/i.test(label) ? 1 : 0;
  };
  const found = blocks.filter((b) => b.y < limit && !b.flows && zipIn(b) >= 1).map((b) => ({ b, over: nameOver(b), z: zipIn(b) })).filter((a) => a.z + (a.over ? 1 : 0) >= 2).map((a) => ({ ...a, score: score(a) })).filter((a) => a.score > -9).sort((a, c) => c.score - a.score || (near(a.b.y, c.b.y, 14) ? a.b.x - c.b.x : c.b.y - a.b.y))[0];
  if (found) {
    const { b, over, z } = found, L = b.lines.map((l) => l.str), [, zip, city] = ZIP.map((re) => L[z].match(re)).find(Boolean), set = (key, v) => { (data[who] ??= {})[key] = v; return `{{${who}.${key}}}`; };
    b.texts = L.slice();
    if (over) over.texts = [set('name', over.lines[0].str)]; else b.texts[0] = set('name', L[0]);
    if (z >= (over ? 2 : 3)) b.texts[over ? 0 : 1] = set('contactName', L[over ? 0 : 1]);
    b.texts[z - 1] = set('street', L[z - 1]); b.texts[z] = `${set('zip', zip)} ${set('city', city)}`;
  }
  const values = blocks.filter((b) => b !== found?.b && b !== found?.over);
  for (const b of values) {
    b.texts = b.lines.map((l) => {
      const pair = l.str.match(/^([^:]{2,34}):\s*(\S.*)$/), path = pair && pathOf(pair[1]), head = l.str.match(/^(.{5,24}?)\s+(?:(?:nr|no|nummer|number)\.?:?\s*)?((?=\S*\d)[A-Z0-9][\w./-]*)$/i);
      if (path) { const f = put(path, pair[2].trim()); if (f) return l.str.slice(0, l.str.length - pair[2].length) + f; }
      if (head && KINDS.some(([re]) => re.test(head[1])) && !/\d/.test(head[1])) { const f = put(`${doc}.number`, head[2]); if (f) return l.str.slice(0, l.str.length - head[2].length) + f; }
      return l.str;
    });
  }
  // the label stands to the left of its value, in a text of its own
  for (const b of values) b.lines.forEach((l, i) => {
    const path = pathOf(l.str);
    if (!path || b.texts[i] !== l.str) return;
    const rest = values.filter((v) => v !== b).flatMap((v) => v.lines.map((q, k) => ({ v, q, k }))).filter(({ v, q, k }) => v.texts[k] === q.str);
    // or above it
    const beside = rest.filter(({ q }) => near(q.base, l.base, 0.35 * l.size) && q.x > l.x + l.w - 1 && q.x - l.x - l.w < 320).sort((a, c) => a.q.x - c.q.x).slice(0, 1);
    const below = b.lines.length > 1 ? [] : rest.filter(({ q }) => { const d = q.base - l.base; return d > 0.5 * l.size && d < 2.6 * Math.max(l.size, q.size) && (near(q.x, l.x, 2.5) || (near(q.x + q.w, l.x + l.w, 2.5)) || (q.x > l.x + l.w / 2 && q.x - l.x < 200 && d < 1.9 * l.size)); }).sort((a, c) => a.q.base - c.q.base || a.q.x - c.q.x).slice(0, 2);
    for (const c of [...beside, ...below]) { const f = pathOf(c.q.str) ? null : put(path, c.q.str); if (f) { c.v.texts[c.k] = f; break; } }
  });
}

/* ── the page ─────────────────────────────────────────────────────────── */

/** The format of a page: one of the known ones, or a size of its own. */
function pageFor(w, h) {
  for (const [format, [a, b]] of Object.entries(PAGE_FORMATS)) {
    if (near(w, a, 4) && near(h, b, 4)) return { format, orientation: 'portrait' };
    if (near(w, b, 4) && near(h, a, 4)) return { format, orientation: 'landscape' };
  }
  const side = (v) => Math.max(40, Math.min(5000, r2(v)));
  return { format: 'CUSTOM', width: side(w), height: side(h) };
}

const asPath = (s) => {
  const { x, y, w, h } = s, k = 0.5523, cx = x + w / 2, cy = y + h / 2;
  if (s.kind === 'ellipse') return [['M', x + w, cy], ['C', x + w, cy + (k * h) / 2, cx + (k * w) / 2, y + h, cx, y + h], ['C', cx - (k * w) / 2, y + h, x, cy + (k * h) / 2, x, cy], ['C', x, cy - (k * h) / 2, cx - (k * w) / 2, y, cx, y], ['C', cx + (k * w) / 2, y, x + w, cy - (k * h) / 2, x + w, cy], ['Z']];
  return s.kind === 'line' ? [['M', s.x, s.y], ['L', s.vertical ? s.x : s.x + s.len, s.vertical ? s.y + s.len : s.y]] : [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']];
};
const flat = (f) => (f && typeof f === 'object' ? f.stops[0].color : f);

/** Lines and areas that were drawn in pieces, cell by cell, are one again. */
function unbroken(items) {
  const out = [];
  for (const s of items) {
    const line = s.kind === 'line', box = s.kind === 'rect' && typeof s.fill === 'string' && !s.stroke && !s.radius, last = (line || box) && out.find((o) => o.kind === s.kind && (line
      ? o.vertical === s.vertical && o.color === s.color && o.dash === s.dash && o.alpha === s.alpha && near(o.lw, s.lw, 0.1) && (s.vertical ? near(o.x, s.x, 0.3) && s.y < o.y + o.len + 0.6 && o.y < s.y + s.len + 0.6 : near(o.y, s.y, 0.3) && s.x < o.x + o.len + 0.6 && o.x < s.x + s.len + 0.6)
      : o.fill === s.fill && !o.stroke && !o.radius && o.alpha === s.alpha && ((near(o.y, s.y, 0.3) && near(o.h, s.h, 0.3) && (near(o.x + o.w, s.x, 0.6) || near(s.x + s.w, o.x, 0.6))) || (near(o.x, s.x, 0.3) && near(o.w, s.w, 0.3) && (near(o.y + o.h, s.y, 0.3) || near(s.y + s.h, o.y, 0.3))))));
    if (!last) { out.push({ ...s }); continue; }
    last.seq = Math.max(last.seq, s.seq);
    if (line) { const k = s.vertical ? 'y' : 'x', end = Math.max(last[k] + last.len, s[k] + s.len); last[k] = Math.min(last[k], s[k]); last.len = r2(end - last[k]); } else Object.assign(last, Object.fromEntries(Object.entries(boxOf([last, s])).map(([k, v]) => [k, r2(v)])));
  }
  return out;
}

/** Logos, bar codes and other drawings become pictures. */
function pictured(items) {
  const box = (s) => (s.kind === 'line' ? { ...s, w: s.vertical ? s.lw : s.len, h: s.vertical ? s.len : s.lw } : s), list = items.filter((s) => s.kind !== 'text' && s.kind !== 'image').map((s) => ({ s, ...box(s), kind: s.kind })), drawn = new Set();
  // many bars of the same height, or a field of little squares
  for (const g of groups(list.filter((b) => (b.w < 7 && b.h > 8 && b.h < 130 && (b.s.fill || b.s.vertical))), (a, b) => near(a.y, b.y, 0.6) && near(a.h, b.h, 0.8))) if (g.length >= 16) g.forEach((b) => drawn.add(b));
  const dots = list.filter((b) => b.w < 7.5 && b.h < 7.5 && b.s.kind === 'rect' && b.s.fill && !drawn.has(b));
  if (dots.length >= 30 && dots.length < 4000) for (const g of groups(dots, (a, b) => touch(a, b, 1))) if (g.length >= 30) g.forEach((b) => drawn.add(b));
  for (const b of list) if (b.kind === 'drawing') drawn.add(b);
  if (!drawn.size) return items;
  const out = items.filter((s) => s.kind === 'text' || s.kind === 'image'), many = drawn.size > 1500;
  let sets = many ? [[...drawn]] : [];
  for (const gap of many ? [] : [5, 14, 40]) { sets = groups([...drawn], (a, b) => touch(a, b, a.s.letters || b.s.letters ? gap / 2 : gap)); if (sets.length <= 40) break; }
  const rest = [];
  for (const b of list) if (!drawn.has(b)) { const home = sets.find((g) => { const o = boxOf(g); return b.w * b.h < o.w * o.h * 1.02 && o.w < 260 && inside(b, o, 1.5); }); if (home) home.push(b); else rest.push(b.s); }
  sets = sets.filter((g) => { const o = boxOf(g); return o.w > 0.5 && o.h > 0.5; });
  for (const g of sets) {
    const o = boxOf(g), scale = Math.min(g.length > 30 && !g.some((b) => b.kind === 'drawing') ? 8 : 6, 1600 / Math.max(o.w, o.h));
    const shapes = g.sort((a, b) => a.s.seq - b.s.seq).flatMap(({ s }) => s.shapes || [{ path: asPath(s), ...(s.kind === 'line' ? { stroke: s.color, lineWidth: s.lw } : { ...(s.fill ? { fill: flat(s.fill) } : {}), ...(s.stroke ? { stroke: s.stroke, lineWidth: s.lw } : {}) }), alpha: s.alpha }]);
    out.push({ kind: 'image', seq: Math.max(...g.map((b) => b.s.seq)), x: r2(o.x), y: r2(o.y), w: r2(o.w), h: r2(o.h), picture: draw(shapes, o, scale), drawn: true });
  }
  return [...out, ...rest];
}

/** Two lines of a paragraph: a word that was divided at the end is one word again, an address on the web keeps its hyphen. */
const joined = (a, l) => (/[\wäöüß]-$/.test(a) && /^[\wäöü]/.test(l) ? (/[./@\d][^ ]*-$|-[^ ]*-$/.test(a) || /^[^ ]*[./@]\w/.test(l) || !/^[a-zäöü]/.test(l) ? a + l : a.slice(0, -1) + l) : `${a} ${l}`);

/** One element for a shape, a picture or a text. */
function elementFor(s, id) {
  const look = { ...(s.alpha ? { opacity: s.alpha } : {}) }, border = s.stroke ? { borderColor: s.stroke, borderWidth: Math.max(0.25, s.lw), ...(s.dash ? { borderStyle: s.dash } : {}) } : {};
  if (s.kind === 'image') return { id, type: 'IMAGE', x: s.x, y: s.y, width: r2(s.w), height: r2(s.h), fit: 'contain', ...look };
  if (s.kind === 'line') return { id, type: 'LINE', x: s.x, y: s.y, ...(s.vertical ? { orientation: 'vertical', height: s.len } : { width: s.len }), thickness: Math.max(0.25, s.lw), color: s.color, ...(s.dash ? { lineStyle: s.dash } : {}), ...look };
  if (s.kind !== 'text') return { id, type: s.kind === 'ellipse' ? 'ELLIPSE' : 'RECTANGLE', x: s.x, y: s.y, width: s.w, height: s.h, ...(s.fill ? { fill: s.fill } : {}), ...border, ...(s.radius ? { cornerRadius: s.radius } : {}), ...look };
  const type = { fontSize: r2(Math.max(3, s.size)), ...(s.family ? { fontFamily: s.family } : {}), ...(s.bold ? { bold: true } : {}), ...(s.italic ? { italic: true } : {}), ...(s.color && s.color !== '#000000' ? { color: s.color } : {}), ...(s.spacing && Math.abs(s.spacing) > 0.08 && s.str.length > 2 ? { letterSpacing: s.spacing } : {}), ...look };
  if (s.angle) {
    // turned around its middle
    const rad = (s.angle * Math.PI) / 180, h = s.size * 0.925, w = s.w + 2, up = RISE * s.size - h / 2, cx = s.x + (Math.cos(rad) * s.w) / 2 + Math.sin(rad) * up, cy = s.base + (Math.sin(rad) * s.w) / 2 - Math.cos(rad) * up;
    return { id, type: 'TEXT', x: r2(cx - w / 2), y: r2(cy - h / 2), width: r2(w), text: s.str, rotation: s.angle, ...type };
  }
  const lines = s.texts || s.lines.map((l) => l.str), text = s.flows ? lines.reduce(joined) : lines.join('\n');
  const wide = s.align === 'right' || s.align === 'center' ? s.w * 1.25 + 6 : s.flows ? s.long * 1.015 + 1 : undefined, x = s.align === 'right' ? s.x + s.w - wide : s.align === 'center' ? s.x + s.w / 2 - wide / 2 : s.x;
  return { id, type: 'TEXT', x: r2(x), y: r2(s.y), ...(wide ? { width: r2(wide) } : {}), text, ...(s.flows ? { overflow: 'wrap' } : {}), ...(s.align !== 'left' ? { alignment: s.align } : s.justified ? { alignment: 'justify' } : {}), ...(s.step ? { lineHeight: Math.round((s.step / s.size) * 1000) / 1000 } : {}), ...type };
}

const PAGE_OF = /(\bSeite|\bPage|\bBlatt|\bS\.)(\s*)(\d+)(\s*(?:von|of|\/)\s*)(\d+)/i;

/** What a page is made of: tables, elements and, for a scan, the picture of the whole page. */
function arrange(page, n, count, o, data, names) {
  const W = page.width, H = page.height;
  let items = page.items.filter((s) => s.kind !== 'rect' || s.w > 0.5 || s.h > 0.5), background = null, scan = null;
  const paper = items.find((s) => s.kind === 'rect' && s.fill && !s.stroke && s.w > W * 0.97 && s.h > H * 0.97);
  if (paper) { background = paper.fill; items = items.filter((s) => s !== paper && !(s.kind === 'rect' && s.seq < paper.seq)); }
  const whole = items.find((s) => s.kind === 'image' && s.w * s.h > W * H * 0.75);
  if (whole && items.filter((s) => s.kind === 'text').length < 4) { scan = whole; items = items.filter((s) => s !== whole); }
  items = pictured(items);
  const lines = linesOf(items.filter((s) => s.kind === 'text')), shapes = items.filter((s) => s.kind !== 'text');
  // the same titles several times: tables inside of the rows of another one, which stay as they are
  const titles = tablesOf(lines.slice(), shapes.slice(), o, new Set(names)).map((t) => t.titles), tables = tablesOf(lines, shapes, o, names, new Set(titles.filter((t, k) => titles.indexOf(t) !== k)));
  for (const t of tables) data[t.binding] = t.rows;
  shapes.splice(0, shapes.length, ...unbroken(shapes));
  const room = [...shapes.filter((s) => s.kind === 'rect' || s.kind === 'ellipse').map((s) => ({ ...s, area: true })), ...shapes.filter((s) => s.kind === 'line' && !s.vertical && s.len > W * 0.15).map((s) => ({ x: s.x, y: s.y, w: s.len, h: 0 })), ...tables.map((t) => ({ ...t.box, w: t.box.w - t.window.tableStyle.padding }))];
  room.width = W;
  const blocks = blocksOf(lines, room);
  fieldsIn(blocks, data, o, n > 1 ? 0 : tables.length ? Math.min(H * 0.55, tables[0].box.y) : H * 0.45);
  for (const b of blocks) b.texts = (b.texts || b.lines.map((l) => l.str)).map((t) => t.replace(PAGE_OF, (all, a, g1, p, g2, q) => (Number(p) === n && Number(q) === count ? `${a}${g1}{{page}}${g2}{{pages}}` : all)).replace(/^(Seite|Page|Blatt)(\s*:?\s*)(\d+)$/i, (all, a, g, p) => (Number(p) === n ? `${a}${g}{{page}}` : all)));
  const list = [...shapes.map((s) => ({ ...s, ...(s.kind === 'line' ? { w: s.vertical ? s.lw : s.len, h: s.vertical ? s.len : s.lw } : {}), part: s })), ...blocks.map((b) => ({ ...b, kind: 'text', part: { ...b, kind: 'text' } })), ...lines.filter((t) => t.angle).map((t) => { const tall = Math.abs(Math.sin((t.angle * Math.PI) / 180)) * t.w, wide = Math.abs(Math.cos((t.angle * Math.PI) / 180)) * t.w; return { ...t, kind: 'text', x: t.angle > 0 ? t.x - t.size : t.x, y: t.angle > 0 ? t.base : t.base - tall, w: wide + t.size, h: tall + t.size, part: { ...t, kind: 'text' } }; })].sort((a, b) => a.seq - b.seq);
  return { W, H, background, scan, tables, list: list.slice(0, MAX_ELEMENTS), cut: Math.max(0, list.length - MAX_ELEMENTS) };
}

const letter = (i) => (i < 26 ? '' : String.fromCharCode(64 + Math.floor(i / 26))) + String.fromCharCode(65 + (i % 26));

async function importPdf(buffer, keep) {
  const pdf = await readPdf(buffer), first = pdf.pages[0], page = pageFor(first.width, first.height), data = {}, names = new Set(), windows = [];
  const words = pdf.pages.flatMap((p) => linesOf(p.items.filter((s) => s.kind === 'text'))), [, doc, documentType] = kindOf(words), o = { ...placeOf(words), doc, who: documentType === 'PURCHASE_ORDER' ? 'supplier' : 'buyer', taken: new Set() }, stats = { pages: pdf.count, texts: 0, tables: 0, pictures: 0, shapes: 0, scan: 0, left: 0 };
  const pages = pdf.pages.map((p, i) => arrange(p, i + 1, pdf.count, o, data, names));
  stats.left = pages.reduce((a, p, i) => a + p.cut + pdf.pages[i].lost.texts + pdf.pages[i].lost.pictures, 0);
  while (pages.length > 1 && !pages[pages.length - 1].list.length && !pages[pages.length - 1].tables.length && !pages[pages.length - 1].scan) pages.pop();
  const seen = new Map(), stored = async (name, picture) => {
    const png = encodePng(picture.width, picture.height, picture.rgba), id = png.toString('base64', 0, 60) + png.length;
    if (!seen.has(id)) seen.set(id, keep ? { assetId: await keep(name, png) } : { url: `data:image/png;base64,${png.toString('base64')}` });
    return seen.get(id);
  };

  // what stands at the same place on every page is there once, for all of them
  const sign = (s) => `${s.kind}|${Math.round(s.x / 2)}|${Math.round(s.y / 2)}|${s.kind === 'text' ? (s.part.lines || [s.part]).map((l) => l.str).join(' ').replace(/\d+/g, '#') : `${Math.round(s.w)}|${Math.round(s.h)}`}`;
  if (pdf.count > pdf.pages.length) stats.first = pdf.pages.length;
  const all = pages.length, every = new Set(all > 1 ? pages[0].list.filter((s) => s.y + s.h < pages[0].H * 0.25 || s.y > pages[0].H * 0.8).map(sign).filter((k) => pages.every((p) => p.list.some((s) => sign(s) === k))) : []);
  for (const p of pages.slice(1)) p.list = p.list.filter((s) => !every.has(sign(s)));
  // a list that goes on over several pages is one table, and what stands below its end follows it
  for (let i = 1; i < pages.length; i++) {
    const p = pages[i], home = pages[i - 1], t = p.tables[0], last = home.tables[home.tables.length - 1];
    if (!t || !last || t.titles !== last.titles) continue;
    data[last.binding].push(...t.rows); delete data[t.binding];
    const end = t.box.y + t.box.h, low = Math.min(home.H * 0.93, ...home.list.filter((s) => s.y > home.H * 0.8 && every.has(sign(s))).map((s) => s.y - 6)), below = [...p.list.filter((s) => s.y + s.h / 2 > end - 2), ...p.tables.slice(1).map((n) => n.box)];
    const b = below.length ? boxOf(below) : { y: end, h: 0 }, { rowHeight, tableStyle } = last.window, rows = Math.max(1, Math.floor((low - last.box.y - tableStyle.headerHeight - (b.y - end) - b.h) / rowHeight)), high = r2(Math.min(last.box.h, tableStyle.headerHeight + rows * rowHeight)), by = last.box.y + high - end;
    last.box.h = last.window.height = high;
    for (const s of below) { s.y += by; if (s.part) { s.part.y += by; if (s.part.base !== undefined) s.part.base += by; } }
    for (const n of p.tables.slice(1)) { n.window.y = r2(n.box.y); home.tables.push(n); }
    home.list = [...home.list.filter((s) => s.y + s.h / 2 < last.box.y + 2 || every.has(sign(s)) || s.h > home.H * 0.6), ...below.filter((s) => s.part)];
    pages.splice(i, 1); i -= 1;
  }
  const add = (w) => windows.push({ id: letter(windows.length), ...w });
  const section = async (list, more) => {
    if (!list.length) return;
    const b = boxOf(list), x = r2(Math.max(0, Math.min(b.x, pages[0].W - 20))), y = r2(Math.max(0, Math.min(b.y, pages[0].H - 10))), count = {}, elements = [];
    for (const s of list) {
      const type = s.kind === 'image' ? 'image' : s.kind === 'text' ? 'text' : s.kind, el = elementFor(s.part, `${type}${(count[type] = (count[type] || 0) + 1)}`);
      if (s.kind === 'image') { Object.assign(el, await stored(s.part.drawn ? 'drawing' : 'picture', s.part.picture)); stats.pictures += 1; } else if (s.kind === 'text') stats.texts += 1; else stats.shapes += 1;
      elements.push({ ...el, x: r2(el.x - x), y: r2(el.y - y) });
    }
    const right = Math.max(...elements.map((e) => e.x + (e.width || 0)), b.x + b.w - x);
    add({ type: 'FREE_SECTION', ...more, x, y, width: r2(Math.max(20, Math.min(right, pages[0].W - x))), height: r2(Math.max(10, Math.min(b.h, pages[0].H - y))), elements });
  };

  for (const [i, p] of pages.entries()) {
    const at = i ? { page: i + 1 } : {}, low = Math.max(p.H * 0.87, ...p.tables.map((t) => t.box.y + t.box.h)), mine = p.list.filter((s) => !every.has(sign(s))), common = i ? [] : p.list.filter((s) => every.has(sign(s)));
    const isFoot = (s) => s.y >= low - 2 && s.h < p.H * 0.13, foot = all > 1 ? [] : mine.filter(isFoot), lines = foot.length ? mine.filter((s) => s.kind === 'line' && !foot.includes(s) && s.y < low && s.y > low - 14) : [];
    const own = mine.filter((s) => !foot.includes(s) && !lines.includes(s)), tall = own.filter((s) => s.h > p.H * 0.6 && s.kind !== 'text'), rest = own.filter((s) => !tall.includes(s)), behind = rest.filter((s) => p.tables.some((t) => s.y < t.box.y + t.box.h - 2 && s.y + s.h > t.box.y + 2));
    await section(tall, { auto: true, ...at });
    await section(common.filter((s) => s.y + s.h / 2 < p.H / 2), { type: 'HEADER', repeatOnEveryPage: true });
    await section(behind, { auto: true, ...at });
    let top = -Infinity;
    for (const t of [...p.tables.sort((a, b) => a.box.y - b.box.y), null]) {
      const end = t ? t.box.y + 2 : Infinity, band = rest.filter((s) => !behind.includes(s) && s.y + s.h > top && s.y + s.h / 2 <= end && s.y + s.h / 2 > top);
      await section(band, { auto: true, ...at });
      if (t) { add({ ...t.window, name: o.german ? 'Positionen' : 'Items', ...at }); stats.tables += 1; top = t.box.y + t.box.h - 2; }
    }
    await section([...lines, ...foot, ...common.filter((s) => s.y + s.h / 2 >= p.H / 2)], { type: 'FOOTER', repeatOnEveryPage: true });
  }

  if (!windows.length && !pages.some((p) => p.scan)) throw Object.assign(new Error('nothing on the pages'), { name: 'EmptyPdf' });
  /** a scanned page as a picture that fills the page and cannot be moved by accident */
  const sheetOf = async (p, n) => ({ id: letter(windows.length), type: 'FREE_SECTION', locked: true, x: 0, y: 0, width: r2(pages[0].W), height: r2(pages[0].H), ...(n > 1 ? { page: n } : {}), elements: [{ id: 'scan', type: 'IMAGE', x: 0, y: 0, width: r2(pages[0].W), height: r2(pages[0].H), fit: 'stretch', ...await stored('letterhead', p.scan.picture) }] });
  for (const [i, p] of pages.entries()) if (i && p.scan) windows.unshift(await sheetOf(p, i + 1));
  const scan = pages[0].scan ? await stored('letterhead', pages[0].scan.picture) : null;
  if (scan) stats.scan = 1;
  if (scan && !scan.assetId) windows.unshift(await sheetOf(pages[0], 1));
  const edge = (side) => { const all = pages[0].list.filter((s) => s.kind === 'text' || s.kind === 'line').concat(pages[0].tables.map((t) => t.box)); if (!all.length) return 42.52; const b = boxOf(all), v = side === 'left' ? b.x : side === 'right' ? pages[0].W - b.x - b.w : side === 'top' ? b.y : pages[0].H - b.y - b.h; return r2((Math.round((Math.max(8, Math.min(v, pages[0].W * 0.15)) / MM) * 2) / 2) * MM); }; // half millimetres
  const layout = {
    page: { ...page, margin: { top: edge('top'), right: edge('right'), bottom: edge('bottom'), left: edge('left') }, ...(pages[0].background && pages[0].background !== '#ffffff' ? { background: pages[0].background } : {}), ...(scan?.assetId ? { picture: scan.assetId, ...(pages.length > 1 ? { pictureFirstOnly: true } : {}) } : {}) },
    ...(pages.length > 1 ? { pageCount: pages.length } : {}), windows
  };
  if (o.currency !== 'EUR' && Object.keys(data).length) data.currency = o.currency;
  // the most important things first
  const sorted = [doc, 'order', 'project', 'buyer', 'supplier', 'seller', ...names, 'totals', 'currency'].filter((k, i, l) => data[k] !== undefined && l.indexOf(k) === i);
  return { layout, data: Object.fromEntries(sorted.map((k) => [k, data[k]])), locale: o.locale, documentType, fileNamePattern: data[doc]?.number ? `${FILES[doc]?.[o.german ? 0 : 1] || 'Document'}-{${doc}.number}.pdf` : null, stats };
}

module.exports = { importPdf };
