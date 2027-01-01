import type { Dispatch } from 'react';
import { useState } from 'react';
import type { EditorAction } from '../core/state';
import type { LayoutWindow, TableColumn } from '../core/types';
import { bindablePaths } from '../utils/fields';
import { BindingInput, InfoTip, Num, Row, Txt } from './PanelPrimitives';
import { CategorySelect, FormatDetailsForCategory } from './FormatControls';

/* ── Table columns editor ───────────────────────────────────────────── */
export function ColumnsEditor({
    win,
    sampleData,
    readOnly,
    dispatch
}: {
    win: LayoutWindow;
    sampleData: string;
    readOnly: boolean;
    dispatch: Dispatch<EditorAction>;
}) {
    const cols = win.columns ?? [];
    const fields = bindablePaths(sampleData, { ...win, type: 'SUBFORM' }); // the fields of one row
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
                        <span className="c-label"><Txt value={c.label} disabled={readOnly} onChange={(v) => update(i, { label: v ?? '' })} placeholder="Title" /></span>
                        <span className="c-field">
                            <BindingInput
                                value={c.binding}
                                disabled={readOnly}
                                paths={fields}
                                onChange={(v) => dispatch({ type: 'rename-column-binding', windowId: win.id, index: i, binding: v ?? '' })}
                                placeholder={c.subtable ? 'array field' : 'field'}
                            />
                        </span>
                        <span className="c-width" title="Width in pt"><Num value={c.width} disabled={readOnly} min={10} onChange={(v) => v !== undefined && update(i, { width: v })} /></span>
                        {c.subtable ? (
                            <span className="col-nested-tag">nested</span>
                        ) : (
                            <>
                                <span className="c-type"><CategorySelect f={c} kind="value" readOnly={readOnly} patch={(p) => update(i, p)} /></span>
                                <select className="c-align" value={c.align ?? 'left'} disabled={readOnly} onChange={(e) => update(i, { align: e.target.value === 'left' ? undefined : (e.target.value as TableColumn['align']) })} title="Alignment">
                                    <option value="left">Left</option>
                                    <option value="center">Center</option>
                                    <option value="right">Right</option>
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
                        <button className="icon danger c-remove" disabled={readOnly} onClick={() => remove(i)} title="Remove column">×</button>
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
                            <span className="c-label"><Txt value={c.label} disabled={readOnly} onChange={(v) => update(i, { label: v ?? '' })} placeholder="Title" /></span>
                            <span className="c-field"><Txt value={c.binding} disabled={readOnly} mono onChange={(v) => update(i, { binding: v ?? '' })} placeholder="field name" /></span>
                            <span className="c-width" title="Width in pt"><Num value={c.width} disabled={readOnly} min={10} onChange={(v) => v !== undefined && update(i, { width: v })} /></span>
                            <span className="c-type"><CategorySelect f={c} kind="value" readOnly={readOnly} patch={(p) => update(i, p)} /></span>
                            <select className="c-align" value={c.align ?? 'left'} disabled={readOnly} onChange={(e) => update(i, { align: e.target.value === 'left' ? undefined : (e.target.value as TableColumn['align']) })} title="Alignment">
                                <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
                            </select>
                            <button className="icon danger c-remove" disabled={readOnly} onClick={() => setCols(subCols.filter((_, j) => j !== i))} title="Remove sub-column">×</button>
                        </div>
                    )).flatMap((rowNode, i) => {
                        const c = subCols[i];
                        return [rowNode, <div className="col-numfmt" key={`nf${i}`}><FormatDetailsForCategory f={c} readOnly={readOnly} patch={(p) => update(i, p)} /></div>];
                    })}
                    <div className="prow2">
                        <button disabled={readOnly} onClick={() => setCols([...subCols, { label: `Field ${subCols.length + 1}`, binding: `field${subCols.length + 1}`, width: 60 }])}>+ Add sub-column</button>
                        <Row label="Row height pt"><Num value={sub.rowHeight ?? 14} disabled={readOnly} min={5} max={500} onChange={(v) => onChange({ ...sub, rowHeight: v })} /></Row>
                    </div>
                </>
            )}
        </div>
    );
}
