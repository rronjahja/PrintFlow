import type { Dispatch } from 'react';
import { useEffect, useRef, useState } from 'react';
import type { EditorAction, ItemRef, ZMove } from '../core/state';
import type { Layout, LayoutElement, LayoutWindow, Selection } from '../core/types';
import { childrenOf, contentHeight, elementSize, nextElementId, typeName } from '../core/types';
import { clampInto, onPage } from '../utils/geometry';
import { IconBackward, IconForward } from './AppIcons';

/** True when an element is invisible/unclickable: zero-size or outside its window. */
function isLost(w: LayoutWindow, el: LayoutElement): false | 'size' | 'offscreen' {
  const noSize = el.type === 'PAGE_NUMBER' || el.type === 'CURRENT_DATE';
  const flat = el.type === 'LINE' || el.type === 'DIVIDER'; // a line has no height
  if (!noSize && ((el.width !== undefined && el.width <= 0) || (!flat && el.height !== undefined && el.height <= 0))) return 'size';
  if (typeof el.x === 'number' && typeof el.y === 'number') {
    const ew = el.width ?? 0;
    const eh = el.height ?? 0;
    if (el.x + ew < 0 || el.y + eh < 0 || el.x >= w.width || el.y >= w.height) return 'offscreen'; // nothing of it is visible
  }
  return false;
}

/**
 * What is on the current page, topmost first. Rows can be dragged: up and down for the
 * stacking order, and onto another section to move an element there.
 */
export function LayersPanel({
  layout,
  currentPage,
  selectedKeys,
  readOnly,
  dispatch,
  onSelect,
  onMenu
}: {
  layout: Layout;
  currentPage: number;
  selectedKeys: Set<string>;
  readOnly: boolean;
  dispatch: Dispatch<EditorAction>;
  onSelect: (s: Selection) => void;
  onMenu: (at: { x: number; y: number }, item: ItemRef) => void;
}) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [dragged, setDragged] = useState<ItemRef | null>(null);
  const [target, setTarget] = useState<{ key: string; where: 'above' | 'below' | 'into' } | null>(null);
  const box = useRef<HTMLDetailsElement | null>(null);
  const first = [...selectedKeys][0];
  useEffect(() => { box.current?.querySelector('.layer-row.sel')?.scrollIntoView({ block: 'nearest' }); }, [first]);

  const visible = layout.windows.filter((w) => onPage(w, currentPage)).reverse();

  const drop = () => {
    const from = dragged, to = target;
    setDragged(null);
    setTarget(null);
    if (!from || !to) return;
    const [, windowId, elementId] = /^(?:w|e):([^:]+)(?::(.+))?$/.exec(to.key) ?? [];
    if (!from.elementId) {
      if (from.windowId !== windowId) dispatch({ type: 'place-window', id: from.windowId, beside: windowId, above: to.where === 'above' });
      return;
    }
    const src = layout.windows.find((w) => w.id === from.windowId);
    const dest = layout.windows.find((w) => w.id === windowId);
    const el = src && childrenOf(src).find((e) => e.id === from.elementId);
    if (!src || !dest || !el || dest.type === 'TABLE') return;
    const list = childrenOf(dest).filter((e) => !(dest === src && e.id === el.id));
    const at = list.findIndex((e) => e.id === elementId);
    const index = at < 0 ? list.length : to.where === 'above' ? at + 1 : at;
    // it stays where it is on the page as far as the new section allows
    const s = elementSize(el);
    const pos = clampInto({ x: src.x + (el.x ?? 0), y: src.y + (el.y ?? 0), ...s }, { x: dest.x, y: dest.y, w: dest.width, h: contentHeight(dest) });
    const patch = dest === src || typeof el.x !== 'number' ? {} : { x: Math.round(pos.x - dest.x), y: Math.round(pos.y - dest.y) };
    const newId = dest !== src && list.some((e) => e.id === el.id) ? nextElementId(dest, el.type) : el.id;
    dispatch({ type: 'update-items', elements: [{ windowId: src.id, id: el.id, patch, to: dest.id, newId, index }] });
    onSelect({ kind: 'element', windowId: dest.id, elementId: newId });
  };

  /** Drag handlers of a row. */
  const row = (item: ItemRef, key: string, isTable: boolean) => ({
    'data-layer': key,
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); onMenu({ x: e.clientX, y: e.clientY }, item); },
    ...(readOnly ? {} : {
      draggable: true,
      onDragStart: (e: React.DragEvent) => { e.stopPropagation(); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', key); setDragged(item); },
      onDragEnd: () => { setDragged(null); setTarget(null); },
      onDragOver: (e: React.DragEvent) => {
        if (!dragged || (dragged.elementId && isTable)) return setTarget(null);
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        const where = dragged.elementId && !item.elementId ? 'into' : e.clientY < r.top + r.height / 2 ? 'above' : 'below';
        if (!dragged.elementId && item.elementId) return setTarget(null);
        setTarget((t) => (t?.key === key && t.where === where ? t : { key, where }));
      },
      onDrop: (e: React.DragEvent) => { e.preventDefault(); drop(); }
    })
  });
  const arrange = (item: ItemRef, to: ZMove) => dispatch({ type: 'arrange', items: [item], to, page: currentPage });
  const arrows = (item: ItemRef, top: boolean, bottom: boolean) => (
    <>
      <button className="icon" title="Bring forward" aria-label="Bring forward" disabled={top} onClick={() => arrange(item, 'forward')}><IconForward /></button>
      <button className="icon" title="Send backward" aria-label="Send backward" disabled={bottom} onClick={() => arrange(item, 'backward')}><IconBackward /></button>
    </>
  );
  const mark = (key: string) => (target?.key === key ? ` drop-${target.where}` : '');

  return (
    <details className="layers" open ref={box}>
      <summary className="pal-group">Layers on this page ({visible.length})</summary>
      {visible.length === 0 && <p className="palette-hint">Nothing here yet. Drag a section onto the sheet.</p>}
      {visible.map((w, wi) => {
        const key = `w:${w.id}`;
        const els = w.type === 'TABLE' ? [] : childrenOf(w).slice().reverse();
        const lostCount = els.reduce((n, el) => n + (isLost(w, el) ? 1 : 0), 0);
        const open = !closed.has(w.id);
        return (
          <div key={w.id} className="layer-group">
            <div className={`layer-row${selectedKeys.has(key) ? ' sel' : ''}${mark(key)}`} {...row({ windowId: w.id }, key, w.type === 'TABLE')}>
              <button
                className={`layer-twist${els.length ? '' : ' none'}`}
                aria-label={open ? 'Collapse' : 'Expand'}
                onClick={() => setClosed((c) => { const n = new Set(c); if (!n.delete(w.id)) n.add(w.id); return n; })}
              >{open ? '▾' : '▸'}</button>
              <button className="layer-name" onClick={() => onSelect({ kind: 'window', windowId: w.id })} title={`${w.name || typeName(w.type)} (${w.type})`}>
                <span className="mono">{w.id}</span> {w.name || typeName(w.type)}
                {w.repeatOnEveryPage && <span className="badge" title="Repeats on every page">all pages</span>}
                {lostCount > 0 && <span className="badge warn" title={`${lostCount} hidden element(s)`}>⚠ {lostCount}</span>}
              </button>
              {!readOnly && (
                <span className="layer-btns">
                  <button
                    className={`icon${w.locked ? ' on' : ''}`}
                    title={w.locked ? 'Unlock' : 'Lock (cannot be moved by accident)'}
                    onClick={() => dispatch({ type: 'update-window', id: w.id, patch: { locked: !w.locked || undefined } })}
                  >
                    {w.locked ? '🔒' : '🔓'}
                  </button>
                  {arrows({ windowId: w.id }, wi === 0, wi === visible.length - 1)}
                </span>
              )}
            </div>

            {open && els.length > 0 && (
              <div className="layer-children">
                {els.map((el, ei) => {
                  const lost = isLost(w, el);
                  const ekey = `e:${w.id}:${el.id}`;
                  const item = { windowId: w.id, elementId: el.id };
                  return (
                    <div key={el.id} className={`layer-row child${selectedKeys.has(ekey) ? ' sel' : ''}${lost ? ' lost' : ''}${mark(ekey)}`} {...row(item, ekey, false)}>
                      <button
                        className="layer-name"
                        onClick={() => onSelect({ kind: 'element', ...item })}
                        title={lost === 'size' ? 'Zero size: hidden' : lost === 'offscreen' ? 'Outside the section: hidden' : `${typeName(el.type)} (${el.id})`}
                      >
                        {el.binding ? <span className="mono">{`{${el.binding}}`}</span> : el.type === 'TEXT' ? el.text || 'Empty text' : typeName(el.type)}
                        {lost && <span className="badge warn" title={lost === 'size' ? 'Zero size' : 'Off-canvas'}>⚠</span>}
                      </button>
                      {!readOnly && (
                        <span className="layer-btns">
                          {lost && (
                            <button
                              className="icon fix"
                              title="Bring this element back into view"
                              onClick={() => {
                                dispatch({ type: 'reveal-element', windowId: w.id, elementId: el.id });
                                onSelect({ kind: 'element', ...item });
                              }}
                            >
                              Fix
                            </button>
                          )}
                          {arrows(item, ei === 0, ei === els.length - 1)}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </details>
  );
}
