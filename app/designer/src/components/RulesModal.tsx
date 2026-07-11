/** RulesModal — edit business rules for one template, inside the layout editor.
 *  Rules are shared: editing one propagates to every template that applies it.
 *  You can also apply an existing rule from the library (created in another template). */
import { useEffect, useState } from 'react';
import type { Notify } from '../App';

interface Rule {
    ID?: string;
    name: string;
    ownerTemplateId?: string | null;
    priority: number;
    condition: string;
    actionType: 'use-template' | 'set-variable' | 'set-asset';
    configJson?: string | null;
    active: boolean;
    stopProcessing: boolean;
    appliedEnabled?: boolean;
}

const ACTION_LABELS: Record<Rule['actionType'], string> = {
    'use-template': 'Use a different template',
    'set-variable': 'Set a data field (e.g. footer text)',
    'set-asset': 'Swap an image (e.g. logo)'
};

async function api(method: string, path: string, body?: unknown) {
    const res = await fetch(path, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error?.message ?? `HTTP ${res.status}`);
    return j;
}

const EMPTY: Rule = { name: '', priority: 100, condition: '', actionType: 'use-template', active: true, stopProcessing: false };

export function RulesModal({ templateId, templateName, onClose, notify }: {
    templateId: string;
    templateName: string;
    onClose: () => void;
    notify: Notify;
}) {
    const [applied, setApplied] = useState<Rule[] | null>(null);
    const [library, setLibrary] = useState<Rule[]>([]);
    const [edit, setEdit] = useState<Rule | null>(null);
    const [config, setConfig] = useState('');
    const [busy, setBusy] = useState(false);
    const [showLibrary, setShowLibrary] = useState(false);

    const load = () =>
        api('GET', `/api/v1/templates/${templateId}/rules`)
            .then((j) => setApplied(j.rules))
            .catch((e) => { notify('error', 'Could not load rules', (e as Error).message); setApplied([]); });
    const loadLibrary = () => api('GET', '/api/v1/rules').then((j) => setLibrary(j.rules)).catch(() => setLibrary([]));

    useEffect(() => { load(); loadLibrary(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const startEdit = (r: Rule) => { setEdit({ ...r }); setConfig(r.configJson ?? ''); };

    const save = async () => {
        if (!edit) return;
        let cfg: unknown;
        if (config.trim()) {
            try { cfg = JSON.parse(config); } catch { return notify('error', 'Action config is not valid JSON'); }
        }
        setBusy(true);
        try {
            await api('POST', `/api/v1/templates/${templateId}/rules`, { ...edit, config: cfg });
            notify('success', `Rule "${edit.name}" saved`);
            setEdit(null); load(); loadLibrary();
        } catch (e) { notify('error', 'Save failed', (e as Error).message); } finally { setBusy(false); }
    };

    const unlink = async (r: Rule) => {
        if (!r.ID) return;
        try { await api('DELETE', `/api/v1/templates/${templateId}/rules/${r.ID}`); notify('success', `"${r.name}" removed from this template`); load(); }
        catch (e) { notify('error', 'Remove failed', (e as Error).message); }
    };
    const deleteEverywhere = async (r: Rule) => {
        if (!r.ID) return;
        if (!confirm(`Delete rule "${r.name}" from ALL templates? This cannot be undone.`)) return;
        try { await api('DELETE', `/api/v1/rules/${r.ID}`); notify('success', `Rule "${r.name}" deleted`); load(); loadLibrary(); }
        catch (e) { notify('error', 'Delete failed', (e as Error).message); }
    };
    const applyExisting = async (r: Rule) => {
        if (!r.ID) return;
        try { await api('PUT', `/api/v1/templates/${templateId}/rules/${r.ID}`); notify('success', `Applied "${r.name}"`); setShowLibrary(false); load(); }
        catch (e) { notify('error', 'Apply failed', (e as Error).message); }
    };

    const appliedIds = new Set((applied ?? []).map((r) => r.ID));
    const libraryUnapplied = library.filter((r) => !appliedIds.has(r.ID));

    return (
        <div className="modal-backdrop" onClick={onClose}>
            <div className="modal rules-modal" onClick={(e) => e.stopPropagation()}>
                <div className="tp-head">
                    <strong>Rules · {templateName}</strong>
                    <span className="spacer" />
                    <button className="linkish" onClick={() => setShowLibrary((s) => !s)}>{showLibrary ? 'Hide library' : `Apply existing (${libraryUnapplied.length})`}</button>
                    <button className="primary" onClick={() => startEdit(EMPTY)}>+ New rule</button>
                    <button onClick={onClose} title="Close">×</button>
                </div>

                <p className="palette-hint">
                    Rules run before rendering, in priority order, for <strong>this template</strong>. Conditions use the same
                    expression language as element visibility (<span className="mono">totals.gross &gt; 10000</span>) plus{' '}
                    <span className="mono">_meta.documentType</span>, <span className="mono">_meta.language</span>. A rule is shared —
                    editing it here updates every template that applies it.
                </p>

                {applied === null ? <p className="muted">Loading…</p> : (
                    <table className="rules-table">
                        <thead><tr><th>Prio</th><th>Rule</th><th>If</th><th>Then</th><th>Active</th><th /></tr></thead>
                        <tbody>
                            {applied.map((r) => (
                                <tr key={r.ID} className={r.active ? '' : 'inactive'}>
                                    <td>{r.priority}</td>
                                    <td>{r.name}{r.ownerTemplateId && r.ownerTemplateId !== templateId ? <span className="chip shared" title="Shared from another template">shared</span> : null}</td>
                                    <td className="mono">{r.condition}</td>
                                    <td>{ACTION_LABELS[r.actionType]}{r.configJson ? <div className="mono cfg">{r.configJson}</div> : null}</td>
                                    <td>{r.active ? '✓' : '—'}</td>
                                    <td className="rule-actions">
                                        <button className="linkish" onClick={() => startEdit(r)}>edit</button>
                                        <button className="linkish" onClick={() => unlink(r)} title="Remove from this template (keeps it for others)">remove</button>
                                        <button className="linkish danger" onClick={() => deleteEverywhere(r)} title="Delete from all templates">delete</button>
                                    </td>
                                </tr>
                            ))}
                            {applied.length === 0 && <tr><td colSpan={6} className="muted">No rules applied to this template yet — create one, or apply an existing rule.</td></tr>}
                        </tbody>
                    </table>
                )}

                {showLibrary && (
                    <div className="rules-library">
                        <h4>Apply an existing rule</h4>
                        {libraryUnapplied.length === 0 ? <p className="muted">No other rules to apply.</p> : (
                            <table className="rules-table">
                                <tbody>
                                    {libraryUnapplied.map((r) => (
                                        <tr key={r.ID}>
                                            <td>{r.name}</td>
                                            <td className="mono">{r.condition}</td>
                                            <td>{ACTION_LABELS[r.actionType]}</td>
                                            <td><button className="linkish" onClick={() => applyExisting(r)}>apply</button></td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        )}
                    </div>
                )}

                {edit && (
                    <div className="modal-backdrop nested" onClick={() => setEdit(null)}>
                        <div className="modal dsw" onClick={(e) => e.stopPropagation()}>
                            <div className="tp-head"><strong>{edit.ID ? 'Edit rule (shared)' : 'New rule'}</strong><span className="spacer" /><button onClick={() => setEdit(null)}>×</button></div>
                            <div className="tp-row"><span className="tp-name">Name</span><input style={{ flex: 1 }} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="German invoices use DE template" /></div>
                            <div className="tp-row"><span className="tp-name">Priority</span><input type="number" value={edit.priority} onChange={(e) => setEdit({ ...edit, priority: Number(e.target.value) })} style={{ width: 80 }} /><span className="muted" style={{ fontSize: 10 }}>lower runs first</span></div>
                            <div className="tp-row"><span className="tp-name">If</span><input className="mono" style={{ flex: 1 }} value={edit.condition} onChange={(e) => setEdit({ ...edit, condition: e.target.value })} placeholder="_meta.language == 'de'" /></div>
                            <div className="tp-row"><span className="tp-name">Then</span>
                                <select value={edit.actionType} onChange={(e) => setEdit({ ...edit, actionType: e.target.value as Rule['actionType'] })}>
                                    {Object.entries(ACTION_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                                </select>
                            </div>
                            <div className="tp-row"><span className="tp-name">Config</span>
                                <textarea className="mono" style={{ flex: 1, minHeight: 60 }} value={config} onChange={(e) => setConfig(e.target.value)}
                                    placeholder={edit.actionType === 'use-template' ? '{ "template": "invoice-de" }'
                                        : edit.actionType === 'set-asset' ? '{ "elementId": "logo", "assetId": "…" }'
                                            : '{ "path": "company.footerText", "value": "Footer B" }'} />
                            </div>
                            <div className="tp-row">
                                <label><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> active</label>
                                <label><input type="checkbox" checked={edit.stopProcessing} onChange={(e) => setEdit({ ...edit, stopProcessing: e.target.checked })} /> stop after this rule</label>
                                <span className="spacer" />
                                {edit.ID && <span className="muted" style={{ fontSize: 10 }}>edits apply to every template using this rule</span>}
                                <button className="primary" disabled={busy || !edit.name.trim() || !edit.condition.trim()} onClick={save}>{busy ? 'Saving…' : 'Save rule'}</button>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}