import { useEffect, useRef, useState } from 'react';
import * as api from '../core/api';
import { DOC_TYPES, docTypeName } from '../core/doc-types';
import { t } from '../core/i18n';
import type { Template } from '../core/types';
import { resolveValue, toSourceMap } from '../core/values';
import { listFields, parseData, type FieldInfo } from '../utils/fields';
import { InsertField } from './FieldPicker';
import { LOCALES } from './FormatControls';
import { Button, Dialog } from './ui';

/** Name, kind, file name and language of a template. */

const two = (n: number) => String(n).padStart(2, '0');
/** The same rules as resolveFileNamePattern() in lib/generation.js. */
function fileNameFor(pattern: string, data: unknown, template: { name: string; documentType?: string | null; version: number }): string {
  const now = new Date(), map = toSourceMap(data), day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  const special: Record<string, string> = { date: day, time: `${two(now.getHours())}-${two(now.getMinutes())}-${two(now.getSeconds())}`, template: template.name, version: String(template.version) };
  if (!pattern.trim()) return `${(template.documentType || template.name || 'document').toLowerCase().replace(/[^a-z0-9-]+/g, '-')}-${resolveValue(map, 'invoice.number') || resolveValue(map, 'documentNumber') || day}.pdf`;
  const name = pattern.replace(/\{([^}]+)\}/g, (_, k: string) => special[k.trim()] ?? String(resolveValue(map, k.trim()) ?? '')).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
  return /\.pdf$/i.test(name) ? name : `${name}.pdf`;
}

export function TemplateSettings({ template, sampleData, onSave, onClose }: { template: Template; /** missing: it is loaded */ sampleData?: string; onSave: (patch: Parameters<typeof api.updateTemplate>[1]) => Promise<boolean>; onClose: () => void }) {
  const [name, setName] = useState(template.name), [type, setType] = useState(template.documentType ?? ''), [pattern, setPattern] = useState(template.fileNamePattern ?? ''), [locale, setLocale] = useState(template.defaultLocale ?? '');
  const [data, setData] = useState(sampleData ?? '{}'), [busy, setBusy] = useState(false), input = useRef<HTMLInputElement | null>(null), at = useRef<number | null>(null), newest = template.versions?.[0];
  useEffect(() => { if (sampleData === undefined && newest) api.getVersionContent(newest.ID).then((c) => setData(c.sampleDataJson || '{}')).catch(() => undefined); }, [sampleData, newest?.ID]); // eslint-disable-line react-hooks/exhaustive-deps
  const live = template.versions?.some((v) => v.status === 'PUBLISHED'), info = (path: string, text: string): FieldInfo => ({ path, preview: text, value: text, kind: 'value' });
  const insert = (path: string) => { const p = at.current ?? pattern.length, next = `${pattern.slice(0, p)}{${path}}${pattern.slice(p)}`; setPattern(next); at.current = p + path.length + 2; requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(at.current!, at.current!); }); };
  const save = async () => {
    if (!name.trim()) return;
    setBusy(true);
    if (await onSave({ name: name.trim(), documentType: type || null, fileNamePattern: pattern.trim() || null, defaultLocale: locale || null })) onClose(); else setBusy(false);
  };
  return (
    <Dialog title={t('Name, kind and file name')} onClose={onClose} footer={<><Button onClick={onClose}>{t('Cancel')}</Button><Button kind="primary" busy={busy} disabled={!name.trim()} onClick={() => void save()}>{t('Save')}</Button></>}>
      <form className="settings-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label className="stacked-field"><span>{t('Name')}</span><input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />{live && name.trim() !== template.name && <em className="field-problem">{t('Your systems ask for documents with this name. After renaming they have to use the new one.')}</em>}</label>
        <div className="two-fields">
          <label className="stacked-field"><span>{t('Kind of document')}</span><select value={type} onChange={(e) => setType(e.target.value)}>{!type && <option value="">{t('Not chosen')}</option>}{DOC_TYPES.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}{type && !DOC_TYPES.some(([k]) => k === type) && <option value={type}>{docTypeName(type)}</option>}</select></label>
          <label className="stacked-field"><span>{t('Language of numbers and dates')}</span><select value={locale} onChange={(e) => setLocale(e.target.value)}><option value="">{t('What the request says')}</option>{LOCALES.map(([c, n]) => <option key={c} value={c}>{t(n)}</option>)}{locale && !LOCALES.some(([c]) => c === locale) && <option value={locale}>{locale}</option>}</select></label>
        </div>
        <div className="stacked-field">
          <span>{t('File name of the PDF')}</span>
          <span className="with-button"><input ref={input} className="mono" aria-label={t('File name of the PDF')} value={pattern} maxLength={200} placeholder="invoice-{invoice.number}.pdf" onChange={(e) => { setPattern(e.target.value); at.current = e.target.selectionStart; }} onSelect={(e) => { at.current = e.currentTarget.selectionStart; }} />
            <InsertField fields={listFields(data)} special={[info('date', t('today')), info('time', t('now')), info('template', t('name of the template')), info('version', t('number of the version'))]} onPick={insert} /></span>
          <small>{t('With the sample data: {name}', { name: fileNameFor(pattern, parseData(data), { name, documentType: type, version: newest?.version ?? 1 }) })}</small>
        </div>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
