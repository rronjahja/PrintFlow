'use strict';

/**
 * zugferd.js · ZUGFeRD 2.3 / Factur-X 1.0.7 e-invoice engine.
 *
 * Turns a template's `layout.einvoice` mapping + the request payload into:
 *   1. a normalized invoice model            (buildModel)
 *   2. an EN 16931 preflight report          (preflight)   BR / BR-CO / BR-DE / BR-AE / BR-IC / BR-G / BR-E rules
 *   3. UN/CEFACT CII XML                     (buildXml)    schema-ordered, KoSIT-clean
 *   4. the PDF/A-3 embedding pieces          (attachmentFor, facturXmp)
 *
 * Supported beyond the basics:
 *   · Credit notes and corrections (UNTDID 1001 type codes 381 / 384, and
 *     friendly values like "CREDIT" that normalize to the right code)
 *   · VAT categories S, Z, E (exempt), AE (reverse charge), K (intra-community),
 *     G (export outside the EU), each with the exemption reason text/code the
 *     schematron demands (BT-120 / BT-121, defaults overridable)
 *   · Document-level allowances and charges, BG-20 / BG-21 (discounts,
 *     surcharges, shipping), correctly folded into every per-rate VAT basis
 *   · Prepaid amount BT-113 and rounding amount BT-114
 *   · Ship-to party (BG-13 / BT-80), required for intra-community supplies
 *
 * Totals and tax breakdowns in the XML are ALWAYS computed from lines,
 * allowances and charges, so the calculation rules BR-CO-10..16 and BR-45
 * hold by construction. Mapped totals that disagree surface as preflight
 * findings; they never make the XML inconsistent.
 *
 * Binding syntax in `einvoice.map`:
 *   · "invoice.number"        resolved via binding-resolver (multi-source "src:path" works)
 *   · "=DE"                   literal constant (leading '=')
 *   · line.* / allowance.* / charge.* fields resolve relative to each array entry
 */

const { resolvePath } = require('./binding-resolver');

/* ── profiles ──────────────────────────────────────────────────────────── */

/* Which optional parts a profile may carry. Its schema rejects everything else. */
const PROFILES = {
  MINIMUM: {
    guideline: 'urn:factur-x.eu:1p0:minimum',
    xmpLevel: 'MINIMUM',
    lines: false, details: false, comfort: false,
    label: 'Minimum',
    note: 'Booking aid only. NOT a compliant e-invoice under the German B2B mandate.'
  },
  BASIC: {
    guideline: 'urn:cen.eu:en16931:2017#compliant#urn:factur-x.eu:1p0:basic',
    xmpLevel: 'BASIC',
    lines: true, details: true, comfort: false, // no contact person, BIC or rounding amount
    label: 'Basic'
  },
  EN16931: {
    guideline: 'urn:cen.eu:en16931:2017',
    xmpLevel: 'EN 16931',
    lines: true, details: true, comfort: true,
    label: 'EN 16931 (Comfort)'
  },
  XRECHNUNG: {
    guideline: 'urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0',
    xmpLevel: 'XRECHNUNG',
    lines: true, details: true, comfort: true,
    label: 'XRechnung (CIUS)'
  }
};
/** The specification fixes the name of the embedded file: xrechnung.xml for that profile, else factur-x.xml. */
const xmlFileName = (profileKey) => (profileKey === 'XRECHNUNG' ? 'xrechnung.xml' : 'factur-x.xml');
const STANDARD = 'ZUGFeRD 2.3 / Factur-X 1.0.7';

/** VAT categories (UNCL 5305 subset used by EN 16931). */
const VAT_CATEGORIES = {
  S: { label: 'Standard rate', zeroRate: false, exempt: false },
  Z: { label: 'Zero rated', zeroRate: true, exempt: false },
  E: { label: 'Exempt', zeroRate: true, exempt: true },
  AE: { label: 'Reverse charge', zeroRate: true, exempt: true },
  K: { label: 'Intra-community supply', zeroRate: true, exempt: true },
  G: { label: 'Export outside the EU', zeroRate: true, exempt: true }
};

/** Default exemption reasons (BT-120 / BT-121) per category, overridable via
 *  cfg.exemptionReasons = { AE: { reason, code }, ... }. */
const EXEMPTION_DEFAULTS = {
  AE: { reason: 'Umkehrung der Steuerschuldnerschaft (Reverse Charge)', code: 'VATEX-EU-AE' },
  K: { reason: 'Steuerfreie innergemeinschaftliche Lieferung', code: 'VATEX-EU-IC' },
  G: { reason: 'Steuerfreie Ausfuhrlieferung (Export)', code: 'VATEX-EU-G' },
  E: { reason: 'Steuerbefreite Leistung', code: undefined }
};

/** UNTDID 1001 type codes the XRechnung CIUS accepts (BR-DE-17). */
const XR_TYPE_CODES = new Set(['326', '380', '381', '384', '389', '875', '876', '877']);

/* ── default field mapping (matches the seeded invoice sample shape) ───── */

const DEFAULT_MAP = {
  number: 'invoice.number',
  issueDate: 'invoice.date',
  dueDate: 'invoice.dueDate',
  deliveryDate: 'invoice.deliveryDate',
  typeCode: 'invoice.typeCode',
  currency: 'invoice.currency',
  buyerReference: 'invoice.buyerReference',
  orderReference: 'invoice.poNumber',
  note: 'invoice.note',
  prepaidAmount: 'totals.prepaid',
  roundingAmount: 'totals.rounding',

  'seller.id': 'seller.id',
  'seller.name': 'seller.name',
  'seller.street': 'seller.street',
  'seller.zip': 'seller.zip',
  'seller.city': 'seller.city',
  'seller.country': 'seller.country',
  'seller.vatId': 'seller.vatId',
  'seller.taxNumber': 'seller.taxNumber',
  'seller.email': 'seller.email',
  'seller.contactName': 'seller.contactName',
  'seller.phone': 'seller.phone',

  'buyer.name': 'buyer.name',
  'buyer.street': 'buyer.street',
  'buyer.zip': 'buyer.zip',
  'buyer.city': 'buyer.city',
  'buyer.country': 'buyer.country',
  'buyer.vatId': 'buyer.vatId',
  'buyer.email': 'buyer.email',

  'delivery.name': 'delivery.name',
  'delivery.street': 'delivery.street',
  'delivery.zip': 'delivery.zip',
  'delivery.city': 'delivery.city',
  'delivery.country': 'delivery.country',

  'payment.iban': 'payment.iban',
  'payment.bic': 'payment.bic',
  'payment.terms': 'payment.terms',

  lines: 'items',
  'line.name': 'description',
  'line.quantity': 'quantity',
  'line.unit': '=C62',
  'line.unitPrice': 'unitPrice',
  'line.netAmount': 'amount',
  'line.taxPercent': 'taxPercent',
  'line.taxCategory': 'taxCategory',

  allowances: 'allowances',
  'allowance.amount': 'amount',
  'allowance.reason': 'reason',
  'allowance.reasonCode': 'reasonCode',
  'allowance.taxPercent': 'taxPercent',
  'allowance.taxCategory': 'taxCategory',

  charges: 'charges',
  'charge.amount': 'amount',
  'charge.reason': 'reason',
  'charge.reasonCode': 'reasonCode',
  'charge.taxPercent': 'taxPercent',
  'charge.taxCategory': 'taxCategory'
};

/* ── value resolution ──────────────────────────────────────────────────── */

function resolveMapped(map, key, scope) {
  const binding = map[key];
  if (binding === undefined || binding === null || binding === '') return undefined;
  const b = String(binding);
  if (b.startsWith('=')) return b.slice(1);
  const { found, value } = resolvePath(scope, b);
  return found && value !== null && value !== undefined && value !== '' ? value : undefined;
}

/** Reads 1234.5, "1234.5", "1.234,56" and "1,234.56": the last separator is the decimal one. */
function num(v) {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  let s = String(v).replace(/[\s'\u00a0\u202f]/g, '');
  const comma = s.lastIndexOf(','), dot = s.lastIndexOf('.');
  if (comma > dot) s = s.replace(/\./g, '').replace(',', '.');
  else if (comma >= 0) s = s.replace(/,/g, '');
  const n = Number(s);
  return s !== '' && Number.isFinite(n) ? n : undefined;
}

/** Commercial rounding. toPrecision removes the binary noise that would turn 1234.565 into 1234.56. */
function roundTo(v, digits) {
  const f = 10 ** digits;
  return (Math.sign(v) * Math.round(Number((Math.abs(v) * f).toPrecision(14)))) / f || 0;
}
function round2(v) { return roundTo(v, 2); }
function amt(v) { return round2(v).toFixed(2); }
/** Unit prices keep up to 6 decimals: a screw can cost 0.0345. */
function price(v) { return roundTo(v, 6).toFixed(6).replace(/0{1,4}$/, ''); }
function rate2(v) { return Number(v).toFixed(2); }
function qty(v) {
  const s = Number(v).toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  return s.includes('.') ? s : `${s}`;
}

/** Accepts YYYY-MM-DD, ISO datetime, or DD.MM.YYYY. Returns { fmt102, iso } or { invalid, raw }. */
function parseDate(v) {
  if (v === undefined || v === null || v === '') return undefined;
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) {
    const g = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    if (g) m = [null, g[3], g[2].padStart(2, '0'), g[1].padStart(2, '0')];
  }
  if (!m) return { invalid: true, raw: s };
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    return { invalid: true, raw: s };
  }
  return { fmt102: `${m[1]}${m[2]}${m[3]}`, iso: `${m[1]}-${m[2]}-${m[3]}` };
}

/** Normalizes friendly values to UNTDID 1001 codes. 380 invoice, 381 credit note, 384 correction. */
function normalizeTypeCode(v) {
  if (v === undefined || v === null || v === '') return '380';
  const s = String(v).trim().toUpperCase();
  if (/^\d{2,3}$/.test(s)) return s;
  if (s === 'INVOICE' || s === 'RECHNUNG') return '380';
  if (s === 'CREDIT' || s === 'CREDITNOTE' || s === 'CREDIT_NOTE' || s === 'GUTSCHRIFT') return '381';
  if (s === 'CORRECTION' || s === 'CORRECTED' || s === 'KORREKTUR') return '384';
  if (s === 'SELFBILLED' || s === 'SELF_BILLED') return '389';
  return s;
}

/** Resolves a line/allowance/charge VAT category. Explicit value wins. A
 *  missing rate stays S so preflight demands the rate instead of silently
 *  zero-rating the line; an explicit 0 uses the configured zero category. */
function resolveCategory(explicit, percent, cfg) {
  if (explicit !== undefined && explicit !== null && String(explicit).trim() !== '') {
    return String(explicit).trim().toUpperCase();
  }
  if (percent === undefined) return 'S';
  if (percent > 0) return 'S';
  return ((cfg && cfg.zeroTaxCategory) || 'Z').toUpperCase();
}

/** Everyday unit names -> UN/ECE Recommendation 20 codes, the only ones EN 16931 accepts. */
const UNIT_CODES = {
  ST: 'C62', STK: 'C62', 'STÜCK': 'C62', STUECK: 'C62', PC: 'C62', PCS: 'C62', PIECE: 'C62', PIECES: 'C62', EA: 'C62', EACH: 'C62', UNIT: 'C62',
  KG: 'KGM', G: 'GRM', T: 'TNE', TO: 'TNE', L: 'LTR', LTR: 'LTR', ML: 'MLT',
  M: 'MTR', CM: 'CMT', MM: 'MMT', KM: 'KMT', M2: 'MTK', 'M²': 'MTK', QM: 'MTK', M3: 'MTQ', 'M³': 'MTQ', CBM: 'MTQ',
  H: 'HUR', STD: 'HUR', STUNDE: 'HUR', STUNDEN: 'HUR', HOUR: 'HUR', HOURS: 'HUR', MIN: 'MIN',
  TAG: 'DAY', TAGE: 'DAY', DAYS: 'DAY', D: 'DAY', WOCHE: 'WEE', WEEK: 'WEE', MONAT: 'MON', MONATE: 'MON', MONTH: 'MON', JAHR: 'ANN', YEAR: 'ANN',
  KWH: 'KWH', PAUSCHAL: 'LS', PAUSCHALE: 'LS', PSCH: 'LS', SET: 'SET', PAAR: 'PR', PAIR: 'PR', '%': 'P1'
};
function unitCode(v) {
  const s = strOrU(v);
  if (!s) return 'C62';
  const key = s.toUpperCase().replace(/\.$/, '');
  return UNIT_CODES[key] || key;
}

function exemptionFor(category, cfg) {
  const override = cfg && cfg.exemptionReasons && cfg.exemptionReasons[category];
  const base = EXEMPTION_DEFAULTS[category];
  if (!base && !override) return undefined;
  return {
    reason: (override && override.reason) || (base && base.reason),
    code: (override && override.code !== undefined) ? override.code : (base && base.code)
  };
}

/* ── model ─────────────────────────────────────────────────────────────── */

function strOrU(v) { return v === undefined || v === null || v === '' ? undefined : String(v).trim(); }
function cleanBank(v) { const s = strOrU(v); return s ? s.replace(/\s/g, '').toUpperCase() : undefined; }

function party(map, prefix, scope) {
  const g = (f) => {
    const v = resolveMapped(map, `${prefix}.${f}`, scope);
    return v === undefined ? undefined : String(v).trim();
  };
  return {
    name: g('name'), street: g('street'), zip: g('zip'), city: g('city'),
    country: g('country') ? g('country').toUpperCase() : undefined,
    id: g('id'),
    vatId: g('vatId') ? g('vatId').replace(/\s/g, '').toUpperCase() : undefined,
    taxNumber: g('taxNumber'), email: g('email'),
    contactName: g('contactName'), phone: g('phone')
  };
}

/** Reads an array of allowances or charges via the relative mapping. */
function readAllowCharge(map, cfg, scope, arrayKey, prefix) {
  const raw = resolveMapped(map, arrayKey, scope);
  const arr = Array.isArray(raw) ? raw : [];
  return arr.map((row, i) => {
    const rel = (f) => resolveMapped(map, `${prefix}.${f}`, row && typeof row === 'object' ? row : {});
    const amount = num(rel('amount'));
    let taxPercent = num(rel('taxPercent'));
    if (taxPercent === undefined) taxPercent = num(cfg && cfg.defaultTaxPercent);
    const category = resolveCategory(rel('taxCategory'), taxPercent, cfg);
    return {
      index: i + 1,
      amount,
      reason: strOrU(rel('reason')),
      reasonCode: strOrU(rel('reasonCode')),
      taxPercent,
      taxCategory: category
    };
  });
}

/**
 * Resolves the einvoice mapping against the (multi-source) payload into a
 * normalized invoice model with computed totals and a per-category-and-rate
 * tax breakdown that already includes document allowances and charges.
 */
function buildModel(cfg, payloadMap) {
  const map = { ...DEFAULT_MAP, ...((cfg && cfg.map) || {}) };
  const scope = payloadMap || {};
  const profileKey = (cfg && cfg.profile) || 'EN16931';
  const profile = PROFILES[profileKey] || PROFILES.EN16931;
  const defaultPercent = num(cfg && cfg.defaultTaxPercent);

  const model = {
    profile: profileKey,
    number: strOrU(resolveMapped(map, 'number', scope)),
    typeCode: normalizeTypeCode(resolveMapped(map, 'typeCode', scope) || (cfg && cfg.typeCode)),
    issueDate: parseDate(resolveMapped(map, 'issueDate', scope)),
    dueDate: parseDate(resolveMapped(map, 'dueDate', scope)),
    deliveryDate: parseDate(resolveMapped(map, 'deliveryDate', scope)),
    currency: (strOrU(resolveMapped(map, 'currency', scope)) || 'EUR').toUpperCase(),
    buyerReference: strOrU(resolveMapped(map, 'buyerReference', scope)),
    orderReference: strOrU(resolveMapped(map, 'orderReference', scope)),
    note: strOrU(resolveMapped(map, 'note', scope)),
    seller: party(map, 'seller', scope),
    buyer: party(map, 'buyer', scope),
    delivery: party(map, 'delivery', scope),
    payment: {
      iban: cleanBank(resolveMapped(map, 'payment.iban', scope)),
      bic: cleanBank(resolveMapped(map, 'payment.bic', scope)),
      terms: strOrU(resolveMapped(map, 'payment.terms', scope))
    },
    lines: [],
    allowances: [],
    charges: [],
    taxBreakdown: [],
    totals: {},
    exemptions: {}
  };

  if (profile.lines) {
    const rawLines = resolveMapped(map, 'lines', scope);
    const arr = Array.isArray(rawLines) ? rawLines : [];
    model.lines = arr.map((row, i) => {
      const rel = (f) => resolveMapped(map, `line.${f}`, row && typeof row === 'object' ? row : {});
      const quantity = num(rel('quantity'));
      const unitPrice = num(rel('unitPrice'));
      let netAmount = num(rel('netAmount'));
      if (netAmount === undefined && quantity !== undefined && unitPrice !== undefined) {
        netAmount = round2(quantity * unitPrice);
      }
      let taxPercent = num(rel('taxPercent'));
      if (taxPercent === undefined) taxPercent = defaultPercent;
      return {
        id: String(i + 1),
        name: strOrU(rel('name')),
        quantity: quantity !== undefined ? quantity : (netAmount !== undefined ? 1 : undefined),
        unit: unitCode(rel('unit')),
        unitPrice: unitPrice !== undefined ? unitPrice : netAmount !== undefined && quantity ? netAmount / quantity : netAmount,
        netAmount,
        taxPercent,
        taxCategory: resolveCategory(rel('taxCategory'), taxPercent, cfg)
      };
    });

    model.allowances = readAllowCharge(map, cfg, scope, 'allowances', 'allowance');
    model.charges = readAllowCharge(map, cfg, scope, 'charges', 'charge');

    // an allowance or charge without its own rate joins the single tax group
    // of the lines, if there is exactly one
    const lineGroups = new Set(model.lines.map((l) => `${l.taxCategory}|${l.taxPercent !== undefined ? l.taxPercent : 0}`));
    const adoptGroup = lineGroups.size === 1 ? [...lineGroups][0] : null;
    for (const ac of [...model.allowances, ...model.charges]) {
      if (ac.taxPercent === undefined && adoptGroup) {
        const [cat, rate] = adoptGroup.split('|');
        ac.taxCategory = cat;
        ac.taxPercent = Number(rate);
      }
    }

    // totals, computed so BR-CO-10..16 and BR-45 hold by construction
    const groups = new Map(); // `${category}|${rate}` -> basis
    let lineTotal = 0;
    const addToGroup = (category, percent, delta) => {
      const rate = percent !== undefined ? percent : 0;
      const key = `${category}|${rate}`;
      groups.set(key, (groups.get(key) || 0) + delta);
    };
    for (const l of model.lines) {
      if (l.netAmount === undefined) continue;
      lineTotal += l.netAmount;
      addToGroup(l.taxCategory, l.taxPercent, l.netAmount);
    }
    let allowanceTotal = 0;
    for (const a of model.allowances) {
      if (a.amount === undefined) continue;
      allowanceTotal += a.amount;
      addToGroup(a.taxCategory, a.taxPercent, -a.amount);
    }
    let chargeTotal = 0;
    for (const cch of model.charges) {
      if (cch.amount === undefined) continue;
      chargeTotal += cch.amount;
      addToGroup(cch.taxCategory, cch.taxPercent, cch.amount);
    }
    lineTotal = round2(lineTotal);
    allowanceTotal = round2(allowanceTotal);
    chargeTotal = round2(chargeTotal);
    const taxBasisTotal = round2(lineTotal - allowanceTotal + chargeTotal);

    let taxTotal = 0;
    model.taxBreakdown = [...groups.entries()].map(([key, basis]) => {
      const [category, rateS] = key.split('|');
      const rate = Number(rateS);
      const b = round2(basis);
      const isStandard = category === 'S';
      const t = isStandard ? round2((b * rate) / 100) : 0;
      taxTotal += t;
      const ex = VAT_CATEGORIES[category] && VAT_CATEGORIES[category].exempt ? exemptionFor(category, cfg) : undefined;
      if (ex) model.exemptions[category] = ex;
      return { category, rate, basis: b, tax: t, exemption: ex };
    }).sort((a, b) => (a.category === b.category ? b.rate - a.rate : a.category.localeCompare(b.category)));
    taxTotal = round2(taxTotal);

    const prepaid = num(resolveMapped(map, 'prepaidAmount', scope));
    const rounding = profile.comfort ? num(resolveMapped(map, 'roundingAmount', scope)) : undefined;
    const grandTotal = round2(taxBasisTotal + taxTotal);
    model.totals = {
      lineTotal,
      allowanceTotal: model.allowances.length ? allowanceTotal : undefined,
      chargeTotal: model.charges.length ? chargeTotal : undefined,
      taxBasisTotal,
      taxTotal,
      grandTotal,
      prepaid,
      rounding,
      duePayable: round2(grandTotal - (prepaid || 0) + (rounding || 0))
    };
  } else {
    // MINIMUM: totals come from the mapping (totals.* paths)
    const g = (k, fallbackPath) => num(resolveMapped({ ...map, [k]: map[k] || fallbackPath }, k, scope));
    const basis = g('totals.net', 'totals.net');
    const tax = g('totals.vat', 'totals.vat');
    const gross = g('totals.gross', 'totals.gross');
    model.totals = {
      taxBasisTotal: basis,
      taxTotal: tax !== undefined ? tax : (basis !== undefined && gross !== undefined ? round2(gross - basis) : undefined),
      grandTotal: gross !== undefined ? gross : (basis !== undefined && tax !== undefined ? round2(basis + tax) : undefined)
    };
    model.totals.duePayable = model.totals.grandTotal;
  }

  // mapped header totals, for cross-checking in preflight
  model.mappedTotals = {
    net: num(resolveMapped({ 'totals.net': 'totals.net', ...map }, 'totals.net', scope)),
    vat: num(resolveMapped({ 'totals.vat': 'totals.vat', ...map }, 'totals.vat', scope)),
    gross: num(resolveMapped({ 'totals.gross': 'totals.gross', ...map }, 'totals.gross', scope))
  };

  return model;
}

/* ── preflight: EN 16931 business rules ────────────────────────────────── */

function check(list, id, ok, message, level = 'error', hint) {
  list.push({ rule: id, level, ok: !!ok, message, ...(hint ? { hint } : {}) });
}

/**
 * Runs the EN 16931 business-rule preflight the KoSIT validator would apply.
 * @returns {{ok, errors, warnings, checks, rulesChecked}}
 */
function preflight(model, profileKey) {
  const pk = profileKey || model.profile;
  const p = PROFILES[pk] || PROFILES.EN16931;
  const c = [];
  const t = model.totals || {};

  check(c, 'BR-01', true, 'Specification identifier (EN 16931 guideline URN) is set by PrintFlow.');
  check(c, 'BR-02', !!model.number, model.number ? `Invoice number "${model.number}" present.` : 'Invoice number (BT-1) is missing.', 'error', 'Map "number" to the field holding your invoice number.');
  check(c, 'BR-03', model.issueDate && !model.issueDate.invalid, model.issueDate && !model.issueDate.invalid ? `Issue date ${model.issueDate.iso} is valid.` : `Issue date (BT-2) is ${model.issueDate ? `not a date: "${model.issueDate.raw}". Use YYYY-MM-DD or DD.MM.YYYY` : 'missing'}.`, 'error', 'Use YYYY-MM-DD or DD.MM.YYYY.');

  const tcOk = /^\d{2,3}$/.test(String(model.typeCode || ''));
  check(c, 'BR-04', tcOk, tcOk ? `Invoice type code ${model.typeCode} (${model.typeCode === '381' ? 'credit note' : model.typeCode === '384' ? 'corrected invoice' : model.typeCode === '380' ? 'commercial invoice' : 'UNTDID 1001'}).` : `Invoice type code "${model.typeCode}" must be a UNTDID 1001 code (380 invoice, 381 credit note, 384 correction).`);
  if (pk === 'XRECHNUNG' && tcOk) {
    check(c, 'BR-DE-17', XR_TYPE_CODES.has(model.typeCode), XR_TYPE_CODES.has(model.typeCode) ? `Type code ${model.typeCode} is allowed by the XRechnung CIUS.` : `XRechnung only allows type codes 326, 380, 381, 384, 389, 875, 876, 877 (got ${model.typeCode}).`);
  }

  check(c, 'BR-05', /^[A-Z]{3}$/.test(model.currency || ''), `Currency "${model.currency}" ${/^[A-Z]{3}$/.test(model.currency || '') ? 'is a valid ISO 4217 code' : 'must be a 3-letter ISO 4217 code'}.`);

  check(c, 'BR-06', !!model.seller.name, model.seller.name ? `Seller "${model.seller.name}" present.` : 'Seller name (BT-27) is missing.');
  check(c, 'BR-09', !!model.seller.country, model.seller.country ? `Seller country ${model.seller.country} present.` : 'Seller country code (BT-40) is missing.', 'error', 'Two-letter code, e.g. DE.');
  if (model.seller.country) check(c, 'BR-CL-14', /^[A-Z]{2}$/.test(model.seller.country), `Seller country "${model.seller.country}" ${/^[A-Z]{2}$/.test(model.seller.country) ? 'is ISO 3166-1 alpha-2' : 'must be a 2-letter ISO code'}.`);
  const taxId = !!(model.seller.vatId || model.seller.taxNumber);
  const identified = p.details ? taxId : !!model.seller.vatId; // MINIMUM has no room for a seller ID
  check(c, 'BR-CO-26', identified, identified ? 'Seller tax identification present.' : p.details ? 'Seller needs a VAT ID (BT-31) or tax number (BT-32).' : 'The MINIMUM profile requires the seller VAT ID (BT-31).', 'error', 'German mandate: map seller.vatId (USt-IdNr.) or seller.taxNumber (Steuernummer).');
  if (model.seller.vatId) check(c, 'BR-CO-09', /^[A-Z]{2}[A-Z0-9]{2,}$/.test(model.seller.vatId), `Seller VAT ID "${model.seller.vatId}" ${/^[A-Z]{2}[A-Z0-9]{2,}$/.test(model.seller.vatId) ? 'has a country prefix' : 'should start with a country prefix (e.g. DE...)'}.`, /^[A-Z]{2}[A-Z0-9]{2,}$/.test(model.seller.vatId) ? 'error' : 'warning');

  check(c, 'BR-07', !!model.buyer.name, model.buyer.name ? `Buyer "${model.buyer.name}" present.` : 'Buyer name (BT-44) is missing.');
  check(c, 'BR-11', !!model.buyer.country, model.buyer.country ? `Buyer country ${model.buyer.country} present.` : 'Buyer country code (BT-55) is missing.');

  if (p.lines) {
    check(c, 'BR-16', model.lines.length > 0, model.lines.length ? `${model.lines.length} invoice line${model.lines.length === 1 ? '' : 's'} found.` : 'At least one invoice line (BG-25) is required.', 'error', 'Map "lines" to your items array.');

    const badCat = new Set();
    model.lines.forEach((l) => {
      const where = `Line ${l.id}`;
      if (!l.name) check(c, 'BR-25', false, `${where}: item name (BT-153) is missing.`, 'error', 'Map "line.name".');
      if (l.netAmount === undefined) check(c, 'BR-24', false, `${where}: net amount (BT-131) missing. Map "line.netAmount" or quantity and unit price.`);
      if (l.quantity === undefined) check(c, 'BR-22', false, `${where}: quantity (BT-129) is missing.`);
      if (l.unitPrice !== undefined && l.unitPrice < 0) check(c, 'BR-27', false, `${where}: item net price (BT-146) must not be negative. For credit notes keep prices positive and use type code 381.`);
      if (l.taxPercent === undefined && l.taxCategory === 'S') check(c, 'BR-CO-04', false, `${where}: no VAT rate. Map "line.taxPercent" or set a default rate.`, 'error', 'Set "Default VAT %" in the e-invoice settings.');
      if (!/^[A-Z0-9]{2,3}$/.test(l.unit)) check(c, 'BR-CL-23', false, `${where}: "${l.unit}" is not a unit code. Use a UN/ECE code such as C62 (piece), KGM (kg) or HUR (hour).`);
      if (!VAT_CATEGORIES[l.taxCategory]) badCat.add(l.taxCategory);
      const cat = VAT_CATEGORIES[l.taxCategory];
      if (cat && cat.zeroRate && l.taxPercent !== undefined && l.taxPercent > 0) {
        check(c, 'BR-' + (l.taxCategory === 'Z' ? 'Z-05' : l.taxCategory === 'E' ? 'E-05' : l.taxCategory === 'AE' ? 'AE-05' : l.taxCategory === 'K' ? 'IC-05' : 'G-05'), false, `${where}: category ${l.taxCategory} requires a VAT rate of 0 (got ${l.taxPercent}%).`);
      }
    });
    for (const bc of badCat) {
      check(c, 'BR-CL-17', false, `VAT category "${bc}" is not supported. Use S, Z, E, AE (reverse charge), K (intra-community) or G (export).`);
    }
    if (model.lines.length && model.lines.every((l) => l.name && l.netAmount !== undefined)) {
      check(c, 'BR-21/25', true, 'All lines carry id, name, quantity, net amount and VAT category.');
    }

    // allowances and charges (BG-20 / BG-21)
    model.allowances.forEach((a) => {
      if (a.amount === undefined) check(c, 'BR-31', false, `Allowance ${a.index}: amount (BT-92) is missing.`);
      else if (a.amount < 0) check(c, 'BR-31', false, `Allowance ${a.index}: amount must be positive (it is subtracted).`);
      if (!a.reason && !a.reasonCode) check(c, 'BR-33', false, `Allowance ${a.index}: reason (BT-97) or reason code (BT-98) is required.`, 'error', 'Map "allowance.reason", e.g. "Rabatt".');
      if (a.taxPercent === undefined && a.taxCategory === 'S') check(c, 'BR-32', false, `Allowance ${a.index}: VAT rate is required. Map "allowance.taxPercent" or set a default rate.`);
    });
    model.charges.forEach((ch) => {
      if (ch.amount === undefined) check(c, 'BR-36', false, `Charge ${ch.index}: amount (BT-99) is missing.`);
      else if (ch.amount < 0) check(c, 'BR-36', false, `Charge ${ch.index}: amount must be positive.`);
      if (!ch.reason && !ch.reasonCode) check(c, 'BR-38', false, `Charge ${ch.index}: reason (BT-104) or reason code (BT-105) is required.`, 'error', 'Map "charge.reason", e.g. "Versandkosten".');
      if (ch.taxPercent === undefined && ch.taxCategory === 'S') check(c, 'BR-37', false, `Charge ${ch.index}: VAT rate is required. Map "charge.taxPercent" or set a default rate.`);
    });
    if (model.allowances.length || model.charges.length) {
      check(c, 'BR-CO-11/12', true, `Allowance total ${amt(t.allowanceTotal || 0)} and charge total ${amt(t.chargeTotal || 0)} equal the sums of BG-20 / BG-21.`);
      check(c, 'BR-CO-13', true, `Tax basis ${amt(t.taxBasisTotal || 0)} = lines ${amt(t.lineTotal || 0)} - allowances ${amt(t.allowanceTotal || 0)} + charges ${amt(t.chargeTotal || 0)}.`);
    }

    const sum = round2(model.lines.reduce((a, l) => a + (l.netAmount || 0), 0));
    check(c, 'BR-CO-10', Math.abs(sum - (t.lineTotal || 0)) < 0.005, `Sum of line amounts (${amt(sum)}) equals the line total (BT-106).`);
    check(c, 'BR-CO-14', true, `VAT total ${amt(t.taxTotal || 0)} = sum of per-category VAT amounts (BR-45 basis includes allowances and charges).`);
    check(c, 'BR-CO-15', true, `Grand total ${amt(t.grandTotal || 0)} = tax basis ${amt(t.taxBasisTotal || 0)} + VAT ${amt(t.taxTotal || 0)}.`);
    const dueExpect = round2((t.grandTotal || 0) - (t.prepaid || 0) + (t.rounding || 0));
    check(c, 'BR-CO-16', Math.abs(dueExpect - (t.duePayable || 0)) < 0.005, `Amount due ${amt(t.duePayable || 0)} = grand total${t.prepaid ? ` - prepaid ${amt(t.prepaid)}` : ''}${t.rounding ? ` + rounding ${amt(t.rounding)}` : ''}.`);
    check(c, 'BR-DEC-*', true, 'All monetary amounts are emitted with exactly 2 decimals.');

    // per-category presence rules
    const cats = new Set(model.taxBreakdown.map((g) => g.category));
    const exemptionReason = (category, rule, what) => {
      const e = model.exemptions[category], ok = !!(e && (e.reason || e.code));
      check(c, rule, ok, ok ? `${what}: the reason (BT-120/121) is set.` : `${what}: the reason why no VAT is charged (BT-120/121) is missing.`);
    };
    if (cats.has('S')) {
      check(c, 'BR-S-02', taxId, taxId ? 'Standard-rated VAT with seller tax identification: consistent.' : 'Standard-rated lines require the seller VAT ID (BT-31) or tax number (BT-32).');
      const badRate = model.taxBreakdown.find((g) => g.category === 'S' && !(g.rate > 0));
      check(c, 'BR-S-05', !badRate, badRate ? `Standard-rated category with ${badRate.rate}%: the rate must be greater than 0.` : 'Every standard-rated group has a rate above 0.');
    }
    if (cats.has('AE')) {
      check(c, 'BR-AE-02', !!(model.seller.vatId || model.seller.taxNumber), (model.seller.vatId || model.seller.taxNumber) ? 'Reverse charge: seller tax identification present.' : 'Reverse charge (AE) requires the seller VAT ID (BT-31).');
      check(c, 'BR-AE-03', !!model.buyer.vatId, model.buyer.vatId ? 'Reverse charge: buyer VAT ID present.' : 'Reverse charge (AE) requires the buyer VAT ID (BT-48). Map "buyer.vatId".');
      exemptionReason('AE', 'BR-AE-10', 'Reverse charge (AE)');
    }
    if (cats.has('K')) {
      check(c, 'BR-IC-02', !!model.seller.vatId, model.seller.vatId ? 'Intra-community: seller VAT ID present.' : 'Intra-community supply (K) requires the seller VAT ID (BT-31).');
      check(c, 'BR-IC-03', !!model.buyer.vatId, model.buyer.vatId ? 'Intra-community: buyer VAT ID present.' : 'Intra-community supply (K) requires the buyer VAT ID (BT-48). Map "buyer.vatId".');
      check(c, 'BR-IC-11', !!(model.deliveryDate && model.deliveryDate.fmt102), (model.deliveryDate && model.deliveryDate.fmt102) ? 'Intra-community: delivery date present.' : 'Intra-community supply (K) requires the actual delivery date (BT-72). Map "deliveryDate".');
      check(c, 'BR-IC-12', !!model.delivery.country, model.delivery.country ? `Intra-community: deliver-to country ${model.delivery.country} present.` : 'Intra-community supply (K) requires the deliver-to country (BT-80). Map "delivery.country".');
    }
    if (cats.has('G')) {
      check(c, 'BR-G-02', !!model.seller.vatId, model.seller.vatId ? 'Export: seller VAT ID present.' : 'Export outside the EU (G) requires the seller VAT ID (BT-31). A tax number is not enough.');
      exemptionReason('G', 'BR-G-10', 'Export (G)');
    }
    if (cats.has('E')) {
      check(c, 'BR-E-02', !!(model.seller.vatId || model.seller.taxNumber), (model.seller.vatId || model.seller.taxNumber) ? 'Exempt: seller tax identification present.' : 'Exempt supplies (E) require the seller VAT ID or tax number.');
      exemptionReason('E', 'BR-E-10', 'Exempt supplies (E)');
    }

    if (model.typeCode === '381') {
      const negatives = model.lines.filter((l) => (l.netAmount || 0) < 0).length;
      if (negatives) {
        check(c, 'PF-CREDIT', false, `Credit note (381) with ${negatives} negative line amount${negatives === 1 ? '' : 's'}. The usual convention is positive amounts, the type code 381 carries the credit meaning.`, 'warning');
      } else {
        check(c, 'PF-CREDIT', true, 'Credit note (381) with positive amounts: standard convention.');
      }
    }

    // cross-check: template-mapped totals vs computed (warning only)
    const m = model.mappedTotals || {};
    if (m.gross !== undefined && Math.abs(m.gross - t.grandTotal) > 0.005) {
      check(c, 'PF-TOTALS', false, `Your data's gross total (${amt(m.gross)}) differs from the computed grand total (${amt(t.grandTotal)}). The XML uses the computed value.`, 'warning');
    } else if (m.net !== undefined && Math.abs(m.net - t.lineTotal) > 0.005 && Math.abs(m.net - t.taxBasisTotal) > 0.005) {
      check(c, 'PF-TOTALS', false, `Your data's net total (${amt(m.net)}) differs from the computed line sum (${amt(t.lineTotal)}). The XML uses the computed value.`, 'warning');
    }
  } else {
    check(c, 'BR-12/13/14', t.taxBasisTotal !== undefined && t.grandTotal !== undefined, (t.taxBasisTotal !== undefined && t.grandTotal !== undefined) ? 'Header totals present.' : 'The profile MINIMUM needs the fields totals.net, totals.vat and totals.gross in the data.');
    check(c, 'PF-MINIMUM', false, 'The profile MINIMUM is only an aid for booking. It does not count as an e-invoice in Germany. Use EN 16931.', 'warning');
  }

  if (pk === 'XRECHNUNG') {
    check(c, 'BR-DE-1', !!model.payment.iban, model.payment.iban ? 'Payment instructions (IBAN) present.' : 'XRechnung requires payment instructions. Map "payment.iban".');
    check(c, 'BR-DE-3', !!model.seller.city, model.seller.city ? 'Seller city present.' : 'XRechnung requires the seller city (BT-37). Map "seller.city".');
    check(c, 'BR-DE-4', !!model.seller.zip, model.seller.zip ? 'Seller post code present.' : 'XRechnung requires the seller post code (BT-38). Map "seller.zip".');
    check(c, 'BR-DE-8', !!model.buyer.city, model.buyer.city ? 'Buyer city present.' : 'XRechnung requires the buyer city (BT-52). Map "buyer.city".');
    check(c, 'BR-DE-9', !!model.buyer.zip, model.buyer.zip ? 'Buyer post code present.' : 'XRechnung requires the buyer post code (BT-53). Map "buyer.zip".');
    check(c, 'BR-DE-5', !!model.seller.contactName, model.seller.contactName ? 'Seller contact person present.' : 'XRechnung requires a seller contact person (BT-41). Map "seller.contactName".');
    check(c, 'BR-DE-6', !!(model.seller.phone && /\d.*\d.*\d/.test(model.seller.phone)), model.seller.phone ? 'Seller contact phone present.' : 'XRechnung requires a seller phone number (BT-42). Map "seller.phone".');
    check(c, 'BR-DE-7', !!model.seller.email, model.seller.email ? 'Seller contact email present.' : 'XRechnung requires a seller email (BT-43). Map "seller.email".');
    check(c, 'BR-DE-15', !!model.buyerReference, model.buyerReference ? 'Buyer reference (Leitweg-ID) present.' : 'XRechnung requires the buyer reference / Leitweg-ID (BT-10). Map "buyerReference".');
    check(c, 'PF-XR-ADDR', !!model.buyer.email, model.buyer.email ? 'Buyer electronic address present.' : 'XRechnung requires a buyer electronic address. Map "buyer.email".');
    if (!(model.deliveryDate && model.deliveryDate.fmt102)) {
      check(c, 'BR-DE-TMP-32', false, 'Delivery date (BT-72) recommended. Map "deliveryDate" to avoid validator warnings.', 'warning');
    }
  }

  const due = t.duePayable !== undefined ? t.duePayable : 0;
  if (due > 0) {
    const ok = (model.dueDate && !model.dueDate.invalid) || !!model.payment.terms;
    check(c, 'BR-CO-25', ok, ok ? 'Payment due date / payment terms present.' : 'There is an amount to pay, but neither a due date (BT-9) nor payment terms (BT-20). Map "dueDate" or "payment.terms".');
  }
  if (model.payment.iban) {
    const ibanOk = /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(model.payment.iban);
    check(c, 'PF-IBAN', ibanOk, ibanOk ? `IBAN ${model.payment.iban.slice(0, 4)}... looks structurally valid.` : `IBAN "${model.payment.iban}" does not look valid.`, 'warning');
  }
  if (!model.seller.zip || !model.seller.city) {
    check(c, 'BR-08', false, 'Seller postal address incomplete (zip / city recommended).', 'warning');
  }

  const errors = c.filter((x) => !x.ok && x.level === 'error');
  const warnings = c.filter((x) => !x.ok && x.level === 'warning');
  return { ok: errors.length === 0, errors, warnings, checks: c, rulesChecked: c.length };
}

/** The errors in one text: one sentence for all lines with the same mistake. The complete list is in `details`. */
function describe(errors) {
  const groups = new Map();
  for (const e of errors) {
    const [, line, text] = /^Line (\S+): (.*)$/s.exec(e.message) || [], key = `${e.rule} ${text || e.message}`;
    if (groups.has(key)) groups.get(key).lines.push(line); else groups.set(key, { rule: e.rule, text: text || e.message, lines: line ? [line] : [] });
  }
  return [...groups.values()].map((g) => `[${g.rule}] ${g.lines.length ? `Line ${g.lines.slice(0, 5).join(', ')}${g.lines.length > 5 ? `, … (${g.lines.length} lines)` : ''}: ` : ''}${g.text}`).join(' ');
}

/* ── CII XML ───────────────────────────────────────────────────────────── */

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

function partyXml(tag, pt, p) {
  const x = [];
  x.push(`<ram:${tag}>`);
  const isSeller = tag === 'SellerTradeParty';
  // BR-CO-26 wants a seller ID (BT-29), a register number or a VAT ID. A seller who only has a
  // tax number is identified by that number.
  const id = isSeller ? pt.id || (pt.vatId ? undefined : pt.taxNumber) : undefined;
  if (id && p.details) x.push(`<ram:ID>${esc(id)}</ram:ID>`);
  if (pt.name) x.push(`<ram:Name>${esc(pt.name)}</ram:Name>`);
  else x.push('<ram:Name></ram:Name>');
  if (p.comfort && (pt.contactName || pt.phone || pt.email)) {
    x.push('<ram:DefinedTradeContact>');
    if (pt.contactName) x.push(`<ram:PersonName>${esc(pt.contactName)}</ram:PersonName>`);
    if (pt.phone) x.push(`<ram:TelephoneUniversalCommunication><ram:CompleteNumber>${esc(pt.phone)}</ram:CompleteNumber></ram:TelephoneUniversalCommunication>`);
    if (pt.email) x.push(`<ram:EmailURIUniversalCommunication><ram:URIID>${esc(pt.email)}</ram:URIID></ram:EmailURIUniversalCommunication>`);
    x.push('</ram:DefinedTradeContact>');
  }
  if (!p.details) { // MINIMUM: the seller's country and tax IDs, the buyer's name
    if (isSeller) {
      if (pt.country) x.push(`<ram:PostalTradeAddress><ram:CountryID>${esc(pt.country)}</ram:CountryID></ram:PostalTradeAddress>`);
      x.push(taxRegistrations(pt));
    }
    x.push(`</ram:${tag}>`);
    return x.join('');
  }
  x.push('<ram:PostalTradeAddress>');
  if (pt.zip) x.push(`<ram:PostcodeCode>${esc(pt.zip)}</ram:PostcodeCode>`);
  if (pt.street) x.push(`<ram:LineOne>${esc(pt.street)}</ram:LineOne>`);
  if (pt.city) x.push(`<ram:CityName>${esc(pt.city)}</ram:CityName>`);
  if (pt.country) x.push(`<ram:CountryID>${esc(pt.country)}</ram:CountryID>`);
  x.push('</ram:PostalTradeAddress>');
  // Electronic address (BT-34 / BT-49), mandatory in XRechnung
  if (pt.email) x.push(`<ram:URIUniversalCommunication><ram:URIID schemeID="EM">${esc(pt.email)}</ram:URIID></ram:URIUniversalCommunication>`);
  x.push(taxRegistrations(pt));
  x.push(`</ram:${tag}>`);
  return x.join('');
}

function taxRegistrations(pt) {
  return (pt.taxNumber ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="FC">${esc(pt.taxNumber)}</ram:ID></ram:SpecifiedTaxRegistration>` : '')
    + (pt.vatId ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">${esc(pt.vatId)}</ram:ID></ram:SpecifiedTaxRegistration>` : '');
}

function allowChargeXml(entry, isCharge) {
  const x = [];
  x.push('<ram:SpecifiedTradeAllowanceCharge>');
  x.push(`<ram:ChargeIndicator><udt:Indicator>${isCharge ? 'true' : 'false'}</udt:Indicator></ram:ChargeIndicator>`);
  x.push(`<ram:ActualAmount>${amt(entry.amount || 0)}</ram:ActualAmount>`);
  if (entry.reasonCode) x.push(`<ram:ReasonCode>${esc(entry.reasonCode)}</ram:ReasonCode>`);
  if (entry.reason) x.push(`<ram:Reason>${esc(entry.reason)}</ram:Reason>`);
  x.push('<ram:CategoryTradeTax>');
  x.push('<ram:TypeCode>VAT</ram:TypeCode>');
  x.push(`<ram:CategoryCode>${esc(entry.taxCategory)}</ram:CategoryCode>`);
  x.push(`<ram:RateApplicablePercent>${rate2(entry.taxCategory === 'S' ? (entry.taxPercent || 0) : 0)}</ram:RateApplicablePercent>`);
  x.push('</ram:CategoryTradeTax>');
  x.push('</ram:SpecifiedTradeAllowanceCharge>');
  return x.join('');
}

/**
 * Builds the CII XML for the model at the given profile. Element order follows
 * the CrossIndustryInvoice XSD sequences exactly (KoSIT rejects reordering).
 */
function buildXml(model, profileKey) {
  const pk = profileKey || model.profile;
  const p = PROFILES[pk] || PROFILES.EN16931;
  const t = model.totals || {};
  const x = [];

  x.push('<?xml version="1.0" encoding="UTF-8"?>');
  x.push('<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"');
  x.push(' xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"');
  x.push(' xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">');

  x.push('<rsm:ExchangedDocumentContext>');
  if (pk === 'XRECHNUNG') {
    x.push('<ram:BusinessProcessSpecifiedDocumentContextParameter><ram:ID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</ram:ID></ram:BusinessProcessSpecifiedDocumentContextParameter>');
  }
  x.push(`<ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>${p.guideline}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter>`);
  x.push('</rsm:ExchangedDocumentContext>');

  x.push('<rsm:ExchangedDocument>');
  x.push(`<ram:ID>${esc(model.number || '')}</ram:ID>`);
  x.push(`<ram:TypeCode>${esc(model.typeCode)}</ram:TypeCode>`);
  x.push(`<ram:IssueDateTime><udt:DateTimeString format="102">${model.issueDate && model.issueDate.fmt102 ? model.issueDate.fmt102 : ''}</udt:DateTimeString></ram:IssueDateTime>`);
  if (model.note && p.details) x.push(`<ram:IncludedNote><ram:Content>${esc(model.note)}</ram:Content></ram:IncludedNote>`);
  x.push('</rsm:ExchangedDocument>');

  x.push('<rsm:SupplyChainTradeTransaction>');

  if (p.lines) {
    for (const l of model.lines) {
      x.push('<ram:IncludedSupplyChainTradeLineItem>');
      x.push(`<ram:AssociatedDocumentLineDocument><ram:LineID>${esc(l.id)}</ram:LineID></ram:AssociatedDocumentLineDocument>`);
      x.push(`<ram:SpecifiedTradeProduct><ram:Name>${esc(l.name || '')}</ram:Name></ram:SpecifiedTradeProduct>`);
      x.push('<ram:SpecifiedLineTradeAgreement>');
      x.push(`<ram:NetPriceProductTradePrice><ram:ChargeAmount>${price(Math.abs(l.unitPrice !== undefined ? l.unitPrice : l.netAmount || 0))}</ram:ChargeAmount></ram:NetPriceProductTradePrice>`);
      x.push('</ram:SpecifiedLineTradeAgreement>');
      x.push(`<ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="${esc(l.unit)}">${qty(l.quantity !== undefined ? l.quantity : 1)}</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>`);
      x.push('<ram:SpecifiedLineTradeSettlement>');
      x.push('<ram:ApplicableTradeTax>');
      x.push('<ram:TypeCode>VAT</ram:TypeCode>');
      x.push(`<ram:CategoryCode>${esc(l.taxCategory)}</ram:CategoryCode>`);
      x.push(`<ram:RateApplicablePercent>${rate2(l.taxCategory === 'S' ? (l.taxPercent !== undefined ? l.taxPercent : 0) : 0)}</ram:RateApplicablePercent>`);
      x.push('</ram:ApplicableTradeTax>');
      x.push(`<ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>${amt(l.netAmount || 0)}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation>`);
      x.push('</ram:SpecifiedLineTradeSettlement>');
      x.push('</ram:IncludedSupplyChainTradeLineItem>');
    }
  }

  x.push('<ram:ApplicableHeaderTradeAgreement>');
  if (model.buyerReference) x.push(`<ram:BuyerReference>${esc(model.buyerReference)}</ram:BuyerReference>`);
  x.push(partyXml('SellerTradeParty', model.seller, p));
  x.push(partyXml('BuyerTradeParty', model.buyer, p));
  if (model.orderReference) x.push(`<ram:BuyerOrderReferencedDocument><ram:IssuerAssignedID>${esc(model.orderReference)}</ram:IssuerAssignedID></ram:BuyerOrderReferencedDocument>`);
  x.push('</ram:ApplicableHeaderTradeAgreement>');

  const d = model.delivery || {};
  const hasShipTo = !!(d.country || d.name || d.city);
  const hasDeliveryDate = !!(model.deliveryDate && model.deliveryDate.fmt102);
  if (p.details && (hasShipTo || hasDeliveryDate)) {
    x.push('<ram:ApplicableHeaderTradeDelivery>');
    if (hasShipTo) {
      x.push('<ram:ShipToTradeParty>');
      if (d.name) x.push(`<ram:Name>${esc(d.name)}</ram:Name>`);
      x.push('<ram:PostalTradeAddress>');
      if (d.zip) x.push(`<ram:PostcodeCode>${esc(d.zip)}</ram:PostcodeCode>`);
      if (d.street) x.push(`<ram:LineOne>${esc(d.street)}</ram:LineOne>`);
      if (d.city) x.push(`<ram:CityName>${esc(d.city)}</ram:CityName>`);
      if (d.country) x.push(`<ram:CountryID>${esc(d.country)}</ram:CountryID>`);
      x.push('</ram:PostalTradeAddress>');
      x.push('</ram:ShipToTradeParty>');
    }
    if (hasDeliveryDate) {
      x.push(`<ram:ActualDeliverySupplyChainEvent><ram:OccurrenceDateTime><udt:DateTimeString format="102">${model.deliveryDate.fmt102}</udt:DateTimeString></ram:OccurrenceDateTime></ram:ActualDeliverySupplyChainEvent>`);
    }
    x.push('</ram:ApplicableHeaderTradeDelivery>');
  } else {
    x.push('<ram:ApplicableHeaderTradeDelivery/>');
  }

  x.push('<ram:ApplicableHeaderTradeSettlement>');
  x.push(`<ram:InvoiceCurrencyCode>${esc(model.currency)}</ram:InvoiceCurrencyCode>`);
  if (model.payment.iban && p.details) {
    x.push('<ram:SpecifiedTradeSettlementPaymentMeans>');
    x.push('<ram:TypeCode>58</ram:TypeCode>');
    x.push(`<ram:PayeePartyCreditorFinancialAccount><ram:IBANID>${esc(model.payment.iban)}</ram:IBANID></ram:PayeePartyCreditorFinancialAccount>`);
    if (model.payment.bic && p.comfort) x.push(`<ram:PayeeSpecifiedCreditorFinancialInstitution><ram:BICID>${esc(model.payment.bic)}</ram:BICID></ram:PayeeSpecifiedCreditorFinancialInstitution>`);
    x.push('</ram:SpecifiedTradeSettlementPaymentMeans>');
  }
  if (p.lines) {
    for (const g of model.taxBreakdown) {
      x.push('<ram:ApplicableTradeTax>');
      x.push(`<ram:CalculatedAmount>${amt(g.tax)}</ram:CalculatedAmount>`);
      x.push('<ram:TypeCode>VAT</ram:TypeCode>');
      if (g.exemption && g.exemption.reason) x.push(`<ram:ExemptionReason>${esc(g.exemption.reason)}</ram:ExemptionReason>`);
      x.push(`<ram:BasisAmount>${amt(g.basis)}</ram:BasisAmount>`);
      x.push(`<ram:CategoryCode>${esc(g.category)}</ram:CategoryCode>`);
      if (g.exemption && g.exemption.code) x.push(`<ram:ExemptionReasonCode>${esc(g.exemption.code)}</ram:ExemptionReasonCode>`);
      x.push(`<ram:RateApplicablePercent>${rate2(g.category === 'S' ? g.rate : 0)}</ram:RateApplicablePercent>`);
      x.push('</ram:ApplicableTradeTax>');
    }
    for (const a of model.allowances) x.push(allowChargeXml(a, false));
    for (const cch of model.charges) x.push(allowChargeXml(cch, true));
  }
  if (p.details && (model.payment.terms || (model.dueDate && model.dueDate.fmt102))) {
    x.push('<ram:SpecifiedTradePaymentTerms>');
    if (model.payment.terms) x.push(`<ram:Description>${esc(model.payment.terms)}</ram:Description>`);
    if (model.dueDate && model.dueDate.fmt102) x.push(`<ram:DueDateDateTime><udt:DateTimeString format="102">${model.dueDate.fmt102}</udt:DateTimeString></ram:DueDateDateTime>`);
    x.push('</ram:SpecifiedTradePaymentTerms>');
  }
  x.push('<ram:SpecifiedTradeSettlementHeaderMonetarySummation>');
  if (p.lines) x.push(`<ram:LineTotalAmount>${amt(t.lineTotal || 0)}</ram:LineTotalAmount>`);
  if (t.chargeTotal !== undefined) x.push(`<ram:ChargeTotalAmount>${amt(t.chargeTotal)}</ram:ChargeTotalAmount>`);
  if (t.allowanceTotal !== undefined) x.push(`<ram:AllowanceTotalAmount>${amt(t.allowanceTotal)}</ram:AllowanceTotalAmount>`);
  x.push(`<ram:TaxBasisTotalAmount>${amt(t.taxBasisTotal || 0)}</ram:TaxBasisTotalAmount>`);
  x.push(`<ram:TaxTotalAmount currencyID="${esc(model.currency)}">${amt(t.taxTotal || 0)}</ram:TaxTotalAmount>`);
  if (t.rounding !== undefined && p.comfort) x.push(`<ram:RoundingAmount>${amt(t.rounding)}</ram:RoundingAmount>`);
  x.push(`<ram:GrandTotalAmount>${amt(t.grandTotal || 0)}</ram:GrandTotalAmount>`);
  if (t.prepaid !== undefined && p.details) x.push(`<ram:TotalPrepaidAmount>${amt(t.prepaid)}</ram:TotalPrepaidAmount>`);
  x.push(`<ram:DuePayableAmount>${amt(t.duePayable || 0)}</ram:DuePayableAmount>`);
  x.push('</ram:SpecifiedTradeSettlementHeaderMonetarySummation>');
  x.push('</ram:ApplicableHeaderTradeSettlement>');

  x.push('</rsm:SupplyChainTradeTransaction>');
  x.push('</rsm:CrossIndustryInvoice>');
  return x.join('\n');
}

/* ── PDF/A-3 embedding pieces ──────────────────────────────────────────── */

/** Attachment descriptor for pdfkit-renderer's `options.attachments`. */
function attachmentFor(xmlString, profileKey) {
  return {
    name: xmlFileName(profileKey),
    buffer: Buffer.from(xmlString, 'utf8'),
    mimeType: 'application/xml',
    description: 'Factur-X/ZUGFeRD electronic invoice (EN 16931)',
    relationship: profileKey === 'MINIMUM' ? 'Data' : 'Alternative' // MINIMUM does not replace the PDF
  };
}

/**
 * The Factur-X XMP block: PDF/A extension schema declaration + fx:* values.
 * Appended to the document XMP next to pdfkit's own PDF/A identification.
 */
function facturXmp(profileKey) {
  const p = PROFILES[profileKey] || PROFILES.EN16931;
  const props = [
    ['DocumentFileName', 'Text', 'external', 'Name of the embedded XML invoice file'],
    ['DocumentType', 'Text', 'external', 'INVOICE'],
    ['Version', 'Text', 'external', 'The actual version of the Factur-X data'],
    ['ConformanceLevel', 'Text', 'external', 'The conformance level of the Factur-X data']
  ].map(([name, type, cat, desc]) => `
                            <rdf:li rdf:parseType="Resource">
                                <pdfaProperty:name>${name}</pdfaProperty:name>
                                <pdfaProperty:valueType>${type}</pdfaProperty:valueType>
                                <pdfaProperty:category>${cat}</pdfaProperty:category>
                                <pdfaProperty:description>${desc}</pdfaProperty:description>
                            </rdf:li>`).join('');
  return `
        <rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#">
            <pdfaExtension:schemas>
                <rdf:Bag>
                    <rdf:li rdf:parseType="Resource">
                        <pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema>
                        <pdfaSchema:namespaceURI>urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#</pdfaSchema:namespaceURI>
                        <pdfaSchema:prefix>fx</pdfaSchema:prefix>
                        <pdfaSchema:property>
                            <rdf:Seq>${props}
                            </rdf:Seq>
                        </pdfaSchema:property>
                    </rdf:li>
                </rdf:Bag>
            </pdfaExtension:schemas>
        </rdf:Description>
        <rdf:Description rdf:about="" xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#">
            <fx:DocumentType>INVOICE</fx:DocumentType>
            <fx:DocumentFileName>${xmlFileName(profileKey)}</fx:DocumentFileName>
            <fx:Version>1.0</fx:Version>
            <fx:ConformanceLevel>${p.xmpLevel}</fx:ConformanceLevel>
        </rdf:Description>
        `;
}

module.exports = {
  PROFILES, STANDARD, xmlFileName, DEFAULT_MAP, VAT_CATEGORIES, EXEMPTION_DEFAULTS,
  buildModel, preflight, describe, buildXml, attachmentFor, facturXmp
};
