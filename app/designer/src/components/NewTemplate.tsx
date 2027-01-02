import { useEffect, useMemo, useState } from 'react';
import * as api from '../core/api';
import { DOC_TYPES } from '../core/doc-types';
import { getLang, LANGUAGES, t, tm, type Lang } from '../core/i18n';
import { loadKit, useKit } from '../core/kit';
import { messageOf, notify } from '../core/notify';
import { emptyLayout, PAGE_FORMATS, pageSize, type Layout, type Template } from '../core/types';
import { fromUnit, sizeText } from '../core/units';
import { exampleData } from '../utils/data-utils';
import { importLayout } from '../utils/designer-utils';
import { Thumb } from './Thumb';
import { Button, Dialog, Field, FileDrop, Icon, NumberInput, Segmented, type IconName } from './ui';

/** The beginning of a template: a ready design, an empty page, an existing PDF or an exported layout. */

const GROUPS: [string, string][] = [['', 'All designs'], ['Invoices', 'Invoices'], ['Sales', 'Sales'], ['Logistics', 'Logistics'], ['Letters', 'Letters and reports'], ['Cards', 'Cards and receipts']];
type Start = { kind: 'design'; key: string } | { kind: 'blank' } | { kind: 'pdf'; file: File | null } | { kind: 'layout'; file: File | null };

const mm = (v: number) => fromUnit(v, 'mm');

/** "Invoice", "Invoice 2", ... */
export const freeName = (wish: string, taken: string[]): string => { const used = new Set(taken.map((x) => x.toLowerCase())); let n = wish; for (let i = 2; used.has(n.toLowerCase()); i++) n = `${wish} ${i}`; return n; };

export function NewTemplate({ templates, onCreated, onClose }: { templates: Template[]; onCreated: (id: string) => void; onClose: () => void }) {
  const kit = useKit(), [group, setGroup] = useState(''), [start, setStart] = useState<Start>({ kind: 'design', key: 'invoice-modern' }), [lang, setLang] = useState<Lang>(getLang());
  const [name, setName] = useState(''), [own, setOwn] = useState(false), [type, setType] = useState('OTHER'), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [format, setFormat] = useState('A4'), [landscape, setLandscape] = useState(false), [size, setSize] = useState({ width: mm(100), height: mm(150) });
  useEffect(() => { void loadKit(); }, []);
  const designs = kit.starters.filter((s) => !group || s.group === group), design = start.kind === 'design' ? kit.starters.find((s) => s.key === start.key) : undefined, file = 'file' in start ? start.file : null;
  const wish = design ? design.name.split(',')[0] : file ? file.name.replace(/(\.layout)?\.\w+$/, '') : t('New template');
  const suggested = useMemo(() => freeName(wish, templates.map((x) => x.name)), [wish, templates]), shown = own ? name : suggested, clean = shown.trim();
  const problem = !clean ? t('The template needs a name.') : templates.some((x) => x.name.toLowerCase() === clean.toLowerCase()) ? t('There is already a template with this name.') : null;
  const ready = !problem && (start.kind === 'design' ? !!design : start.kind === 'blank' || !!file);
  const choose = (s: Start) => { setStart(s); setError(null); };

  const create = async (from: Start = start, as = clean) => {
    setBusy(true); setError(null);
    try {
      if (from.kind === 'pdf') {
        const r = await api.importTemplatePdf(from.file!, as);
        if (r.stats.scan) notify('info', t('This PDF is a scan'), t('It lies behind the page as a picture. Put your fields on top of it.'));
        else notify('success', t('The PDF was taken over'), [r.stats.tables ? t('The list is a table now, and known values are fields with sample data. Please compare the page with the original once.') : t('Texts, lines, areas and pictures can be changed now. Please compare the page with the original once.'), ...(r.stats.first ? [t('Only the first {n} pages were taken over.', { n: r.stats.first })] : []), ...(r.stats.left ? [t('{n} parts of it could not be taken over.', { n: r.stats.left })] : [])].join(' '));
        return onCreated(r.templateId);
      }
      let layout: Layout, data: unknown = {}, pattern: string | null = null, kind: string | null = type;
      if (from.kind === 'design') {
        const s = await api.getStarter(from.key, lang);
        ({ layout, data } = s); pattern = s.fileNamePattern; kind = s.documentType;
      } else if (from.kind === 'layout') { const file = importLayout(await from.file!.text()); layout = file.layout; data = file.data ?? exampleData(layout); }
      else {
        layout = emptyLayout();
        layout.page = { ...layout.page, format, orientation: landscape ? 'landscape' : 'portrait', ...(format === 'CUSTOM' ? { ...size, orientation: undefined } : {}) };
        const small = Math.min(...Object.values(pageSize(layout.page))) < 320; // labels and cards need narrow margins
        if (small) layout.page.margin = { top: mm(5), right: mm(5), bottom: mm(5), left: mm(5) };
      }
      const made = await api.createTemplate({ name: as, documentType: kind, layout, data, fileNamePattern: pattern, defaultLocale: lang === 'de' ? 'de-DE' : 'en-GB' });
      onCreated(made.ID);
    } catch (e) { setError(messageOf(e)); setBusy(false); }
  };

  const way = (kind: Start['kind'], icon: IconName, label: string) => <button type="button" className={start.kind === kind ? 'on' : ''} aria-pressed={start.kind === kind} onClick={() => choose(kind === 'blank' ? { kind } : { kind: kind as 'pdf' | 'layout', file: null })}><Icon name={icon} size={17} />{label}</button>;
  return (
    <Dialog size="full" className="new-template" title={t('New template')} onClose={onClose}>
      <div className="new-columns">
        <nav>
          {GROUPS.map(([k, label]) => <button key={k} type="button" className={start.kind === 'design' && group === k ? 'on' : ''} aria-pressed={start.kind === 'design' && group === k} onClick={() => { setGroup(k); const first = kit.starters.find((s) => !k || s.group === k); if (first && (start.kind !== 'design' || (k && design?.group !== k))) choose({ kind: 'design', key: first.key }); }}>{t(label)}<small>{kit.starters.filter((s) => !k || s.group === k).length || ''}</small></button>)}
          <hr />
          {way('blank', 'paper', t('Empty page'))}{way('pdf', 'doc', t('From a PDF'))}{way('layout', 'upload', t('From a layout file'))}
        </nav>
        <div className="new-main">
          {start.kind === 'design' ? (
            <div className="design-grid">
              {designs.map((s) => { const d = pageSize(s.page); return (
                <button key={s.key} type="button" className={`design${start.key === s.key ? ' on' : ''}`} aria-pressed={start.key === s.key} onClick={() => choose({ kind: 'design', key: s.key })} onDoubleClick={() => { if (!busy) void create({ kind: 'design', key: s.key }, own ? clean : freeName(s.name.split(',')[0], templates.map((x) => x.name))); }}>
                  <span className="design-sheet"><Thumb id={`${s.key}:${lang}`} ratio={d.height / d.width} load={() => api.starterThumbnail(s.key, lang)} /></span><b>{s.name}</b><small>{s.description}</small>
                </button>
              ); })}
              {!kit.starters.length && <p className="muted">{t('Loading …')}</p>}
            </div>
          ) : start.kind === 'blank' ? (
            <div className="new-form">
              <h3>{t('Size of the page')}</h3>
              <div className="formats">
                {[...Object.entries(PAGE_FORMATS), ['CUSTOM', null] as const].map(([k, f]) => { const d = f ?? { width: 300, height: 380 }, long = Math.max(d.width, d.height), z = (56 * (long / 1224) ** 0.62) / long; return (
                  <button key={k} type="button" className={format === k ? 'on' : ''} aria-pressed={format === k} onClick={() => setFormat(k)}><i style={{ width: (landscape && f ? d.height : d.width) * z, height: (landscape && f ? d.width : d.height) * z }} className={f ? '' : 'free'} /><b>{f ? t(f.label) : t('Own size')}</b><small>{f ? sizeText(f.size) : ''}</small></button>
                ); })}
              </div>
              {format === 'CUSTOM' ? <div className="two-fields"><Field label={t('Width')}><NumberInput length value={size.width} min={40} max={5000} onChange={(v) => setSize({ ...size, width: v ?? size.width })} /></Field><Field label={t('Height')}><NumberInput length value={size.height} min={40} max={5000} onChange={(v) => setSize({ ...size, height: v ?? size.height })} /></Field></div>
                : <Segmented value={landscape ? 'l' : 'p'} options={[{ value: 'p', label: t('Portrait') }, { value: 'l', label: t('Landscape') }]} onChange={(v) => setLandscape(v === 'l')} label={t('Orientation')} />}
            </div>
          ) : start.kind === 'pdf' ? (
            <div className="new-form">
              <h3>{t('Start with a PDF you already have')}</h3>
              <p>{t('Your invoice, delivery note or letter becomes a template that looks the same. Lists become tables, and numbers, dates, addresses and totals become fields with sample data. A scan is put behind the page as a letterhead.')}</p>
              <FileDrop accept="application/pdf" busy={busy} onFiles={(f) => choose({ kind: 'pdf', file: f[0] })}>{file ? <b>{file.name}</b> : t('Drop a PDF here or click to choose one')}</FileDrop>
            </div>
          ) : (
            <div className="new-form">
              <h3>{t('Use an exported layout')}</h3>
              <p>{t('For a template from another PrintFlow: export it there in the menu of the designer, and choose the file here.')}</p>
              <FileDrop accept=".json,application/json" busy={busy} onFiles={(f) => choose({ kind: 'layout', file: f[0] })}>{file ? <b>{file.name}</b> : t('Drop the file here or click to choose it')}</FileDrop>
            </div>
          )}
        </div>
        <aside>
          {design && <div className="design-large"><Thumb key={design.key} id={`${design.key}:${lang}`} ratio={(() => { const d = pageSize(design.page); return d.height / d.width; })()} load={() => api.starterThumbnail(design.key, lang)} /></div>}
          <form onSubmit={(e) => { e.preventDefault(); if (ready && !busy) void create(); }}>
            <label className="stacked-field"><span>{t('Name')}</span><input value={shown} maxLength={100} aria-invalid={!!problem} onFocus={(e) => e.target.select()} onChange={(e) => { setOwn(true); setName(e.target.value); }} onBlur={() => { if (!name.trim()) setOwn(false); }} />{problem && own ? <em className="field-problem">{problem}</em> : <small>{t('Your systems use this name to ask for the document.')}</small>}</label>
            {design && <div className="stacked-field"><span>{t('Language of the design')}</span><Segmented value={lang} options={LANGUAGES.map((l) => ({ value: l.code, label: l.label }))} onChange={setLang} label={t('Language of the design')} /></div>}
            {start.kind !== 'design' && start.kind !== 'pdf' && <label className="stacked-field"><span>{t('Kind of document')}</span><select value={type} onChange={(e) => setType(e.target.value)}>{DOC_TYPES.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></label>}
            {error && <div className="notice error"><Icon name="error" /><div>{tm(error)}</div></div>}
            <Button kind="primary" size="large" type="submit" busy={busy} disabled={!ready}>{busy && start.kind === 'pdf' ? t('Reading the PDF …') : t('Create template')}</Button>
          </form>
        </aside>
      </div>
    </Dialog>
  );
}
