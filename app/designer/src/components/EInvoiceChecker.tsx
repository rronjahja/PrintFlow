import { useEffect, useState } from 'react';
import { parseEInvoiceFile, type EInvoiceParseResult } from '../core/api';
import { t, tm, tn, useLang, type Lang } from '../core/i18n';
import { formatValue } from '../core/values';
import { Button, FileDrop, Icon } from './ui';

/** Checking an e-invoice that was received: public, without a login, nothing is stored. Address: /designer/e-rechnung-pruefen */

const TYPES: Record<string, string> = { 380: 'Invoice', 381: 'Credit note', 384: 'Corrected invoice', 389: 'Self-billed invoice', 326: 'Partial invoice', 875: 'Partial construction invoice', 876: 'Partial final construction invoice', 877: 'Final construction invoice' };
const INFO: Record<Lang, { title: string; intro: string; law: [string, string]; parts: [string, string[] | string][]; offer: [string, string, string]; advice: string }> = {
  de: {
    title: 'E-Rechnung prüfen', intro: 'Ist diese Datei eine gültige E-Rechnung? Laden Sie eine PDF oder ein XML hoch, geprüft wird nach EN 16931: ZUGFeRD, Factur-X und XRechnung.',
    law: ['Warum prüfen?', 'Seit dem 1. Januar 2027 müssen Unternehmen in Deutschland, deren Umsatz im Vorjahr über 800.000 Euro lag, Rechnungen an andere inländische Unternehmen als E-Rechnung ausstellen, ab dem 1. Januar 2028 alle. Ausgenommen sind unter anderem Kleinunternehmer (§ 19 UStG), Rechnungen bis 250 Euro und Fahrausweise. Eine gewöhnliche PDF ist keine E-Rechnung: Entscheidend ist der strukturierte Inhalt nach der europäischen Norm EN 16931. Empfangen können muss E-Rechnungen jedes Unternehmen schon seit 2025.'],
    parts: [
      ['Was geprüft wird', ['Ob die PDF eine E-Rechnung enthält (factur-x.xml oder xrechnung.xml)', 'Ob das XML ZUGFeRD/Factur-X (CII) oder XRechnung (CII oder UBL) ist', 'Die Pflichtangaben: Nummer, Datum, Verkäufer mit Umsatzsteuer-ID oder Steuernummer, Käufer, Positionen', 'Die Rechenregeln: Summen, Steuer je Satz, Zahlbetrag', 'Steuerbefreiungen wie Reverse Charge oder innergemeinschaftliche Lieferungen mit ihrer Begründung']],
      ['Was ist ZUGFeRD?', 'Eine PDF/A-3, die jeder lesen kann, mit derselben Rechnung als XML darin. Ihre Kunden sehen weiterhin eine normale Rechnung, die Buchhaltung liest das XML ein. ZUGFeRD ab Version 2 ist identisch mit dem französischen Factur-X.'],
      ['Was ist die XRechnung?', 'Der deutsche Standard für Rechnungen an öffentliche Auftraggeber, der auch zwischen Unternehmen verwendet werden darf. Sie besteht nur aus XML, in einer von zwei Schreibweisen: CII oder UBL. Beide werden hier verstanden.']
    ],
    offer: ['Sie möchten selbst E-Rechnungen erstellen?', 'PrintFlow erzeugt aus Ihren Daten ZUGFeRD-Rechnungen und XRechnungen in Ihrem eigenen Layout.', 'PrintFlow ansehen'], advice: 'Diese Prüfung ersetzt keine rechtliche oder steuerliche Beratung.'
  },
  en: {
    title: 'Check an e-invoice', intro: 'Is this file a valid e-invoice? Upload a PDF or XML. It is checked against EN 16931: ZUGFeRD, Factur-X and XRechnung.',
    law: ['Why check?', 'Since 1 January 2027 companies in Germany with a turnover of more than 800,000 euros in the previous year have to issue invoices to other companies in Germany as e-invoices, from 1 January 2028 all companies. Exceptions include small businesses (section 19 UStG), invoices of up to 250 euros and travel tickets. An ordinary PDF is not an e-invoice: what counts is the structured content according to the European standard EN 16931. Receiving e-invoices must have been possible for every company since 2025.'],
    parts: [
      ['What is checked', ['Whether the PDF contains an e-invoice (factur-x.xml or xrechnung.xml)', 'Whether the XML is ZUGFeRD/Factur-X (CII) or XRechnung (CII or UBL)', 'The mandatory details: number, date, seller with VAT ID or tax number, buyer, items', 'The calculation rules: totals, tax for each rate, amount due', 'Tax exemptions such as reverse charge or deliveries within the EU, with their reason']],
      ['What is ZUGFeRD?', 'A PDF/A-3 that everybody can read, with the same invoice as XML inside. Your customers still see a normal invoice, accounting reads the XML. Since version 2 ZUGFeRD is the same as the French Factur-X.'],
      ['What is XRechnung?', 'The German standard for invoices to public authorities, which may also be used between companies. It consists of XML only, written in one of two ways: CII or UBL. Both are understood here.']
    ],
    offer: ['Would you like to create e-invoices yourself?', 'PrintFlow creates ZUGFeRD invoices and XRechnung from your data, in your own layout.', 'Have a look at PrintFlow'], advice: 'This check does not replace legal or tax advice.'
  }
};

export function EInvoiceChecker({ onProduct }: { onProduct: () => void }) {
  const lang = useLang(), info = INFO[lang], [result, setResult] = useState<EInvoiceParseResult | null>(null), [error, setError] = useState<{ text: string; file: string } | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { document.title = `${info.title} · PrintFlow`; }, [info]);
  const check = async (f: File) => {
    setResult(null); setError(null);
    if (f.size > 15 * 1024 * 1024) return setError({ text: t('The file is larger than 15 MB.'), file: f.name });
    setBusy(true);
    try { setResult(await parseEInvoiceFile(f)); } catch (e) { const x = e as Error & { messageDe?: string }; setError({ text: lang === 'de' ? x.messageDe ?? tm(x.message) : x.message, file: f.name }); }
    setBusy(false);
  };
  const inv = result?.invoice, sums = inv?.totals, found = result?.findings, locale = lang === 'de' ? 'de-DE' : 'en-GB';
  const money = (n?: number) => (n === undefined ? '' : formatValue(n, { format: 'currency' }, { locale, currency: inv?.currency || 'EUR' })), day = (s?: string) => (s ? formatValue(s, { format: 'date' }, { locale, currency: 'EUR' }) : '');
  const row = (label: string, value: string | undefined, strong = false) => (value ? <div className={strong ? 'total' : undefined}><dt>{label}</dt><dd>{value}</dd></div> : null);
  const verdict = found && (!found.ok ? 'error' : found.warnings.length ? 'warning' : 'ok');
  return (
    <main className="checker">
      <h1>{info.title}</h1><p className="lead">{info.intro}</p>
      <div className="checker-box">
        {!result && !error && <><FileDrop accept=".pdf,.xml,application/pdf,application/xml,text/xml" busy={busy} onFiles={([f]) => void check(f)}>{busy ? t('The invoice is being checked …') : <><b>{t('Drop the invoice here or click to choose it')}</b><br />{t('PDF or XML, up to 15 MB')}</>}</FileDrop><p className="muted">{t('The file is only used for the check and not stored.')}</p></>}
        {error && <><div className="verdict error"><Icon name="error" size={26} /><div><b>{t('This is not a valid e-invoice')}</b><p>{error.text}</p><small>{error.file}</small></div></div><Button onClick={() => setError(null)}>{t('Check another invoice')}</Button></>}
        {result && inv && found && (
          <>
            <div className={`verdict ${verdict}`}><Icon name={verdict === 'ok' ? 'ok' : verdict === 'error' ? 'error' : 'warn'} size={26} /><div><b>{verdict === 'error' ? tn(found.errors.length, '{n} error found', '{n} errors found') : verdict === 'warning' ? t('Valid e-invoice, with remarks') : t('Valid e-invoice')}</b><p>{t('{profile}, {n} rules checked', { profile: result.profileLabel, n: found.rulesChecked })}</p><small>{result.source.fileName}{result.source.embeddedFileName && ` (${result.source.embeddedFileName})`}</small></div></div>
            {[...found.errors, ...found.warnings].map((f, i) => <div key={i} className={`notice ${f.level}`}><Icon name={f.level === 'error' ? 'error' : 'warn'} /><div>{lang === 'de' ? f.messageDe ?? tm(f.message) : f.message} <span className="rule-id">{f.rule}</span></div></div>)}
            <div className="checker-columns">
              <dl>{row(t('Kind'), inv.typeCode ? `${t(TYPES[inv.typeCode] ?? result.typeCodeLabel ?? '')} (${inv.typeCode})` : undefined)}{row(t('Number'), inv.number)}{row(t('Invoice date'), day(inv.issueDate))}{row(t('Due date'), day(inv.dueDate))}{row(t('From'), inv.seller.name)}{row(t('VAT ID'), inv.seller.vatId ?? inv.seller.taxNumber)}{row(t('To'), inv.buyer.name)}{row('IBAN', inv.payment.iban)}</dl>
              <dl>{row(t('Items'), String(inv.lines.length))}{row(t('Sum of the items'), money(sums?.lineTotal))}{row(t('Discounts'), sums?.allowanceTotal ? money(-sums.allowanceTotal) : undefined)}{row(t('Surcharges'), sums?.chargeTotal ? money(sums.chargeTotal) : undefined)}{row(t('Net'), money(sums?.taxBasisTotal))}{inv.taxBreakdown.map((x, i) => <div key={i}><dt>{t('VAT {rate} %', { rate: x.rate ?? 0 })}{x.category !== 'S' && ` (${x.category})`}{x.exemptionReason && <small>{x.exemptionReason}</small>}</dt><dd>{money(x.tax)}</dd></div>)}{row(t('Total'), money(sums?.grandTotal))}{row(t('Already paid'), sums?.prepaid ? money(-sums.prepaid) : undefined)}{row(t('Amount due'), money(sums?.duePayable), true)}</dl>
            </div>
            <Button onClick={() => setResult(null)}>{t('Check another invoice')}</Button>
          </>
        )}
      </div>
      <div className="checker-info">
        <h2>{info.law[0]}</h2><p>{info.law[1]}</p>
        {info.parts.map(([title, body]) => <section key={title}><h2>{title}</h2>{Array.isArray(body) ? <ul>{body.map((x) => <li key={x}>{x}</li>)}</ul> : <p>{body}</p>}</section>)}
        <p className="muted">{info.advice}</p>
        <div className="about-checker"><p><b>{info.offer[0]}</b><br />{info.offer[1]}</p><Button kind="primary" onClick={onProduct}>{info.offer[2]}</Button></div>
      </div>
    </main>
  );
}
