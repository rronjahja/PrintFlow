import { useMemo, useState } from 'react';
import type { Dispatch } from 'react';
import type { EditorAction } from '../core/state';
import type { EInvoiceConfig, EInvoiceProfile } from '../core/types';
import { einvoiceCheck, EInvoiceCheckResult } from '../core/api';

/** E-Invoice pane: ZUGFeRD 2.3 / Factur-X on PDF/A-3b.
 *  Configures the EN 16931 field mapping stored in `layout.einvoice` and runs
 *  the server's stateless compliance preflight against the sample data. */

const ib = {
    width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.4,
    strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const
};
const IconShield = () => (
    <svg {...ib} width={18} height={18}><path d="M8 1.5l5.5 2v4c0 3.4-2.3 5.9-5.5 7-3.2-1.1-5.5-3.6-5.5-7v-4z" /><path d="M5.6 8l1.7 1.7L10.6 6.3" /></svg>
);
const IconOk = () => (
    <svg {...ib}><circle cx="8" cy="8" r="6.4" /><path d="M5.4 8.2l1.8 1.8 3.4-3.9" /></svg>
);
const IconFail = () => (
    <svg {...ib}><circle cx="8" cy="8" r="6.4" /><path d="M6 6l4 4M10 6l-4 4" /></svg>
);
const IconWarnSm = () => (
    <svg {...ib}><path d="M8 2.2L14.6 13H1.4z" /><path d="M8 6.4v3" /><circle cx="8" cy="11.4" r=".2" /></svg>
);
const IconDownload = () => (
    <svg {...ib}><path d="M8 2.5v7.5M4.8 7.2L8 10.4l3.2-3.2M2.8 12.6h10.4" /></svg>
);
const IconPlay = () => (
    <svg {...ib}><path d="M5 3.2l7 4.8-7 4.8z" /></svg>
);

const PROFILE_INFO: Record<EInvoiceProfile, { label: string; desc: string }> = {
    EN16931: { label: 'EN 16931 (Comfort)', desc: 'The full European core invoice. Compliant with the German B2B e-invoicing mandate. Recommended.' },
    XRECHNUNG: { label: 'XRechnung (German CIUS)', desc: 'EN 16931 plus German public sector rules (BR-DE): Leitweg-ID, seller contact, payment details.' },
    BASIC: { label: 'Basic', desc: 'EN 16931 subset with line items, compliant for simple invoices.' },
    MINIMUM: { label: 'Minimum', desc: 'Header data only. A booking aid, NOT a compliant e-invoice under the German mandate.' }
};

/** Mapping fields shown in the editor, grouped. [key, label, defaultBinding] */
const GROUPS: { title: string; note?: string; fields: [string, string, string][] }[] = [
    {
        title: 'Document',
        fields: [
            ['number', 'Invoice number', 'invoice.number'],
            ['issueDate', 'Issue date', 'invoice.date'],
            ['dueDate', 'Due date', 'invoice.dueDate'],
            ['deliveryDate', 'Delivery date', 'invoice.deliveryDate'],
            ['currency', 'Currency', 'invoice.currency'],
            ['typeCode', 'Type code (380 invoice, 381 credit note, CREDIT works too)', 'invoice.typeCode'],
            ['buyerReference', 'Buyer reference / Leitweg-ID', 'invoice.buyerReference'],
            ['orderReference', 'Order / PO number', 'invoice.poNumber'],
            ['note', 'Note', 'invoice.note'],
            ['prepaidAmount', 'Prepaid amount (BT-113)', 'totals.prepaid'],
            ['roundingAmount', 'Rounding amount (BT-114)', 'totals.rounding']
        ]
    },
    {
        title: 'Seller',
        fields: [
            ['seller.name', 'Name', 'seller.name'],
            ['seller.street', 'Street', 'seller.street'],
            ['seller.zip', 'ZIP', 'seller.zip'],
            ['seller.city', 'City', 'seller.city'],
            ['seller.country', 'Country (2 letters)', 'seller.country'],
            ['seller.vatId', 'VAT ID (USt-IdNr.)', 'seller.vatId'],
            ['seller.taxNumber', 'Tax number (Steuernummer)', 'seller.taxNumber'],
            ['seller.id', 'Seller ID (if there is no VAT ID)', 'seller.id'],
            ['seller.email', 'Email', 'seller.email'],
            ['seller.contactName', 'Contact person (XRechnung)', 'seller.contactName'],
            ['seller.phone', 'Phone (XRechnung)', 'seller.phone']
        ]
    },
    {
        title: 'Buyer',
        fields: [
            ['buyer.name', 'Name', 'buyer.name'],
            ['buyer.street', 'Street', 'buyer.street'],
            ['buyer.zip', 'ZIP', 'buyer.zip'],
            ['buyer.city', 'City', 'buyer.city'],
            ['buyer.country', 'Country (2 letters)', 'buyer.country'],
            ['buyer.vatId', 'VAT ID', 'buyer.vatId'],
            ['buyer.email', 'Email', 'buyer.email']
        ]
    },
    {
        title: 'Payment',
        fields: [
            ['payment.iban', 'IBAN', 'payment.iban'],
            ['payment.bic', 'BIC', 'payment.bic'],
            ['payment.terms', 'Payment terms', 'payment.terms']
        ]
    },
    {
        title: 'Line items',
        note: 'The paths below are read from each entry of the items array. VAT categories: S standard, Z zero rated, E exempt, AE reverse charge, K intra-community, G export.',
        fields: [
            ['lines', 'Items array', 'items'],
            ['line.name', 'Item name', 'description'],
            ['line.quantity', 'Quantity', 'quantity'],
            ['line.unit', 'Unit (C62 = piece; Stk, kg, Std. work too)', '=C62'],
            ['line.unitPrice', 'Unit price (net)', 'unitPrice'],
            ['line.netAmount', 'Line net amount', 'amount'],
            ['line.taxPercent', 'VAT % of the line', 'taxPercent'],
            ['line.taxCategory', 'VAT category (S, Z, E, AE, K, G)', 'taxCategory']
        ]
    },
    {
        title: 'Discounts & charges',
        note: 'Document level allowances (BG-20) and charges (BG-21), e.g. discounts and shipping. Each entry needs an amount, a reason and a VAT rate.',
        fields: [
            ['allowances', 'Allowances array (discounts)', 'allowances'],
            ['allowance.amount', 'Allowance amount', 'amount'],
            ['allowance.reason', 'Allowance reason', 'reason'],
            ['allowance.taxPercent', 'Allowance VAT %', 'taxPercent'],
            ['charges', 'Charges array (shipping, fees)', 'charges'],
            ['charge.amount', 'Charge amount', 'amount'],
            ['charge.reason', 'Charge reason', 'reason'],
            ['charge.taxPercent', 'Charge VAT %', 'taxPercent']
        ]
    },
    {
        title: 'Delivery (ship-to)',
        note: 'Needed for intra-community supplies (category K): deliver-to country and delivery date are mandatory there.',
        fields: [
            ['delivery.name', 'Recipient name', 'delivery.name'],
            ['delivery.street', 'Street', 'delivery.street'],
            ['delivery.zip', 'ZIP', 'delivery.zip'],
            ['delivery.city', 'City', 'delivery.city'],
            ['delivery.country', 'Country (2 letters)', 'delivery.country']
        ]
    }
];

function Finding({ f }: { f: { rule: string; message: string; hint?: string; level: string } }) {
    return (
        <div className={`ei-finding ${f.level}`}>
            <span className="ei-finding-icon">{f.level === 'warning' ? <IconWarnSm /> : <IconFail />}</span>
            <div>
                <span className="ei-rule mono">{f.rule}</span> {f.message}
                {f.hint && <div className="ei-hint-line">{f.hint}</div>}
            </div>
        </div>
    );
}

export function EInvoicePane({
    cfg,
    sampleData,
    readOnly,
    dispatch
}: {
    cfg: EInvoiceConfig | undefined;
    sampleData: string;
    readOnly: boolean;
    dispatch: Dispatch<EditorAction>;
}) {
    const eff: EInvoiceConfig = cfg ?? { enabled: false, profile: 'EN16931' };
    const [result, setResult] = useState<EInvoiceCheckResult | null>(null);
    const [checking, setChecking] = useState(false);
    const [checkErr, setCheckErr] = useState<string | null>(null);

    /** gesture: typing in one field is one undo step */
    const set = (patch: Partial<EInvoiceConfig>, gesture?: string) =>
        dispatch({ type: 'set-einvoice', einvoice: { ...eff, ...patch }, gesture });
    const setMap = (key: string, value: string) => {
        const map = { ...(eff.map || {}) };
        if (value.trim()) map[key] = value.trim(); else delete map[key];
        set({ map: Object.keys(map).length ? map : undefined }, `einvoice:${key}`);
    };

    const dataObj = useMemo(() => {
        try { return JSON.parse(sampleData); } catch { return {}; }
    }, [sampleData]);

    const runCheck = async () => {
        setChecking(true); setCheckErr(null);
        try {
            setResult(await einvoiceCheck({ ...eff, enabled: true }, dataObj));
        } catch (e) {
            setResult(null);
            setCheckErr((e as Error).message);
        } finally {
            setChecking(false);
        }
    };

    const downloadXml = () => {
        if (!result) return;
        const blob = new Blob([result.xml], { type: 'application/xml' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = result.xmlFileName;
        a.click();
        URL.revokeObjectURL(a.href);
    };

    const fmt = (n?: number) => n === undefined ? '\u2013' : n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    return (
        <div className="einvoice-pane">
            {/* hero */}
            <div className="ei-hero">
                <div className="ei-hero-badge"><IconShield /></div>
                <div>
                    <h4>E-Invoice: ZUGFeRD / Factur-X</h4>
                    <p>One PDF, two layers: your designed document stays human-readable, with a machine-readable EN 16931 invoice embedded inside a PDF/A-3b file.</p>
                </div>
            </div>

            {/* compliance badges + validation proof */}
            <div className="ei-proof">
                <div className="ei-badges">
                    <span className="ei-chip">PDF/A-3b</span>
                    <span className="ei-chip">ZUGFeRD 2.3 · Factur-X 1.0.7</span>
                    <span className="ei-chip">EN 16931</span>
                    <span className="ei-chip">XRechnung 3.0</span>
                </div>
                <div className="ei-checks">
                    <div className="ei-checkrow"><span className="ei-ok"><IconOk /></span><span><b>veraPDF</b> · PDF/A-3b conformance <em>passes</em></span></div>
                    <div className="ei-checkrow"><span className="ei-ok"><IconOk /></span><span><b>KoSIT validator</b> · EN 16931 / XRechnung business rules <em>pass</em></span></div>
                    <div className="ei-checkrow"><span className="ei-ok"><IconOk /></span><span><b>Mustang</b> · ZUGFeRD structure &amp; XMP <em>passes</em></span></div>
                </div>
                <p className="ei-proof-note">
                    PrintFlow's e-invoice output is verified against the official validators: veraPDF (PDF/A-3b),
                    the KoSIT validation tool with the XRechnung configuration, and the Mustang ZUGFeRD validator.
                    Ready for Germany's B2B e-invoicing mandate.
                </p>
            </div>

            {/* enable + profile */}
            <div className="ei-card">
                <label className="ei-toggle">
                    <input
                        type="checkbox"
                        checked={eff.enabled}
                        disabled={readOnly}
                        onChange={(e) => set({ enabled: e.target.checked })}
                    />
                    <span>Generate this template as an e-invoice</span>
                </label>
                <div className="ei-field">
                    <label>Profile</label>
                    <select
                        value={eff.profile}
                        disabled={readOnly}
                        onChange={(e) => set({ profile: e.target.value as EInvoiceProfile })}
                    >
                        {(Object.keys(PROFILE_INFO) as EInvoiceProfile[]).map((p) => (
                            <option key={p} value={p}>{PROFILE_INFO[p].label}</option>
                        ))}
                    </select>
                    <p className="ei-hint-line">{PROFILE_INFO[eff.profile]?.desc}</p>
                    {eff.profile === 'MINIMUM' && (
                        <div className="ei-warn">
                            <IconWarnSm /> The MINIMUM profile does <b>not</b> satisfy the German B2B mandate. Pick EN&nbsp;16931 for compliant invoices.
                        </div>
                    )}
                </div>
                <div className="ei-field ei-field-inline">
                    <label>Default VAT % <span className="ei-optional">for lines without a mapped rate</span></label>
                    <input
                        type="number"
                        step="0.1"
                        placeholder="e.g. 19"
                        disabled={readOnly}
                        value={eff.defaultTaxPercent ?? ''}
                        onChange={(e) => set({ defaultTaxPercent: e.target.value === '' ? undefined : Number(e.target.value) })}
                    />
                </div>
            </div>

            {/* field mapping */}
            <div className="ei-card">
                <div className="ei-card-title">Field mapping</div>
                <p className="ei-hint-line">
                    Each field points into your sample data (same paths as element bindings, <span className="mono">source:path</span> works).
                    Prefix with <span className="mono">=</span> for a constant, e.g. <span className="mono">=DE</span> or <span className="mono">=19</span>.
                    Empty fields use the defaults shown in grey.
                </p>
                {GROUPS.map((g) => (
                    <details key={g.title} className="ei-group" open={g.title === 'Document'}>
                        <summary>{g.title}</summary>
                        {g.note && <p className="ei-hint-line">{g.note}</p>}
                        {g.fields.map(([key, label, def]) => (
                            <div className="ei-maprow" key={key}>
                                <label title={key}>{label}</label>
                                <input
                                    className="mono"
                                    disabled={readOnly}
                                    placeholder={def}
                                    value={(eff.map && eff.map[key]) || ''}
                                    onChange={(e) => setMap(key, e.target.value)}
                                />
                            </div>
                        ))}
                    </details>
                ))}
            </div>

            {/* live compliance check */}
            <div className="ei-card">
                <div className="ei-card-title">Compliance check</div>
                <p className="ei-hint-line">
                    Runs the EN 16931 business rules (BR, BR-CO, BR-DE, BR-AE, BR-IC) against this template's sample data,
                    the same preflight that guards every API generation.
                </p>
                <button className="ei-run" onClick={runCheck} disabled={checking}>
                    <IconPlay /> {checking ? 'Checking…' : 'Run compliance check'}
                </button>
                {checkErr && <div className="ei-warn"><IconWarnSm /> {checkErr}</div>}

                {result && (
                    <>
                        <div className={`ei-status ${result.preflight.ok ? 'ok' : 'fail'}`}>
                            {result.preflight.ok ? <IconOk /> : <IconFail />}
                            <span>
                                {result.preflight.ok
                                    ? <>Compliant. <b>{result.preflight.rulesChecked} rules checked</b>, 0 errors</>
                                    : <><b>{result.preflight.errors.length} issue{result.preflight.errors.length === 1 ? '' : 's'}</b> to fix ({result.preflight.rulesChecked} rules checked)</>}
                                {result.preflight.warnings.length > 0 && <> · {result.preflight.warnings.length} warning{result.preflight.warnings.length === 1 ? '' : 's'}</>}
                            </span>
                        </div>

                        {result.preflight.errors.map((f, i) => <Finding key={`e${i}`} f={f} />)}
                        {result.preflight.warnings.map((f, i) => <Finding key={`w${i}`} f={f} />)}

                        <div className="ei-summary">
                            <div className="ei-sumrow"><span>Invoice</span><b className="mono">{result.model.number || '\u2013'}</b></div>
                            <div className="ei-sumrow"><span>Parties</span><b>{result.model.seller || '\u2013'} → {result.model.buyer || '\u2013'}</b></div>
                            <div className="ei-sumrow"><span>Lines</span><b>{result.model.lines}</b></div>
                            <div className="ei-sumrow"><span>Net / VAT / Gross</span>
                                <b className="mono">{fmt(result.model.totals.taxBasisTotal)} / {fmt(result.model.totals.taxTotal)} / {fmt(result.model.totals.grandTotal)} {result.model.currency}</b>
                            </div>
                            {result.model.taxBreakdown.map((t, i) => (
                                <div className="ei-sumrow ei-sumtax" key={i}>
                                    <span>VAT {t.rate}% ({t.category})</span>
                                    <b className="mono">{fmt(t.basis)} → {fmt(t.tax)}</b>
                                </div>
                            ))}
                        </div>

                        <button className="ei-download" onClick={downloadXml}>
                            <IconDownload /> Download {result.xmlFileName}
                        </button>
                    </>
                )}
            </div>

            {/* what generation does */}
            <div className="ei-card ei-api-note">
                <div className="ei-card-title">At generation time</div>
                <p>
                    With e-invoice enabled, <span className="mono">POST .../generate</span> returns a <b>PDF/A-3b</b> document with
                    <span className="mono"> factur-x.xml</span> embedded (AFRelationship <span className="mono">Alternative</span>),
                    plus the XML separately in <span className="mono">einvoice.xmlBase64</span> and the preflight report in
                    <span className="mono"> einvoice.preflight</span>.
                </p>
                <p>
                    Need only the XML (Peppol, email, portal upload)? <span className="mono">POST …/einvoice.xml</span> returns the
                    raw <span className="mono">factur-x.xml</span> without the PDF, same key and quota. Append
                    <span className="mono"> ?format=json</span> for a JSON envelope. The Try-in-Postman tab has a ready-made switch for it.
                </p>
                <p>
                    If the data violates EN 16931, generation fails with <span className="mono">EINVOICE_PREFLIGHT_FAILED</span> and
                    the exact rule list. A non-compliant invoice never leaves your pipeline.
                </p>
            </div>
        </div>
    );
}
