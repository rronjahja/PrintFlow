import type { Dispatch } from 'react';
import { useState } from 'react';
import type { EditorAction } from '../core/state';
import type { Layout, LayoutElement, LayoutWindow, Selection, TableColumn } from '../core/types';
import { SETTABLE_PROPS } from '../core/types';
import { InfoTip, Num, Row, Txt } from './PanelPrimitives';
import { CategorySelect, FormatDetailsForCategory, formatOptions } from './FormatControls';
import { RulesEditor } from './RulesEditor';

/* ── Table columns editor ───────────────────────────────────────────── */
export function ColumnsEditor({
    win,
    readOnly,
    dispatch
}: {
    win: LayoutWindow;
    readOnly: boolean;
    dispatch: Dispatch<EditorAction>;
}) {
    const cols = win.columns ?? [];
    const update = (i: number, patch: Partial<TableColumn>) =>
        dispatch({
            type: 'update-window',
            id: win.id,
            patch: { columns: cols.map((c, j) => (j === i ? { ...c, ...patch } : c)) }
        });
    const remove = (i: number) =>
        dispatch({ type: 'update-window', id: win.id, patch: { columns: cols.filter((_, j) => j !== i) } });
    const add = () =>
        dispatch({
            type: 'update-window',
            id: win.id,
            patch: { columns: [...cols, { label: `Column ${cols.length + 1}`, binding: `col${cols.length + 1}`, width: 80 }] }
        });

    const total = cols.reduce((s, c) => s + (c.width || 0), 0);

    return (
        <div className="cols-editor">
            <div className="cols-head">
                <span>Columns</span>
                <span className={`mono${total > win.width ? ' over' : ''}`}>{total}/{win.width}pt</span>
            </div>
            {cols.map((c, i) => (
                <div className={`col-row-wrap${c.subtable ? ' is-nested' : ''}`} key={i}>
                    <div className={`col-row${c.subtable ? ' nested' : ''}`}>
                        <Txt value={c.label} disabled={readOnly} onChange={(v) => update(i, { label: v ?? '' })} placeholder="Label" />
                        <Txt
                            value={c.binding}
                            disabled={readOnly}
                            mono
                            onChange={(v) => dispatch({ type: 'rename-column-binding', windowId: win.id, index: i, binding: v ?? '' })}
                            placeholder={c.subtable ? 'array field' : 'binding'}
                        />
                        <Num value={c.width} disabled={readOnly} min={10} onChange={(v) => update(i, { width: v ?? 10 })} />
                        {c.subtable ? (
                            <span className="col-nested-tag">nested</span>
                        ) : (
                            <>
                                <CategorySelect f={c} kind="value" readOnly={readOnly} patch={(p) => update(i, p)} />
                                <select value={c.align ?? 'left'} disabled={readOnly} onChange={(e) => update(i, { align: e.target.value === 'left' ? undefined : (e.target.value as TableColumn['align']) })} title="Alignment">
                                    <option value="left">←</option>
                                    <option value="center">↔</option>
                                    <option value="right">→</option>
                                </select>
                            </>
                        )}
                        <button
                            className={`nest-toggle${c.subtable ? ' on' : ''}`}
                            disabled={readOnly}
                            title={c.subtable ? 'Convert back to a normal column' : 'Turn this column into a nested table'}
                            onClick={() => update(i, {
                                subtable: c.subtable ? undefined : {
                                    repeatHeader: true, rowHeight: 14,
                                    columns: [
                                        { label: 'Sub 1', binding: 'field1', width: Math.round(c.width / 2) },
                                        { label: 'Sub 2', binding: 'field2', width: Math.round(c.width / 2) }
                                    ]
                                }
                            })}
                        >{c.subtable ? '⊟' : '⊞'}</button>
                        <button className="icon danger" disabled={readOnly} onClick={() => remove(i)} title="Remove column">×</button>
                    </div>
                    {!c.subtable && (
                        <div className="col-numfmt">
                            <FormatDetailsForCategory f={c} readOnly={readOnly} patch={(p) => update(i, p)} />
                        </div>
                    )}
                    {c.subtable && (
                        <SubColumnsEditor
                            col={c}
                            readOnly={readOnly}
                            onChange={(subtable) => update(i, { subtable })}
                        />
                    )}
                </div>
            ))}
            <div className="col-add-row">
                <button disabled={readOnly} onClick={add}>+ Add column</button>
                <button
                    disabled={readOnly}
                    className="add-nested"
                    title="Add a column that contains a nested table (binds to an array field on each row)"
                    onClick={() => {
                        const w = 200;
                        dispatch({
                            type: 'update-window',
                            id: win.id,
                            patch: {
                                columns: [...cols, {
                                    label: 'Nested', binding: 'items', width: w,
                                    subtable: {
                                        repeatHeader: true, rowHeight: 14,
                                        columns: [
                                            { label: 'Sub 1', binding: 'field1', width: 100 },
                                            { label: 'Sub 2', binding: 'field2', width: 100 }
                                        ]
                                    }
                                }]
                            }
                        });
                    }}
                >⊞ Add nested table column</button>
            </div>
        </div>
    );
}

/** Compact editor for a nested sub-table's columns (one level deep). Collapsible. */
function SubColumnsEditor({ col, readOnly, onChange }: {
    col: TableColumn;
    readOnly: boolean;
    onChange: (subtable: NonNullable<TableColumn['subtable']>) => void;
}) {
    const [open, setOpen] = useState(true);
    const sub = col.subtable!;
    const subCols = sub.columns ?? [];
    const setCols = (columns: TableColumn[]) => onChange({ ...sub, columns });
    const update = (i: number, patch: Partial<TableColumn>) => setCols(subCols.map((c, j) => (j === i ? { ...c, ...patch } : c)));
    const total = subCols.reduce((s, c) => s + (c.width || 0), 0);
    return (
        <div className={`subcols-editor${open ? '' : ' collapsed'}`}>
            <div className="cols-head subcols-head">
                <button type="button" className="subcols-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
                    <span className="twist">{open ? '▾' : '▸'}</span>
                    <span className="muted">Sub-columns of <span className="mono">{col.binding}[]</span></span>
                    <span className="muted subcols-count">({subCols.length})</span>
                </button>
                <InfoTip tip={`The column binding "${col.binding || 'items'}" must point to an array on each row. Each sub-column binding is a field name inside one array item (e.g. "description", not "${col.binding || 'items'}.description").`} />
                <span className={`mono${total > col.width ? ' over' : ''}`}>{total}/{col.width}pt</span>
            </div>
            {open && (
                <>
                    {subCols.map((c, i) => (
                        <div className="col-row" key={i}>
                            <Txt value={c.label} disabled={readOnly} onChange={(v) => update(i, { label: v ?? '' })} placeholder="Header" />
                            <Txt value={c.binding} disabled={readOnly} mono onChange={(v) => update(i, { binding: v ?? '' })} placeholder="field name" />
                            <Num value={c.width} disabled={readOnly} min={10} onChange={(v) => update(i, { width: v ?? 10 })} />
                            <CategorySelect f={c} kind="value" readOnly={readOnly} patch={(p) => update(i, p)} />
                            <select value={c.align ?? 'left'} disabled={readOnly} onChange={(e) => update(i, { align: e.target.value === 'left' ? undefined : (e.target.value as TableColumn['align']) })} title="Alignment">
                                <option value="left">←</option><option value="center">↔</option><option value="right">→</option>
                            </select>
                            <button className="icon danger" disabled={readOnly} onClick={() => setCols(subCols.filter((_, j) => j !== i))} title="Remove sub-column">×</button>
                        </div>
                    )).flatMap((rowNode, i) => {
                        const c = subCols[i];
                        return [rowNode, <div className="col-numfmt" key={`nf${i}`}><FormatDetailsForCategory f={c} readOnly={readOnly} patch={(p) => update(i, p)} /></div>];
                    })}
                    <div className="prow2">
                        <button disabled={readOnly} onClick={() => setCols([...subCols, { label: `Field ${subCols.length + 1}`, binding: `field${subCols.length + 1}`, width: 60 }])}>+ Add sub-column</button>
                        <Row label="Row height pt"><Num value={sub.rowHeight ?? 14} disabled={readOnly} min={5} max={500} step={1} onChange={(v) => onChange({ ...sub, rowHeight: v ?? 14 })} /></Row>
                    </div>
                </>
            )}
        </div>
    );
}

/* ── Subform template editor (repeating child block) ────────────────── */
const SUBFORM_CHILD_TYPES = ['TEXT', 'IMAGE', 'LINE', 'RECTANGLE', 'CURRENT_DATE'] as const;

export function SubformTemplateEditor({ win, readOnly, dispatch, onSelect, layout }: {
    win: LayoutWindow;
    readOnly: boolean;
    dispatch: Dispatch<EditorAction>;
    onSelect: (s: Selection) => void;
    layout: Layout;
}) {
    const tmpl = win.template ?? [];
    const commit = (next: LayoutElement[]) => dispatch({ type: 'update-window', id: win.id, patch: { template: next } });
    const update = (i: number, patch: Partial<LayoutElement>) => commit(tmpl.map((e, j) => (j === i ? { ...e, ...patch } : e)));
    const remove = (i: number) => commit(tmpl.filter((_, j) => j !== i));
    const add = (type: (typeof SUBFORM_CHILD_TYPES)[number]) => {
        const used = new Set(tmpl.map((e) => e.id));
        let base = type.toLowerCase(); let id = base; let n = 2;
        while (used.has(id)) id = `${base}${n++}`;
        const el: LayoutElement = {
            id, type, x: 0, y: 0,
            ...(type === 'TEXT' ? { binding: 'field', fontSize: 11 } : {}),
            ...(type === 'IMAGE' ? { binding: 'image', width: 40, height: 40 } : {}),
            ...(type === 'LINE' ? { width: win.width, height: 1 } : {}),
            ...(type === 'RECTANGLE' ? { width: 60, height: 20 } : {})
        };
        commit([...tmpl, el]);
        onSelect({ kind: 'window', windowId: win.id });
    };

    return (
        <div className="cols-editor subform-template">
            <div className="cols-head"><span>Item template ({tmpl.length})</span><span className="mono">{win.itemHeight ?? 'auto'}pt tall</span></div>
            {tmpl.map((el, i) => (
                <div className="subform-child" key={i}>
                    <div className="subform-child-row">
                        <span className="mono subform-child-type">{el.type}</span>
                        <button className="icon danger" disabled={readOnly} onClick={() => remove(i)} title="Remove child">×</button>
                    </div>
                    {el.type !== 'LINE' && el.type !== 'RECTANGLE' && (
                        <Row label="Binding"><Txt value={el.binding} disabled={readOnly} mono placeholder="material (relative to item)" onChange={(v) => update(i, { binding: v })} /></Row>
                    )}
                    <div className="prow2">
                        <Row label="X-axis"><Num value={el.x} disabled={readOnly} onChange={(v) => update(i, { x: v ?? 0 })} /></Row>
                        <Row label="Y-axis"><Num value={el.y} disabled={readOnly} onChange={(v) => update(i, { y: v ?? 0 })} /></Row>
                    </div>
                    <div className="prow2">
                        <Row label="W"><Num value={el.width} disabled={readOnly} onChange={(v) => update(i, { width: v })} /></Row>
                        {el.type === 'TEXT' || el.type === 'CURRENT_DATE'
                            ? <Row label="Font pt"><Num value={el.fontSize ?? 10} disabled={readOnly} min={5} max={200} step={1} onChange={(v) => update(i, { fontSize: v ?? 10 })} /></Row>
                            : <Row label="H"><Num value={el.height} disabled={readOnly} onChange={(v) => update(i, { height: v })} /></Row>}
                    </div>
                    {(el.type === 'TEXT' || el.type === 'CURRENT_DATE') && (
                        <Row label="Format">
                            <select value={el.format ?? 'text'} disabled={readOnly} onChange={(e) => update(i, { format: e.target.value === 'text' ? undefined : e.target.value })}>
                                <option value="text">Plain text</option>
                                {formatOptions(el.type === 'CURRENT_DATE' ? 'date' : 'value')}
                            </select>
                        </Row>
                    )}
                    <RulesEditor
                        rules={el.rules}
                        settable={[...SETTABLE_PROPS]}
                        theme={layout.theme}
                        readOnly={readOnly}
                        onChange={(rules) => update(i, { rules })}
                    />
                </div>
            ))}
            {!readOnly && (
                <div className="el-add">
                    {SUBFORM_CHILD_TYPES.map((t) => (
                        <button key={t} onClick={() => add(t)}>+ {t.toLowerCase()}</button>
                    ))}
                </div>
            )}
        </div>
    );
}
