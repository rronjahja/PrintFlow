import { useEffect, useRef, useState } from 'react';
import { conditionError } from '../core/expr';
import { t } from '../core/i18n';
import { iconName, useKit } from '../core/kit';
import type { Theme } from '../core/theme';
import type { Layout, RenderRule, RowRule } from '../core/types';
import type { FieldInfo } from '../utils/fields';
import { ColorField } from './ColorPicker';
import { FieldInput } from './FieldPicker';
import { FontSelect } from './FontSelect';
import { Button, Field, IconButton, NumberInput, Segmented, Switch, TextInput } from './ui';

/** "Only when the total is greater than 1000": conditions without writing a formula. */

const OPS: [string, string][] = [['==', 'is'], ['!=', 'is not'], ['>', 'is greater than'], ['>=', 'is at least'], ['<', 'is less than'], ['<=', 'is at most'], ['contains', 'contains'], ['filled', 'is filled in'], ['empty', 'is empty']];
interface Simple { field: string; op: string; value: string }
const BLANK: Simple = { field: '', op: '==', value: '' };
const PATH = '[A-Za-z_$][\\w$.]*', LITERAL = "'(?:[^'\\\\]|\\\\.)*'|\"(?:[^\"\\\\]|\\\\.)*\"|-?\\d+(?:\\.\\d+)?|true|false";

/** The parts of a condition, when it is one of the simple kind. */
export function parseCondition(text: string | undefined): Simple | null {
  const s = (text ?? '').trim();
  const un = (v: string) => (/^['"]/.test(v) ? v.slice(1, -1).replace(/\\(.)/g, '$1') : v);
  let m = new RegExp(`^(${PATH})\\s*(==|!=|>=|<=|>|<)\\s*(${LITERAL})$`).exec(s);
  if (m) return { field: m[1], op: m[2], value: un(m[3]) };
  if ((m = new RegExp(`^contains\\(\\s*(${PATH})\\s*,\\s*(${LITERAL})\\s*\\)$`).exec(s))) return { field: m[1], op: 'contains', value: un(m[2]) };
  if ((m = new RegExp(`^(!?)\\s*empty\\(\\s*(${PATH})\\s*\\)$`).exec(s))) return { field: m[2], op: m[1] ? 'filled' : 'empty', value: '' };
  if ((m = new RegExp(`^(${PATH})$`).exec(s)) && !['true', 'false'].includes(s)) return { field: m[1], op: 'filled', value: '' };
  return null;
}
function writeCondition({ field, op, value }: Simple, fields: FieldInfo[]): string {
  if (op === 'filled') return `!empty(${field})`;
  if (op === 'empty') return `empty(${field})`;
  const known = fields.find((f) => f.path === field)?.value, v = value.trim();
  // numbers stay numbers, but "01067" in a text field is a text
  const literal = typeof known === 'boolean' && /^(true|false)$/.test(v) ? v : (typeof known === 'number' || ['>', '<', '>=', '<='].includes(op) || known === undefined) && /^-?\d+([.,]\d+)?$/.test(v) && !/^0\d/.test(v) ? v.replace(',', '.') : `'${v.replace(/[\\']/g, '\\$&')}'`;
  return op === 'contains' ? `contains(${field}, '${v.replace(/[\\']/g, '\\$&')}')` : `${field} ${op} ${literal}`;
}

/** "customer.country is AT"; a formula stays as it is. */
export function conditionInWords(text: string): string {
  const c = parseCondition(text), op = c && OPS.find(([k]) => k === c.op);
  return c && op ? `${c.field} ${t(op[1])}${c.value ? ` ${c.value}` : ''}` : text;
}

export function ConditionInput({ value, onChange, fields, disabled }: { value: string | undefined; onChange: (v: string | undefined) => void; fields: FieldInfo[]; disabled?: boolean }) {
  const simple = parseCondition(value), [own, setOwn] = useState(!!value && !simple), [now, setNow] = useState<Simple>(simple ?? BLANK);
  const last = useRef(value);
  useEffect(() => {
    if (value === last.current) return; // our own change
    last.current = value;
    const parts = parseCondition(value);
    if (value && !parts) setOwn(true); else setNow(parts ?? BLANK);
  }, [value]);
  const set = (p: Partial<Simple>) => {
    const next = { ...now, ...p };
    setNow(next);
    if (!next.field) return;
    last.current = writeCondition(next, fields);
    onChange(last.current);
  };
  const problem = value ? conditionError(value) : null, sample = fields.find((f) => f.path === now.field);
  if (own) {
    return (
      <div className="condition">
        <input className={`mono${problem ? ' bad' : ''}`} value={value ?? ''} disabled={disabled} placeholder="totals.gross > 1000 && buyer.country != 'DE'" spellCheck={false} aria-label={t('Formula')} onChange={(e) => onChange(e.target.value || undefined)} />
        {problem && <em className="field-problem">{problem}</em>}
        <button type="button" className="link small" disabled={disabled || (!!value && !simple)} onClick={() => { setNow(simple ?? BLANK); setOwn(false); }}>{t('Choose instead of writing')}</button>
      </div>
    );
  }
  return (
    <div className="condition">
      <FieldInput value={now.field || undefined} fields={fields} disabled={disabled} onChange={(v) => set({ field: v ?? '' })} />
      <div className="condition-row">
        <select value={now.op} disabled={disabled} aria-label={t('Comparison')} onChange={(e) => set({ op: e.target.value })}>{OPS.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select>
        {now.op !== 'filled' && now.op !== 'empty' && <input value={now.value} disabled={disabled} aria-label={t('Value')} placeholder={sample?.preview ? t('e.g. {x}', { x: sample.preview }) : t('Value')} onChange={(e) => set({ value: e.target.value })} />}
      </div>
      <button type="button" className="link small" disabled={disabled} onClick={() => setOwn(true)}>{t('Write a formula')}</button>
    </div>
  );
}

/** "Show always / only when ..." */
export function VisibleWhen({ value, onChange, fields, disabled }: { value: string | undefined; onChange: (v: string | undefined) => void; fields: FieldInfo[]; disabled?: boolean }) {
  const [open, setOpen] = useState(!!value);
  return (
    <>
      <Field label={t('Show')} plain><Segmented disabled={disabled} value={open || value ? 'when' : 'always'} onChange={(v) => { setOpen(v === 'when'); if (v === 'always' && value) onChange(undefined); }} options={[{ value: 'always', label: t('Always') }, { value: 'when', label: t('Only when …') }]} /></Field>
      {(open || value) && <ConditionInput value={value} onChange={onChange} fields={fields} disabled={disabled} />}
    </>
  );
}

/* ── changing the look under a condition ────────────────────────────────── */

const LABELS: Record<string, string> = {
  visible: 'Visible', color: 'Text color', fill: 'Fill', background: 'Background', bold: 'Bold', italic: 'Italic', underline: 'Underlined', strike: 'Crossed out', fontSize: 'Font size', fontFamily: 'Font', text: 'Text', label: 'Description', icon: 'Icon',
  borderColor: 'Border color', borderWidth: 'Border width', cornerRadius: 'Rounded corners', opacity: 'Opacity', x: 'Position X', y: 'Position Y', width: 'Width', height: 'Height', rotation: 'Rotation', alignment: 'Alignment', format: 'Format', binding: 'Data field', assetId: 'Picture (ID)', url: 'Picture (address)', fit: 'Picture size', lineStyle: 'Line style', thickness: 'Line width'
};
const LENGTHS = new Set(['x', 'y', 'width', 'height']), BOOLS = new Set(['visible', 'bold', 'italic', 'underline', 'strike']), NUMBERS = new Set(['fontSize', 'borderWidth', 'cornerRadius', 'opacity', 'rotation', 'thickness']), COLORS = new Set(['color', 'borderColor', 'fill', 'background']);
const CHOICES: Record<string, string[]> = { alignment: ['left', 'center', 'right'], fit: ['contain', 'cover'], lineStyle: ['solid', 'dashed', 'dotted', 'double'] };
const CHOICE_NAMES: Record<string, string> = { left: 'Left', center: 'Centered', right: 'Right', contain: 'Whole', cover: 'Filled', solid: 'Solid', dashed: 'Dashed', dotted: 'Dotted', double: 'Double' };
const START: Record<string, string | number | boolean> = { visible: false, bold: true, italic: true, underline: true, strike: true, color: '#dc2626', fill: '#fffbeb', background: '#fffbeb', borderColor: '#dc2626', fontSize: 12, borderWidth: 1, cornerRadius: 4, opacity: 0.5, rotation: 0, thickness: 1, alignment: 'left', fit: 'contain', lineStyle: 'dashed' };

function RuleValue({ prop, value, theme, fonts, fields, disabled, onChange }: { prop: string; value: string | number | boolean; theme?: Theme; fonts: Layout['fonts']; fields: FieldInfo[]; disabled?: boolean; onChange: (v: string | number | boolean) => void }) {
  const kit = useKit();
  if (typeof value === 'string' && value.startsWith('=')) return <input className="mono" value={value} disabled={disabled} aria-label={t('Formula')} onChange={(e) => onChange(e.target.value)} />;
  if (BOOLS.has(prop)) return <Segmented disabled={disabled} value={value ? 'yes' : 'no'} onChange={(v) => onChange(v === 'yes')} options={[{ value: 'yes', label: t('Yes') }, { value: 'no', label: t('No') }]} />;
  if (COLORS.has(prop)) return <ColorField value={String(value) || undefined} theme={theme} disabled={disabled} onChange={(v) => v && onChange(v)} />;
  if (LENGTHS.has(prop)) return <NumberInput value={Number(value) || 0} length disabled={disabled} onChange={(v) => onChange(v ?? 0)} />;
  if (NUMBERS.has(prop)) return <NumberInput value={Number(value) || 0} disabled={disabled} step={prop === 'opacity' ? 0.1 : 1} onChange={(v) => onChange(v ?? 0)} />;
  if (CHOICES[prop]) return <select value={String(value)} disabled={disabled} onChange={(e) => onChange(e.target.value)}>{CHOICES[prop].map((o) => <option key={o} value={o}>{t(CHOICE_NAMES[o] ?? o)}</option>)}</select>;
  if (prop === 'fontFamily') return <FontSelect value={String(value) || undefined} fonts={fonts} disabled={disabled} onChange={(v) => onChange(v ?? 'Helvetica')} />;
  if (prop === 'icon') return <select value={String(value)} disabled={disabled} onChange={(e) => onChange(e.target.value)}>{Object.values(kit.icons).flatMap((g) => Object.keys(g)).map((n) => <option key={n} value={n}>{iconName(n)}</option>)}</select>;
  if (prop === 'binding') return <FieldInput value={String(value) || undefined} fields={fields} disabled={disabled} onChange={(v) => onChange(v ?? '')} />;
  return <TextInput value={String(value)} disabled={disabled} onChange={(v) => onChange(v ?? '')} />;
}

/** Each rule: a condition and what changes. Later rules win. */
export function RulesEditor({ rules, settable, theme, fonts, fields, disabled, onChange }: { rules: RenderRule[] | undefined; settable: string[]; theme?: Theme; fonts: Layout['fonts']; fields: FieldInfo[]; disabled?: boolean; onChange: (rules: RenderRule[] | undefined) => void }) {
  const list = rules ?? [], commit = (next: RenderRule[]) => onChange(next.length ? next : undefined);
  const update = (i: number, p: Partial<RenderRule>) => commit(list.map((r, k) => (k === i ? { ...r, ...p } : r)));
  const order = Object.keys(LABELS).filter((p) => settable.includes(p));
  return (
    <div className="rules">
      {list.map((rule, i) => (
        <div className="rule" key={i}>
          <div className="rule-head"><b>{t('When')}</b><span className="spacer" />{i > 0 && <IconButton icon="up" size={14} label={t('Earlier')} disabled={disabled} onClick={() => commit(list.map((r, k) => (k === i - 1 ? list[i] : k === i ? list[i - 1] : r)))} />}<IconButton icon="trash" size={14} label={t('Delete this rule')} disabled={disabled} onClick={() => commit(list.filter((_, k) => k !== i))} /></div>
          <ConditionInput value={rule.when} fields={fields} disabled={disabled} onChange={(when) => update(i, { when })} />
          <b className="rule-then">{t('Then')}</b>
          {Object.entries(rule.set ?? {}).map(([prop, value]) => (
            <div className="rule-set" key={prop}>
              <Field label={t(LABELS[prop] ?? prop)} plain><RuleValue prop={prop} value={value} theme={theme} fonts={fonts} fields={fields} disabled={disabled} onChange={(v) => update(i, { set: { ...rule.set, [prop]: v } })} /></Field>
              <IconButton icon="x" size={13} label={t('Remove')} disabled={disabled} onClick={() => { const set = { ...rule.set }; delete set[prop]; update(i, { set }); }} />
            </div>
          ))}
          <select className="rule-add" value="" disabled={disabled} aria-label={t('What changes')} onChange={(e) => { const p = e.target.value; if (p) update(i, { set: { ...rule.set, [p]: START[p] ?? '' } }); }}>
            <option value="">{Object.keys(rule.set ?? {}).length ? t('Change something else …') : t('Choose what changes …')}</option>
            {order.filter((p) => !(p in (rule.set ?? {}))).map((p) => <option key={p} value={p}>{t(LABELS[p])}</option>)}
          </select>
        </div>
      ))}
      <Button icon="plus" size="small" kind="quiet" disabled={disabled} onClick={() => commit([...list, { set: settable.includes('color') ? { color: START.color } : { background: START.background } }])}>{t('Add a rule')}</Button>
    </div>
  );
}

/** Rows of a table that look different. */
export function RowRulesEditor({ rules, theme, fields, disabled, onChange }: { rules: RowRule[] | undefined; theme?: Theme; fields: FieldInfo[]; disabled?: boolean; onChange: (rules: RowRule[] | undefined) => void }) {
  const list = rules ?? [], commit = (next: RowRule[]) => onChange(next.length ? next : undefined);
  const update = (i: number, p: Partial<RowRule>) => commit(list.map((r, k) => (k === i ? { ...r, ...p } : r)));
  return (
    <div className="rules">
      {list.map((rule, i) => (
        <div className="rule" key={i}>
          <div className="rule-head"><b>{t('Rows in which')}</b><span className="spacer" /><IconButton icon="trash" size={14} label={t('Delete this rule')} disabled={disabled} onClick={() => commit(list.filter((_, k) => k !== i))} /></div>
          <ConditionInput value={rule.when || undefined} fields={fields} disabled={disabled} onChange={(when) => update(i, { when: when ?? '' })} />
          <Field label={t('Row color')}><ColorField value={rule.fill} theme={theme} none={t('As usual')} disabled={disabled} onChange={(v) => update(i, { fill: v })} /></Field>
          <Field label={t('Text color')}><ColorField value={rule.color} theme={theme} text none={t('As usual')} disabled={disabled} onChange={(v) => update(i, { color: v })} /></Field>
          <Switch checked={!!rule.bold} disabled={disabled} label={t('Bold')} onChange={(v) => update(i, { bold: v || undefined })} />
        </div>
      ))}
      <Button icon="plus" size="small" kind="quiet" disabled={disabled} onClick={() => commit([...list, { when: '', fill: '#fffbeb' }])}>{t('Highlight rows')}</Button>
    </div>
  );
}
