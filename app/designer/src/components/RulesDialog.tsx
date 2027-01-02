import { useCallback, useEffect, useMemo, useState } from 'react';
import * as api from '../core/api';
import type { Rule } from '../core/api';
import { conditionError } from '../core/expr';
import { t, tm } from '../core/i18n';
import { messageOf, notify } from '../core/notify';
import { childrenOf, type Layout, type Template } from '../core/types';
import { listFields, type FieldInfo } from '../utils/fields';
import { ConditionInput, conditionInWords } from './Conditions';
import { FieldInput } from './FieldPicker';
import { choosePicture } from './FilesDialog';
import { Button, confirmDialog, Dialog, Dropdown, Hint, Icon, NumberInput, Switch } from './ui';

/** Business rules: "when the customer is in Austria, use the Austrian template". They are checked before a document is created. */

const ACTIONS: [Rule['actionType'], string][] = [['use-template', 'use another template'], ['set-variable', 'change a field of the data'], ['set-asset', 'show another picture']];
type Config = { template?: string; path?: string; value?: unknown; elementId?: string; assetId?: string };
const configOf = (r: Rule): Config => { try { return JSON.parse(r.configJson || '{}'); } catch { return {}; } };
/** A number stays a number when the field has one in the sample data. */
const typed = (v: unknown, known: unknown): unknown => (typeof v !== 'string' ? v : typeof known === 'number' && /^\s*-?\d+([.,]\d+)?\s*$/.test(v) ? Number(v.replace(',', '.')) : typeof known === 'boolean' && /^(true|false)$/.test(v) ? v === 'true' : v);
const BLANK: Rule = { name: '', priority: 100, condition: '', actionType: 'use-template', active: true, stopProcessing: false };

/** The pictures of the page that a rule can replace. */
const picturesOf = (layout: Layout) => layout.windows.filter((w) => w.type !== 'SUBFORM' && w.type !== 'TABLE').flatMap((w) => childrenOf(w)).filter((e) => e.type === 'IMAGE');

function inWords(r: Rule, layout: Layout): string {
  const c = configOf(r), pictures = picturesOf(layout);
  if (r.actionType === 'use-template') return t('use the template "{name}"', { name: c.template ?? '?' });
  if (r.actionType === 'set-variable') return t('set {field} to "{value}"', { field: c.path ?? '?', value: String(c.value ?? '') });
  const at = pictures.findIndex((e) => e.id === c.elementId);
  return at < 0 ? t('show another picture (the picture it belongs to is not on the page any more)') : t('show another picture instead of picture {n}', { n: at + 1 });
}

function Editor({ rule, templates, layout, fields, shared, onSave, onCancel }: { rule: Rule; templates: Template[]; layout: Layout; fields: FieldInfo[]; /** other templates use it, too */ shared: boolean; onSave: (r: Rule, c: Config) => Promise<void>; onCancel: () => void }) {
  const [r, setR] = useState(rule), [c, setC] = useState<Config>(configOf(rule)), [busy, setBusy] = useState(false), [tried, setTried] = useState(false), pictures = picturesOf(layout), unpublished = !!c.template && templates.some((x) => x.name === c.template && !x.versions?.some((v) => v.status === 'PUBLISHED'));
  const set = (p: Partial<Rule>) => setR({ ...r, ...p });
  const target = r.actionType === 'use-template' ? !!c.template : r.actionType === 'set-variable' ? !!c.path : !!c.elementId && !!c.assetId, ready = !!r.condition.trim() && !conditionError(r.condition) && target;
  const save = async () => { setTried(true); if (!ready) return; setBusy(true); await onSave({ ...r, name: r.name.trim() || conditionInWords(r.condition).slice(0, 100) }, { ...c, ...('value' in c ? { value: typed(c.value, fields.find((f) => f.path === c.path)?.value) } : {}) }); setBusy(false); };
  return (
    <div className="rule-editor">
      <div className="stacked-field"><span>{t('When')}</span><ConditionInput value={r.condition || undefined} fields={fields} onChange={(v) => set({ condition: v ?? '' })} /></div>
      <div className="stacked-field"><span>{t('Then')}</span>
        <select value={r.actionType} onChange={(e) => { set({ actionType: e.target.value as Rule['actionType'] }); setC({}); }}>{ACTIONS.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select>
        {r.actionType === 'use-template' ? (
          <select value={c.template ?? ''} aria-label={t('Template')} onChange={(e) => setC({ template: e.target.value })}><option value="" disabled>{t('Choose a template')}</option>{templates.map((x) => <option key={x.ID} value={x.name}>{x.name}</option>)}{c.template && !templates.some((x) => x.name === c.template) && <option value={c.template}>{c.template}</option>}</select>
        ) : r.actionType === 'set-variable' ? (
          <><FieldInput value={c.path} fields={fields.filter((f) => !f.path.startsWith('_meta'))} onChange={(path) => setC({ ...c, path })} /><input value={String(c.value ?? '')} placeholder={t('New value')} aria-label={t('New value')} onChange={(e) => setC({ ...c, value: e.target.value })} /></>
        ) : pictures.length ? (
          <span className="rule-picture">
            <select value={c.elementId ?? ''} aria-label={t('Picture on the page')} onChange={(e) => setC({ ...c, elementId: e.target.value })}><option value="" disabled>{t('Which picture?')}</option>{pictures.map((e, i) => <option key={e.id} value={e.id}>{e.name || t('Picture {n}', { n: i + 1 })}</option>)}</select>
            {c.assetId && <img src={api.assetUrl(c.assetId)} alt="" />}<Button size="small" icon="image" onClick={async () => { const a = await choosePicture(); if (a) setC((x) => ({ ...x, assetId: a.ID })); }}>{c.assetId ? t('Change') : t('Choose the new picture')}</Button>
          </span>
        ) : <p className="notice warning">{t('There is no picture on the page yet. Add one first.')}</p>}
        {r.actionType === 'use-template' && unpublished && <p className="notice warning">{t('"{name}" is not published yet. Until then the API answers with an error when this rule applies.', { name: c.template! })}</p>}
      </div>
      <label className="stacked-field"><span>{t('Name')}<small> {t('optional')}</small></span><input value={r.name} maxLength={100} placeholder={t('e.g. Austrian customers')} onChange={(e) => set({ name: e.target.value })} /></label>
      <div className="rule-more"><span>{t('Order')}<Hint text={t('Rules with a smaller number are checked first. When several rules apply, each of them has an effect.')} /></span><NumberInput value={r.priority} min={0} max={9999} step={10} label={t('Order')} onChange={(v) => set({ priority: Math.round(v ?? 100) })} /><Switch checked={r.stopProcessing} label={t('Skip the rules after this one')} onChange={(v) => set({ stopProcessing: v })} /></div>
      {shared && <p className="notice">{t('This rule is used by other templates, too. The change applies there as well.')}</p>}
      {tried && !ready && <p className="notice error">{!r.condition.trim() ? t('Please choose when the rule applies.') : conditionError(r.condition) ? t('The condition is not complete.') : t('Please choose what happens then.')}</p>}
      <div className="rule-buttons"><Button onClick={onCancel}>{t('Cancel')}</Button><Button kind="primary" busy={busy} onClick={() => void save()}>{t('Save rule')}</Button></div>
    </div>
  );
}

export function RulesDialog({ templateId, templateName, layout, sampleData, readOnly, onClose }: { templateId: string; templateName: string; layout: Layout; sampleData: string; readOnly: boolean; onClose: () => void }) {
  const [rules, setRules] = useState<Rule[] | null>(null), [all, setAll] = useState<Rule[]>([]), [templates, setTemplates] = useState<Template[]>([]), [edit, setEdit] = useState<string | null>(null), [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { const [mine, every] = await Promise.all([api.listRules(templateId), api.listRules()]); setRules(mine); setAll(every); setError(null); } catch (e) { setRules((r) => r ?? []); setError(messageOf(e)); }
  }, [templateId]);
  useEffect(() => { void load(); api.listTemplates().then((l) => setTemplates(l.filter((x) => x.ID !== templateId))).catch(() => undefined); }, [load, templateId]);
  // what every document has besides its data
  const fields = useMemo<FieldInfo[]>(() => [...listFields(sampleData), { path: '_meta.language', preview: 'de', value: 'de', kind: 'value' }, { path: '_meta.documentType', preview: 'INVOICE', value: 'INVOICE', kind: 'value' }], [sampleData]);
  const act = async (fn: () => Promise<unknown>, done?: string) => { try { await fn(); if (done) notify('success', done); await load(); return true; } catch (e) { setError(messageOf(e)); return false; } };
  const save = async (r: Rule, c: Config) => { if (await act(() => api.saveRule(templateId, r, c), t('Rule saved'))) setEdit(null); };
  const others = all.filter((r) => !rules?.some((x) => x.ID === r.ID));
  const erase = async (r: Rule) => { if (await confirmDialog({ title: t('Delete the rule "{name}"?', { name: r.name }), text: t('It is removed from all templates that use it.'), yes: t('Delete'), danger: true })) await act(() => api.deleteRule(r.ID!), t('Rule deleted')); };
  return (
    <Dialog className="rules-dialog" title={t('Business rules')} sub={t('Checked before a document is created with "{name}", from top to bottom', { name: templateName })} onClose={onClose} footer={!readOnly && edit === null ? <>{others.length > 0 && <Dropdown className="btn left" button={<>{t('Use a rule of another template')}<Icon name="down" size={13} /></>} items={others.map((r) => ({ label: r.name, hint: conditionInWords(r.condition), run: () => void act(() => api.applyRule(templateId, r.ID!)) }))} />}<Button kind="primary" icon="plus" onClick={() => setEdit('new')}>{t('New rule')}</Button></> : undefined}>
      {error && <div className="notice error"><Icon name="error" /><div>{tm(error)}</div></div>}
      {rules === null ? <p className="muted">{t('Loading …')}</p> : (
        <div className="rule-list">
          {rules.map((r) => (edit === r.ID ? <Editor key={r.ID} rule={r} templates={templates} layout={layout} fields={fields} shared={!!r.ownerTemplateId && r.ownerTemplateId !== templateId} onSave={save} onCancel={() => setEdit(null)} /> : (
            <div key={r.ID} className={`rule-row${r.active ? '' : ' off'}`}>
              <div><b>{r.name}</b><p>{t('When')} <em>{conditionInWords(r.condition)}</em>, {t('then')} <em>{inWords(r, layout)}</em>.</p></div>
              <Switch checked={r.active} disabled={readOnly} label="" onChange={(active) => void act(() => api.saveRule(templateId, { ...r, active }, configOf(r)))} />
              {!readOnly && <Dropdown className="icon-btn" align="end" label={t('More')} button={<Icon name="more" />} items={[{ label: t('Change'), icon: 'pencil', run: () => setEdit(r.ID!) }, { label: t('Remove from this template'), icon: 'unlink', run: () => void act(() => api.unlinkRule(templateId, r.ID!), t('Removed from this template')) }, 'line', { label: t('Delete everywhere'), icon: 'trash', danger: true, run: () => void erase(r) }]} />}
            </div>
          )))}
          {edit === 'new' && <Editor rule={BLANK} templates={templates} layout={layout} fields={fields} shared={false} onSave={save} onCancel={() => setEdit(null)} />}
          {!rules.length && edit !== 'new' && <div className="panel-note"><Icon name="rules" size={24} /><h3>{t('No rules yet')}</h3><p>{t('With a rule one address is enough for all your systems: PrintFlow decides itself which template is used, for example another one for customers abroad, or which logo and which footer is printed.')}</p></div>}
        </div>
      )}
    </Dialog>
  );
}
