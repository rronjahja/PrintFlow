import { useState } from 'react';
import type { Dispatch } from 'react';
import { t, tn } from '../core/i18n';
import { MAX_PAGES, type ClientIssue, type EditorAction } from '../core/state';
import { layoutPages, type Layout } from '../core/types';
import { setUnit, UNITS, useUnit, type Unit } from '../core/units';
import { DOC, withoutDoc } from '../core/values';
import { closestField, listFields } from '../utils/fields';
import { confirmDialog, Dropdown, Icon, IconButton, type MenuItem } from './ui';

/** Lower edge: pages, problems, how the page is shown, zoom. */

const UNIT_NAMES: Record<Unit, string> = { mm: 'Millimetres', pt: 'Points', in: 'Inches' };

function Problems({ layout, issues, sampleData, readOnly, onShow, onUseField, onGrow, onAddFields }: { layout: Layout; issues: ClientIssue[]; sampleData: string; readOnly: boolean; onShow: (i: ClientIssue) => void; onUseField: (i: ClientIssue, field: string) => void; onGrow: (i: ClientIssue) => void; onAddFields: () => void }) {
  const errors = issues.filter((i) => i.level === 'error').length;
  if (!issues.length) return <span className="no-problems" data-tip={t('All fields are in the data and everything is in its place')}><Icon name="ok" size={14} />{t('No problems')}</span>;
  return (
    <Dropdown className={`problems${errors ? ' bad' : ''}`} width={380} popClass="problem-pop" button={<><Icon name={errors ? 'error' : 'warn'} size={14} />{tn(issues.length, '{n} problem', '{n} problems')}</>}>{(close) => (
      <>
        <h3>{t('To be looked at')}</h3>
        <div className="problem-list">{issues.map((i, n) => {
          // a field of a row is looked for in the rows, the list itself among the lists
          const w = layout.windows.find((x) => x.id === i.windowId), list = !!w && i.field === w.binding, doc = i.field?.startsWith(DOC) ? DOC : '', rows = w && !list && !doc && (w.type === 'TABLE' || w.type === 'SUBFORM') ? w : undefined;
          const hint = i.field && !readOnly ? closestField(withoutDoc(i.field), listFields(sampleData, rows, list ? 'list' : 'value').map((f) => f.path)) : null;
          return (
            <div key={n} className={`problem ${i.level}`}><Icon name={i.level === 'error' ? 'error' : 'warn'} size={15} /><div><p>{i.text}</p>
              {i.windowId && <button type="button" className="link" onClick={() => { close(); onShow(i); }}>{t('Show it')}</button>}
              {hint && <button type="button" className="link" onClick={() => onUseField(i, doc + hint)}>{t('Use "{field}"', { field: hint })}</button>}
              {i.cut?.canGrow && !readOnly && <button type="button" className="link" onClick={() => onGrow(i)}>{t('Let the section grow with its text')}</button>}
            </div></div>
          );
        })}</div>
        {!readOnly && issues.some((i) => i.field) && <button type="button" className="problem-all" onClick={() => { close(); onAddFields(); }}><Icon name="magic" size={15} />{t('Add all missing fields to the sample data')}</button>}
      </>
    )}</Dropdown>
  );
}

export function StatusBar({ layout, currentPage, onPage, dispatch, readOnly, issues, sampleData, onShow, onUseField, onGrow, selectionInfo, names, onNames, grid, onGrid, outlines, onOutlines, zoom, onZoom, onFit }: {
  layout: Layout; currentPage: number; onPage: (n: number) => void; dispatch: Dispatch<EditorAction>; readOnly: boolean; issues: ClientIssue[]; sampleData: string; onShow: (i: ClientIssue) => void; onUseField: (i: ClientIssue, field: string) => void; onGrow: (i: ClientIssue) => void; selectionInfo: string;
  names: boolean; onNames: (v: boolean) => void; grid: boolean; onGrid: (v: boolean) => void; outlines: boolean; onOutlines: (v: boolean) => void; zoom: number; onZoom: (z: number) => void; onFit: (mode: 'page' | 'width') => void;
}) {
  const pages = layoutPages(layout), unit = useUnit(), [typing, setTyping] = useState<string | null>(null);
  const change = (op: 'insert' | 'duplicate' | 'delete' | 'swap', page: number, show: number) => { dispatch({ type: 'pages', op, page }); onPage(show); };
  const remove = async () => {
    const own = layout.windows.filter((w) => (w.page ?? 1) === currentPage && !w.repeatOnEveryPage);
    if (own.length && !(await confirmDialog({ title: t('Delete page {n}?', { n: currentPage }), text: t('What is on it is deleted, too. Ctrl+Z brings it back.'), yes: t('Delete page'), danger: true }))) return;
    change('delete', currentPage, Math.min(currentPage, pages - 1));
  };
  const pageMenu: MenuItem[] = [
    ...(pages > 1 ? [...Array.from({ length: pages }, (_, i) => ({ label: t('Page {n}', { n: i + 1 }), checked: i + 1 === currentPage, run: () => onPage(i + 1) })), ...(readOnly ? [] : ['line' as const])] : []),
    ...(readOnly ? [] : [
      { label: t('Add a page after this one'), icon: 'plus' as const, disabled: pages >= MAX_PAGES, run: () => change('insert', currentPage, currentPage + 1) }, { label: t('Duplicate this page'), icon: 'duplicate' as const, disabled: pages >= MAX_PAGES, run: () => change('duplicate', currentPage, currentPage + 1) },
      ...(pages > 1 ? [{ label: t('Move this page up'), icon: 'arrow-up' as const, disabled: currentPage === 1, run: () => change('swap', currentPage - 1, currentPage - 1) }, { label: t('Move this page down'), icon: 'arrow-down' as const, disabled: currentPage === pages, run: () => change('swap', currentPage, currentPage + 1) },
        { label: t('Delete this page'), icon: 'trash' as const, danger: true, run: () => void remove() }] : [])
    ])
  ];
  return (
    <footer className="statusbar">
      <span className="page-nav">
        {pages > 1 && <IconButton icon="left" size={15} label={t('Previous page')} disabled={currentPage <= 1} onClick={() => onPage(currentPage - 1)} />}
        {pageMenu.length ? <Dropdown className="state-btn" button={<>{t('Page {n} of {all}', { n: currentPage, all: pages })}<Icon name="down" size={12} /></>} items={pageMenu} /> : <span>{t('Page {n} of {all}', { n: currentPage, all: pages })}</span>}
        {pages > 1 && <IconButton icon="right" size={15} label={t('Next page')} disabled={currentPage >= pages} onClick={() => onPage(currentPage + 1)} />}
        {!readOnly && <IconButton icon="plus" size={14} label={t('Add a page')} disabled={pages >= MAX_PAGES} onClick={() => change('insert', currentPage, currentPage + 1)} />}
      </span>
      <Problems layout={layout} issues={issues} sampleData={sampleData} readOnly={readOnly} onShow={onShow} onUseField={onUseField} onGrow={onGrow} onAddFields={() => dispatch({ type: 'sync-data' })} />
      <span className="selection-info">{selectionInfo}</span>
      <span className="spacer" />
      <button type="button" className={`state-btn${names ? '' : ' on'}`} aria-pressed={!names} data-tip={names ? t('Shows the field names. Click to see the sample data.') : t('Shows the sample data. Click to see the field names.')} onClick={() => onNames(!names)}><Icon name={names ? 'field' : 'eye'} size={14} />{names ? t('Field names') : t('Sample data')}</button>
      <Dropdown className="state-btn" align="end" button={<><Icon name="sliders" size={14} />{t('View')}</>} items={[
        { label: t('Grid, things snap to it'), checked: grid, run: () => onGrid(!grid) }, { label: t('Outlines of the sections'), checked: outlines, run: () => onOutlines(!outlines) }, 'line',
        { title: t('Measure in') }, ...UNITS.map((u) => ({ label: t(UNIT_NAMES[u]), checked: unit === u, run: () => setUnit(u) }))
      ]} />
      <span className="zoom">
        <IconButton icon="minus" size={14} label={t('Smaller')} keys="Ctrl+-" onClick={() => onZoom(zoom / 1.2)} />
        {typing !== null ? (
          <input autoFocus value={typing} aria-label={t('Zoom in percent')} onFocus={(e) => e.target.select()} onChange={(e) => setTyping(e.target.value.replace(/\D/g, ''))} onBlur={() => { if (Number(typing)) onZoom(Number(typing) / 100); setTyping(null); }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { e.stopPropagation(); setTyping(null); } }} />
        ) : <button type="button" className="zoom-value" data-tip={t('Click to type a value')} onClick={() => setTyping(String(Math.round(zoom * 100)))}>{Math.round(zoom * 100)} %</button>}
        <IconButton icon="plus" size={14} label={t('Larger')} keys="Ctrl++" onClick={() => onZoom(zoom * 1.2)} />
        <IconButton icon="fit" size={14} label={t('Whole page')} keys="Ctrl+0" onClick={() => onFit('page')} />
        <IconButton icon="o-middle" size={14} label={t('Full width')} keys="Ctrl+1" onClick={() => onFit('width')} />
      </span>
    </footer>
  );
}
