import { useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch } from 'react';
import { einvoiceCheck, type EInvoiceCheckResult, type EInvoiceFinding } from '../core/api';
import { t, tm, tn } from '../core/i18n';
import { messageOf, notify } from '../core/notify';
import type { EditorAction } from '../core/state';
import type { EInvoiceConfig, EInvoiceProfile } from '../core/types';
import { formatValue, resolveValue, toSourceMap } from '../core/values';
import { listFields, parseData, type FieldInfo } from '../utils/fields';
import { guess } from '../utils/meaning';
import { FieldInput } from './FieldPicker';
import { Button, Caption, Field, Group, Icon, NumberInput, openGroup, saveFile, Switch } from './ui';

/** ZUGFeRD / Factur-X: which field of the data is which part of the invoice, and whether it is complete. */

const PROFILES: [EInvoiceProfile, string, string][] = [
  ['EN16931', 'EN 16931 (Comfort)', 'For invoices between companies in Germany and the EU. The right choice in most cases.'],
  ['XRECHNUNG', 'XRechnung', 'For public authorities in Germany. They also ask for a Leitweg-ID, a contact person and the payment details.'],
  ['BASIC', 'Basic', 'For simple invoices, without contact persons and BIC.'],
  ['MINIMUM', 'Minimum', 'Only the most important figures as an aid for booking. It does not count as an e-invoice in Germany.']
];
const ZERO: [string, string][] = [['Z', 'Zero rate (Z)'], ['E', 'Exempt from VAT (E)'], ['AE', 'Reverse charge (AE)'], ['K', 'Delivery within the EU (K)'], ['G', 'Export (G)']];

/** key of the mapping, label, field that is used without a mapping, explanation */
type Part = [string, string, string, string?];
const PARTS: { id: string; title: string; note?: string; parts: Part[] }[] = [
  { id: 'invoice', title: 'Invoice', parts: [
    ['number', 'Invoice number', 'invoice.number'], ['issueDate', 'Invoice date', 'invoice.date'], ['dueDate', 'Due date', 'invoice.dueDate'],
    ['deliveryDate', 'Delivery date', 'invoice.deliveryDate'], ['currency', 'Currency', 'invoice.currency'], ['typeCode', 'Kind of invoice', 'invoice.typeCode', 'Empty: a normal invoice (380). 381 or "CREDIT" is a credit note, 384 a corrected invoice.'],
    ['buyerReference', 'Reference of the buyer', 'invoice.buyerReference', 'For public authorities in Germany this is the Leitweg-ID.'], ['orderReference', 'Order number', 'invoice.poNumber'], ['note', 'Remark', 'invoice.note']
  ] },
  { id: 'seller', title: 'Seller', note: 'Your own company. What your system does not send is written down here with an equals sign in front: =Sample Ltd.', parts: [
    ['seller.name', 'Name', 'seller.name'], ['seller.street', 'Street', 'seller.street'], ['seller.zip', 'Postcode', 'seller.zip'], ['seller.city', 'City', 'seller.city'], ['seller.country', 'Country', 'seller.country', 'Two letters, for example DE. A fixed value is written with an equals sign: =DE'],
    ['seller.vatId', 'VAT ID', 'seller.vatId'], ['seller.taxNumber', 'Tax number', 'seller.taxNumber'], ['seller.id', 'Other ID', 'seller.id', 'Only needed when there is neither a VAT ID nor a tax number.'], ['seller.email', 'Email', 'seller.email'], ['seller.contactName', 'Contact person', 'seller.contactName'], ['seller.phone', 'Phone', 'seller.phone']
  ] },
  { id: 'buyer', title: 'Buyer', parts: [
    ['buyer.name', 'Name', 'buyer.name'], ['buyer.street', 'Street', 'buyer.street'], ['buyer.zip', 'Postcode', 'buyer.zip'], ['buyer.city', 'City', 'buyer.city'], ['buyer.country', 'Country', 'buyer.country'], ['buyer.vatId', 'VAT ID', 'buyer.vatId'], ['buyer.email', 'Email', 'buyer.email']
  ] },
  { id: 'payment', title: 'Payment', parts: [['payment.iban', 'IBAN', 'payment.iban'], ['payment.bic', 'BIC', 'payment.bic'], ['payment.terms', 'Payment terms', 'payment.terms'], ['prepaidAmount', 'Already paid', 'totals.prepaid'], ['roundingAmount', 'Rounding', 'totals.rounding']] },
  { id: 'lines', title: 'Items', note: 'The list with the items, and the fields of one item.', parts: [
    ['lines', 'List of the items', 'items'], ['line.name', 'Description', 'description'], ['line.quantity', 'Quantity', 'quantity'], ['line.unit', 'Unit', '=C62', 'Everyday names such as Stk, pcs, kg or Std are translated. Without a field it is "piece" (C62).'],
    ['line.unitPrice', 'Price per unit, net', 'unitPrice'], ['line.netAmount', 'Amount, net', 'amount'], ['line.taxPercent', 'VAT in %', 'taxPercent'], ['line.taxCategory', 'VAT category', 'taxCategory', 'S standard rate, Z zero rate, E exempt, AE reverse charge, K within the EU, G export. Without a field it follows from the rate.']
  ] },
  { id: 'extra', title: 'Discounts and surcharges', note: 'For the whole invoice, for example a discount or shipping costs. Each entry needs an amount, a reason and a VAT rate.', parts: [
    ['allowances', 'List of the discounts', 'allowances'], ['allowance.amount', 'Discount: amount', 'amount'], ['allowance.reason', 'Discount: reason', 'reason'], ['allowance.taxPercent', 'Discount: VAT in %', 'taxPercent'],
    ['charges', 'List of the surcharges', 'charges'], ['charge.amount', 'Surcharge: amount', 'amount'], ['charge.reason', 'Surcharge: reason', 'reason'], ['charge.taxPercent', 'Surcharge: VAT in %', 'taxPercent']
  ] },
  { id: 'delivery', title: 'Delivery address', note: 'Needed for deliveries within the EU without VAT.', parts: [['delivery.name', 'Name', 'delivery.name'], ['delivery.street', 'Street', 'delivery.street'], ['delivery.zip', 'Postcode', 'delivery.zip'], ['delivery.city', 'City', 'delivery.city'], ['delivery.country', 'Country', 'delivery.country']] }
];
const LISTS: Record<string, string> = { line: 'lines', allowance: 'allowances', charge: 'charges' };
/** The part behind the number of a business term, such as BT-31. */
const TERMS: Record<string, string> = {
  1: 'number', 2: 'issueDate', 9: 'dueDate', 10: 'buyerReference', 27: 'seller.name', 31: 'seller.vatId', 32: 'seller.taxNumber', 37: 'seller.city', 38: 'seller.zip', 40: 'seller.country', 41: 'seller.contactName', 42: 'seller.phone', 43: 'seller.email',
  44: 'buyer.name', 48: 'buyer.vatId', 52: 'buyer.city', 53: 'buyer.zip', 55: 'buyer.country', 72: 'deliveryDate', 80: 'delivery.country', 129: 'line.quantity', 131: 'line.netAmount', 146: 'line.unitPrice', 153: 'line.name'
};
/** One message for all items with the same mistake, and none for what follows from another one. */
export function summary(list: EInvoiceFinding[]): EInvoiceFinding[] {
  const has = (rule: string) => list.some((f) => f.rule === rule), lines = new Map<string, { f: EInvoiceFinding; of: string[] }>(), out: EInvoiceFinding[] = [];
  for (const f of list) {
    if ((f.rule === 'BR-S-02' && has('BR-CO-26')) || (f.rule === 'BR-S-05' && has('BR-CO-04'))) continue;
    const [, line, text] = /^Line (\S+): (.*)$/s.exec(f.message) ?? [], known = text && lines.get(f.rule + text);
    if (known) { known.of.push(line!); continue; }
    const one = { ...f }; out.push(one);
    if (text) lines.set(f.rule + text, { f: one, of: [line!] });
  }
  for (const [, { f, of }] of lines) if (of.length > 1) f.message = f.message.replace(/^Line \S+:/, `Line ${of.slice(0, 4).join(', ')}${of.length > 4 ? ', \u2026' : ''}:`);
  return out;
}

export function EInvoicePane({ cfg, sampleData, readOnly: off, dispatch }: { cfg: EInvoiceConfig | undefined; sampleData: string; readOnly: boolean; dispatch: Dispatch<EditorAction> }) {
  const now: EInvoiceConfig = cfg ?? { enabled: false, profile: 'EN16931' }, map = now.map ?? {}, [check, setCheck] = useState<EInvoiceCheckResult | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false), seq = useRef(0);
  const set = (p: Partial<EInvoiceConfig>, gesture?: string) => dispatch({ type: 'set-einvoice', einvoice: { ...now, ...p }, gesture });
  const setMap = (next: Record<string, string>, gesture?: string) => set({ map: Object.keys(next).length ? next : undefined }, gesture);
  const data = parseData(sampleData), source = useMemo(() => toSourceMap(data), [data]), values = useMemo(() => listFields(sampleData), [sampleData]), lists = useMemo(() => listFields(sampleData, undefined, 'list'), [sampleData]);
  const pathOf = (p: Part) => map[p[0]] ?? p[2];
  const rowFields = (key: string): FieldInfo[] => { const list = PARTS.flatMap((g) => g.parts).find((p) => p[0] === LISTS[key.split('.')[0]])!; return listFields(sampleData, { type: 'TABLE', binding: pathOf(list) }); };
  const isRow = (key: string) => key.split('.')[0] in LISTS, fieldsFor = (key: string) => (isRow(key) ? rowFields(key) : Object.values(LISTS).includes(key) ? lists : values);
  const shownValue = (p: Part): string => {
    const path = pathOf(p);
    if (path.startsWith('=')) return path.slice(1);
    const scope = isRow(p[0]) ? rowFields(p[0]).find((f) => f.path === path)?.value : resolveValue(source, path);
    return Array.isArray(scope) ? tn(scope.length, '{n} entry', '{n} entries') : scope === undefined || scope === null ? '' : String(scope);
  };

  // checked by itself, a moment after every change
  useEffect(() => {
    if (!now.enabled) { setCheck(null); setError(null); return; }
    setBusy(true);
    const mine = ++seq.current, timer = window.setTimeout(() => {
      einvoiceCheck({ ...now, enabled: true }, data).then((r) => { if (mine === seq.current) { setCheck(r); setError(null); } }).catch((e) => { if (mine === seq.current) { setCheck(null); setError(messageOf(e)); } }).finally(() => { if (mine === seq.current) setBusy(false); });
    }, 600);
    return () => window.clearTimeout(timer);
  }, [cfg, data]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Every part whose field does not exist in the data gets the one that is probably meant. */
  const findFields = () => {
    const next = { ...map };
    let found = 0;
    for (const g of PARTS) for (const p of g.parts) {
      const [key, , standard] = p, path = next[key] ?? standard;
      const pool = isRow(key) ? listFields(sampleData, { type: 'TABLE', binding: next[LISTS[key.split('.')[0]]] ?? pathOf(PARTS.flatMap((x) => x.parts).find((x) => x[0] === LISTS[key.split('.')[0]])!) }) : fieldsFor(key);
      if (next[key]?.startsWith('=') || pool.some((f) => f.path === path)) continue;
      const hit = guess(key, standard.startsWith('=') ? 'unit' : standard, pool);
      if (hit) { next[key] = hit; found += 1; }
    }
    if (found) { setMap(next); notify('success', tn(found, '{n} field found', '{n} fields found'), t('Please look through the list once.')); } else notify('info', t('No other fields were found'), t('Please choose the missing ones yourself.'));
  };
  const jump = (key: string) => {
    const g = PARTS.find((x) => x.parts.some((p) => p[0] === key));
    if (!g) return;
    openGroup(`einvoice-${g.id}`);
    window.setTimeout(() => { const n = document.querySelector<HTMLElement>(`[data-part="${key}"]`); n?.scrollIntoView({ block: 'center', behavior: 'smooth' }); n?.querySelector('input')?.focus({ preventScroll: true }); }, 60);
  };
  const finding = (f: EInvoiceFinding, i: number) => {
    const key = /Map "([\w.]+)"/.exec(`${f.message} ${f.hint ?? ''}`)?.[1] ?? TERMS[/\(BT-(\d+)\)/.exec(f.message)?.[1] ?? ''];
    return <div key={`${f.rule}${i}`} className={`notice ${f.level}`}><Icon name={f.level === 'error' ? 'error' : 'warn'} /><div>{tm(f.message.replace(/ Map "[\w.]+".*$/, ''))} <span className="rule-id">{f.rule}</span>{key && !off && <><br /><button type="button" className="link" onClick={() => jump(key)}>{t('Choose the field')}</button></>}</div></div>;
  };
  const money = (n?: number) => (n === undefined ? '' : formatValue(n, { format: 'currency' }, { locale: document.documentElement.lang === 'de' ? 'de-DE' : 'en-GB', currency: check?.model.currency ?? 'EUR' }));
  const profile = PROFILES.find(([k]) => k === now.profile) ?? PROFILES[0], errors = summary(check?.preflight.errors ?? []);

  return (
    <div className="einvoice-pane">
      <div className="einvoice-head">
        <Switch checked={now.enabled} disabled={off} label={<b>{t('Create as an e-invoice')}</b>} onChange={(enabled) => set({ enabled })} />
        <p>{t('The PDF looks the same. In addition it contains the invoice as data (XML), so that the recipient can book it automatically: ZUGFeRD 2.3, which is the same as Factur-X 1.0.7.')}</p>
      </div>
      {now.enabled && (
        <>
          <Field label={t('Profile')} stacked><select value={now.profile} disabled={off} onChange={(e) => set({ profile: e.target.value as EInvoiceProfile })}>{PROFILES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <p className={now.profile === 'MINIMUM' ? 'notice warning' : 'group-note'}>{t(profile[2])}</p>

          <section className="einvoice-check">
            {error ? <div className="notice error"><Icon name="error" /><div>{tm(error)}</div></div> : !check ? <div className="notice"><span className="spinner" /><div>{t('The sample data is being checked …')}</div></div> : check.preflight.ok ? <div className="notice ok"><Icon name="ok" /><div><b>{t('Complete')}</b><br />{t('{n} rules of the standard checked with the sample data, no errors.', { n: check.preflight.rulesChecked })}</div></div> : <h4>{tn(errors.length, '{n} thing is missing or wrong', '{n} things are missing or wrong')}{busy && <span className="spinner" />}</h4>}
            {errors.map(finding)}{check?.preflight.warnings.map(finding)}
            {check && !check.preflight.ok && !off && <Button icon="magic" size="small" tip={t('Looks for fields of your data with a fitting name')} onClick={findFields}>{t('Find the fields by themselves')}</Button>}
            {check && (
              <dl className="einvoice-sum">
                <div><dt>{t('From')}</dt><dd>{check.model.seller || t('missing')}</dd></div><div><dt>{t('To')}</dt><dd>{check.model.buyer || t('missing')}</dd></div><div><dt>{t('Number')}</dt><dd>{check.model.number || t('missing')}</dd></div><div><dt>{t('Items')}</dt><dd>{check.model.lines}</dd></div>
                <div><dt>{t('Net')}</dt><dd>{money(check.model.totals.taxBasisTotal)}</dd></div>{check.model.taxBreakdown.map((x, i) => <div key={i}><dt>{t('VAT {rate} %', { rate: x.rate })}{x.category !== 'S' && ` (${x.category})`}</dt><dd>{money(x.tax)}</dd></div>)}<div className="total"><dt>{t('Total')}</dt><dd>{money(check.model.totals.grandTotal)}</dd></div>
              </dl>
            )}
            {check && <Button size="small" kind="quiet" icon="download" onClick={() => saveFile(check.xmlFileName, check.xml, 'application/xml')}>{t('Save the XML of the sample data')}</Button>}
          </section>

          <h3>{t('Where the data comes from')}</h3>
          {PARTS.map((g) => (
            <Group key={g.id} id={`einvoice-${g.id}`} title={t(g.title)} closed count={g.parts.filter((p) => map[p[0]]).length || undefined}>
              {g.note && <p className="group-note">{t(g.note)}</p>}
              {g.parts.map((p) => { const value = shownValue(p); return (
                <div key={p[0]} data-part={p[0]} className="einvoice-part">
                  <span><Caption label={t(p[1])} hint={p[3] && t(p[3])} /></span>
                  <FieldInput value={map[p[0]]} placeholder={p[2]} fields={fieldsFor(p[0])} disabled={off} clear onChange={(v) => { const next = { ...map }; if (v) next[p[0]] = v; else delete next[p[0]]; setMap(next, `einvoice:${p[0]}`); }} />
                  <small className={value ? '' : 'none'}>{value || t('not in the data')}</small>
                </div>
              ); })}
              {g.id === 'lines' && (
                <>
                  <Field label={t('VAT for items without a rate')} stacked><NumberInput value={now.defaultTaxPercent} min={0} max={99} suffix="%" clear placeholder={t('none')} disabled={off} onChange={(v) => set({ defaultTaxPercent: v }, 'einvoice:tax')} /></Field>
                  <Field label={t('Items with 0 % VAT are')} stacked><select value={now.zeroTaxCategory ?? 'Z'} disabled={off} onChange={(e) => set({ zeroTaxCategory: e.target.value === 'Z' ? undefined : e.target.value })}>{ZERO.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
                  {now.zeroTaxCategory && now.zeroTaxCategory !== 'Z' && <Field label={t('Reason on the invoice')} stacked hint={t('Empty: the usual wording for this case.')}><input value={now.exemptionReasons?.[now.zeroTaxCategory]?.reason ?? ''} disabled={off} onChange={(e) => { const k = now.zeroTaxCategory!, { [k]: old, ...rest } = now.exemptionReasons ?? {}; set({ exemptionReasons: e.target.value ? { ...rest, [k]: { ...old, reason: e.target.value } } : Object.keys(rest).length ? rest : undefined }, 'einvoice:reason'); }} /></Field>}
                </>
              )}
            </Group>
          ))}
          <p className="group-note">{t('When a document is created the real data is checked with the same rules. If something is missing the API answers with the list of the errors and creates no invoice.')}</p>
        </>
      )}
      <p className="muted small-note">{t('The output is checked with veraPDF (PDF/A-3b), the KoSIT validator (EN 16931 and XRechnung) and Mustang (ZUGFeRD).')}</p>
    </div>
  );
}
