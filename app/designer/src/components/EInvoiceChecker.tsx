import { useCallback, useRef, useState } from 'react';
import { parseEInvoiceFile, EInvoiceParseResult } from '../core/api';
import { BrandLogo } from './Brand';

/** "E-Rechnung pruefen": the public, no-login e-invoice checker.
 *  Drop a PDF or XML, get an EN 16931 report. Stateless, nothing is stored. */

const ic = {
    width: 18, height: 18, viewBox: '0 0 18 18', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.5,
    strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const
};
const IconUpload = () => (
    <svg {...ic} width={34} height={34} viewBox="0 0 24 24"><path d="M12 3v12M7.5 10.5L12 15l4.5-4.5M4 19h16" /></svg>
);
const IconOk = () => (<svg {...ic}><circle cx="9" cy="9" r="7.2" /><path d="M6 9.4l2.2 2.2L12.4 7" /></svg>);
const IconFail = () => (<svg {...ic}><circle cx="9" cy="9" r="7.2" /><path d="M6.8 6.8l4.4 4.4M11.2 6.8l-4.4 4.4" /></svg>);
const IconWarn = () => (<svg {...ic}><path d="M9 2.4L16.4 15.6H1.6z" /><path d="M9 7.2v3.4" /><circle cx="9" cy="13.2" r=".25" /></svg>);

/** German number formatting, the audience is German. */
const money = (v?: number, cur?: string) =>
    v === undefined || v === null
        ? '\u2013'
        : `${v.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${cur ? ` ${cur}` : ''}`;

function Finding({ f, kind }: { f: { rule: string; message: string }; kind: 'err' | 'warn' }) {
    return (
        <div className={`chk-finding ${kind}`}>
            <span className="chk-finding-icon">{kind === 'err' ? <IconFail /> : <IconWarn />}</span>
            <div><span className="chk-rule mono">{f.rule}</span> {f.message}</div>
        </div>
    );
}

function Meta({ label, value }: { label: string; value?: string }) {
    return (
        <div className="chk-meta-cell">
            <span>{label}</span>
            <b>{value || '\u2013'}</b>
        </div>
    );
}

export function EInvoiceChecker({ onBack }: { onBack: () => void }) {
    const [result, setResult] = useState<EInvoiceParseResult | null>(null);
    const [error, setError] = useState<{ message: string; fileName?: string } | null>(null);
    const [busy, setBusy] = useState(false);
    const [drag, setDrag] = useState(false);
    const input = useRef<HTMLInputElement | null>(null);

    const check = useCallback(async (file: File) => {
        if (file.size > 15 * 1024 * 1024) {
            setError({ message: 'Die Datei ist groesser als 15 MB.', fileName: file.name });
            setResult(null);
            return;
        }
        setBusy(true);
        setError(null);
        setResult(null);
        try {
            setResult(await parseEInvoiceFile(file));
        } catch (e) {
            setError({ message: (e as Error).message, fileName: file.name });
        } finally {
            setBusy(false);
        }
    }, []);

    const reset = () => {
        setResult(null);
        setError(null);
        if (input.current) input.current.value = '';
    };

    const inv = result?.invoice;
    const t = inv?.totals;
    const f = result?.findings;
    const verdict = !result ? null : !f!.ok ? 'bad' : f!.warnings.length ? 'warn' : 'ok';

    return (
        <div className="chk">
            <div className="toolbar brandbar">
                <BrandLogo />
                <span className="spacer" />
                <button className="chk-back" onClick={onBack}>Zum Designer</button>
            </div>

            <div className="chk-scroll">
                <div className="chk-inner">

                    {/* hero */}
                    <div className="chk-hero">
                        <h1>E-Rechnung pruefen</h1>
                        <p>
                            Laden Sie eine Rechnung als PDF oder XML hoch. Wir pruefen sofort, ob sie eine gueltige
                            E-Rechnung nach EN 16931 ist: ZUGFeRD, Factur-X und XRechnung.
                        </p>
                        <div className="chk-chips">
                            <span>ZUGFeRD / Factur-X</span>
                            <span>XRechnung (CII und UBL)</span>
                            <span>EN 16931</span>
                            <span>Nichts wird gespeichert</span>
                        </div>
                    </div>

                    {/* dropzone / busy / report */}
                    <div className="chk-card">
                        {!result && !error && !busy && (
                            <>
                                <div
                                    className={`chk-drop${drag ? ' drag' : ''}`}
                                    role="button"
                                    tabIndex={0}
                                    onClick={() => input.current?.click()}
                                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') input.current?.click(); }}
                                    onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
                                    onDragLeave={() => setDrag(false)}
                                    onDrop={(e) => {
                                        e.preventDefault();
                                        setDrag(false);
                                        const file = e.dataTransfer.files?.[0];
                                        if (file) check(file);
                                    }}
                                >
                                    <IconUpload />
                                    <b>Rechnung hier ablegen oder klicken</b>
                                    <span>PDF (ZUGFeRD / Factur-X) oder XML (XRechnung, CII, UBL), max. 15 MB</span>
                                    <input
                                        ref={input}
                                        type="file"
                                        accept=".pdf,.xml,application/pdf,application/xml,text/xml"
                                        hidden
                                        onChange={(e) => { const file = e.target.files?.[0]; if (file) check(file); }}
                                    />
                                </div>
                                <p className="chk-privacy">Die Datei wird nur zur Pruefung verarbeitet und nicht gespeichert.</p>
                            </>
                        )}

                        {busy && (
                            <div className="chk-busy">
                                <div className="chk-spinner" />
                                Rechnung wird geprueft ...
                            </div>
                        )}

                        {error && (
                            <>
                                <div className="chk-verdict bad">
                                    <IconFail />
                                    <div>
                                        Keine gueltige E-Rechnung
                                        <small>{error.fileName ? `${error.fileName}: ` : ''}{error.message}</small>
                                    </div>
                                </div>
                                <div className="chk-again"><button onClick={reset}>Weitere Rechnung pruefen</button></div>
                            </>
                        )}

                        {result && inv && f && (
                            <>
                                <div className={`chk-verdict ${verdict}`}>
                                    {verdict === 'bad' ? <IconFail /> : verdict === 'warn' ? <IconWarn /> : <IconOk />}
                                    <div>
                                        {verdict === 'bad'
                                            ? `${f.errors.length} Problem${f.errors.length === 1 ? '' : 'e'} gefunden`
                                            : verdict === 'warn'
                                                ? 'Gueltige E-Rechnung mit Hinweisen'
                                                : 'Gueltige E-Rechnung'}
                                        <small>
                                            {result.source.fileName ? `${result.source.fileName} · ` : ''}
                                            {f.rulesChecked} Regeln geprueft · {result.profileLabel} · {result.syntax}
                                            {result.source.embeddedFileName ? ` · eingebettet als ${result.source.embeddedFileName}` : ''}
                                        </small>
                                    </div>
                                </div>

                                <div className="chk-meta">
                                    <Meta label="Rechnungsnummer" value={inv.number} />
                                    <Meta label="Typ" value={result.typeCodeLabel ? `${result.typeCodeLabel} (${inv.typeCode})` : inv.typeCode} />
                                    <Meta label="Rechnungsdatum" value={inv.issueDate} />
                                    <Meta label="Verkaeufer" value={inv.seller?.name} />
                                    <Meta label="Kaeufer" value={inv.buyer?.name} />
                                    <Meta label="USt-IdNr. Verkaeufer" value={inv.seller?.vatId || inv.seller?.taxNumber} />
                                </div>

                                {(f.errors.length > 0 || f.warnings.length > 0) && (
                                    <>
                                        <div className="chk-sec">Befunde</div>
                                        {f.errors.map((x, i) => <Finding key={`e${i}`} f={x} kind="err" />)}
                                        {f.warnings.map((x, i) => <Finding key={`w${i}`} f={x} kind="warn" />)}
                                    </>
                                )}

                                <div className="chk-sec">Betraege laut Rechnung</div>
                                <table className="chk-table">
                                    <tbody>
                                        <tr><td>Positionen</td><td>{inv.lines.length}</td></tr>
                                        {t?.lineTotal !== undefined && <tr><td>Summe Positionen</td><td>{money(t.lineTotal, inv.currency)}</td></tr>}
                                        {!!t?.allowanceTotal && <tr><td>Nachlaesse</td><td>&minus; {money(t.allowanceTotal, inv.currency)}</td></tr>}
                                        {!!t?.chargeTotal && <tr><td>Zuschlaege / Versand</td><td>{money(t.chargeTotal, inv.currency)}</td></tr>}
                                        {t?.taxBasisTotal !== undefined && <tr><td>Steuerbasis (netto)</td><td>{money(t.taxBasisTotal, inv.currency)}</td></tr>}
                                        {inv.taxBreakdown.map((g, i) => (
                                            <tr key={i}>
                                                <td>USt {g.rate ?? 0}% ({g.category}){g.exemptionReason ? ` · ${g.exemptionReason}` : ''}</td>
                                                <td>{money(g.tax, inv.currency)}</td>
                                            </tr>
                                        ))}
                                        {t?.grandTotal !== undefined && <tr><td>Gesamtbetrag (brutto)</td><td>{money(t.grandTotal, inv.currency)}</td></tr>}
                                        {!!t?.prepaid && <tr><td>Bereits gezahlt</td><td>&minus; {money(t.prepaid, inv.currency)}</td></tr>}
                                        {t?.duePayable !== undefined && (
                                            <tr className="chk-due"><td>Zahlbetrag</td><td>{money(t.duePayable, inv.currency)}</td></tr>
                                        )}
                                    </tbody>
                                </table>

                                <div className="chk-again"><button onClick={reset}>Weitere Rechnung pruefen</button></div>
                            </>
                        )}
                    </div>

                    {/* CTA */}
                    <div className="chk-cta">
                        <h2>Ihre Software muss ab 2027 selbst E-Rechnungen erzeugen?</h2>
                        <p>
                            PrintFlow ist eine API, die aus Ihren Daten fertige ZUGFeRD- und XRechnung-Dokumente
                            erzeugt: PDF/A-3b mit eingebettetem EN-16931-XML, geprueft gegen veraPDF und den
                            KoSIT-Validator. Mit visuellem Vorlagen-Designer und Demo-Zugang in zwei Minuten.
                        </p>
                        <button onClick={onBack}>PrintFlow kostenlos testen</button>
                    </div>

                    {/* info */}
                    <div className="chk-info">
                        <h2>Warum eine E-Rechnung pruefen?</h2>
                        <p>
                            Seit dem 1. Januar 2025 muss jedes deutsche Unternehmen E-Rechnungen empfangen koennen.
                            Ab 2027 wird auch das Ausstellen fuer B2B-Umsaetze schrittweise Pflicht. Eine normale
                            PDF-Rechnung gilt dann nicht mehr als E-Rechnung: entscheidend ist der strukturierte
                            XML-Inhalt nach der europaeischen Norm EN 16931.
                        </p>

                        <h3>Was dieser Check prueft</h3>
                        <ul>
                            <li>Ob die PDF ein eingebettetes E-Rechnungs-XML enthaelt (factur-x.xml)</li>
                            <li>Ob das XML als ZUGFeRD/Factur-X (CII) oder XRechnung (CII oder UBL) erkennbar ist</li>
                            <li>Pflichtangaben: Rechnungsnummer, Datum, Verkaeufer mit USt-IdNr., Kaeufer, Positionen</li>
                            <li>Die Rechenregeln der EN 16931: Summen, Steuerbasis, Umsatzsteuer je Satz, Zahlbetrag</li>
                            <li>Steuerbefreiungen wie Reverse Charge oder innergemeinschaftliche Lieferung samt Begruendung</li>
                        </ul>

                        <h3>Was bedeutet ZUGFeRD?</h3>
                        <p>
                            ZUGFeRD (identisch mit dem franzoesischen Factur-X) ist ein hybrides Format: eine fuer
                            Menschen lesbare PDF/A-3-Datei, in die eine maschinenlesbare XML-Rechnung eingebettet ist.
                            Ihre Kunden sehen weiterhin eine normale Rechnung, Buchhaltungssysteme lesen das XML
                            automatisch ein.
                        </p>

                        <h3>Was ist die XRechnung?</h3>
                        <p>
                            Die XRechnung ist der deutsche Standard fuer Rechnungen an oeffentliche Auftraggeber und
                            eine zulaessige Auspraegung der EN 16931 auch im B2B-Bereich. Sie besteht nur aus XML, ohne
                            PDF, und existiert in zwei Syntaxen: UN/CEFACT CII und UBL. Dieser Check versteht beide.
                        </p>

                        <p className="chk-disclaimer">
                            Hinweis: Diese Pruefung ersetzt keine rechtliche oder steuerliche Beratung.
                        </p>
                    </div>

                </div>
            </div>
        </div>
    );
}
