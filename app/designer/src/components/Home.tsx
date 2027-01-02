import { useCallback, useEffect, useMemo, useState } from 'react';
import * as api from '../core/api';
import { docTypeName } from '../core/doc-types';
import { t, tm, tn, useLang } from '../core/i18n';
import { useKit } from '../core/kit';
import { messageOf, notify } from '../core/notify';
import { createStore } from '../core/store';
import type { Template } from '../core/types';
import { contactLink, KeyDialog, readUsage, useUsage } from './Access';
import { freeName, NewTemplate } from './NewTemplate';
import { TemplateSettings } from './TemplateSettings';
import { Thumb } from './Thumb';
import { Button, confirmDialog, Dropdown, Icon, inputDialog, SearchInput, Segmented, type MenuItem } from './ui';
import { fmtDate } from './Versions';

/** The start page: all templates, each with its first page. */

const look = createStore({ view: 'cards' as 'cards' | 'list', sort: 'changed' as 'changed' | 'name' }, 'printflow-home');
const changed = (x: Template): string => [x.modifiedAt, ...(x.versions ?? []).map((v) => v.modifiedAt)].filter(Boolean).sort().pop() ?? '';

function State({ x }: { x: Template }) {
  const live = x.versions?.find((v) => v.status === 'PUBLISHED'), draft = x.versions?.find((v) => v.status === 'DRAFT');
  return <span className="states">{live && <span className="chip PUBLISHED">{t('Live')}</span>}{draft && <span className="chip DRAFT">{live ? t('Draft {n}', { n: draft.version }) : t('Draft')}</span>}{!live && !draft && <span className="chip">{t('Empty')}</span>}</span>;
}

function Intro({ examples, onKey }: { examples: Template[]; onKey: (m: 'request' | 'insert') => void }) {
  const spent = api.lockedBecause() === 'spent';
  return (
    <section className={`intro${spent ? ' spent' : ''}`}>
      <div>
        <h1>{spent ? t('All PDFs of your key are used') : t('Design a document once. Your systems fill it in.')}</h1>
        <p>{spent ? t('Your templates are still here and can be looked at. With a full licence you continue where you stopped.') : t('Draw invoices, delivery notes, labels or letters with the mouse. SAP, a shop or your own software sends the data and gets the finished PDF back, as an e-invoice as well.')}</p>
        <div>{spent ? <><a className="btn primary large" href={contactLink()}><Icon name="mail" />{t('Ask for a full licence')}</a><Button size="large" onClick={() => onKey('insert')}>{t('I have another key')}</Button></> : <><Button kind="primary" size="large" onClick={() => onKey('request')}>{t('Get a free key')}</Button><Button size="large" onClick={() => onKey('insert')}>{t('I have a key')}</Button></>}</div>
      </div>
      {!spent && <div className="fan" aria-hidden="true">{examples.slice(0, 3).map((x) => { const v = x.versions?.find((k) => k.status === 'PUBLISHED') ?? x.versions?.[0]; return v ? <Thumb key={x.ID} id={`${v.ID}:${v.modifiedAt}`} load={() => api.thumbnail(v)} /> : null; })}</div>}
    </section>
  );
}

export function Home({ onOpen }: { onOpen: (id: string) => void }) {
  useLang();
  const locked = api.isReadOnly(), { view, sort } = look.use(), designs = useKit().starters.length;
  const [list, setList] = useState<Template[] | null>(null), [failed, setFailed] = useState<string | null>(null), [q, setQ] = useState(''), [kind, setKind] = useState('');
  const [dialog, setDialog] = useState<null | 'new' | 'request' | 'insert'>(null), [settings, setSettings] = useState<Template | null>(null);
  const usage = useUsage(), full = !!usage && !usage.unlimited && usage.templates.used >= usage.templates.max;
  const load = useCallback(() => { setFailed(null); void readUsage(); return api.listTemplates().then(setList).catch((e) => setFailed(messageOf(e))); }, []);
  useEffect(() => { void load(); document.title = 'PrintFlow'; }, [load]);

  const kinds = useMemo(() => { const n = new Map<string, number>(); for (const x of list ?? []) n.set(x.documentType ?? '', (n.get(x.documentType ?? '') ?? 0) + 1); return [...n].sort((a, b) => t(docTypeName(a[0])).localeCompare(t(docTypeName(b[0])))); }, [list]);
  const s = q.trim().toLowerCase(), shown = (list ?? []).filter((x) => (!kind || (x.documentType ?? '') === kind) && (!s || x.name.toLowerCase().includes(s) || t(docTypeName(x.documentType)).toLowerCase().includes(s)))
    .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : changed(b).localeCompare(changed(a)) || a.name.localeCompare(b.name)));

  const act = async (what: string, run: () => Promise<unknown>, done?: string) => { try { await run(); await load(); if (done) notify('success', done); } catch (e) { notify('error', what, messageOf(e)); } };
  const rename = async (x: Template) => {
    const name = await inputDialog({ title: t('Rename'), text: x.versions?.some((v) => v.status === 'PUBLISHED') ? t('Your systems ask for documents with this name. After renaming they have to use the new one.') : undefined, label: t('Name'), yes: t('Rename'), value: x.name, check: (v) => ((list ?? []).some((o) => o.ID !== x.ID && o.name.toLowerCase() === v.toLowerCase()) ? t('There is already a template with this name.') : null) });
    if (name && name !== x.name) await act(t('The template could not be renamed'), () => api.updateTemplate(x.ID, { name }));
  };
  const duplicate = (x: Template) => act(t('The template could not be duplicated'), async () => { const c = await api.duplicateTemplate(x.ID); await api.updateTemplate(c.ID, { name: freeName(t('{name} copy', { name: x.name }).slice(0, 96), (list ?? []).map((o) => o.name)) }); }, t('Duplicated'));
  const remove = async (x: Template) => {
    const live = x.versions?.some((v) => v.status === 'PUBLISHED');
    if (await confirmDialog({ title: t('Delete "{name}"?', { name: x.name }), text: live ? t('The template and all its versions are removed for good. It is live: systems that ask for this document get an error from then on.') : t('The template and all its versions are removed for good.'), yes: t('Delete'), danger: true })) await act(t('The template could not be deleted'), () => api.deleteTemplate(x.ID), t('"{name}" deleted', { name: x.name }));
  };
  const menu = (x: Template): MenuItem[] => [
    { label: locked ? t('Look at it') : t('Open'), icon: locked ? 'eye' : 'pencil', run: () => onOpen(x.ID) },
    ...(locked ? [] : [{ label: t('Rename'), icon: 'type-font' as const, run: () => void rename(x) }, { label: t('Name, kind and file name'), icon: 'settings' as const, run: () => setSettings(x) }, { label: t('Duplicate'), icon: 'duplicate' as const, run: () => void duplicate(x) }, 'line' as const, { label: t('Delete'), icon: 'trash' as const, danger: true, run: () => void remove(x) }])
  ];
  const create = async () => {
    if (!full) return setDialog(locked ? 'request' : 'new');
    if (await confirmDialog({ title: t('You have {n} of {n} templates', { n: usage.templates.max }), text: t('Your free key allows {n} templates of your own; the examples do not count. Delete one you no longer need, or ask for a full licence.', { n: usage.templates.max }), yes: t('Ask for a full licence'), no: t('Close') })) window.location.href = contactLink();
  };

  return (
    <main className="home">
      {locked && <Intro examples={list ?? []} onKey={setDialog} />}
      <div className="home-head">
        <h2>{api.lockedBecause() === 'visitor' ? t('Examples') : t('Templates')}</h2>
        {list && list.length > 5 && <><SearchInput value={q} onChange={setQ} placeholder={t('Search')} />
          {kinds.length > 1 && <select value={kind} aria-label={t('Kind of document')} onChange={(e) => setKind(e.target.value)}><option value="">{t('All kinds')}</option>{kinds.map(([k, n]) => <option key={k} value={k}>{t(docTypeName(k))} ({n})</option>)}</select>}</>}
        <span className="spacer" />
        {list && list.length > 1 && <><select value={sort} aria-label={t('Order')} onChange={(e) => look.set({ view, sort: e.target.value as 'changed' | 'name' })}><option value="changed">{t('Last changed first')}</option><option value="name">{t('By name')}</option></select>
          <Segmented value={view} label={t('View')} options={[{ value: 'cards', icon: 'cards', tip: t('Cards') }, { value: 'list', icon: 'list', tip: t('List') }]} onChange={(v) => look.set({ view: v, sort })} /></>}
        {!locked && <Button kind="primary" icon="plus" onClick={() => void create()}>{t('New template')}</Button>}
      </div>
      {failed && <div className="notice error home-note"><Icon name="error" /><div>{tm(failed)} <button type="button" className="link" onClick={() => void load()}>{t('Try again')}</button></div></div>}
      {!list && !failed && <div className="cards" aria-busy="true">{[1, 2, 3, 4].map((n) => <div key={n} className="card ghost"><span className="card-sheet"><span className="thumb waiting" style={{ aspectRatio: '1 / 1.414' }} /></span><div><i /><i /></div></div>)}</div>}
      {list && !list.length && <div className="empty-home"><Icon name="doc" size={34} /><h3>{t('No templates yet')}</h3><p>{t('Start with a ready design, with an empty page or with a PDF you already use.')}</p><Button kind="primary" size="large" icon="plus" onClick={() => void create()}>{t('New template')}</Button></div>}
      {list && list.length > 0 && !shown.length && <p className="nothing">{t('Nothing is called like that.')} <button type="button" className="link" onClick={() => { setQ(''); setKind(''); }}>{t('Show all')}</button></p>}
      {shown.length > 0 && (view === 'cards' ? (
        <div className="cards">
          {!s && !kind && !locked && <button type="button" className="card new-card" onClick={() => void create()}><span className="card-sheet"><Icon name="plus" size={26} /></span><div><b>{t('New template')}</b><small>{designs ? tn(designs, '{n} ready design, or your own PDF', '{n} ready designs, or your own PDF') : ''}</small></div></button>}
          {shown.map((x) => { const v = x.versions?.find((k) => k.status === 'DRAFT') ?? x.versions?.[0]; return (
            <article key={x.ID} className="card">
              <button type="button" className="card-sheet" aria-label={t('Open {name}', { name: x.name })} onClick={() => onOpen(x.ID)}>{v ? <Thumb id={`${v.ID}:${v.modifiedAt}`} load={() => api.thumbnail(v)} /> : <Icon name="doc" size={30} />}</button>
              <div><b title={x.name}>{x.name}</b><Dropdown className="icon-btn" align="end" label={t('More')} button={<Icon name="more" />} items={menu(x)} /><small>{t(docTypeName(x.documentType))}</small><State x={x} /></div>
            </article>
          ); })}
        </div>
      ) : (
        <table className="rows">
          <thead><tr><th>{t('Name')}</th><th>{t('Kind')}</th><th>{t('State')}</th><th>{t('Changed')}</th><th /></tr></thead>
          <tbody>{shown.map((x) => { const v = x.versions?.find((k) => k.status === 'DRAFT') ?? x.versions?.[0]; return (
            <tr key={x.ID} onClick={() => onOpen(x.ID)}>
              <td><span className="row-name">{v ? <Thumb id={`${v.ID}:${v.modifiedAt}`} load={() => api.thumbnail(v)} /> : <Icon name="doc" />}<button type="button" onClick={(e) => { e.stopPropagation(); onOpen(x.ID); }}>{x.name}</button></span></td><td>{t(docTypeName(x.documentType))}</td><td><State x={x} /></td><td>{fmtDate(changed(x))}</td>
              <td onClick={(e) => e.stopPropagation()}><Dropdown className="icon-btn" align="end" label={t('More')} button={<Icon name="more" />} items={menu(x)} /></td>
            </tr>
          ); })}</tbody>
        </table>
      ))}
      <footer className="home-foot">{t('PrintFlow is a product of')} <a href="https://invasoft.io" target="_blank" rel="noreferrer">Invasoft</a></footer>
      {dialog === 'new' && <NewTemplate templates={list ?? []} onCreated={(id) => { setDialog(null); void readUsage(); onOpen(id); }} onClose={() => setDialog(null)} />}
      {(dialog === 'request' || dialog === 'insert') && <KeyDialog key={dialog} mode={dialog} onClose={() => setDialog(null)} />}
      {settings && <TemplateSettings template={settings} onSave={async (patch) => { try { await api.updateTemplate(settings.ID, patch); await load(); return true; } catch (e) { notify('error', t('The change could not be saved'), messageOf(e)); return false; } }} onClose={() => setSettings(null)} />}
    </main>
  );
}
