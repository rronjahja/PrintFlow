import { useState } from 'react';
import type { RenderRule } from '../core/types';
import type { GradientFill } from '../core/types';
import type { Theme } from '../core/theme';
import { ColorPicker } from './ColorPicker';
import { InfoTip, Num, Row } from './PanelPrimitives';

/* ── Fill (solid / gradient) editor ─────────────────────────────────── */
export function FillEditor({ value, theme, readOnly, onChange }: {
    value?: string | GradientFill;
    theme?: Theme;
    readOnly: boolean;
    onChange: (v: string | GradientFill | undefined) => void;
}) {
    const kind = value === undefined ? 'none' : typeof value === 'string' ? 'solid' : 'gradient';
    const grad = kind === 'gradient' ? (value as GradientFill) : undefined;
    return (
        <>
            <Row label="Fill">
                <select
                    value={kind}
                    disabled={readOnly}
                    onChange={(e) => {
                        const k = e.target.value;
                        if (k === 'none') onChange(undefined);
                        else if (k === 'solid') onChange(typeof value === 'string' ? value : '#eef3fa');
                        else onChange({ type: 'linear', angle: 90, stops: [{ at: 0, color: typeof value === 'string' ? value : '#0a6ed1' }, { at: 1, color: '#ffffff' }] });
                    }}
                >
                    <option value="none">none</option>
                    <option value="solid">solid</option>
                    <option value="gradient">gradient</option>
                </select>
                {kind === 'solid' && (
                    <ColorPicker value={value as string} theme={theme} disabled={readOnly} allowClear={false} onChange={(v) => onChange(v ?? undefined)} />
                )}
            </Row>
            {grad && (
                <>
                    <div className="prow2">
                        <Row label="From">
                            <ColorPicker value={grad.stops[0]?.color} theme={theme} disabled={readOnly} allowClear={false}
                                onChange={(v) => v && onChange({ ...grad, stops: [{ at: 0, color: v }, grad.stops[1] ?? { at: 1, color: '#ffffff' }] })} />
                        </Row>
                        <Row label="To">
                            <ColorPicker value={grad.stops[grad.stops.length - 1]?.color} theme={theme} disabled={readOnly} allowClear={false}
                                onChange={(v) => v && onChange({ ...grad, stops: [grad.stops[0] ?? { at: 0, color: '#0a6ed1' }, { at: 1, color: v }] })} />
                        </Row>
                    </div>
                    <Row label="Angle°">
                        <Num value={grad.angle ?? 0} disabled={readOnly} onChange={(v) => onChange({ ...grad, angle: v ?? 0 })} />
                    </Row>
                </>
            )}
        </>
    );
}

/** Tiny helper that composes a valid expr.js condition (path op value). */
export function ConditionBuilder({ onApply }: { onApply: (expr: string) => void }) {
    const [p, setP] = useState('');
    const [op, setOp] = useState('==');
    const [v, setV] = useState('');
    const compose = () => {
        if (!p.trim()) return;
        if (op === 'truthy') return onApply(p.trim());
        const raw = v.trim();
        const lit = raw === '' ? "''" : /^(true|false|\d+(\.\d+)?)$/.test(raw) ? raw : `'${raw.replace(/'/g, "\\'")}'`;
        onApply(`${p.trim()} ${op} ${lit}`);
    };
    return (
        <div className="cond-builder">
            <input className="mono" placeholder="field e.g. invoice.status" value={p} onChange={(e) => setP(e.target.value)} />
            <select value={op} onChange={(e) => setOp(e.target.value)}>
                <option>==</option><option>!=</option><option>&gt;</option><option>&lt;</option><option>&gt;=</option><option>&lt;=</option>
                <option value="truthy">is set</option>
            </select>
            <input className="mono" placeholder="value" value={v} disabled={op === 'truthy'} onChange={(e) => setV(e.target.value)} />
            <button className="linkish" onClick={compose}>Set</button>
        </div>
    );
}

/* ── Render rules (conditional placement / styling / presence) ── */

/** Property groups shown in the "set" picker, in a sensible order. */
const RULE_PROP_GROUPS: { group: string; props: string[] }[] = [
    { group: 'Presence', props: ['visible'] },
    { group: 'Placement', props: ['x', 'y', 'width', 'height', 'alignment', 'rotation'] },
    { group: 'Text', props: ['text', 'label', 'fontSize', 'bold', 'italic', 'color', 'fontFamily', 'format'] },
    { group: 'Box / shape', props: ['fill', 'background', 'opacity', 'borderColor', 'borderWidth', 'cornerRadius'] },
    { group: 'Data', props: ['binding'] },
    { group: 'Image', props: ['assetId', 'url', 'fit'] },
    { group: 'Line', props: ['lineStyle', 'thickness'] }
];

const NUMERIC_SET = new Set(['x', 'y', 'width', 'height', 'rotation', 'fontSize', 'opacity', 'borderWidth', 'cornerRadius', 'thickness']);
const BOOL_SET = new Set(['visible', 'bold', 'italic']);
const COLOR_SET = new Set(['color', 'fill', 'background', 'borderColor']);
const SELECT_SET: Record<string, string[]> = {
    alignment: ['left', 'center', 'right'],
    fit: ['contain', 'cover'],
    lineStyle: ['solid', 'dashed', 'dotted', 'double'],
    format: ['text', 'date', 'currency', 'number', 'percentage']
};

/** One editable value input for a set property, type-aware. */
function RuleValue({ prop, value, theme, readOnly, onChange }: {
    prop: string;
    value: string | number | boolean;
    theme?: Theme;
    readOnly: boolean;
    onChange: (v: string | number | boolean) => void;
}) {
    const isExpr = typeof value === 'string' && value.startsWith('=');
    if (!isExpr && BOOL_SET.has(prop)) {
        return <input type="checkbox" checked={value === true} disabled={readOnly} onChange={(e) => onChange(e.target.checked)} />;
    }
    if (!isExpr && SELECT_SET[prop]) {
        return (
            <select value={String(value)} disabled={readOnly} onChange={(e) => onChange(e.target.value)}>
                {SELECT_SET[prop].map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
        );
    }
    if (!isExpr && COLOR_SET.has(prop)) {
        return <ColorPicker value={typeof value === 'string' ? value : ''} theme={theme} disabled={readOnly} onChange={(v) => onChange(v ?? '')} />;
    }
    if (!isExpr && NUMERIC_SET.has(prop)) {
        return (
            <input type="number" value={value === '' ? '' : Number(value)} disabled={readOnly}
                onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} />
        );
    }
    return (
        <input className="mono" value={String(value ?? '')} disabled={readOnly}
            placeholder={prop === 'text' ? 'literal or =upper(x)' : ''}
            onChange={(e) => onChange(e.target.value)} />
    );
}

/**
 * Rich editor for an element's/window's render rules. Each rule = a condition
 * plus a set of property overrides. Rules cascade in order (drag-free up/down).
 */
export function RulesEditor({ rules, settable, theme, readOnly, onChange }: {
    rules: RenderRule[] | undefined;
    settable: string[];
    theme?: Theme;
    readOnly: boolean;
    onChange: (rules: RenderRule[] | undefined) => void;
}) {
    const list = rules ?? [];
    const commit = (next: RenderRule[]) => onChange(next.length ? next : undefined);
    const updateRule = (i: number, patch: Partial<RenderRule>) =>
        commit(list.map((r, k) => (k === i ? { ...r, ...patch } : r)));
    const move = (i: number, dir: -1 | 1) => {
        const j = i + dir;
        if (j < 0 || j >= list.length) return;
        const next = list.slice();
        [next[i], next[j]] = [next[j], next[i]];
        commit(next);
    };

    const groups = RULE_PROP_GROUPS
        .map((g) => ({ ...g, props: g.props.filter((p) => settable.includes(p)) }))
        .filter((g) => g.props.length);

    return (
        <div className="rules-editor">
            <div className="rules-head">
                <span>Rules <span className="muted">({list.length})</span>
                    <InfoTip tip="Show, hide, move, or restyle this when the data meets a condition — e.g. hide when total == 0, or turn red when status == 'overdue'. Rules run top to bottom; a later rule overrides an earlier one. Functions: round, upper, lower, contains, coalesce, if … · paths · + − * / · == != > < · && || !" />
                </span>
                {!readOnly && (
                    <button className="linkish" onClick={() => commit([...list, { when: '', set: {} }])}>+ rule</button>
                )}
            </div>
            {list.map((rule, i) => {
                const setEntries = Object.entries(rule.set || {});
                const unusedProps = groups
                    .map((g) => ({ ...g, props: g.props.filter((p) => !(p in (rule.set || {}))) }))
                    .filter((g) => g.props.length);
                return (
                    <div className="rule-card" key={i}>
                        <div className="rule-card-head">
                            <span className="rule-idx">#{i + 1}</span>
                            {!readOnly && (
                                <span className="rule-actions">
                                    <button className="linkish" title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>▲</button>
                                    <button className="linkish" title="Move down" disabled={i === list.length - 1} onClick={() => move(i, 1)}>▼</button>
                                    <button className="linkish danger" title="Delete rule" onClick={() => commit(list.filter((_, k) => k !== i))}>✕</button>
                                </span>
                            )}
                        </div>
                        <Row label="When">
                            <input className="mono" value={rule.when ?? ''} disabled={readOnly}
                                placeholder="always (empty) · e.g. total > 10000"
                                onChange={(e) => updateRule(i, { when: e.target.value })} />
                        </Row>
                        {!readOnly && <ConditionBuilder onApply={(expr) => updateRule(i, { when: expr })} />}
                        <div className="rule-sets">
                            {setEntries.length === 0 && <span className="muted" style={{ fontSize: 11 }}>no changes yet — add one →</span>}
                            {setEntries.map(([prop, val]) => (
                                <div className="rule-set-row" key={prop}>
                                    <span className="rule-set-prop">{prop}</span>
                                    <RuleValue prop={prop} value={val} theme={theme} readOnly={readOnly}
                                        onChange={(v) => updateRule(i, { set: { ...rule.set, [prop]: v } })} />
                                    {!readOnly && (
                                        <>
                                            <button className="linkish" title="Toggle expression (=…)"
                                                onClick={() => {
                                                    const cur = rule.set[prop];
                                                    const asExpr = typeof cur === 'string' && cur.startsWith('=');
                                                    updateRule(i, { set: { ...rule.set, [prop]: asExpr ? '' : `=${typeof cur === 'string' ? cur : ''}` } });
                                                }}>ƒx</button>
                                            <button className="linkish danger" title="Remove"
                                                onClick={() => { const s = { ...rule.set }; delete s[prop]; updateRule(i, { set: s }); }}>✕</button>
                                        </>
                                    )}
                                </div>
                            ))}
                        </div>
                        {!readOnly && unusedProps.length > 0 && (
                            <select className="rule-add-prop" value="" onChange={(e) => {
                                const p = e.target.value;
                                if (!p) return;
                                const def = BOOL_SET.has(p) ? true : NUMERIC_SET.has(p) ? 0 : SELECT_SET[p] ? SELECT_SET[p][0] : '';
                                updateRule(i, { set: { ...rule.set, [p]: def } });
                            }}>
                                <option value="">+ set property…</option>
                                {unusedProps.map((g) => (
                                    <optgroup key={g.group} label={g.group}>
                                        {g.props.map((p) => <option key={p} value={p}>{p}</option>)}
                                    </optgroup>
                                ))}
                            </select>
                        )}
                    </div>
                );
            })}
        </div>
    );
}