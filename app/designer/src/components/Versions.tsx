import { useEffect, useState } from 'react';
import * as api from '../core/api';
import { getLang, t, tm, tn } from '../core/i18n';
import { messageOf } from '../core/notify';
import type { ClientIssue } from '../core/state';
import { childrenOf, sectionName, type Layout, type LayoutWindow, type Template, type TemplateVersion, type VersionEvent } from '../core/types';
import { summary } from './EInvoicePane';
import { elementLabel } from './Inspector';
import { findingsOf, FindingList, type Finding } from './PreviewPane';
import { Button, CopyButton, Dialog, Dropdown, Icon, type MenuItem } from './ui';

/** Versions of a template: the menu, the history, comparing two of them, and publishing. */

export const STATUS: Record<TemplateVersion['status'], string> = { DRAFT: 'Draft', PUBLISHED: 'Live', ARCHIVED: 'Earlier version' };
export const fmtDate = (iso?: string | null, time = false): string => { if (!iso) return ''; const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(getLang() === 'de' ? 'de-DE' : 'en-GB', time ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(d); };

export function VersionMenu({ versions, current, readOnly, onSwitch, onHistory, onCompare, onDeleteDraft }: {
  versions: TemplateVersion[]; current: TemplateVersion; /** visitor */ readOnly: boolean; onSwitch: (v: TemplateVersion) => void; onHistory: () => void; onCompare: () => void; onDeleteDraft: () => void;
}) {
  const items: MenuItem[] = [
    { title: t('Versions of this template') },
    ...versions.map((v): MenuItem => ({ label: t('Version {n}', { n: v.version }), hint: `${t(STATUS[v.status])}${v.modifiedAt ? `, ${fmtDate(v.modifiedAt, true)}` : ''}`, checked: v.ID === current.ID, run: () => { if (v.ID !== current.ID) onSwitch(v); } })),
    'line',
    { label: t('Compare two versions'), icon: 'compare', disabled: versions.length < 2, run: onCompare },
    { label: t('History'), icon: 'history', run: onHistory },
    ...(!readOnly && current.status === 'DRAFT' && versions.length > 1 ? ['line' as const, { label: t('Delete this draft'), icon: 'trash' as const, danger: true, run: onDeleteDraft }] : [])
  ];
  return <Dropdown className="version-btn" tip={t('Versions')} items={items} button={<><span>{t('Version {n}', { n: current.version })}</span><span className={`chip ${current.status}`}>{t(STATUS[current.status])}</span><Icon name="down" size={13} /></>} />;
}

const EVENTS: Record<string, string> = { PUBLISHED: 'Published', CREATED: 'Created', SUBMITTED: 'Submitted', APPROVED: 'Approved', REJECTED: 'Rejected' };
export function HistoryDialog({ version, onClose }: { version: TemplateVersion; onClose: () => void }) {
  const [events, setEvents] = useState<VersionEvent[] | null>(null);
  useEffect(() => { api.listEvents(version.ID).then(setEvents).catch(() => setEvents([])); }, [version.ID]);
  const list = [...(events ?? []).map((e) => ({ key: e.ID, what: t(EVENTS[e.action] ?? e.action), when: e.createdAt, note: e.comment })), ...(version.modifiedAt ? [{ key: 'm', what: t('Last saved'), when: version.modifiedAt, note: null }] : [])].sort((a, b) => b.when.localeCompare(a.when));
  return (
    <Dialog size="small" title={t('Version {n}', { n: version.version })} sub={t('History')} onClose={onClose}>
      {events === null ? <p className="muted">{t('Loading …')}</p> : <ol className="timeline">{list.map((e) => <li key={e.key}><b>{e.what}</b><span>{fmtDate(e.when, true)}</span>{e.note && <p>{e.note}</p>}</li>)}</ol>}
    </Dialog>
  );
}

/** The same content, whatever the order of the keys. */
const plain = (v: unknown): unknown => (Array.isArray(v) ? v.map(plain) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, plain(x)])) : v);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(plain(a)) === JSON.stringify(plain(b));
type Difference = { name: string; kind: 'new' | 'changed' | 'gone' };
/** What the second version has, lacks or does differently. */
function differences(a: Layout, b: Layout): Difference[] {
  const nameOf = (w: LayoutWindow) => (w.auto && childrenOf(w)[0] ? elementLabel(childrenOf(w)[0]) : w.name || t(sectionName(w))), out: Difference[] = [], old = new Map(a.windows.map((w) => [w.id, w]));
  for (const w of b.windows) { const was = old.get(w.id); if (!was) out.push({ name: nameOf(w), kind: 'new' }); else if (!same(was, w)) out.push({ name: nameOf(w), kind: 'changed' }); }
  for (const w of a.windows) if (!b.windows.some((x) => x.id === w.id)) out.push({ name: nameOf(w), kind: 'gone' });
  const order = (x: Layout, y: Layout) => x.windows.map((w) => w.id).filter((id) => y.windows.some((w) => w.id === id)).join();
  if (order(a, b) !== order(b, a)) out.push({ name: t('Order'), kind: 'changed' });
  if (!same({ ...a.page, guides: undefined, n: a.pageCount }, { ...b.page, guides: undefined, n: b.pageCount })) out.push({ name: t('Page'), kind: 'changed' });
  if (!same(a.theme, b.theme)) out.push({ name: t('Colors'), kind: 'changed' });
  if (!same(a.fonts, b.fonts)) out.push({ name: t('Fonts'), kind: 'changed' });
  if (!same(a.einvoice, b.einvoice)) out.push({ name: t('E-invoice'), kind: 'changed' });
  if (!same([a.metadata, a.output], [b.metadata, b.output])) out.push({ name: t('Document'), kind: 'changed' });
  return out;
}
function Differences({ a, b }: { a: Layout; b: Layout }) {
  const list = differences(a, b), of = (k: Difference['kind'], label: string) => { const names = list.filter((d) => d.kind === k).map((d) => d.name); return names.length > 0 && <span className={k}><b>{label}</b> {names.join(', ')}</span>; };
  return <span className="differences">{list.length ? <>{of('new', t('New:'))}{of('changed', t('Changed:'))}{of('gone', t('Removed:'))}</> : t('Both versions are the same.')}</span>;
}

/** Two versions side by side, drawn like the PDF. */
export function CompareDialog({ template, onClose }: { template: Template; onClose: () => void }) {
  const versions = template.versions ?? [], [ids, setIds] = useState<[string, string]>([versions[1]?.ID ?? versions[0]?.ID ?? '', versions[0]?.ID ?? '']), [html, setHtml] = useState<Record<string, string>>({}), [layouts, setLayouts] = useState<Record<string, Layout>>({});
  useEffect(() => {
    for (const id of ids) {
      if (!id || html[id] !== undefined) continue;
      void (async () => {
        let page: string;
        try {
          const c = await api.getVersionContent(id), layout = JSON.parse(c.layoutJson || '{"page":{"format":"A4"},"windows":[]}') as Layout;
          setLayouts((l) => ({ ...l, [id]: layout }));
          const r = await api.renderHtml(layout, JSON.parse(c.sampleDataJson || '{}'), template.defaultLocale ?? undefined);
          page = r.html.replace('</head>', '<style>html{zoom:.62;background:transparent}body{padding:10px}.page{margin:0 auto 16px;box-shadow:0 1px 8px rgba(20,24,33,.28)}</style></head>');
        } catch (e) { page = `<p style="font-family:sans-serif;padding:20px">${tm(messageOf(e)).replace(/</g, '&lt;')}</p>`; }
        setHtml((h) => ({ ...h, [id]: page }));
      })();
    }
  }, [ids, html, template.defaultLocale]);
  return (
    <Dialog size="full" title={t('Compare two versions')} sub={layouts[ids[0]] && layouts[ids[1]] ? <Differences a={layouts[ids[0]]} b={layouts[ids[1]]} /> : t('Loading …')} onClose={onClose}>
      <div className="compare">{([0, 1] as const).map((i) => (
        <div key={i}>
          <select value={ids[i]} aria-label={t('Version')} onChange={(e) => setIds(i ? [ids[0], e.target.value] : [e.target.value, ids[1]])}>{versions.map((v) => <option key={v.ID} value={v.ID}>{t('Version {n}', { n: v.version })} ({t(STATUS[v.status])})</option>)}</select>
          {html[ids[i]] === undefined ? <p className="muted">{t('Loading …')}</p> : <iframe title={t('Version')} srcDoc={html[ids[i]]} sandbox="allow-same-origin" />}
        </div>
      ))}</div>
    </Dialog>
  );
}

/** Checks the template, says what publishing means, and what to do afterwards. */
export function PublishDialog({ template, version, sampleData, locale, problems, einvoice, onPublish, onShow, onApi, onClose }: {
  template: Template; version: TemplateVersion; sampleData: string; locale: string; /** found while editing */ problems: ClientIssue[]; einvoice: unknown; onPublish: () => Promise<void>; onShow: (f: Finding) => void; onApi: () => void; onClose: () => void;
}) {
  const [found, setFound] = useState<Finding[] | null>(null), [busy, setBusy] = useState(false), [done, setDone] = useState(false), [failed, setFailed] = useState<Finding[] | null>(null), [invoice, setInvoice] = useState<{ ok: boolean; text: string } | null>(null);
  const before = template.versions?.find((v) => v.status === 'PUBLISHED');
  useEffect(() => {
    let live = true, data: unknown = {};
    try { data = JSON.parse(sampleData || '{}'); } catch { /* listed under the problems */ }
    // the template is tried once with the sample data: whatever the API would complain about shows up here
    api.previewPdf(version.ID, data, locale).then((r) => { URL.revokeObjectURL(r.url); if (live) setFound(r.warnings.map((text) => ({ level: 'warning' as const, text }))); }).catch((e) => { if (live) setFound(findingsOf(e)); });
    if (einvoice) api.einvoiceCheck(einvoice, data).then((r) => { if (live) setInvoice({ ok: r.preflight.ok, text: r.preflight.ok ? t('E-invoice: {n} rules checked, no errors', { n: r.preflight.rulesChecked }) : tn(summary(r.preflight.errors).length, 'E-invoice: {n} error with the sample data. Look at the tab "E-invoice".', 'E-invoice: {n} errors with the sample data. Look at the tab "E-invoice".') }); }).catch((e) => { if (live) setInvoice({ ok: false, text: messageOf(e) }); });
    return () => { live = false; };
  }, [version.ID]); // eslint-disable-line react-hooks/exhaustive-deps
  // the same thing is said once, and by the one that can show where it is
  const all = [...(found ?? []).filter((f) => !problems.some((p) => p.cut && f.text.startsWith(`"${p.cut.name}": a text is longer than its section`))), ...problems.filter((p) => !(found ?? []).some((f) => f.field && f.field === p.field))], errors = all.filter((f) => f.level === 'error');
  const url = `${window.location.origin}/api/v1/templates/${encodeURIComponent(template.name)}/generate`;
  const go = async () => { setBusy(true); setFailed(null); try { await onPublish(); setDone(true); } catch (e) { setFailed(findingsOf(e)); } setBusy(false); };
  if (done) {
    return (
      <Dialog title={t('Version {n} is live', { n: version.version })} onClose={onClose} footer={<><Button onClick={onApi} icon="api">{t('Show a complete request')}</Button><Button kind="primary" onClick={onClose}>{t('Done')}</Button></>}>
        <div className="publish-done"><span><Icon name="ok" size={28} /></span><p>{t('From now on your systems get documents with this version. They send the data to this address and receive the PDF:')}</p></div>
        <div className="address"><span className="mono">POST {url}</span><CopyButton text={url} /></div>
      </Dialog>
    );
  }
  return (
    <Dialog title={t('Publish version {n}?', { n: version.version })} onClose={onClose} footer={<><Button onClick={onClose}>{t('Cancel')}</Button><Button kind="publish" icon="rocket" busy={busy || found === null} disabled={errors.length > 0} onClick={() => void go()}>{t('Publish')}</Button></>}>
      <p className="dialog-text">{before ? t('Your systems then use version {n} instead of version {old}. Version {old} is kept, and a published version can no longer be changed: editing it later creates the next version.', { n: version.version, old: before.version }) : t('Your systems can then create documents with it. A published version can no longer be changed: editing it later creates the next version.')}</p>
      <div className="publish-checks">
        {found === null ? <div className="notice"><span className="spinner" /><div>{t('The template is being checked …')}</div></div> : !all.length ? <div className="notice ok"><Icon name="ok" /><div>{t('Checked with the sample data: the PDF is complete.')}</div></div> : <><p>{errors.length ? t('Please correct this first:') : t('You can publish, but look at this:')}</p><FindingList list={all} onShow={onShow} /></>}
        {invoice && <div className={`notice ${invoice.ok ? 'ok' : 'warning'}`}><Icon name={invoice.ok ? 'ok' : 'warn'} /><div>{tm(invoice.text)}</div></div>}
        {failed && <FindingList list={failed} onShow={onShow} />}
      </div>
    </Dialog>
  );
}
