import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import * as api from '../core/api';
import { t } from '../core/i18n';
import { messageOf, notify } from '../core/notify';
import { editorReducer, type EditorAction } from '../core/state';
import type { Template, TemplateVersion } from '../core/types';
import { emptyLayout } from '../core/types';
import { confirmDialog } from '../components/ui';
import { parseLayout } from '../utils/designer-utils';
import { designed } from '../utils/flow';

export type SaveState = 'saved' | 'waiting' | 'saving' | 'failed';
const AUTOSAVE_MS = 1500, RETRY_MS = [5000, 10000, 20000, 30000];

/**
 * One template in the designer: loading, versions, and saving by itself a moment after the
 * last change. `locked`: a visitor without a key, nothing is saved.
 */
export function useDocument(templateId: string, locked: boolean, onGone: () => void) {
  const [template, setTemplate] = useState<Template | null>(null), [versionId, setVersionId] = useState<string | null>(null), [failed, setFailed] = useState<string | null>(null);
  const [state, rawDispatch] = useReducer(editorReducer, { layout: emptyLayout(), sampleData: '{}', past: [], future: [], dirty: false });
  const [datasets, setDatasets] = useState<Record<string, string>>({}), [dataset, setDataset] = useState('default'), [setsDirty, setSetsDirty] = useState(false);
  const [locale, setLocale] = useState('de-DE'), [save, setSave] = useState<SaveState>('saved');
  const versions = template?.versions ?? [], version = versions.find((v) => v.ID === versionId) ?? null, readOnly = locked || version?.status !== 'DRAFT', dirty = state.dirty || setsDirty;

  // everything typed into one field is one undo step, not one per key
  const fieldNo = useRef(0);
  useEffect(() => {
    const next = () => { fieldNo.current += 1; };
    window.addEventListener('focusin', next); window.addEventListener('focusout', next);
    return () => { window.removeEventListener('focusin', next); window.removeEventListener('focusout', next); };
  }, []);
  const dispatch = useCallback((a: EditorAction) => {
    const f = document.activeElement, typing = f instanceof HTMLTextAreaElement || (f instanceof HTMLInputElement && !/^(checkbox|radio|button|file)$/.test(f.type));
    rawDispatch(a.gesture === undefined && typing ? { ...a, gesture: `field:${fieldNo.current}` } : a);
  }, []);

  /* ── loading ── */
  const base = useRef<string | undefined>(undefined); // time of the last save this window knows
  const show = useCallback((v: TemplateVersion | null, c: api.VersionContent | null) => {
    setVersionId(v?.ID ?? null);
    base.current = c?.modifiedAt;
    const sampleData = c?.sampleDataJson || '{}';
    rawDispatch({ type: 'load', layout: parseLayout(c?.layoutJson ?? null), sampleData });
    let sets: Record<string, string> = {};
    try { sets = c?.sampleDatasets ? JSON.parse(c.sampleDatasets) : {}; } catch { /* damaged: only the current data is left */ }
    // the example that was on the page at the last save; taking it for another one would overwrite that one later
    setDatasets(sets); setDataset(Object.keys(sets).find((n) => sets[n] === sampleData) ?? 'default'); setSetsDirty(false); setSave('saved');
  }, []);
  const load = useCallback(async (prefer?: string) => {
    const x = await api.getTemplate(templateId), vs = x.versions ?? [];
    const pick = vs.find((v) => v.ID === prefer) ?? vs.find((v) => v.status === 'DRAFT') ?? vs.find((v) => v.ID === x.activeVersion_ID) ?? vs[0] ?? null;
    // when the content cannot be loaded this throws and nothing can be edited: an empty page instead would be saved over the real one
    const content = pick ? await api.getVersionContent(pick.ID) : null;
    setTemplate(x);
    if (x.defaultLocale) setLocale(x.defaultLocale);
    show(pick, content);
  }, [templateId, show]);
  const gone = useRef(onGone);
  gone.current = onGone;
  const open = useCallback(() => {
    setFailed(null);
    load().catch((e: api.ApiError) => {
      if (e.status === 404 || e.code === 'TEMPLATE_NOT_FOUND') { notify('error', t('This template does not exist any more'), t('It was probably deleted.')); gone.current(); } else setFailed(messageOf(e));
    });
  }, [load]);
  useEffect(open, [open]); // once per template; loading again would throw away what is not saved yet

  /* ── saving ── */
  const now = useRef({ state, version, datasets, dataset, readOnly, dirty });
  now.current = { state, version, datasets, dataset, readOnly, dirty };
  const running = useRef<Promise<boolean> | null>(null), retry = useRef({ timer: 0, count: 0 }), asking = useRef(false);
  const write = useCallback(async (): Promise<boolean> => {
    const { state: s, version: v, datasets: sets, dataset: name, readOnly: fixed, dirty: needed } = now.current;
    if (!v || fixed || !needed) return true;
    window.clearTimeout(retry.current.timer);
    setSave('saving');
    const all = { ...sets, [name]: s.sampleData };
    try {
      base.current = await api.saveVersion(v.ID, { layoutJson: JSON.stringify(designed(s.layout), null, 2), sampleDataJson: s.sampleData, sampleDatasets: JSON.stringify(all) }, base.current);
      rawDispatch({ type: 'saved', layout: s.layout, sampleData: s.sampleData });
      const modifiedAt = base.current;
      setTemplate((x) => x && { ...x, versions: x.versions?.map((o) => (o.ID === v.ID ? { ...o, modifiedAt } : o)) });
      if (now.current.datasets === sets) { setSetsDirty(false); setDatasets(all); now.current.datasets = all; }
      if (retry.current.count) notify('success', t('Saved again'));
      retry.current.count = 0;
      setSave('saved');
      return true;
    } catch (e) {
      setSave('failed');
      const err = e as api.ApiError;
      if (err.code === 'CONFLICT') {
        if (asking.current) return false;
        asking.current = true;
        const other = await confirmDialog({ title: t('Changed in another window'), text: t('This template was changed in another window or by somebody else while you were working on it. Which version do you want to keep?'), yes: t('Load the other one'), no: t('Keep mine') });
        asking.current = false;
        if (other) { await load(v.ID).catch((x) => notify('error', t('Could not be loaded'), messageOf(x))); return true; }
        base.current = undefined; // mine is saved over the other one
        return write();
      }
      if (retry.current.count === 0) notify('error', t('Your last changes are not saved yet'), `${messageOf(e)} ${t('It is tried again automatically.')}`);
      const wait = err.status === 401 || err.status === 403 || err.status === 404 ? 0 : RETRY_MS[Math.min(retry.current.count, RETRY_MS.length - 1)];
      retry.current.count += 1;
      if (wait) retry.current.timer = window.setTimeout(() => void flush.current(), wait);
      return false;
    }
  }, [load]);
  /** Saves now; waits for a save that is already running. */
  const saveNow = useCallback(async (): Promise<boolean> => {
    while (running.current) await running.current;
    const p = write().finally(() => { running.current = null; });
    running.current = p;
    return p;
  }, [write]);
  const flush = useRef(saveNow);
  flush.current = saveNow;
  useEffect(() => {
    if (readOnly || !dirty) return;
    setSave((s) => (s === 'failed' ? s : 'waiting'));
    const timer = window.setTimeout(() => void flush.current(), AUTOSAVE_MS);
    return () => window.clearTimeout(timer);
  }, [state.layout, state.sampleData, datasets, dirty, readOnly]);
  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden' && now.current.dirty) void flush.current(); };
    const online = () => { if (now.current.dirty) void flush.current(); };
    const ask = (e: BeforeUnloadEvent) => { if (now.current.dirty && !now.current.readOnly) { void flush.current(); e.preventDefault(); e.returnValue = ''; } };
    document.addEventListener('visibilitychange', hide); window.addEventListener('online', online); window.addEventListener('beforeunload', ask);
    return () => { document.removeEventListener('visibilitychange', hide); window.removeEventListener('online', online); window.removeEventListener('beforeunload', ask); window.clearTimeout(retry.current.timer); };
  }, []);
  /** Before something that leaves this version: everything saved, or the user accepts the loss. */
  const settle = useCallback(async (): Promise<boolean> => {
    (document.activeElement as HTMLElement | null)?.blur?.(); // a field takes over its value when it loses the focus
    await new Promise((r) => window.setTimeout(r, 0));
    if (now.current.readOnly || !now.current.dirty || (await saveNow())) return true;
    return confirmDialog({ title: t('Leave without saving?'), text: t('Your last changes could not be saved. When you leave now they are lost.'), yes: t('Leave'), no: t('Stay'), danger: true });
  }, [saveNow]);

  /* ── versions ── */
  const switchTo = useCallback(async (v: TemplateVersion) => {
    if (!(await settle())) return;
    try { show(v, await api.getVersionContent(v.ID)); } catch (e) { notify('error', t('Version {n} could not be opened', { n: v.version }), messageOf(e)); } // stay on the one that is open
  }, [settle, show]);
  /** A new draft, or the one that exists already. */
  const edit = useCallback(async () => {
    const draft = now.current && template?.versions?.find((v) => v.status === 'DRAFT');
    if (draft) return switchTo(draft);
    try { const d = await api.createDraft(templateId); await load(d.ID); notify('success', t('Version {n} created', { n: d.version }), t('You can edit it now. The published version stays in use until you publish this one.')); } catch (e) { notify('error', t('The new version could not be created'), messageOf(e)); }
  }, [template, templateId, load, switchTo]);
  const publish = useCallback(async () => {
    const v = now.current.version;
    if (!v) return;
    if (!(await saveNow())) throw new Error(t('The last changes could not be saved, so the version was not published.'));
    await api.publishVersion(v.ID);
    await load(v.ID);
  }, [load, saveNow]);
  const deleteDraft = useCallback(async () => {
    const v = now.current.version;
    if (!v || !(await confirmDialog({ title: t('Delete version {n}?', { n: v.version }), text: t('This draft is removed for good. The other versions stay.'), yes: t('Delete draft'), danger: true }))) return;
    try { rawDispatch({ type: 'saved', layout: now.current.state.layout, sampleData: now.current.state.sampleData }); now.current.dirty = false; await api.deleteVersion(v.ID); await load(); notify('success', t('Draft deleted')); } catch (e) { notify('error', t('The draft could not be deleted'), messageOf(e)); }
  }, [load]);
  const update = useCallback(async (patch: Parameters<typeof api.updateTemplate>[1]): Promise<boolean> => {
    try { await api.updateTemplate(templateId, patch); setTemplate((x) => (x ? { ...x, ...patch } as Template : x)); if (patch.defaultLocale) setLocale(patch.defaultLocale); return true; } catch (e) { notify('error', t('The change could not be saved'), messageOf(e)); return false; }
  }, [templateId]);

  /* ── several examples of the data ── */
  const switchDataset = useCallback((name: string) => {
    const { datasets: sets, dataset: old, state: s } = now.current;
    setDatasets({ ...sets, [old]: s.sampleData });
    setDataset(name);
    rawDispatch({ type: 'switch-dataset', sampleData: sets[name] ?? s.sampleData });
  }, []);
  const changeDatasets = useCallback((next: Record<string, string>, active: string) => {
    setDatasets(next); setSetsDirty(true);
    if (active !== now.current.dataset) { setDataset(active); rawDispatch({ type: 'switch-dataset', sampleData: next[active] ?? '{}' }); }
  }, []);
  const changeLocale = useCallback((l: string) => { setLocale(l); if (!locked) void update({ defaultLocale: l }); }, [locked, update]);

  return {
    template, version, versions, state, dispatch, readOnly, dirty, save, failed, retry: open, saveNow, settle, switchTo, edit, publish, deleteDraft, update, locale, setLocale: changeLocale,
    datasets, dataset, datasetNames: Object.keys({ default: '', ...datasets }), switchDataset, changeDatasets
  };
}
