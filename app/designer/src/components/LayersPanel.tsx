import type { Dispatch } from 'react';
import type { EditorAction } from '../core/state';
import type { Layout, LayoutElement, LayoutWindow, Selection } from '../core/types';
import { IconBackward, IconForward } from './AppIcons';

/** True when an element is invisible/unclickable: zero-size or outside its window. */
function isLost(w: LayoutWindow, el: LayoutElement): false | 'size' | 'offscreen' {
  const noSize = el.type === 'PAGE_NUMBER' || el.type === 'CURRENT_DATE';
  if (!noSize && ((el.width !== undefined && el.width <= 0) || (el.height !== undefined && el.height <= 0))) return 'size';
  if (typeof el.x === 'number' && typeof el.y === 'number') {
    const ew = el.width ?? 0;
    const eh = el.height ?? 0;
    if (el.x < 0 || el.y < 0 || el.x > w.width || el.x + ew > w.width + 2 || el.y + eh > w.height + 2) return 'offscreen';
  }
  return false;
}

/** Window list for the current page — selection, z-order, locking, and hidden-element recovery. */
export function LayersPanel({
  layout,
  currentPage,
  selection,
  readOnly,
  dispatch,
  onSelect
}: {
  layout: Layout;
  currentPage: number;
  selection: Selection;
  readOnly: boolean;
  dispatch: Dispatch<EditorAction>;
  onSelect: (s: Selection) => void;
}) {
  const visible = layout.windows.filter((w) => w.repeatOnEveryPage || (w.page || 1) === currentPage);
  return (
    <details className="layers" open>
      <summary className="pal-group">Windows on this page ({visible.length})</summary>
      {visible.length === 0 && <p className="palette-hint">Nothing here yet — drag a window in.</p>}
      {visible.map((w) => {
        const idx = layout.windows.findIndex((x) => x.id === w.id);
        const sel = selection?.kind === 'window' && selection.windowId === w.id;
        const els = w.elements ?? [];
        const lostCount = els.reduce((n, el) => n + (isLost(w, el) ? 1 : 0), 0);
        return (
          <div key={w.id} className="layer-group">
            <div className={`layer-row${sel ? ' sel' : ''}`}>
              <button className="layer-name" onClick={() => onSelect({ kind: 'window', windowId: w.id })} title={w.type}>
                <span className="mono">{w.id}</span> {w.name || w.type}
                {w.repeatOnEveryPage && <span className="badge" title="Repeats on every page">∀</span>}
                {lostCount > 0 && <span className="badge warn" title={`${lostCount} hidden element(s)`}>⚠ {lostCount}</span>}
              </button>
              {!readOnly && (
                <span className="layer-btns">
                  <button
                    className="icon"
                    title={w.locked ? 'Unlock' : 'Lock (prevents dragging)'}
                    onClick={() => dispatch({ type: 'update-window', id: w.id, patch: { locked: !w.locked || undefined } })}
                  >
                    {w.locked ? '🔒' : '🔓'}
                  </button>
                  <button
                    className="icon"
                    title="Bring forward"
                    disabled={idx >= layout.windows.length - 1}
                    onClick={() => dispatch({ type: 'reorder-window', id: w.id, direction: 1 })}
                  >
                    <IconForward />
                  </button>
                  <button
                    className="icon"
                    title="Send backward"
                    disabled={idx <= 0}
                    onClick={() => dispatch({ type: 'reorder-window', id: w.id, direction: -1 })}
                  >
                    <IconBackward />
                  </button>
                </span>
              )}
            </div>

            {/* Elements inside this window — so a lost one is always reachable */}
            {w.type !== 'TABLE' && els.length > 0 && (
              <div className="layer-children">
                {els.map((el) => {
                  const lost = isLost(w, el);
                  const esel = selection?.kind === 'element' && selection.windowId === w.id && selection.elementId === el.id;
                  return (
                    <div key={el.id} className={`layer-row child${esel ? ' sel' : ''}${lost ? ' lost' : ''}`}>
                      <button
                        className="layer-name"
                        onClick={() => onSelect({ kind: 'element', windowId: w.id, elementId: el.id })}
                        title={lost === 'size' ? 'Zero size — hidden' : lost === 'offscreen' ? 'Outside the window — hidden' : el.type}
                      >
                        <span className="mono">{el.id}</span> {el.type}
                        {el.binding ? <span className="badge" title={`Bound to ${el.binding}`}>{'{ }'}</span> : null}
                        {lost && <span className="badge warn" title={lost === 'size' ? 'Zero size' : 'Off-canvas'}>⚠</span>}
                      </button>
                      {!readOnly && lost && (
                        <span className="layer-btns">
                          <button
                            className="icon fix"
                            title="Bring this element back into view"
                            onClick={() => {
                              dispatch({ type: 'reveal-element', windowId: w.id, elementId: el.id });
                              onSelect({ kind: 'element', windowId: w.id, elementId: el.id });
                            }}
                          >
                            Fix
                          </button>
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