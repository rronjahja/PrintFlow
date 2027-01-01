'use strict';

/**
 * einvoice-parse.js · the receiving side of PrintFlow's e-invoice support.
 *
 * Takes an incoming e-invoice as a PDF (ZUGFeRD / Factur-X hybrid) or as bare
 * XML (CII or UBL, so XRechnung files work too) and returns:
 *   · where the XML came from (embedded attachment name, or the file itself)
 *   · the detected syntax, guideline URN and profile
 *   · a structured invoice model: parties, dates, lines, allowances/charges,
 *     tax breakdown and the DECLARED totals exactly as the sender wrote them
 *   · an audit: presence rules plus the EN 16931 calculation rules
 *     (BR-CO-10..16, BR-CO-17, BR-45) checked against the declared values
 *
 * The audit is deliberately different from zugferd.js's preflight: preflight
 * guarantees outgoing invoices by construction, the audit verifies what a
 * third party claims. Stateless, nothing is stored.
 */

const { DOMParser } = require('@xmldom/xmldom');

const XML_NAMES = ['factur-x.xml', 'zugferd-invoice.xml', 'xrechnung.xml', 'ZUGFeRD-invoice.xml'];

const GUIDELINE_LABELS = [
  { match: /xrechnung/i, profile: 'XRECHNUNG', label: 'XRechnung (EN 16931 CIUS)' },
  { match: /factur-x.*minimum|minimum/i, profile: 'MINIMUM', label: 'Factur-X Minimum' },
  { match: /basicwl/i, profile: 'BASIC WL', label: 'Factur-X Basic WL' },
  { match: /factur-x.*basic|:basic$/i, profile: 'BASIC', label: 'Factur-X Basic' },
  { match: /extended/i, profile: 'EXTENDED', label: 'Factur-X Extended' },
  { match: /urn:cen\.eu:en16931:2017/i, profile: 'EN16931', label: 'EN 16931 (Comfort)' }
];

const TYPE_LABELS = {
  '380': 'Commercial invoice', '381': 'Credit note', '384': 'Corrected invoice',
  '389': 'Self-billed invoice', '326': 'Partial invoice', '875': 'Partial construction invoice',
  '876': 'Partial final construction invoice', '877': 'Final construction invoice'
};

/* ── tiny DOM helpers (prefix-agnostic: producers use arbitrary prefixes) ── */

function children(el, localName) {
  const out = [];
  if (!el || !el.childNodes) return out;
  for (let i = 0; i < el.childNodes.length; i++) {
    const n = el.childNodes[i];
    if (n.nodeType === 1 && (n.localName === localName || n.nodeName.split(':').pop() === localName)) out.push(n);
  }
  return out;
}
function child(el, ...path) {
  let cur = el;
  for (const name of path) {
    if (!cur) return null;
    cur = children(cur, name)[0] || null;
  }
  return cur;
}
function text(el, ...path) {
  const n = path.length ? child(el, ...path) : el;
  if (!n) return undefined;
  const s = (n.textContent || '').trim();
  return s === '' ? undefined : s;
}
function num(v) {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : undefined;
}
function round2(v) { return (Math.sign(v) * Math.round(Number((Math.abs(v) * 100).toPrecision(14)))) / 100 || 0; }
/** The entry in the invoice currency: VAT may be stated a second time in the accounting currency (BT-111). */
function inCurrency(els, currency, amountOf = (e) => e) {
  return els.find((e) => { const a = amountOf(e); return a && a.getAttribute && a.getAttribute('currencyID') === currency; }) || els[0] || null;
}
function date102(s) {
  if (!s) return undefined;
  const t = String(s).trim();
  if (/^\d{8}$/.test(t)) return `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}`;
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  return t;
}

/* ── PDF attachment extraction (pdfjs, pure JS) ────────────────────────── */

async function extractFromPdf(buffer) {
  const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    useSystemFonts: false
  }).promise;
  try {
    const atts = await doc.getAttachments();
    if (!atts) return { xml: null, attachments: [] };
    const names = Object.values(atts).map((a) => a.filename);
    let pick = Object.values(atts).find((a) => XML_NAMES.some((n) => n.toLowerCase() === String(a.filename).toLowerCase()));
    if (!pick) {
      const xmlAtts = Object.values(atts).filter((a) => /\.xml$/i.test(a.filename));
      if (xmlAtts.length === 1) pick = xmlAtts[0];
    }
    return {
      xml: pick ? Buffer.from(pick.content) : null,
      xmlName: pick ? pick.filename : undefined,
      attachments: names
    };
  } finally {
    await doc.destroy().catch(() => { });
  }
}

/* ── CII (UN/CEFACT CrossIndustryInvoice) ──────────────────────────────── */

function ciiParty(el) {
  if (!el) return {};
  const addr = child(el, 'PostalTradeAddress');
  const regs = children(el, 'SpecifiedTaxRegistration');
  let vatId, taxNumber;
  for (const r of regs) {
    const id = child(r, 'ID');
    if (!id) continue;
    const scheme = id.getAttribute && id.getAttribute('schemeID');
    if (scheme === 'VA') vatId = text(id);
    else if (scheme === 'FC') taxNumber = text(id);
    else if (!vatId) vatId = text(id);
  }
  const contact = child(el, 'DefinedTradeContact');
  return {
    id: text(el, 'ID') || text(el, 'GlobalID'),
    registerId: text(el, 'SpecifiedLegalOrganization', 'ID'),
    name: text(el, 'Name'),
    street: addr ? text(addr, 'LineOne') : undefined,
    zip: addr ? text(addr, 'PostcodeCode') : undefined,
    city: addr ? text(addr, 'CityName') : undefined,
    country: addr ? text(addr, 'CountryID') : undefined,
    vatId, taxNumber,
    email: (contact && text(contact, 'EmailURIUniversalCommunication', 'URIID')) || text(el, 'URIUniversalCommunication', 'URIID'),
    contactName: contact ? text(contact, 'PersonName') : undefined,
    phone: contact ? text(contact, 'TelephoneUniversalCommunication', 'CompleteNumber') : undefined
  };
}

function parseCii(doc) {
  const root = doc.documentElement;
  const ctx = child(root, 'ExchangedDocumentContext');
  const exDoc = child(root, 'ExchangedDocument');
  const tx = child(root, 'SupplyChainTradeTransaction');
  const agree = child(tx, 'ApplicableHeaderTradeAgreement');
  const delivery = child(tx, 'ApplicableHeaderTradeDelivery');
  const settle = child(tx, 'ApplicableHeaderTradeSettlement');
  const sum = child(settle, 'SpecifiedTradeSettlementHeaderMonetarySummation');
  const currency = text(settle, 'InvoiceCurrencyCode');

  // EXTENDED: group headers and information lines repeat amounts of other lines
  const counts = (li) => !/^(GROUP|INFORMATION)$/.test(text(li, 'AssociatedDocumentLineDocument', 'LineStatusReasonCode') || '');
  const lines = children(tx, 'IncludedSupplyChainTradeLineItem').filter(counts).map((li, i) => {
    const tax = child(li, 'SpecifiedLineTradeSettlement', 'ApplicableTradeTax');
    const qtyEl = child(li, 'SpecifiedLineTradeDelivery', 'BilledQuantity');
    return {
      id: text(li, 'AssociatedDocumentLineDocument', 'LineID') || String(i + 1),
      name: text(li, 'SpecifiedTradeProduct', 'Name'),
      quantity: num(text(qtyEl)),
      unit: qtyEl && qtyEl.getAttribute ? (qtyEl.getAttribute('unitCode') || undefined) : undefined,
      unitPrice: num(text(li, 'SpecifiedLineTradeAgreement', 'NetPriceProductTradePrice', 'ChargeAmount')),
      netAmount: num(text(li, 'SpecifiedLineTradeSettlement', 'SpecifiedTradeSettlementLineMonetarySummation', 'LineTotalAmount')),
      taxCategory: tax ? text(tax, 'CategoryCode') : undefined,
      taxPercent: tax ? num(text(tax, 'RateApplicablePercent')) : undefined
    };
  });

  const taxBreakdown = children(settle, 'ApplicableTradeTax').map((t) => ({
    category: text(t, 'CategoryCode'),
    rate: num(text(t, 'RateApplicablePercent')),
    basis: num(text(t, 'BasisAmount')),
    tax: num(text(t, 'CalculatedAmount')),
    exemptionReason: text(t, 'ExemptionReason'),
    exemptionReasonCode: text(t, 'ExemptionReasonCode')
  }));

  const allowances = [];
  const charges = [];
  for (const ac of children(settle, 'SpecifiedTradeAllowanceCharge')) {
    const isCharge = /^(true|1)$/i.test(text(ac, 'ChargeIndicator', 'Indicator') || '');
    const cat = child(ac, 'CategoryTradeTax');
    (isCharge ? charges : allowances).push({
      amount: num(text(ac, 'ActualAmount')),
      reason: text(ac, 'Reason'),
      reasonCode: text(ac, 'ReasonCode'),
      taxCategory: cat ? text(cat, 'CategoryCode') : undefined,
      taxPercent: cat ? num(text(cat, 'RateApplicablePercent')) : undefined
    });
  }

  const payMeans = child(settle, 'SpecifiedTradeSettlementPaymentMeans');
  const terms = child(settle, 'SpecifiedTradePaymentTerms');
  const shipTo = delivery ? child(delivery, 'ShipToTradeParty') : null;

  return {
    syntax: 'CII',
    guideline: text(ctx, 'GuidelineSpecifiedDocumentContextParameter', 'ID'),
    number: text(exDoc, 'ID'),
    typeCode: text(exDoc, 'TypeCode'),
    issueDate: date102(text(exDoc, 'IssueDateTime', 'DateTimeString')),
    note: text(exDoc, 'IncludedNote', 'Content'),
    buyerReference: text(agree, 'BuyerReference'),
    orderReference: text(agree, 'BuyerOrderReferencedDocument', 'IssuerAssignedID'),
    currency,
    deliveryDate: delivery ? date102(text(delivery, 'ActualDeliverySupplyChainEvent', 'OccurrenceDateTime', 'DateTimeString')) : undefined,
    dueDate: terms ? date102(text(terms, 'DueDateDateTime', 'DateTimeString')) : undefined,
    paymentTerms: terms ? text(terms, 'Description') : undefined,
    payment: {
      iban: payMeans ? text(payMeans, 'PayeePartyCreditorFinancialAccount', 'IBANID') : undefined,
      bic: payMeans ? text(payMeans, 'PayeeSpecifiedCreditorFinancialInstitution', 'BICID') : undefined,
      meansCode: payMeans ? text(payMeans, 'TypeCode') : undefined
    },
    seller: ciiParty(child(agree, 'SellerTradeParty')),
    buyer: ciiParty(child(agree, 'BuyerTradeParty')),
    delivery: shipTo ? ciiParty(shipTo) : undefined,
    lines, allowances, charges, taxBreakdown,
    totals: {
      lineTotal: num(text(sum, 'LineTotalAmount')),
      chargeTotal: num(text(sum, 'ChargeTotalAmount')),
      allowanceTotal: num(text(sum, 'AllowanceTotalAmount')),
      taxBasisTotal: num(text(sum, 'TaxBasisTotalAmount')),
      taxTotal: num(text(inCurrency(children(sum, 'TaxTotalAmount'), currency))),
      rounding: num(text(sum, 'RoundingAmount')),
      grandTotal: num(text(sum, 'GrandTotalAmount')),
      prepaid: num(text(sum, 'TotalPrepaidAmount')),
      duePayable: num(text(sum, 'DuePayableAmount'))
    }
  };
}

/* ── UBL (Invoice / CreditNote, the other XRechnung syntax) ────────────── */

function ublParty(el) {
  if (!el) return {};
  const p = child(el, 'Party') || el;
  const addr = child(p, 'PostalAddress');
  // one entry per tax: VAT = VAT ID, anything else (FC) = national tax number
  const taxes = children(p, 'PartyTaxScheme');
  const isVat = (t) => (text(t, 'TaxScheme', 'ID') || 'VAT').toUpperCase() === 'VAT';
  const legal = child(p, 'PartyLegalEntity');
  const contact = child(p, 'Contact');
  return {
    id: text(p, 'PartyIdentification', 'ID'),
    registerId: legal ? text(legal, 'CompanyID') : undefined,
    name: (legal && text(legal, 'RegistrationName')) || text(p, 'PartyName', 'Name'),
    street: addr ? text(addr, 'StreetName') : undefined,
    zip: addr ? text(addr, 'PostalZone') : undefined,
    city: addr ? text(addr, 'CityName') : undefined,
    country: addr ? text(addr, 'Country', 'IdentificationCode') : undefined,
    vatId: text(taxes.find(isVat), 'CompanyID'),
    taxNumber: text(taxes.find((t) => !isVat(t)), 'CompanyID'),
    email: (contact && text(contact, 'ElectronicMail')) || text(p, 'EndpointID'),
    contactName: contact ? text(contact, 'Name') : undefined,
    phone: contact ? text(contact, 'Telephone') : undefined
  };
}

function parseUbl(doc) {
  const root = doc.documentElement;
  const isCredit = root.localName === 'CreditNote';
  const lineName = isCredit ? 'CreditNoteLine' : 'InvoiceLine';
  const qtyName = isCredit ? 'CreditedQuantity' : 'InvoicedQuantity';

  const lines = children(root, lineName).map((li, i) => {
    const q = child(li, qtyName);
    const cat = child(li, 'Item', 'ClassifiedTaxCategory');
    return {
      id: text(li, 'ID') || String(i + 1),
      name: text(li, 'Item', 'Name'),
      quantity: num(text(q)),
      unit: q && q.getAttribute ? (q.getAttribute('unitCode') || undefined) : undefined,
      unitPrice: num(text(li, 'Price', 'PriceAmount')),
      netAmount: num(text(li, 'LineExtensionAmount')),
      taxCategory: cat ? text(cat, 'ID') : undefined,
      taxPercent: cat ? num(text(cat, 'Percent')) : undefined
    };
  });

  const currency = text(root, 'DocumentCurrencyCode');
  const taxTotalEl = inCurrency(children(root, 'TaxTotal'), currency, (e) => child(e, 'TaxAmount'));
  const taxBreakdown = taxTotalEl ? children(taxTotalEl, 'TaxSubtotal').map((s) => {
    const cat = child(s, 'TaxCategory');
    return {
      category: cat ? text(cat, 'ID') : undefined,
      rate: cat ? num(text(cat, 'Percent')) : undefined,
      basis: num(text(s, 'TaxableAmount')),
      tax: num(text(s, 'TaxAmount')),
      exemptionReason: cat ? text(cat, 'TaxExemptionReason') : undefined,
      exemptionReasonCode: cat ? text(cat, 'TaxExemptionReasonCode') : undefined
    };
  }) : [];

  const allowances = [];
  const charges = [];
  for (const ac of children(root, 'AllowanceCharge')) {
    const isCharge = /^(true|1)$/i.test(text(ac, 'ChargeIndicator') || '');
    const cat = child(ac, 'TaxCategory');
    (isCharge ? charges : allowances).push({
      amount: num(text(ac, 'Amount')),
      reason: text(ac, 'AllowanceChargeReason'),
      reasonCode: text(ac, 'AllowanceChargeReasonCode'),
      taxCategory: cat ? text(cat, 'ID') : undefined,
      taxPercent: cat ? num(text(cat, 'Percent')) : undefined
    });
  }

  const money = child(root, 'LegalMonetaryTotal') || child(root, 'RequestedMonetaryTotal');
  const payMeans = child(root, 'PaymentMeans');
  const deliv = child(root, 'Delivery');

  return {
    syntax: 'UBL',
    guideline: text(root, 'CustomizationID'),
    number: text(root, 'ID'),
    typeCode: text(root, isCredit ? 'CreditNoteTypeCode' : 'InvoiceTypeCode') || (isCredit ? '381' : '380'),
    issueDate: text(root, 'IssueDate'),
    note: text(root, 'Note'),
    buyerReference: text(root, 'BuyerReference'),
    orderReference: text(root, 'OrderReference', 'ID'),
    currency,
    dueDate: text(root, 'DueDate') || (payMeans ? text(payMeans, 'PaymentDueDate') : undefined), // credit notes
    deliveryDate: deliv ? text(deliv, 'ActualDeliveryDate') : undefined,
    paymentTerms: text(root, 'PaymentTerms', 'Note'),
    payment: {
      iban: payMeans ? text(payMeans, 'PayeeFinancialAccount', 'ID') : undefined,
      bic: payMeans ? text(payMeans, 'PayeeFinancialAccount', 'FinancialInstitutionBranch', 'ID') : undefined,
      meansCode: payMeans ? text(payMeans, 'PaymentMeansCode') : undefined
    },
    seller: ublParty(child(root, 'AccountingSupplierParty')),
    buyer: ublParty(child(root, 'AccountingCustomerParty')),
    delivery: deliv ? {
      country: text(deliv, 'DeliveryLocation', 'Address', 'Country', 'IdentificationCode'),
      city: text(deliv, 'DeliveryLocation', 'Address', 'CityName')
    } : undefined,
    lines, allowances, charges, taxBreakdown,
    totals: {
      lineTotal: money ? num(text(money, 'LineExtensionAmount')) : undefined,
      allowanceTotal: money ? num(text(money, 'AllowanceTotalAmount')) : undefined,
      chargeTotal: money ? num(text(money, 'ChargeTotalAmount')) : undefined,
      taxBasisTotal: money ? num(text(money, 'TaxExclusiveAmount')) : undefined,
      taxTotal: taxTotalEl ? num(text(taxTotalEl, 'TaxAmount')) : undefined,
      rounding: money ? num(text(money, 'PayableRoundingAmount')) : undefined,
      grandTotal: money ? num(text(money, 'TaxInclusiveAmount')) : undefined,
      prepaid: money ? num(text(money, 'PrepaidAmount')) : undefined,
      duePayable: money ? num(text(money, 'PayableAmount')) : undefined
    }
  };
}

/* ── audit: EN 16931 rules against the DECLARED values ─────────────────── */

/** `de`: the same problem in German for the public checker page. */
function finding(list, rule, ok, message, de, level = 'error') {
  list.push({ rule, level, ok: !!ok, message, ...(ok ? {} : { messageDe: de }) });
}
const eur = (v) => v.toFixed(2).replace('.', ',');

function audit(inv, profile) {
  const c = [];
  const t = inv.totals || {};
  const near = (a, b) => a !== undefined && b !== undefined && Math.abs(a - b) < 0.011;
  const s = inv.seller || {}, b = inv.buyer || {};
  // MINIMUM and BASIC WL carry no lines by design. They are accounting aids, not e-invoices.
  const headerOnly = profile === 'MINIMUM' || profile === 'BASIC WL';

  finding(c, 'BR-01', !!inv.guideline, inv.guideline ? `Specification identifier present (${inv.guideline}).` : 'Specification identifier (BT-24) is missing.', 'Die Kennung der Spezifikation (BT-24) fehlt.');
  finding(c, 'BR-02', !!inv.number, inv.number ? `Invoice number "${inv.number}" present.` : 'Invoice number (BT-1) is missing.', 'Die Rechnungsnummer (BT-1) fehlt.');
  finding(c, 'BR-03', !!inv.issueDate, inv.issueDate ? `Issue date ${inv.issueDate} present.` : 'Issue date (BT-2) is missing.', 'Das Rechnungsdatum (BT-2) fehlt.');
  finding(c, 'BR-04', /^\d{2,3}$/.test(String(inv.typeCode || '')), inv.typeCode ? `Type code ${inv.typeCode}${TYPE_LABELS[inv.typeCode] ? ` (${TYPE_LABELS[inv.typeCode]})` : ''}.` : 'Invoice type code (BT-3) is missing.', 'Der Code für die Rechnungsart (BT-3) fehlt oder ist ungültig.');
  finding(c, 'BR-05', /^[A-Z]{3}$/.test(inv.currency || ''), inv.currency ? `Currency ${inv.currency}.` : 'Currency code (BT-5) is missing.', 'Der Währungscode (BT-5) fehlt oder ist ungültig.');
  finding(c, 'BR-06', !!(inv.seller && inv.seller.name), inv.seller && inv.seller.name ? `Seller: ${inv.seller.name}.` : 'Seller name (BT-27) is missing.', 'Der Name des Verkäufers (BT-27) fehlt.');
  finding(c, 'BR-09', !!(inv.seller && inv.seller.country), inv.seller && inv.seller.country ? `Seller country ${inv.seller.country}.` : 'Seller country (BT-40) is missing.', 'Das Land des Verkäufers (BT-40) fehlt.');
  const known = s.vatId || s.id || s.registerId;
  finding(c, 'BR-CO-26', !!known, known ? 'Seller can be identified (VAT ID, seller ID or register number).'
    : `Seller VAT ID (BT-31), seller ID (BT-29) or register number (BT-30) is missing.${s.taxNumber ? ' The tax number (BT-32) alone is not enough.' : ''}`,
    `USt-IdNr. (BT-31), Kennung (BT-29) oder Registernummer (BT-30) des Verkäufers fehlt.${s.taxNumber ? ' Die Steuernummer (BT-32) allein genügt nicht.' : ''}`);
  finding(c, 'BR-07', !!(inv.buyer && inv.buyer.name), inv.buyer && inv.buyer.name ? `Buyer: ${inv.buyer.name}.` : 'Buyer name (BT-44) is missing.', 'Der Name des Käufers (BT-44) fehlt.');
  if (profile !== 'MINIMUM') finding(c, 'BR-11', !!b.country, b.country ? `Buyer country ${b.country}.` : 'Buyer country (BT-55) is missing.', 'Das Land des Käufers (BT-55) fehlt.');
  finding(c, 'BR-16', inv.lines.length > 0, inv.lines.length ? `${inv.lines.length} invoice line${inv.lines.length === 1 ? '' : 's'}.`
    : headerOnly ? `The profile ${profile} contains no invoice lines. It is an accounting aid and does not count as an e-invoice under the German B2B mandate.`
      : 'No invoice lines (BG-25) found.',
  headerOnly ? `Das Profil ${profile} enthält keine Rechnungspositionen. Es ist eine Buchungshilfe und gilt in Deutschland nicht als E-Rechnung.` : 'Keine Rechnungspositionen (BG-25) gefunden.');

  inv.lines.forEach((l) => {
    if (!l.name) finding(c, 'BR-25', false, `Line ${l.id}: item name is missing.`, `Position ${l.id}: Die Bezeichnung des Artikels fehlt.`);
    if (l.netAmount === undefined) finding(c, 'BR-24', false, `Line ${l.id}: line net amount is missing.`, `Position ${l.id}: Der Nettobetrag fehlt.`);
  });

  // calculation rules, on the declared values
  if (inv.lines.length && t.lineTotal !== undefined) {
    const sum = round2(inv.lines.reduce((a, l) => a + (l.netAmount || 0), 0));
    finding(c, 'BR-CO-10', near(sum, t.lineTotal), near(sum, t.lineTotal) ? `Sum of lines (${sum.toFixed(2)}) matches the declared line total.` : `Sum of lines is ${sum.toFixed(2)} but the invoice declares ${t.lineTotal.toFixed(2)} (BT-106).`, `Die Positionen ergeben ${eur(sum)}, in der Rechnung stehen ${eur(t.lineTotal)} (BT-106).`);
  }
  if (t.taxBasisTotal !== undefined && t.lineTotal !== undefined) {
    const expect = round2(t.lineTotal - (t.allowanceTotal || 0) + (t.chargeTotal || 0));
    finding(c, 'BR-CO-13', near(expect, t.taxBasisTotal), near(expect, t.taxBasisTotal) ? `Tax basis ${t.taxBasisTotal.toFixed(2)} is consistent with lines, allowances and charges.` : `Tax basis should be ${expect.toFixed(2)} (lines - allowances + charges) but the invoice declares ${t.taxBasisTotal.toFixed(2)}.`, `Die Steuerbasis müsste ${eur(expect)} sein (Positionen - Nachlässe + Zuschläge), in der Rechnung stehen ${eur(t.taxBasisTotal)}.`);
  }
  if (inv.taxBreakdown.length && t.taxTotal !== undefined) {
    const sumTax = round2(inv.taxBreakdown.reduce((a, g) => a + (g.tax || 0), 0));
    finding(c, 'BR-CO-14', near(sumTax, t.taxTotal), near(sumTax, t.taxTotal) ? `VAT total ${t.taxTotal.toFixed(2)} matches the sum of the VAT breakdown.` : `VAT breakdown sums to ${sumTax.toFixed(2)} but the invoice declares ${t.taxTotal.toFixed(2)} (BT-110).`, `Die Steueraufschlüsselung ergibt ${eur(sumTax)}, in der Rechnung stehen ${eur(t.taxTotal)} (BT-110).`);
  }
  if (t.grandTotal !== undefined && t.taxBasisTotal !== undefined) {
    const expect = round2(t.taxBasisTotal + (t.taxTotal || 0));
    finding(c, 'BR-CO-15', near(expect, t.grandTotal), near(expect, t.grandTotal) ? `Grand total ${t.grandTotal.toFixed(2)} = tax basis + VAT.` : `Grand total should be ${expect.toFixed(2)} but the invoice declares ${t.grandTotal.toFixed(2)} (BT-112).`, `Der Bruttobetrag müsste ${eur(expect)} sein, in der Rechnung stehen ${eur(t.grandTotal)} (BT-112).`);
  }
  if (t.duePayable !== undefined && t.grandTotal !== undefined) {
    const expect = round2(t.grandTotal - (t.prepaid || 0) + (t.rounding || 0));
    finding(c, 'BR-CO-16', near(expect, t.duePayable), near(expect, t.duePayable) ? `Amount due ${t.duePayable.toFixed(2)} is consistent${t.prepaid ? ' with the prepaid amount' : ''}.` : `Amount due should be ${expect.toFixed(2)} but the invoice declares ${t.duePayable.toFixed(2)} (BT-115).`, `Der Zahlbetrag müsste ${eur(expect)} sein, in der Rechnung stehen ${eur(t.duePayable)} (BT-115).`);
  }
  let co17fail = false;
  for (const g of inv.taxBreakdown) {
    if (g.category === 'S' && g.basis !== undefined && g.rate !== undefined && g.tax !== undefined) {
      const expect = round2((g.basis * g.rate) / 100);
      if (!near(expect, g.tax)) {
        co17fail = true;
        // the official rule accepts a difference below 1.00, which covers VAT rounded per line
        finding(c, 'BR-CO-17', false, `VAT group ${g.rate}%: ${g.basis.toFixed(2)} x ${g.rate}% should be ${expect.toFixed(2)}, the invoice declares ${g.tax.toFixed(2)}.`,
          `Umsatzsteuer ${String(g.rate).replace('.', ',')} %: ${eur(g.basis)} x ${String(g.rate).replace('.', ',')} % ergibt ${eur(expect)}, in der Rechnung stehen ${eur(g.tax)}.`, Math.abs(expect - g.tax) < 1 ? 'warning' : 'error');
      }
    }
    if (g.category && ['E', 'AE', 'K', 'G'].includes(g.category) && !g.exemptionReason && !g.exemptionReasonCode) {
      finding(c, 'BR-' + (g.category === 'AE' ? 'AE' : g.category === 'K' ? 'IC' : g.category) + '-10', false, `VAT category ${g.category} has no exemption reason (BT-120/121).`, `Für die Steuerkategorie ${g.category} fehlt der Befreiungsgrund (BT-120/121).`);
    }
  }
  if (inv.taxBreakdown.length && !co17fail) {
    finding(c, 'BR-CO-17', true, 'Per-category VAT amounts are consistent with basis x rate.');
  }

  const errors = c.filter((x) => !x.ok && x.level === 'error');
  const warnings = c.filter((x) => !x.ok && x.level === 'warning');
  return { ok: errors.length === 0, errors, warnings, checks: c, rulesChecked: c.length };
}

/* ── entry point ───────────────────────────────────────────────────────── */

function profileOf(guideline) {
  if (!guideline) return { profile: 'UNKNOWN', label: 'Unknown guideline' };
  for (const g of GUIDELINE_LABELS) if (g.match.test(guideline)) return g;
  return { profile: 'OTHER', label: guideline };
}

/**
 * Parses an incoming e-invoice.
 * @param {Buffer} buffer         file bytes (PDF or XML)
 * @param {string} [fileName]     original name, used only for the report
 * @returns structured report; throws { code, message } on unusable input
 */
async function parseEInvoice(buffer, fileName) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 5) {
    throw err('INVALID_INPUT_DATA', 'The request body is empty.', 'Die Datei ist leer.');
  }
  const source = { fileName: fileName || undefined };
  let xmlBuffer;

  if (buffer.slice(0, 5).toString() === '%PDF-') {
    source.type = 'pdf';
    let extracted;
    try {
      extracted = await extractFromPdf(buffer);
    } catch (e) {
      throw err('INVALID_PDF', `The PDF could not be read: ${e.message}`, 'Die PDF konnte nicht gelesen werden. Sie ist beschädigt oder mit einem Passwort geschützt.');
    }
    source.attachments = extracted.attachments;
    if (!extracted.xml) {
      throw err('NO_EMBEDDED_XML',
        extracted.attachments.length
          ? `The PDF has attachments (${extracted.attachments.join(', ')}) but none is a recognizable e-invoice XML.`
          : 'This PDF contains no embedded XML. It is a plain PDF, not a ZUGFeRD / Factur-X e-invoice. Plain PDF invoices no longer qualify under the German B2B mandate.',
        extracted.attachments.length
          ? `Die PDF enthält Anhänge (${extracted.attachments.join(', ')}), aber kein E-Rechnungs-XML.`
          : 'Diese PDF enthält kein eingebettetes XML. Sie ist eine gewöhnliche PDF und keine E-Rechnung im Format ZUGFeRD / Factur-X.');
    }
    source.embeddedFileName = extracted.xmlName;
    xmlBuffer = extracted.xml;
  } else {
    source.type = 'xml';
    xmlBuffer = buffer;
  }

  let doc;
  const parseErrors = [];
  try {
    doc = new DOMParser({
      onError: (level, msg) => { if (level === 'fatalError' || level === 'error') parseErrors.push(msg); }
    }).parseFromString(decodeXml(xmlBuffer), 'text/xml');
  } catch (e) {
    throw err('INVALID_XML', `The XML is not well formed: ${e.message}`, 'Die Datei ist kein gültiges XML.');
  }
  if (!doc || !doc.documentElement || parseErrors.length) {
    throw err('INVALID_XML', `The XML is not well formed${parseErrors.length ? `: ${parseErrors[0]}` : '.'}`, 'Die Datei ist kein gültiges XML.');
  }

  const rootName = doc.documentElement.localName;
  let inv;
  if (rootName === 'CrossIndustryInvoice') inv = parseCii(doc);
  else if (rootName === 'Invoice' || rootName === 'CreditNote') inv = parseUbl(doc);
  else throw err('UNSUPPORTED_XML', `Root element <${rootName}> is neither a UN/CEFACT CrossIndustryInvoice (CII) nor a UBL Invoice/CreditNote.`,
    'Das XML ist keine E-Rechnung im Format CII oder UBL.');

  const prof = profileOf(inv.guideline);
  const findings = audit(inv, prof.profile);

  return {
    source,
    syntax: inv.syntax,
    standard: inv.syntax === 'CII' ? 'ZUGFeRD / Factur-X (CII)' : 'UBL 2.1',
    guideline: inv.guideline,
    profile: prof.profile,
    profileLabel: prof.label,
    typeCodeLabel: TYPE_LABELS[inv.typeCode],
    invoice: inv,
    findings,
    ok: findings.ok
  };
}

/** Bytes to text in the encoding the file declares (older systems still write ISO-8859-1). */
function decodeXml(buf) {
  let enc = 'utf-8';
  if (buf[0] === 0xff && buf[1] === 0xfe) enc = 'utf-16le';
  else if (buf[0] === 0xfe && buf[1] === 0xff) enc = 'utf-16be';
  else {
    const m = buf.subarray(0, 200).toString('latin1').match(/<\?xml[^>]*encoding=["']([\w.-]+)["']/i);
    if (m) enc = m[1];
  }
  try { return new TextDecoder(enc).decode(buf); } catch { return new TextDecoder('utf-8').decode(buf); }
}

function err(code, message, messageDe) {
  const e = new Error(message);
  e.code = code;
  e.messageDe = messageDe;
  return e;
}

module.exports = { parseEInvoice };
