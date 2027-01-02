import { useEffect, useRef, useState } from 'react';
import type { Dispatch } from 'react';
import { t } from '../core/i18n';
import type { EditorAction } from '../core/state';
import type { Theme } from '../core/theme';
import { resolveColor } from '../core/theme';
import type { Layout, LayoutWindow, TableColumn, TableStyle } from '../core/types';
import { round2 } from '../core/units';
import { freeColumn, withColumn } from '../hooks/useDesignerDnd';
import { withoutDoc } from '../core/values';
import { columnsFor, formatFor, labelFor, listFields, rowFields, valueAt, valuesAt } from '../utils/fields';
import { TABLE_LOOKS } from '../utils/house';
import { ColorField } from './ColorPicker';
import { RowRulesEditor } from './Conditions';
import { FieldInput } from './FieldPicker';
import { FontSelect } from './FontSelect';
import { alignIcons, FormatControls } from './FormatControls';
import { Button, Dropdown, Field, Group, Icon, IconButton, NumberInput, Segmented, Switch, TextInput, Toggles } from './ui';

/** The settings of a table: rows, columns, look, totals. */

type Columns = NonNullable<LayoutWindow['columns']>;
const MM = 72 / 25.4;
const LOOK_KEYS: (keyof TableStyle)[] = ['headerFill', 'headerColor', 'headerBold', 'headerCase', 'headerHeight', 'headerLineWidth', 'headerLineColor', 'stripe', 'lines', 'lineColor', 'lineWidth', 'valign', 'padding'];

/** A small picture of the style. */
function StylePicture({ style, theme }: { style: TableStyle; theme?: Theme }) {
  const c = (v: string | undefined, d: string) => resolveColor(v, theme) ?? d, line = c(style.lineColor, '#ccc'), rows = [0, 1, 2];
  return (
    <svg viewBox="0 0 72 44" aria-hidden="true">
      <rect width="72" height="44" fill="#fff" />
      <rect x="4" y="4" width="64" height="9" fill={c(style.headerFill, 'none')} />
      {[9, 30, 52].map((x) => <rect key={x} x={x} y="7.5" width="11" height="2.4" rx="1" fill={c(style.headerColor, '#333')} />)}
      {rows.map((r) => <g key={r}>{r % 2 === 1 && style.stripe && <rect x="4" y={13 + r * 9} width="64" height="9" fill={c(style.stripe, 'none')} />}{[9, 30, 52].map((x) => <rect key={x} x={x} y={16.5 + r * 9} width={x === 9 ? 14 : 9} height="2" rx="1" fill="#9aa3b0" />)}{(style.lines ?? 'rows') !== 'none' && <path d={`M4 ${22 + r * 9}h64`} stroke={line} strokeWidth="0.7" />}</g>)}
      {(style.headerLineWidth ?? (style.headerFill ? 0 : 1)) > 0 && <path d="M4 13h64" stroke={c(style.headerLineColor, '#333')} strokeWidth="1" />}
      {style.lines === 'grid' && <path d="M4 4h64v36h-64ZM25.300 4v36M46.600 4v36" fill="none" stroke={line} strokeWidth="0.7" />}
    </svg>
  );
}

/** What happens when there are more rows than on the page of the designer. */
export function ManyRows({ win, disabled, patch }: { win: LayoutWindow; disabled: boolean; patch: (p: Partial<LayoutWindow>) => void }) {
  const list = win.type === 'SUBFORM', whole = !!win.flow || !!win.fillPage;
  return (
    <>
      <Switch checked={!!win.grow} disabled={disabled} label={t('Continue on the next page')} hint={list ? t('When there are more entries than fit, the PDF gets further pages.') : t('When there are more rows than fit, the PDF gets further pages. Without this, rows that do not fit are missing.')} onChange={(v) => patch({ grow: v || undefined, fillPage: (v && !win.flow) || undefined })} />
      <Field label={t('Sections below')} hint={t('Totals, notes or signatures below the table. If they follow the last row, the table is always as high as its rows, and they stand directly below it, also on the second or third page.')}>
        <select value={win.flow ? 'flow' : win.fillPage || !win.grow ? 'fill' : 'frame'} disabled={disabled} onChange={(e) => patch({ flow: e.target.value === 'flow' || undefined, fillPage: (e.target.value === 'fill' && !!win.grow) || undefined })}>
          <option value="flow">{list ? t('Follow the last entry') : t('Follow the last row')}</option>
          <option value="fill">{t('Keep their place')}</option>
          {win.grow && <option value="frame">{t('Keep their place, same frame on every page')}</option>}
        </select>
      </Field>
      {win.grow && <Field label={t('Starts at')} hint={whole ? t('Upper edge on the following pages. Empty: below everything that is repeated there.') : t('Upper edge on the following pages. Empty: the same height as on the first page.')}><NumberInput value={win.continueY} length min={0} clear disabled={disabled} placeholder={whole ? t('automatic') : t('as on page 1')} onChange={(v) => patch({ continueY: v })} /></Field>}
    </>
  );
}

export function TableSettings({ win, layout, sampleData, readOnly, dispatch, column, onColumn, onFonts }: {
  win: LayoutWindow; layout: Layout; sampleData: string; readOnly: boolean; dispatch: Dispatch<EditorAction>; /** the column that is open */ column: number | null; onColumn: (i: number | null) => void; onFonts: (f: NonNullable<Layout['fonts']>) => void;
}) {
  const cols = win.columns ?? [], style = win.tableStyle ?? {}, theme = layout.theme, off = readOnly;
  const patch = (p: Partial<LayoutWindow>) => dispatch({ type: 'update-window', id: win.id, patch: p });
  const setStyle = (p: Partial<TableStyle>) => { const next = { ...style, ...p }; for (const k of Object.keys(next) as (keyof TableStyle)[]) if (next[k] === undefined) delete next[k]; patch({ tableStyle: Object.keys(next).length ? next : undefined }); };
  const setCols = (columns: Columns) => patch({ columns });
  const own = listFields(sampleData, win), fields = rowFields(sampleData, win), lists = listFields(sampleData, undefined, 'list'), unused = own.filter((f) => !cols.some((c) => c.binding === f.path));
  const add = (path?: string) => {
    const { alignment, ...format } = path ? formatFor(path, ...valuesAt(sampleData, `${win.binding}[].${path}`)) : {};
    setCols(withColumn(cols, { label: path ? labelFor(path) : t('Column {n}', { n: cols.length + 1 }), binding: path ?? freeColumn(cols), width: 0, ...(path ? format : {}), ...(alignment ? { align: alignment } : {}) }));
    onColumn(cols.length);
  };
  const same = (p: TableStyle) => LOOK_KEYS.every((k) => (style[k] ?? undefined) === (p[k] ?? undefined));
  return (
    <>
      <Group id="table-rows" title={t('Rows')}>
        <Field label={t('Rows from')} hint={t('The list in your data. The table prints one row for every entry in it.')}>
          <FieldInput value={win.binding} fields={lists} disabled={off} placeholder={t('Choose a list')} onChange={(v) => v && patch({ binding: v, ...(cols.length && cols.every((c) => valueAt(sampleData, `${v}[].${c.binding}`) === undefined) && valueAt(sampleData, v) ? { columns: columnsFor(valueAt(sampleData, v), win.width) } : {}) })} />
        </Field>
        <Field label={t('Row height')}><NumberInput value={win.rowHeight ?? 16} length min={5} max={500} disabled={off} onChange={(v) => patch({ rowHeight: v })} /></Field>
        <ManyRows win={win} disabled={off} patch={patch} />
        <Switch checked={win.wrap !== false} disabled={off} label={t('Long texts in several lines')} hint={t('The row grows with its text. Switched off, long texts are cut with "…".')} onChange={(v) => patch({ wrap: v ? undefined : false })} />
      </Group>

      <Group id="table-columns" title={t('Columns')} count={cols.length}>
        <div className="columns">{cols.map((c, i) => <ColumnCard key={i} col={c} index={i} cols={cols} win={win} theme={theme} sampleData={sampleData} open={column === i} readOnly={off} onOpen={() => onColumn(column === i ? null : i)} onMoved={onColumn} setCols={setCols} onBinding={(b) => dispatch({ type: 'rename-column-binding', windowId: win.id, index: i, binding: b })} />)}</div>
        <Dropdown className="btn small" disabled={off} button={<><Icon name="plus" size={14} /><span>{t('Add a column')}</span></>} items={[
          ...(unused.length ? [{ title: t('Fields of this list') }, ...unused.slice(0, 14).map((f) => ({ label: f.path, hint: f.preview || undefined, icon: 'field' as const, run: () => add(f.path) })), 'line' as const] : []),
          { label: t('Empty column'), icon: 'columns' as const, run: () => add() },
          { label: t('Table inside the table'), hint: t('For a list within each entry, e.g. serial numbers'), icon: 'table' as const, run: () => {
            const inner = valueAt(sampleData, `${win.binding}[]`), key = inner && typeof inner === 'object' ? Object.entries(inner).find(([k, v]) => Array.isArray(v) && !cols.some((c) => c.binding === k))?.[0] : undefined, w = round2(win.width * 0.4);
            setCols(withColumn(cols, { label: key ? labelFor(key) : t('Details'), binding: key ?? 'details', width: w, subtable: { repeatHeader: true, rowHeight: 14, columns: key ? columnsFor((inner as Record<string, unknown>)[key], w, false) : [1, 2].map((n) => ({ label: t('Column {n}', { n }), binding: `field${n}`, width: w / 2 })) } }));
            onColumn(cols.length);
          } }
        ]} />
      </Group>

      <Group id="table-look" title={t('Look')}>
        <div className="style-presets">{TABLE_LOOKS.map((p) => <button key={p.name} type="button" disabled={off} className={same(p.style) ? 'on' : ''} onClick={() => patch({ tableStyle: { ...Object.fromEntries(Object.entries(style).filter(([k]) => !LOOK_KEYS.includes(k as keyof TableStyle))), ...p.style }, rowHeight: round2(p.row * MM) })}><StylePicture style={p.style} theme={theme} />{t(p.name)}</button>)}</div>
        <Field label={t('Font')}><FontSelect value={style.fontFamily} fonts={layout.fonts} disabled={off} onChange={(v) => setStyle({ fontFamily: v })} onFonts={onFonts} /></Field>
        <Field label={t('Text')}><NumberInput value={style.fontSize ?? 9} suffix="pt" min={4} max={40} step={0.5} disabled={off} label={t('Font size')} onChange={(v) => setStyle({ fontSize: v })} /><ColorField value={style.color} usual="#111111" theme={theme} text disabled={off} onChange={(v) => setStyle({ color: v })} /></Field>
        <Field label={t('Text position')} plain><Segmented disabled={off} value={style.valign ?? 'top'} onChange={(v) => setStyle({ valign: v })} options={[{ value: 'top', icon: 'v-top', tip: t('At the top of the row') }, { value: 'middle', icon: 'v-middle', tip: t('In the middle of the row') }]} /><NumberInput value={style.padding ?? 4} suffix="pt" min={0} max={40} disabled={off} label={t('Space left and right')} onChange={(v) => setStyle({ padding: v })} /></Field>
        <Field label={t('Stripes')} hint={t('Every second row gets this color.')}><ColorField value={style.stripe} theme={theme} none={t('None')} disabled={off} onChange={(v) => setStyle({ stripe: v })} /></Field>
        <Field label={t('Lines')}><select value={style.lines ?? 'rows'} disabled={off} onChange={(e) => setStyle({ lines: e.target.value as TableStyle['lines'] })}><option value="rows">{t('Below each row')}</option><option value="grid">{t('Everywhere')}</option><option value="outer">{t('Only around the table')}</option><option value="none">{t('None')}</option></select></Field>
        {style.lines !== 'none' && <Field label={t('Line')}><NumberInput value={style.lineWidth ?? 0.5} suffix="pt" min={0} max={10} step={0.25} disabled={off} label={t('Line width')} onChange={(v) => setStyle({ lineWidth: v })} /><ColorField value={style.lineColor} usual="#cccccc" theme={theme} disabled={off} onChange={(v) => setStyle({ lineColor: v })} /></Field>}
      </Group>

      <Group id="table-head" title={t('Title row')} closed>
        <Field label={t('Print it')}><select value={win.header ?? (win.repeatHeader === false ? 'none' : 'every')} disabled={off} onChange={(e) => patch({ header: e.target.value as LayoutWindow['header'], repeatHeader: undefined })}><option value="every">{t('On every page')}</option><option value="first">{t('On the first page')}</option><option value="none">{t('Never')}</option></select></Field>
        <Field label={t('Background')}><ColorField value={style.headerFill} theme={theme} none={t('None')} disabled={off} onChange={(v) => setStyle({ headerFill: v })} /></Field>
        <Field label={t('Text')}><NumberInput value={style.headerSize ?? style.fontSize ?? 9} suffix="pt" min={4} max={40} step={0.5} disabled={off} label={t('Font size')} onChange={(v) => setStyle({ headerSize: v })} /><ColorField value={style.headerColor} usual="#111111" theme={theme} disabled={off} onChange={(v) => setStyle({ headerColor: v })} /></Field>
        <Field label={t('Style')} plain><Toggles disabled={off} items={[{ icon: 'bold', label: t('Bold'), on: style.headerBold !== false, onChange: (v) => setStyle({ headerBold: v ? undefined : false }) }, { icon: 'type-font', label: t('CAPITALS'), on: style.headerCase === 'uppercase', onChange: (v) => setStyle({ headerCase: v ? 'uppercase' : undefined }) }]} /></Field>
        <Field label={t('Height')}><NumberInput value={style.headerHeight} length min={5} max={200} clear placeholder={t('as the rows')} disabled={off} onChange={(v) => setStyle({ headerHeight: v })} /></Field>
        <Field label={t('Line below')}><NumberInput value={style.headerLineWidth ?? (style.headerFill ? 0 : 1)} suffix="pt" min={0} max={10} step={0.25} disabled={off} label={t('Line width')} onChange={(v) => setStyle({ headerLineWidth: v })} /><ColorField value={style.headerLineColor} usual="#333333" theme={theme} disabled={off} onChange={(v) => setStyle({ headerLineColor: v })} /></Field>
      </Group>

      <Group id="table-total" title={t('Total row')} closed={!cols.some((c) => c.total)}>
        {cols.some((c) => c.total) ? (
          <>
            <Field label={t('Text')}><TextInput value={style.totalLabel} placeholder="Total" disabled={off} onChange={(v) => setStyle({ totalLabel: v })} /></Field>
            <Field label={t('Background')}><ColorField value={style.totalFill} theme={theme} none={t('None')} disabled={off} onChange={(v) => setStyle({ totalFill: v })} /></Field>
            <Field label={t('Text color')}><ColorField value={style.totalColor} usual="#111111" theme={theme} text disabled={off} onChange={(v) => setStyle({ totalColor: v })} /></Field>
          </>
        ) : <p className="group-note">{t('Open a column and choose "Sum" under "Below the rows". The total row then appears by itself.')}</p>}
      </Group>

      <Group id="table-rules" title={t('Highlight rows')} closed={!win.rowRules?.length} count={win.rowRules?.length}>
        <RowRulesEditor rules={win.rowRules} theme={theme} fields={fields} disabled={off} onChange={(rowRules) => patch({ rowRules })} />
      </Group>
    </>
  );
}

const TOTALS: [NonNullable<TableColumn['total']>, string][] = [['sum', 'Sum'], ['avg', 'Average'], ['min', 'Smallest value'], ['max', 'Largest value'], ['count', 'Number of rows']];

function ColumnCard({ col, index, cols, win, theme, sampleData, open, readOnly, onOpen, onMoved, setCols, onBinding }: {
  col: TableColumn; index: number; cols: Columns; win: LayoutWindow; theme?: Theme; sampleData: string; open: boolean; readOnly: boolean; onOpen: () => void; onMoved: (i: number) => void; setCols: (c: Columns) => void; onBinding: (b: string) => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null), total = cols.reduce((a, c) => a + (c.width || 60), 0) || 1, k = win.width / total;
  useEffect(() => { if (open) ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [open]);
  const patch = (p: Partial<TableColumn>) => setCols(cols.map((c, i) => (i === index ? { ...c, ...p } : c)));
  const move = (d: number) => { const n = [...cols]; [n[index], n[index + d]] = [n[index + d], n[index]]; setCols(n); onMoved(index + d); };
  /** The table keeps its width: the other columns share what this one gives or takes. */
  const resize = (width: number) => {
    const w = Math.max(5, Math.min(win.width - 5 * (cols.length - 1), width)), rest = total * k - (col.width || 60) * k, f = rest > 0 ? (win.width - w) / rest : 1;
    setCols(cols.map((c, i) => ({ ...c, width: round2(i === index ? w : (c.width || 60) * k * f) })));
  };
  const value = valueAt(sampleData, `${win.binding}[].${col.binding}`), fields = rowFields(sampleData, win);
  const [drag, setDrag] = useState<'above' | 'below' | null>(null);
  return (
    <div
      ref={ref} className={`column${open ? ' open' : ''}${drag ? ` drop-${drag}` : ''}`}
      draggable={!readOnly && !open}
      onDragStart={(e) => { e.dataTransfer.setData('text/column', String(index)); e.dataTransfer.effectAllowed = 'move'; }}
      onDragOver={(e) => { if (!e.dataTransfer.types.includes('text/column')) return; e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); setDrag(e.clientY < r.top + r.height / 2 ? 'above' : 'below'); }}
      onDragLeave={() => setDrag(null)}
      onDrop={(e) => { const from = Number(e.dataTransfer.getData('text/column')), where = drag; setDrag(null); if (!where || !Number.isInteger(from) || from === index) return; e.preventDefault(); const rest = cols.filter((_, i) => i !== from), at = rest.indexOf(col) + (where === 'below' ? 1 : 0); rest.splice(at, 0, cols[from]); setCols(rest); }}
    >
      <div className="column-head">
        <button type="button" aria-expanded={open} onClick={onOpen}><Icon name="down" size={13} /><b>{col.label || t('No title')}</b><small className="mono">{col.subtable ? `${col.binding} []` : withoutDoc(col.binding ?? '')}</small></button>
        {!readOnly && <IconButton icon="trash" size={14} label={t('Delete this column')} disabled={cols.length <= 1} onClick={() => setCols(cols.filter((_, i) => i !== index))} />}
      </div>
      {open && (
        <div className="column-body">
          <Field label={t('Title')}><TextInput value={col.label} disabled={readOnly} placeholder={t('No title')} onChange={(v) => patch({ label: v ?? '' })} /></Field>
          <Field label={t('Shows')}><FieldInput value={col.binding || undefined} fields={col.subtable ? listFields(sampleData, win, 'list') : fields} disabled={readOnly} onChange={(v) => v && onBinding(v)} /></Field>
          <Field label={t('Width')}><NumberInput value={(col.width || 60) * k} length min={5} disabled={readOnly} onChange={(v) => v !== undefined && resize(v)} />
            {!readOnly && <><IconButton icon="back" size={14} label={t('Further left')} disabled={index === 0} onClick={() => move(-1)} /><IconButton icon="arrow" size={14} label={t('Further right')} disabled={index === cols.length - 1} onClick={() => move(1)} /></>}
          </Field>
          {col.subtable ? <SubColumns col={col} readOnly={readOnly} patch={patch} /> : (
            <>
              <Field label={t('Alignment')} plain><Segmented disabled={readOnly} value={col.align ?? (['currency', 'number', 'percentage'].includes(col.format ?? '') ? 'right' : 'left')} onChange={(v) => patch({ align: v })} options={(['left', 'center', 'right'] as const).map((a) => ({ value: a, icon: alignIcons[a], tip: t(a === 'left' ? 'Left' : a === 'center' ? 'Centered' : 'Right') }))} />
                <Toggles disabled={readOnly} items={[{ icon: 'bold', label: t('Bold'), on: !!col.bold, onChange: (v) => patch({ bold: v || undefined }) }, { icon: 'italic', label: t('Italic'), on: !!col.italic, onChange: (v) => patch({ italic: v || undefined }) }]} /></Field>
              <FormatControls value={col} sample={value} disabled={readOnly} patch={(p) => patch(p as Partial<TableColumn>)} />
              <Field label={t('Text color')}><ColorField value={col.color} theme={theme} text none={t('As the table')} disabled={readOnly} onChange={(v) => patch({ color: v })} /></Field>
              <Field label={t('Below the rows')}><select value={col.total ?? ''} disabled={readOnly} onChange={(e) => patch({ total: (e.target.value || undefined) as TableColumn['total'] })}><option value="">{t('Nothing')}</option>{TOTALS.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}</select></Field>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** The columns of a table inside a column. */
function SubColumns({ col, readOnly, patch }: { col: TableColumn; readOnly: boolean; patch: (p: Partial<TableColumn>) => void }) {
  const sub = col.subtable!, list = sub.columns, set = (columns: TableColumn[]) => patch({ subtable: { ...sub, columns } });
  const update = (i: number, p: Partial<TableColumn>) => set(list.map((c, j) => (j === i ? { ...c, ...p } : c)));
  return (
    <div className="sub-columns">
      <p className="group-note">{t('The field must be a list inside each entry. These columns show the fields of its entries.')}</p>
      {list.map((c, i) => (
        <div className="sub-column" key={i}>
          <TextInput value={c.label} placeholder={t('Title')} label={t('Title')} disabled={readOnly} onChange={(v) => update(i, { label: v ?? '' })} />
          <TextInput value={c.binding} mono placeholder={t('Field')} label={t('Field')} disabled={readOnly} onChange={(v) => update(i, { binding: v ?? '' })} />
          <Dropdown className="icon-btn" label={t('Settings of this column')} disabled={readOnly} align="end" width={290} button={<Icon name="settings" size={14} />}>{() => (
            <div className="sub-column-settings">
              <Field label={t('Width')}><NumberInput value={c.width} length min={3} onChange={(v) => v !== undefined && update(i, { width: v })} /></Field>
              <Field label={t('Alignment')} plain><Segmented value={c.align ?? 'left'} onChange={(v) => update(i, { align: v })} options={(['left', 'center', 'right'] as const).map((a) => ({ value: a, icon: alignIcons[a], tip: t(a === 'left' ? 'Left' : a === 'center' ? 'Centered' : 'Right') }))} /></Field>
              <FormatControls value={c} patch={(p) => update(i, p as Partial<TableColumn>)} />
            </div>
          )}</Dropdown>
          <IconButton icon="x" size={13} label={t('Delete this column')} disabled={readOnly || list.length <= 1} onClick={() => set(list.filter((_, j) => j !== i))} />
        </div>
      ))}
      <Button icon="plus" size="small" kind="quiet" disabled={readOnly} onClick={() => set([...list, { label: t('Column {n}', { n: list.length + 1 }), binding: `field${list.length + 1}`, width: round2(col.width / (list.length + 1)) }])}>{t('Add a column')}</Button>
      <Field label={t('Row height')}><NumberInput value={sub.rowHeight ?? 14} length min={5} disabled={readOnly} onChange={(v) => patch({ subtable: { ...sub, rowHeight: v } })} /></Field>
      <Switch checked={sub.repeatHeader !== false} disabled={readOnly} label={t('Show the titles')} onChange={(v) => patch({ subtable: { ...sub, repeatHeader: v } })} />
    </div>
  );
}
