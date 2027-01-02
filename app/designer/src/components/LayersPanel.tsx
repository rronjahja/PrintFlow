import { useEffect, useRef, useState } from 'react';
import type { Dispatch } from 'react';
import { t } from '../core/i18n';
import type { EditorAction, ItemRef } from '../core/state';
import type { Layout, LayoutElement, LayoutWindow } from '../core/types';
import { childrenOf, contentHeight, contentWidth, elementSize, nextElementId, sectionName } from '../core/types';
import { round2 } from '../core/units';
import { clampInto, onPage } from '../utils/geometry';
import { elementLabel, TYPE_ICONS } from './Inspector';
import { Icon, IconButton } from './ui';

/** Nothing of it is visible: outside of its section. */
const isLost = (w: LayoutWindow, e: LayoutElement): boolean => {
  if (typeof e.x !== 'number' || typeof e.y !== 'number') return false;
  const s = elementSize(e);
  return e.x + s.w <= 0 || e.y + s.h <= 0 || e.x >= contentWidth(w) || e.y >= contentHeight(w);
};

/**
 * What is on this page, the uppermost first. Dragging changes the order and moves elements
 * into another section. Automatic sections are not shown, only what is in them.
 */
export function LayersPanel({ layout, currentPage, selectedKeys, readOnly, dispatch, onSelect, onMenu }: {
  layout: Layout; currentPage: number; selectedKeys: Set<string>; readOnly: boolean; dispatch: Dispatch<EditorAction>; onSelect: (item: ItemRef, add: boolean) => void; onMenu: (at: { x: number; y: number }, item: ItemRef) => void;
}) {
  const [closed, setClosed] = useState<Set<string>>(new Set()), [dragged, setDragged] = useState<ItemRef | null>(null), [target, setTarget] = useState<{ key: string; where: 'above' | 'below' | 'into' } | null>(null), [renaming, setRenaming] = useState<string | null>(null);
  const box = useRef<HTMLDivElement | null>(null), first = [...selectedKeys][0];
  useEffect(() => { box.current?.querySelector('.layer.on')?.scrollIntoView({ block: 'nearest' }); }, [first]);
  const windows = layout.windows.filter((w) => onPage(w, currentPage)).reverse();
  const find = (key: string) => { const [, windowId, elementId] = /^(?:w|e):([^:]+)(?::(.+))?$/.exec(key) ?? []; return { win: layout.windows.find((w) => w.id === windowId), elementId }; };

  const drop = () => {
    const from = dragged, to = target;
    setDragged(null); setTarget(null);
    if (!from || !to) return;
    const src = layout.windows.find((w) => w.id === from.windowId), { win: dest, elementId } = find(to.key);
    if (!src || !dest) return;
    // a whole section, or an element that is its own section, next to another one
    if (!from.elementId || (src.auto && (dest !== src) && to.where !== 'into' && (!elementId || dest.auto))) {
      if (src !== dest) dispatch({ type: 'place-window', id: src.id, beside: dest.id, above: to.where === 'above' });
      return;
    }
    const el = childrenOf(src).find((e) => e.id === from.elementId);
    if (!el || dest.type === 'TABLE') return;
    const list = childrenOf(dest).filter((e) => !(dest === src && e.id === el.id)), at = list.findIndex((e) => e.id === elementId), index = at < 0 ? list.length : to.where === 'above' ? at + 1 : at;
    // it stays where it is on the page as far as the new section allows
    const s = elementSize(el), pos = clampInto({ x: src.x + (el.x ?? 0), y: src.y + (el.y ?? 0), ...s }, { x: dest.x, y: dest.y, w: contentWidth(dest), h: contentHeight(dest) });
    const patch = dest === src || typeof el.x !== 'number' ? {} : { x: round2(pos.x - dest.x), y: round2(pos.y - dest.y) }, newId = dest !== src && list.some((e) => e.id === el.id) ? nextElementId(dest, el.type) : el.id;
    dispatch({ type: 'update-items', elements: [{ windowId: src.id, id: el.id, patch, to: dest.id, newId, index }] });
    onSelect({ windowId: dest.id, elementId: newId }, false);
  };
  const handlers = (item: ItemRef, key: string) => ({
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); onMenu({ x: e.clientX, y: e.clientY }, item); },
    onClick: (e: React.MouseEvent) => onSelect(item, e.ctrlKey || e.metaKey || e.shiftKey),
    onDoubleClick: () => { if (!readOnly) setRenaming(key); },
    ...(readOnly || renaming === key ? {} : {
      draggable: true,
      onDragStart: (e: React.DragEvent) => { e.stopPropagation(); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', key); setDragged(item); },
      onDragEnd: () => { setDragged(null); setTarget(null); },
      onDragOver: (e: React.DragEvent) => {
        const { win, elementId } = find(key);
        if (!dragged || !win) return;
        const r = e.currentTarget.getBoundingClientRect(), part = (e.clientY - r.top) / r.height, sectionRow = !elementId;
        if (!dragged.elementId && elementId && !win.auto) return setTarget(null);
        const where = dragged.elementId && sectionRow && win.type !== 'TABLE' && part > 0.25 && part < 0.75 ? 'into' : part < 0.5 ? 'above' : 'below';
        if (dragged.elementId && sectionRow && where !== 'into' && !layout.windows.find((w) => w.id === dragged.windowId)?.auto) return setTarget(win.type === 'TABLE' ? null : { key, where: 'into' });
        e.preventDefault();
        setTarget((x) => (x?.key === key && x.where === where ? x : { key, where }));
      },
      onDrop: (e: React.DragEvent) => { e.preventDefault(); drop(); }
    })
  });
  const mark = (key: string) => `${selectedKeys.has(key) ? ' on' : ''}${target?.key === key ? ` drop-${target.where}` : ''}`;
  const rename = (w: LayoutWindow, e?: LayoutElement) => (
    <input className="layer-rename" autoFocus defaultValue={e ? e.name ?? '' : w.name ?? ''} placeholder={e ? elementLabel(e) : t(sectionName(w))} onFocus={(x) => x.target.select()} onClick={(x) => x.stopPropagation()} onKeyDown={(x) => { x.stopPropagation(); if (x.key === 'Escape') setRenaming(null); if (x.key === 'Enter') (x.target as HTMLInputElement).blur(); }} onBlur={(x) => {
      const name = x.target.value.trim() || undefined;
      setRenaming(null);
      if (e) { if (name !== e.name) dispatch({ type: 'update-element', windowId: w.id, elementId: e.id, patch: { name } }); } else if (name !== w.name) dispatch({ type: 'update-window', id: w.id, patch: { name, auto: undefined } });
    }} />
  );
  const element = (w: LayoutWindow, e: LayoutElement, depth: number) => {
    const key = `e:${w.id}:${e.id}`, item = { windowId: w.id, elementId: e.id }, lost = isLost(w, e);
    return (
      <div key={key} className={`layer${mark(key)}${lost ? ' lost' : ''}`} style={{ paddingLeft: 8 + depth * 18 }} {...handlers(item, key)}>
        <Icon name={e.binding && e.type === 'TEXT' ? 'field' : TYPE_ICONS[e.type]} size={14} />
        {renaming === key ? rename(w, e) : <span className={e.binding && !e.name ? 'mono' : ''}>{elementLabel(e)}</span>}
        {(e.visibleIf || e.rules?.length) && <Icon name="condition" size={12} />}
        {lost && <button type="button" className="link" data-tip={t('It lies outside of its section. Click to bring it back.')} disabled={readOnly} onClick={(x) => { x.stopPropagation(); dispatch({ type: 'reveal-element', windowId: w.id, elementId: e.id }); onSelect(item, false); }}>{t('Bring back')}</button>}
      </div>
    );
  };
  return (
    <div className="layers-panel panel-scroll" ref={box}>
      {!windows.length && <p className="panel-tip">{t('Nothing is on this page yet.')}</p>}
      {windows.length > 0 && <p className="panel-tip">{t('The uppermost is at the top. Drag to change the order, double-click to rename.')}</p>}
      {windows.map((w) => {
        const list = w.type === 'TABLE' ? [] : childrenOf(w).slice().reverse();
        if (w.auto && list.length) return list.map((e) => element(w, e, 0));
        const key = `w:${w.id}`, open = !closed.has(w.id);
        return (
          <div key={w.id}>
            <div className={`layer section${mark(key)}`} {...handlers({ windowId: w.id }, key)}>
              {list.length > 0 && <button type="button" className="twist" aria-label={open ? t('Close') : t('Open')} onClick={(e) => { e.stopPropagation(); setClosed((c) => { const n = new Set(c); if (!n.delete(w.id)) n.add(w.id); return n; }); }}><Icon name={open ? 'down' : 'right'} size={13} /></button>}
              <Icon name={TYPE_ICONS[w.type]} size={14} />
              {renaming === key ? rename(w) : <span>{w.name || t(sectionName(w))}</span>}
              {w.repeatOnEveryPage && <small>{t('every page')}</small>}
              {(!readOnly || w.locked) && <IconButton icon={w.locked ? 'lock' : 'unlock'} size={13} className={w.locked ? 'is-locked' : 'only-hover'} label={w.locked ? t('Unlock') : t('Lock: cannot be moved by accident')} disabled={readOnly} onClick={(e) => { e.stopPropagation(); dispatch({ type: 'update-window', id: w.id, patch: { locked: !w.locked || undefined } }); }} />}
            </div>
            {open && list.map((e) => element(w, e, 1))}
          </div>
        );
      })}
    </div>
  );
}
