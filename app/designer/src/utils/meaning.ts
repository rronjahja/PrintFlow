import { t } from '../core/i18n';
import type { LayoutElement, LayoutWindow, TableColumn } from '../core/types';
import { childrenOf, withChildren } from '../core/types';
import { fieldsOf } from '../core/values';
import { getPath, setPath } from './data-utils';
import { columnsFor, listFields, type FieldInfo } from './fields';

/**
 * Which field of somebody's data is meant? Every system has its own names: the number of an
 * invoice is called number, belegnummer or BillingDocument. Used by the e-invoice and by the
 * ready-made blocks.
 */

/** Other names, the most likely first. The last part of the standard field always counts, too. */
export const WORDS: Record<string, string> = {
  number: 'invoicenumber invoiceno rechnungsnummer rechnungsnr belegnummer belegnr billingdocument documentnumber nummer nr',
  issueDate: 'invoicedate rechnungsdatum issuedate belegdatum billingdocumentdate datum',
  dueDate: 'faelligkeit fälligkeitsdatum faelligkeitsdatum faellig fällig faelligam fälligam paymentdue netduedate zahlbarbis',
  deliveryDate: 'lieferdatum leistungsdatum servicedate shippingdate',
  currency: 'waehrung währung currencycode transactioncurrency',
  typeCode: 'invoicetype kind',
  buyerReference: 'leitwegid leitweg customerreference yourreference ihrzeichen',
  orderReference: 'ponumber purchaseorder bestellnummer bestellnr ordernumber orderno purchaseorderbycustomer',
  note: 'bemerkung hinweis remarks comment',
  'seller.name': 'companyname firma', 'seller.street': 'strasse straße streetname address', 'seller.zip': 'plz postalcode postcode', 'seller.city': 'ort stadt cityname', 'seller.country': 'land countrycode',
  'seller.vatId': 'ustid ustidnr vat vatnumber vatregistration', 'seller.taxNumber': 'steuernummer taxno taxnumber1', 'seller.id': 'companyid', 'seller.email': 'mail emailaddress', 'seller.contactName': 'ansprechpartner contact contactperson sachbearbeiter', 'seller.phone': 'telefon tel phonenumber', 'seller.web': 'website homepage webseite internet',
  'buyer.name': 'customername companyname firma soldtopartyname customerfullname organizationname', 'buyer.street': 'strasse straße streetname address', 'buyer.zip': 'plz postalcode postcode', 'buyer.city': 'ort stadt cityname', 'buyer.country': 'land countrycode', 'buyer.vatId': 'ustid ustidnr vat vatnumber vatregistration', 'buyer.email': 'mail emailaddress',
  'buyer.number': 'customernumber customerno kundennummer kundennr debitor nummer nr customerid soldtoparty', 'buyer.contactName': 'ansprechpartner contact contactperson',
  'payment.iban': 'bankaccount', 'payment.bic': 'swift', 'payment.terms': 'paymentterms zahlungsbedingungen zahlungsziel', prepaidAmount: 'anzahlung prepaid paid downpayment', roundingAmount: 'rundung',
  'totals.net': 'netto nettobetrag nettosumme netamount totalnetamount nettotal subtotal zwischensumme', 'totals.vat': 'mwst ust tax taxamount vatamount umsatzsteuer steuer totaltaxamount', 'totals.gross': 'brutto bruttobetrag gesamtbetrag rechnungsbetrag endbetrag total totalamount grandtotal totalgrossamount amountdue gesamt',
  lines: 'positions positionen lines lineitems rows artikel',
  'line.pos': 'position posnr nr line lineno billingdocumentitem', 'line.name': 'description name text bezeichnung beschreibung material product productname billingdocumentitemtext itemtext title titel', 'line.text': 'description beschreibung details info', 'line.quantity': 'menge qty billingquantity anzahl', 'line.unit': 'uom einheit me unitlabel billingquantityunit',
  'line.unitPrice': 'price einzelpreis preis netprice', 'line.netAmount': 'total lineamount netamount nettobetrag betrag gesamt linetotal', 'line.taxPercent': 'vat vatrate taxrate mwst ust steuersatz mwstsatz vatpercent', 'line.taxCategory': 'vatcategory steuerkategorie',
  allowances: 'discounts rabatte', 'allowance.amount': 'betrag value', 'allowance.reason': 'grund text description', 'allowance.taxPercent': 'vat taxrate mwst', charges: 'surcharges zuschlaege zuschläge', 'charge.amount': 'betrag value', 'charge.reason': 'grund text description', 'charge.taxPercent': 'vat taxrate mwst',
  'delivery.name': 'recipient', 'delivery.street': 'strasse straße streetname', 'delivery.zip': 'plz postalcode', 'delivery.city': 'ort stadt cityname', 'delivery.country': 'land countrycode'
};
const SIDES: Record<string, RegExp> = {
  seller: /seller|supplier|company|vendor|sender|lieferant|verkaeufer|verkäufer|absender|firma|aussteller/i, buyer: /buyer|customer|recipient|billto|bill_to|soldto|client|kunde|kaeufer|käufer|empfaenger|empfänger|debitor|rechnungsadresse/i,
  delivery: /delivery|shipto|ship_to|lieferadresse|warenempf/i, payment: /payment|bank|konto|zahlung/i
};
const bare = (s: string) => s.toLowerCase().replace(/[^a-z0-9äöüß]/g, ''), leaf = (path: string) => bare(path.split('.').pop()!);

/** The field that is probably meant: by its name and by the object it is in. `standard` is the usual field. */
export function guess(key: string, standard: string, fields: FieldInfo[]): string | undefined {
  const own = key.split('.')[0], side = SIDES[own], names = [leaf(standard), ...(WORDS[key] ?? '').split(' ').map(bare)];
  const rank = (f: FieldInfo): number => {
    const first = f.path.split('.')[0], at = names.indexOf(leaf(f.path));
    if (!side) return at < 0 || Object.values(SIDES).some((x) => x.test(first)) ? -1 : at + (/invoice|rechnung|beleg|document|header|kopf|total|summe/i.test(first) || first === f.path ? 0 : 50);
    if (!side.test(f.path) || Object.entries(SIDES).some(([k, x]) => k !== own && x.test(f.path) && !side.test(first))) return -1;
    return at >= 0 ? at : names.indexOf(leaf(f.path).replace(/^(seller|supplier|company|buyer|customer|delivery|bank|kunden?|firmen?)/, ''));
  };
  return fields.map((f) => ({ f, n: rank(f) })).filter((x) => x.n >= 0).sort((a, b) => a.n - b.n)[0]?.f.path;
}

/* ── ready-made blocks ── */

/** The fields of the blocks that have another name in WORDS. */
const KEYS: Record<string, string> = { 'invoice.number': 'number', 'invoice.date': 'issueDate', 'invoice.dueDate': 'dueDate', 'invoice.poNumber': 'orderReference' };
const ROW_KEYS: Record<string, string> = { pos: 'line.pos', description: 'line.name', title: 'line.name', text: 'line.text', quantity: 'line.quantity', unitPrice: 'line.unitPrice', price: 'line.unitPrice', amount: 'line.netAmount' };
type Data = Record<string, unknown>;
type Section = Omit<LayoutWindow, 'x' | 'y'>;

const isDate = (v: unknown) => typeof v === 'string' && /^(\d{4}-\d{2}-\d{2}|\/Date\()/.test(v), isNumber = (v: unknown) => typeof v === 'number' || (typeof v === 'string' && /^-?\d+([.,]\d+)?$/.test(v.trim()));
/** Could this value stand where the block shows `example`? */
const alike = (v: unknown, example: unknown): boolean => (example === undefined ? true : typeof example === 'number' ? isNumber(v) : isDate(example) ? isDate(v) : typeof v === 'string' || typeof v === 'number');

/** A list of the data for the rows of a block: the one in which most of its fields are found. */
function listFor(fields: string[], sampleData: string, example: Data, used: Set<string | undefined>): { path: string; value: unknown; found: Map<string, string>; rows: FieldInfo[] } | null {
  const lists = listFields(sampleData, undefined, 'list').map((l) => {
    const rows = listFields(sampleData, { type: 'TABLE', binding: l.path }), found = new Map<string, string>();
    for (const f of fields) {
      const free = rows.filter((r) => ![...found.values()].includes(r.path) && alike(r.value, example[f])), hit = free.some((r) => r.path === f) ? f : guess(ROW_KEYS[f] ?? f, f, free);
      if (hit) found.set(f, hit);
    }
    return { path: l.path, value: l.value, found, rows };
  });
  return lists.filter((l) => l.rows.length).sort((a, b) => b.found.size - a.found.size || Number(used.has(a.path)) - Number(used.has(b.path)))[0] ?? null;
}

/**
 * Puts a ready-made block into a template that already has data: it shows the fields that mean
 * the same there, and leaves out what the data does not have. The own company is written as
 * text when it is not in the data. Returns the sample data that has to be added.
 */
export function fitToData<T extends Section>(w: T, example: Data, sampleData: string, used: Set<string | undefined>): { window: T; data: Data } {
  const add: Data = {}, fields = listFields(sampleData);
  if (w.type === 'TABLE' || w.type === 'SUBFORM') {
    const row = ((example[w.binding!] as Data[] | undefined) ?? [])[0] ?? {}, asked = w.type === 'TABLE' ? w.columns!.map((c) => c.binding) : childrenOf(w as unknown as LayoutWindow).flatMap((e) => (e.binding ? [e.binding] : []));
    const list = listFor(asked, sampleData, row, used);
    if (!list || (list.found.size < 2 && w.type === 'SUBFORM')) return { window: w, data: { [w.binding!]: example[w.binding!] } };
    if (w.type === 'SUBFORM') return { window: withChildren({ ...w, binding: list.path } as unknown as LayoutWindow, childrenOf(w as unknown as LayoutWindow).flatMap((e) => (!e.binding ? [e] : list.found.has(e.binding) ? [{ ...e, binding: list.found.get(e.binding) }] : []))) as unknown as T, data: {} };
    let columns: TableColumn[] = w.columns!.flatMap((c) => (list.found.has(c.binding) ? [{ ...c, binding: list.found.get(c.binding)! }] : []));
    const unit = guess('line.unit', 'unit', list.rows), after = columns.findIndex((c) => c.binding === list.found.get('quantity'));
    if (unit && after >= 0) columns.splice(after + 1, 0, { label: t('Unit'), binding: unit, width: 48 });
    if (list.found.size < 2) columns = columnsFor(list.value, w.width);
    else { const wide = columns.reduce((a, c) => a + c.width, 0), most = columns.reduce((a, c) => (c.width > a.width ? c : a)); columns = columns.map((c) => (c === most ? { ...c, width: Math.round((c.width + w.width - wide) * 100) / 100 } : c)); }
    return { window: { ...w, binding: list.path, columns }, data: {} };
  }

  const list = childrenOf(w as unknown as LayoutWindow), texts = (e: LayoutElement): (string | undefined)[] => [e.text, ...Object.values(e.giro ?? {})];
  const paths = [...new Set(list.flatMap((e) => [...(e.binding ? [e.binding] : []), ...texts(e).flatMap((x) => fieldsOf(x).map((f) => f.path))]))];
  const found = new Map(paths.map((p) => [p, fields.some((f) => f.path === p) ? p : guess(KEYS[p] ?? p, p, fields.filter((f) => alike(f.value, getPath(example, p))))]));
  // the own name and address are seldom in the data. An IBAN always stays a field: nobody should be paid on the one of the example
  const fixed = (p: string) => !found.get(p) && p.startsWith('seller.'), covered = paths.some((p) => found.get(p) && !p.startsWith('seller.')), absent = (p: string) => !found.get(p) && covered && !/^(seller|payment)\./.test(p);
  for (const p of paths) if (!found.get(p) && !fixed(p) && !absent(p)) setPath(add, p, getPath(example, p));
  const write = (text: string): string => text.split('\n').flatMap((line) => {
    const inside = fieldsOf(line);
    if (inside.length && inside.every((f) => absent(f.path))) return [];
    const out = line.replace(/\{\{\s*([^{}|?]+?)(\??)\s*(\|[^{}]*)?\}\}/g, (all, p: string, _optional, format: string | undefined) => (!paths.includes(p) ? all : found.get(p) ? `{{${found.get(p)}${format ? ` ${format.trim()}` : ''}}}` : fixed(p) ? String(getPath(example, p) ?? '') : absent(p) ? '' : all));
    return [inside.some((f) => absent(f.path)) ? out.replace(/\s{2,}/g, ' ').replace(/^[\s·,]+|[\s·,]+$/g, '') : out];
  }).join('\n');
  const gone = new Set<LayoutElement>(), next = new Map<LayoutElement, LayoutElement>();
  for (const e of list) {
    if (e.binding && absent(e.binding)) { gone.add(e); continue; }
    if (e.binding) { next.set(e, fixed(e.binding) ? { ...e, binding: undefined, format: undefined, text: String(getPath(example, e.binding) ?? '') } : { ...e, binding: found.get(e.binding) ?? e.binding }); continue; }
    const text = e.text === undefined ? undefined : write(e.text);
    if (e.text && !text) { gone.add(e); continue; }
    next.set(e, { ...e, ...(text === undefined ? {} : { text }), ...(e.giro ? { giro: Object.fromEntries(Object.entries(e.giro).map(([k, v]) => [k, write(v ?? '') || undefined])) } : {}) });
  }
  // the small title above a value goes with it, and lines below a line that is missing move up
  for (const e of list) if (gone.has(e) && e.binding) { const title = list.find((x) => !x.binding && x.text && !fieldsOf(x.text).length && Math.abs((x.x ?? 0) - (e.x ?? 0)) < 1 && (x.y ?? 0) < (e.y ?? 0) && (e.y ?? 0) - (x.y ?? 0) < 18); if (title) gone.add(title); }
  const ys = [...new Set(list.map((e) => e.y ?? 0))].sort((a, b) => a - b);
  let up = 0;
  const moved = new Map(ys.map((y, i) => { const at = y - up, row = list.filter((e) => (e.y ?? 0) === y); if (row.every((e) => gone.has(e)) && i + 1 < ys.length) up += ys[i + 1] - y; return [y, at]; }));
  const kept = list.filter((e) => !gone.has(e)).map((e) => ({ ...next.get(e)!, ...(e.y === undefined ? {} : { y: Math.round(moved.get(e.y)! * 100) / 100 }) }));
  return { window: withChildren(w as unknown as LayoutWindow, kept) as unknown as T, data: add };
}
