import type React from 'react';
import { useState } from 'react';
import { BARCODE_GROUPS, CURRENCY_SYMBOLS, DATE_FORMATS, DECIMAL_SEPS, formatKind, NUMBER_FORMATS, TEXT_FORMATS, THOUSANDS_SEPS } from '../core/types';
import { HintLabel, Num, Row, Txt } from './PanelPrimitives';

/* ── Field value formatting controls (category-first, collapsible details) ── */

/** Kind-aware <optgroup> list for the value-format dropdown. */
export function formatOptions(kind: 'date' | 'value') {
    if (kind === 'date') {
        return (
            <optgroup label="Date & time">
                {DATE_FORMATS.map((it) => <option key={it.key} value={it.key}>{it.label}</option>)}
            </optgroup>
        );
    }
    return (
        <>
            <optgroup label="Text">{TEXT_FORMATS.map((it) => <option key={it.key} value={it.key}>{it.label}</option>)}</optgroup>
            <optgroup label="Date & time">{DATE_FORMATS.map((it) => <option key={it.key} value={it.key}>{it.label}</option>)}</optgroup>
            <optgroup label="Number">{NUMBER_FORMATS.map((it) => <option key={it.key} value={it.key}>{it.label}</option>)}</optgroup>
        </>
    );
}

/** <optgroup> option list for the barcode symbology dropdown. */
export function barcodeOptions() {
    return BARCODE_GROUPS.map((g) => (
        <optgroup key={g.group} label={g.group}>
            {g.items.map((it) => <option key={it.key} value={it.key}>{it.label}</option>)}
        </optgroup>
    ));
}

/** Builds a live number sample mirroring srv/lib/binding-resolver buildNumber. */
export function numberPreview(f: { format?: string; decimals?: number; thousandsSep?: string; decimalSep?: string; currencySymbol?: string; symbolPos?: string; locale?: string }): string {
    const decimals = Math.max(0, Math.min(6, f.decimals ?? 2));
    const parts = new Intl.NumberFormat(f.locale || 'de-DE').formatToParts(1234567.5);
    const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    const dsep = f.decimalSep || part('decimal');
    let tsep = f.thousandsSep === 'space' ? ' ' : f.thousandsSep === 'none' ? '' : (f.thousandsSep || part('group'));
    if (tsep === dsep) tsep = f.thousandsSep ? '' : (dsep === ',' ? '.' : ',');
    const isPercent = f.format === 'percent' || f.format === 'percentage';
    const v = isPercent ? 18.75 : 1234.5;
    const fixed = Math.abs(v).toFixed(decimals);
    const [ipRaw, dp] = fixed.split('.');
    const ip = tsep ? ipRaw.replace(/\B(?=(\d{3})+(?!\d))/g, tsep) : ipRaw;
    let out = dp ? ip + dsep + dp : ip;
    if (isPercent) out += '%';
    if (f.format === 'currency' && f.currencySymbol) out = f.symbolPos === 'after' ? `${out}\u00A0${f.currencySymbol}` : `${f.currencySymbol}${out}`;
    return out;
}

/** Format categories shown in the Type dropdown. */
type FmtCat = 'text' | 'date' | 'datetime' | 'number' | 'currency' | 'percent';
const FORMAT_CATEGORIES: { key: FmtCat; label: string }[] = [
    { key: 'text', label: 'Text (String)' },
    { key: 'date', label: 'Date' },
    { key: 'datetime', label: 'Date & time' },
    { key: 'number', label: 'Number' },
    { key: 'currency', label: 'Currency' },
    { key: 'percent', label: 'Percent' }
];
const DATETIME_KEYS = ['datetime', 'datetime_long', 'time', 'time_long'];
const DATE_ONLY = DATE_FORMATS.filter((d) => !DATETIME_KEYS.includes(d.key));
const DATETIME_ONLY = DATE_FORMATS.filter((d) => DATETIME_KEYS.includes(d.key));

/** Which category a stored format key belongs to. */
function formatCategory(key?: string): FmtCat {
    if (!key || key === 'text' || key === 'uppercase' || key === 'lowercase' || key === 'capitalize') return 'text';
    if (DATETIME_KEYS.includes(key)) return 'datetime';
    if (DATE_ONLY.some((d) => d.key === key)) return 'date';
    if (key === 'currency' || key === 'currency_code' || key === 'accounting') return 'currency';
    if (key === 'percent' || key === 'percentage' || key === 'percent_0') return 'percent';
    return 'number';
}
/** Default format key when a category is first chosen. */
function categoryDefault(cat: FmtCat): string | undefined {
    switch (cat) {
        case 'text': return undefined; // plain text
        case 'date': return 'date';
        case 'datetime': return 'datetime';
        case 'number': return 'number';
        case 'currency': return 'currency';
        case 'percent': return 'percent';
    }
}

/** Live date sample mirroring the backend date formatting. */
function dateSample(format: string | undefined, locale?: string): string {
    const d = new Date('2026-07-08T14:30:00');
    const loc = locale || undefined;
    try {
        switch (format) {
            case 'date_medium': return new Intl.DateTimeFormat(loc, { dateStyle: 'medium' }).format(d);
            case 'date_long': return new Intl.DateTimeFormat(loc, { dateStyle: 'long' }).format(d);
            case 'date_full': return new Intl.DateTimeFormat(loc, { dateStyle: 'full' }).format(d);
            case 'date_iso': return '2026-07-08';
            case 'month_year': return new Intl.DateTimeFormat(loc, { month: 'long', year: 'numeric' }).format(d);
            case 'weekday': return new Intl.DateTimeFormat(loc, { weekday: 'long' }).format(d);
            case 'datetime': return new Intl.DateTimeFormat(loc, { dateStyle: 'medium', timeStyle: 'short' }).format(d);
            case 'datetime_long': return new Intl.DateTimeFormat(loc, { dateStyle: 'long', timeStyle: 'medium' }).format(d);
            case 'time': return new Intl.DateTimeFormat(loc, { timeStyle: 'short' }).format(d);
            case 'time_long': return new Intl.DateTimeFormat(loc, { timeStyle: 'medium' }).format(d);
            case 'date':
            default: return new Intl.DateTimeFormat(loc, { day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
        }
    } catch { return ''; }
}
function textSample(format?: string): string {
    switch (format) {
        case 'uppercase': return 'ABC DEF';
        case 'lowercase': return 'abc def';
        case 'capitalize': return 'Abc Def';
        default: return 'Abc Def';
    }
}

export type FmtF = { format?: string; decimals?: number; thousandsSep?: string; decimalSep?: string; currencySymbol?: string; symbolPos?: string; locale?: string; currency?: string };

/** Generic collapsible details wrapper — summary line you click to expand. */
function FormatDetails({ label, sample, children }: { label: string; sample: string; children: React.ReactNode }) {
    const [open, setOpen] = useState(false);
    return (
        <div className={`numfmt${open ? '' : ' collapsed'}`}>
            <button type="button" className="numfmt-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
                <span className="twist">{open ? '▾' : '▸'}</span>
                <span className="muted">{label}</span>
                <span className="numfmt-sample mono">{sample}</span>
            </button>
            {open && <div className="numfmt-body">{children}</div>}
        </div>
    );
}

/** Text-transform body. */
function TextFormatBody({ f, readOnly, patch }: { f: FmtF; readOnly: boolean; patch: (p: Record<string, unknown>) => void }) {
    return (
        <Row label="Transform">
            <select value={f.format ?? 'text'} disabled={readOnly} onChange={(e) => patch({ format: e.target.value === 'text' ? undefined : e.target.value })}>
                <option value="text">Plain (Abc Def)</option>
                <option value="uppercase">UPPERCASE</option>
                <option value="lowercase">lowercase</option>
                <option value="capitalize">Capitalize Words</option>
            </select>
        </Row>
    );
}

/** Date/time body: pick the specific format + locale. */
function DateFormatBody({ f, options, readOnly, patch }: { f: FmtF; options: { key: string; label: string }[]; readOnly: boolean; patch: (p: Record<string, unknown>) => void }) {
    return (
        <>
            <Row label="Format">
                <select value={f.format ?? options[0].key} disabled={readOnly} onChange={(e) => patch({ format: e.target.value })}>
                    {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
                </select>
            </Row>
            <Row label={<HintLabel text="Locale" tip="Overrides the request locale for this field (e.g. de-DE). Leave blank to inherit." />}>
                <Txt value={f.locale} disabled={readOnly} mono placeholder="de-DE" onChange={(v) => patch({ locale: v })} />
            </Row>
        </>
    );
}

/** Number/currency/percent body: decimals, separators, symbol. */
function NumberFormatBody({ f, readOnly, patch }: { f: FmtF; readOnly: boolean; patch: (p: Record<string, unknown>) => void }) {
    const isCurrency = f.format === 'currency';
    return (
        <>
            <div className="prow2">
                <Row label="Decimals"><Num value={f.decimals ?? 2} disabled={readOnly} min={0} onChange={(v) => patch({ decimals: v })} /></Row>
                <Row label="Thousands">
                    <select value={f.thousandsSep ?? ''} disabled={readOnly} onChange={(e) => patch({ thousandsSep: e.target.value || undefined })}>
                        <option value="">By language</option>
                        {THOUSANDS_SEPS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                    </select>
                </Row>
            </div>
            <div className="prow2">
                <Row label="Decimal sep">
                    <select value={f.decimalSep ?? ''} disabled={readOnly} onChange={(e) => patch({ decimalSep: e.target.value || undefined })}>
                        <option value="">By language</option>
                        {DECIMAL_SEPS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                    </select>
                </Row>
                {isCurrency && (() => {
                    const known = CURRENCY_SYMBOLS.some((c) => c.symbol === f.currencySymbol);
                    const isOther = f.currencySymbol !== undefined && f.currencySymbol !== '' && !known;
                    return (
                        <Row label="Currency">
                            <select
                                value={isOther ? '__other' : (f.currencySymbol ?? '€')}
                                disabled={readOnly}
                                onChange={(e) => patch({ currencySymbol: e.target.value === '__other' ? ' ' : e.target.value })}
                            >
                                {CURRENCY_SYMBOLS.map((c) => <option key={c.symbol} value={c.symbol}>{c.label}</option>)}
                                <option value="__other">Other…</option>
                            </select>
                        </Row>
                    );
                })()}
            </div>
            {isCurrency && f.currencySymbol !== undefined && f.currencySymbol !== '' && !CURRENCY_SYMBOLS.some((c) => c.symbol === f.currencySymbol) && (
                <Row label="Custom symbol">
                    <Txt value={f.currencySymbol === ' ' ? '' : f.currencySymbol} disabled={readOnly} placeholder="e.g. R$  ₺  Kč" onChange={(v) => patch({ currencySymbol: v ?? ' ' })} />
                </Row>
            )}
            {isCurrency && (
                <Row label="Symbol pos">
                    <select value={f.symbolPos ?? 'before'} disabled={readOnly} onChange={(e) => patch({ symbolPos: e.target.value === 'before' ? undefined : e.target.value })}>
                        <option value="before">before (€1,234)</option>
                        <option value="after">after (1,234 €)</option>
                    </select>
                </Row>
            )}
        </>
    );
}

/** The right collapsible details block for whatever category f.format is in. */
export function FormatDetailsForCategory({ f, readOnly, patch }: { f: FmtF; readOnly: boolean; patch: (p: Record<string, unknown>) => void }) {
    const cat = formatCategory(f.format);
    if (cat === 'text') return <FormatDetails label="Text format" sample={textSample(f.format)}><TextFormatBody f={f} readOnly={readOnly} patch={patch} /></FormatDetails>;
    if (cat === 'date') return <FormatDetails label="Date format" sample={dateSample(f.format, f.locale)}><DateFormatBody f={f} options={DATE_ONLY} readOnly={readOnly} patch={patch} /></FormatDetails>;
    if (cat === 'datetime') return <FormatDetails label="Time format" sample={dateSample(f.format || 'datetime', f.locale)}><DateFormatBody f={f} options={DATETIME_ONLY} readOnly={readOnly} patch={patch} /></FormatDetails>;
    const label = cat === 'currency' ? 'Currency format' : cat === 'percent' ? 'Percent format' : 'Number format';
    return <FormatDetails label={label} sample={numberPreview(f)}><NumberFormatBody f={f} readOnly={readOnly} patch={patch} /></FormatDetails>;
}

/** Category <select> — the first-level Type picker. */
export function CategorySelect({ f, kind, readOnly, patch }: { f: FmtF; kind: 'date' | 'value'; readOnly: boolean; patch: (p: Record<string, unknown>) => void }) {
    const cat = formatCategory(f.format);
    const allowed = kind === 'date' ? ['date', 'datetime'] : FORMAT_CATEGORIES.map((c) => c.key);
    return (
        <select value={cat} disabled={readOnly} onChange={(e) => patch({ format: categoryDefault(e.target.value as FmtCat) })}>
            {FORMAT_CATEGORIES.filter((c) => allowed.includes(c.key)).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
    );
}

/**
 * Type-aware Format control. Hides entirely for types that can't be formatted.
 * First pick a category (Text/Date/Number/Currency/Percent), then a collapsible
 * panel exposes that category's specific format + settings.
 */
export function FormatField({ type, f, readOnly, patch }: {
    type: string;
    f: FmtF;
    readOnly: boolean;
    patch: (p: Record<string, unknown>) => void;
}) {
    const kind = formatKind(type);
    if (kind === 'none') return null;
    return (
        <>
            <Row label="Type"><CategorySelect f={f} kind={kind} readOnly={readOnly} patch={patch} /></Row>
            <FormatDetailsForCategory f={f} readOnly={readOnly} patch={patch} />
        </>
    );
}