import { t } from '../core/i18n';
import { useSheet } from '../core/sheet';
import { THOUSANDS_SEPS } from '../core/types';
import { formatValue, type FormatSpec } from '../core/values';
import { Field, NumberInput, Segmented, TextInput, type IconName } from './ui';

/** How a value is shown: as text, number, amount, percentage or date. */

type Kind = 'text' | 'number' | 'currency' | 'percent' | 'date' | 'time' | 'yesno';
const KINDS: [Kind, string][] = [['text', 'Text'], ['number', 'Plain number'], ['currency', 'Amount of money'], ['percent', 'Percentage'], ['date', 'Date'], ['time', 'Date and time'], ['yesno', 'Yes or no']];
const DATES = ['date', 'date_medium', 'date_long', 'date_full', 'date_iso', 'month_year', 'weekday'], TIMES = ['datetime', 'datetime_long', 'time', 'time_long'];
const CASES = ['uppercase', 'lowercase', 'capitalize'];
export const kindOf = (f?: string): Kind => (!f || f === 'text' || CASES.includes(f) ? 'text' : f === 'yes_no' ? 'yesno' : TIMES.includes(f) ? 'time' : DATES.includes(f) || f === 'date_short' ? 'date' : /^(currency|accounting)/.test(f) ? 'currency' : f.startsWith('percent') ? 'percent' : 'number');
const SYMBOLS = ['€', '$', '£', 'CHF', '¥', 'kr', 'zł', 'Kč', 'Ft', 'lei', 'ден', 'L'];
export const LOCALES: [string, string][] = [['de-DE', 'German (Germany)'], ['de-AT', 'German (Austria)'], ['de-CH', 'German (Switzerland)'], ['en-US', 'English (USA)'], ['en-GB', 'English (UK)'], ['fr-FR', 'French'], ['it-IT', 'Italian'], ['es-ES', 'Spanish'], ['nl-NL', 'Dutch'], ['pl-PL', 'Polish'], ['sq-AL', 'Albanian'], ['tr-TR', 'Turkish']];

const EXAMPLE_DATE = '2027-01-14T14:30:00';
/** A value that suits the format when the data has none that does. */
const example = (kind: Kind, value: unknown): unknown => {
  if (kind === 'text' || kind === 'yesno') return value ?? 'Abc def';
  if (kind === 'date' || kind === 'time') return value !== undefined && value !== null && formatValue(value, { format: 'date_iso' }, { locale: 'en-US', currency: 'EUR' }) !== String(value) || /^\d{4}-\d{2}-\d{2}/.test(String(value)) ? value : EXAMPLE_DATE;
  return value !== '' && value !== null && Number.isFinite(Number(value)) ? value : kind === 'percent' ? 0.19 : 1234.5;
};

export function FormatControls({ value, patch, disabled, only, sample }: {
  value: FormatSpec; patch: (p: Partial<FormatSpec>) => void; disabled?: boolean; /** dates only: an element that always shows a date */ only?: 'date'; /** the value of the field in the sample data */ sample?: unknown;
}) {
  const s = useSheet(), kind = only && kindOf(value.format) === 'text' ? 'date' : kindOf(value.format), shown = example(kind, sample);
  const show = (f: Partial<FormatSpec>) => formatValue(shown, { ...value, ...f }, s);
  // explicit settings replace what the language would do on its own; then the symbol has to be said, too
  const number = (p: Partial<FormatSpec>) => {
    if (kind !== 'currency' || value.currencySymbol !== undefined || 'currencySymbol' in p) return patch(p);
    const auto = formatValue(1, { format: 'currency', locale: value.locale, currency: value.currency }, s);
    patch({ currencySymbol: auto.replace(/[\d.,\s\u00a0]/g, '') || '€', symbolPos: /^\d/.test(auto) ? 'after' : 'before', ...p });
  };
  const choose = (k: Kind) => patch({ format: k === 'text' ? undefined : k === 'time' ? 'datetime' : k === 'yesno' ? 'yes_no' : k, ...(k === 'date' || k === 'time' || k === 'text' || k === 'yesno' ? { decimals: undefined, thousandsSep: undefined, decimalSep: undefined, currencySymbol: undefined, symbolPos: undefined } : k === 'currency' ? {} : { currencySymbol: undefined, symbolPos: undefined }) });
  const numeric = kind === 'number' || kind === 'currency' || kind === 'percent';
  return (
    <>
      <Field label={t('Show as')}>
        <select value={kind} disabled={disabled} onChange={(e) => choose(e.target.value as Kind)}>{KINDS.filter(([k]) => !only || k === 'date' || k === 'time').map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select>
      </Field>
      {(kind === 'date' || kind === 'time') && (
        <Field label={t('Format')}><select value={value.format ?? 'date'} disabled={disabled} onChange={(e) => patch({ format: e.target.value })}>{(kind === 'date' ? DATES : TIMES).map((f) => <option key={f} value={f}>{show({ format: f })}</option>)}</select></Field>
      )}
      {kind === 'text' && !only && (
        <Field label={t('Letters')} plain><Segmented label={t('Letters')} disabled={disabled} value={value.format && CASES.includes(value.format) ? value.format : 'text'} onChange={(f) => patch({ format: f === 'text' ? undefined : f })} options={[{ value: 'text', label: 'Ab', tip: t('As in the data') }, { value: 'uppercase', label: 'AB', tip: t('CAPITALS') }, { value: 'lowercase', label: 'ab', tip: t('small letters') }, { value: 'capitalize', label: 'Ab Cd', tip: t('First Letters Large') }]} /></Field>
      )}
      {numeric && (
        <>
          <Field label={t('Decimals')}>
            <NumberInput value={value.decimals ?? (kind === 'number' ? undefined : kind === 'percent' ? undefined : 2)} min={0} max={6} placeholder={t('automatic')} disabled={disabled} clear onChange={(v) => number({ decimals: v === undefined ? undefined : Math.round(v) })} />
            <output className="sample">{show({})}</output>
          </Field>
          {kind === 'currency' && (
            <Field label={t('Currency')}>
              <select value={value.currencySymbol === undefined ? '' : SYMBOLS.includes(value.currencySymbol) ? value.currencySymbol : '…'} disabled={disabled} onChange={(e) => { const v = e.target.value; if (v === '') patch({ currencySymbol: undefined, symbolPos: undefined, decimals: undefined, thousandsSep: undefined, decimalSep: undefined }); else number({ currencySymbol: v === '…' ? ' ' : v }); }}>
                <option value="">{t('From the document')}</option>{SYMBOLS.map((x) => <option key={x}>{x}</option>)}<option value="…">{t('Other')}</option>
              </select>
              {value.currencySymbol !== undefined && !SYMBOLS.includes(value.currencySymbol) && <TextInput value={value.currencySymbol.trim()} disabled={disabled} placeholder="R$" label={t('Currency symbol')} onChange={(v) => patch({ currencySymbol: v ?? ' ' })} />}
              {value.currencySymbol !== undefined && <Segmented label={t('Position of the symbol')} disabled={disabled} value={value.symbolPos === 'after' ? 'after' : 'before'} onChange={(v) => patch({ symbolPos: v })} options={[{ value: 'before', label: '€1', tip: t('In front') }, { value: 'after', label: '1 €', tip: t('Behind') }]} />}
            </Field>
          )}
          <Field label={t('Separators')}>
            <select value={value.thousandsSep === undefined && value.decimalSep === undefined ? '' : `${value.thousandsSep ?? ''}|${value.decimalSep ?? ''}`} disabled={disabled} onChange={(e) => { const [a, b] = e.target.value.split('|'); number(e.target.value ? { thousandsSep: a || undefined, decimalSep: b || undefined, decimals: value.decimals ?? 2 } : { thousandsSep: undefined, decimalSep: undefined }); }}>
              <option value="">{t('As usual in the language')}</option>
              <option value=".|,">1.234,50</option><option value=",|.">1,234.50</option><option value="space|,">1 234,50</option><option value="'|.">1’234.50</option><option value="none|,">1234,50</option><option value="none|.">1234.50</option>
              {(value.thousandsSep !== undefined || value.decimalSep !== undefined) && !['.|,', ',|.', 'space|,', "'|.", 'none|,', 'none|.'].includes(`${value.thousandsSep ?? ''}|${value.decimalSep ?? ''}`) && <option value={`${value.thousandsSep ?? ''}|${value.decimalSep ?? ''}`}>{THOUSANDS_SEPS.find((x) => x.key === value.thousandsSep)?.label ?? show({})}</option>}
            </select>
          </Field>
        </>
      )}
      {(numeric || kind === 'date' || kind === 'time' || kind === 'yesno') && (
        <Field label={t('Language')} hint={t('Month names, separators and the order of day and month follow the language. Normally all fields use the language of the document.')}>
          <select value={value.locale ?? ''} disabled={disabled} onChange={(e) => patch({ locale: e.target.value || undefined })}>
            <option value="">{t('Of the document')}</option>{LOCALES.map(([code, name]) => <option key={code} value={code}>{t(name)}</option>)}{value.locale && !LOCALES.some(([c]) => c === value.locale) && <option value={value.locale}>{value.locale}</option>}
          </select>
        </Field>
      )}
    </>
  );
}
export const alignIcons: Record<'left' | 'center' | 'right' | 'justify', IconName> = { left: 'a-left', center: 'a-center', right: 'a-right', justify: 'a-justify' };
