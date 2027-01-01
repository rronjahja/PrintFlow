import { useState } from 'react';
import type { ZMove } from '../core/state';
import { ArrangeButtons } from './PanelPrimitives';
import type { AlignOp, AlignTo, DistributeOp, MatchDim, SpacingOp } from '../utils/align';

/**
 * Align / distribute panel for a multi-selection of windows and/or elements.
 * Layout mirrors the Illustrator Align panel: 7 align buttons, 6 distribute
 * buttons, distribute-spacing with a pt stepper, and an "Align To" switch.
 */
export function AlignPanel({ count, elementCount, canDistribute, hasKey, grouped, alignTo, onAlignTo, onAlign, onDistribute, onSpacing, onMatch, onGroup, onUngroup, onArrange, onDuplicate, onDelete, readOnly }: {
    count: number;
    elementCount: number;
    canDistribute: boolean;
    hasKey: boolean;
    grouped: boolean;
    alignTo: AlignTo;
    onAlignTo: (t: AlignTo) => void;
    onAlign: (op: AlignOp) => void;
    onDistribute: (op: DistributeOp) => void;
    onSpacing: (op: SpacingOp, gap?: number) => void;
    onMatch: (dim: MatchDim) => void;
    onGroup: () => void;
    onUngroup: () => void;
    onArrange: (to: ZMove) => void;
    onDuplicate: () => void;
    onDelete: () => void;
    readOnly: boolean;
}) {
    const [gap, setGap] = useState<string>('');
    const gapVal = gap.trim() === '' ? undefined : Number(gap);
    const step = (d: number) => setGap((g) => String(Math.max(0, (g.trim() === '' ? 0 : Number(g)) + d)));

    return (
        <div className="align-panel">
            <div className="align-head">
                <strong>Align</strong>
                <span className="muted">{count} selected</span>
            </div>

            <section className="align-group">
                <span className="align-label">Align Objects</span>
                <div className="align-row">
                    <IconBtn disabled={readOnly} tip="Horizontal align left" onClick={() => onAlign('left')}>{I.hLeft}</IconBtn>
                    <IconBtn disabled={readOnly} tip="Horizontal align center" onClick={() => onAlign('center-h')}>{I.hCenter}</IconBtn>
                    <IconBtn disabled={readOnly} tip="Horizontal align right" onClick={() => onAlign('right')}>{I.hRight}</IconBtn>
                    <span className="align-sep" />
                    <IconBtn disabled={readOnly} tip="Vertical align top" onClick={() => onAlign('top')}>{I.vTop}</IconBtn>
                    <IconBtn disabled={readOnly} tip="Vertical align center" onClick={() => onAlign('middle-v')}>{I.vCenter}</IconBtn>
                    <IconBtn disabled={readOnly} tip="Vertical align bottom" onClick={() => onAlign('bottom')}>{I.vBottom}</IconBtn>
                    <span className="align-sep" />
                    <IconBtn disabled={readOnly} tip="Center on both axes" onClick={() => onAlign('center-both')}>{I.center}</IconBtn>
                </div>
            </section>

            <section className="align-group">
                <span className="align-label">Distribute Objects{!canDistribute && <span className="muted"> · needs 3+</span>}</span>
                <div className="align-row">
                    <IconBtn disabled={readOnly || !canDistribute} tip="Distribute top edges" onClick={() => onDistribute('dist-top')}>{I.dTop}</IconBtn>
                    <IconBtn disabled={readOnly || !canDistribute} tip="Distribute vertical centers" onClick={() => onDistribute('dist-center-v')}>{I.dVCenter}</IconBtn>
                    <IconBtn disabled={readOnly || !canDistribute} tip="Distribute bottom edges" onClick={() => onDistribute('dist-bottom')}>{I.dBottom}</IconBtn>
                    <span className="align-sep" />
                    <IconBtn disabled={readOnly || !canDistribute} tip="Distribute left edges" onClick={() => onDistribute('dist-left')}>{I.dLeft}</IconBtn>
                    <IconBtn disabled={readOnly || !canDistribute} tip="Distribute horizontal centers" onClick={() => onDistribute('dist-center-h')}>{I.dHCenter}</IconBtn>
                    <IconBtn disabled={readOnly || !canDistribute} tip="Distribute right edges" onClick={() => onDistribute('dist-right')}>{I.dRight}</IconBtn>
                </div>
            </section>

            <section className="align-group">
                <span className="align-label">Distribute Spacing</span>
                <div className="align-row spacing-row">
                    <IconBtn disabled={readOnly} tip="Equal vertical gaps (size-aware)" onClick={() => onSpacing('space-v', gapVal)}>{I.spaceV}</IconBtn>
                    <IconBtn disabled={readOnly} tip="Equal horizontal gaps (size-aware)" onClick={() => onSpacing('space-h', gapVal)}>{I.spaceH}</IconBtn>
                    <span className="stepper">
                        <input type="number" min={0} value={gap} placeholder="auto" disabled={readOnly}
                            onChange={(e) => setGap(e.target.value)}
                            title="Exact gap in pt. Blank = spread evenly across the current span." />
                        <span className="stepper-btns">
                            <button disabled={readOnly} title="More" onClick={() => step(1)}>&#9652;</button>
                            <button disabled={readOnly} title="Less" onClick={() => step(-1)}>&#9662;</button>
                        </span>
                    </span>
                    <span className="muted">pt</span>
                </div>
            </section>

            <section className="align-group">
                <span className="align-label">Align To</span>
                <div className="seg align-to-seg">
                    <button className={alignTo === 'selection' ? 'on' : ''} title="Align to the selection's bounding box" onClick={() => onAlignTo('selection')}>{I.toSel} Selection</button>
                    <button className={alignTo === 'page' ? 'on' : ''} title="Align to the page" onClick={() => onAlignTo('page')}>{I.toPage} Page</button>
                    <button className={`${alignTo === 'key' ? 'on' : ''}${hasKey ? '' : ' dim'}`} title="Align to the item that was clicked last. It stays where it is." onClick={() => onAlignTo('key')}>{I.toKey} Key</button>
                </div>
            </section>
            <section className="align-group">
                <span className="align-label">Match Size</span>
                <div className="align-row">
                    <IconBtn disabled={readOnly} tip="Make same width" onClick={() => onMatch('w')}>{I.matchW}</IconBtn>
                    <IconBtn disabled={readOnly} tip="Make same height" onClick={() => onMatch('h')}>{I.matchH}</IconBtn>
                    <IconBtn disabled={readOnly} tip="Make same size" onClick={() => onMatch('both')}>{I.matchB}</IconBtn>
                    <span className="align-hint muted">{hasKey ? 'matches the key item' : 'matches the largest'}</span>
                </div>
            </section>

            {elementCount >= 2 && (
                <section className="align-group">
                    <span className="align-label">Group</span>
                    <div className="align-row">
                        <button className="align-text-btn" disabled={readOnly} onClick={onGroup} title="Group elements so they move & align as one (Ctrl+G)">⊞ Group</button>
                        {grouped && <button className="align-text-btn" disabled={readOnly} onClick={onUngroup} title="Ungroup (Ctrl+Shift+G)">⊟ Ungroup</button>}
                    </div>
                </section>
            )}
            <section className="align-group">
                <span className="align-label">Arrange</span>
                <ArrangeButtons disabled={readOnly} onArrange={onArrange} />
            </section>
            <div className="btn-row">
                <button disabled={readOnly} onClick={onDuplicate}>Duplicate</button>
                <button className="danger" disabled={readOnly} onClick={onDelete}>Delete {count} items</button>
            </div>
        </div>
    );
}

function IconBtn({ children, tip, disabled, onClick }: { children: React.ReactNode; tip: string; disabled?: boolean; onClick: () => void }) {
    return <button className="align-btn" title={tip} disabled={disabled} onClick={onClick}>{children}</button>;
}

/* Icons (24x24, currentColor): a reference bar/line plus object boxes. */
const svg = (c: React.ReactNode) => <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">{c}</svg>;
const I = {
    hLeft: svg(<><rect x="2" y="2" width="1.6" height="20" /><rect x="5" y="5" width="12" height="4.5" rx="1" /><rect x="5" y="14.5" width="7" height="4.5" rx="1" /></>),
    hCenter: svg(<><rect x="11.2" y="2" width="1.6" height="20" /><rect x="6" y="5" width="12" height="4.5" rx="1" /><rect x="8.5" y="14.5" width="7" height="4.5" rx="1" /></>),
    hRight: svg(<><rect x="20.4" y="2" width="1.6" height="20" /><rect x="7" y="5" width="12" height="4.5" rx="1" /><rect x="12" y="14.5" width="7" height="4.5" rx="1" /></>),
    vTop: svg(<><rect x="2" y="2" width="20" height="1.6" /><rect x="5" y="5" width="4.5" height="12" rx="1" /><rect x="14.5" y="5" width="4.5" height="7" rx="1" /></>),
    vCenter: svg(<><rect x="2" y="11.2" width="20" height="1.6" /><rect x="5" y="6" width="4.5" height="12" rx="1" /><rect x="14.5" y="8.5" width="4.5" height="7" rx="1" /></>),
    vBottom: svg(<><rect x="2" y="20.4" width="20" height="1.6" /><rect x="5" y="7" width="4.5" height="12" rx="1" /><rect x="14.5" y="12" width="4.5" height="7" rx="1" /></>),
    center: svg(<><rect x="11.2" y="3" width="1.6" height="18" /><rect x="3" y="11.2" width="18" height="1.6" /><rect x="8.5" y="8.5" width="7" height="7" rx="1" /></>),
    dTop: svg(<><rect x="4" y="2" width="16" height="3" rx="1" /><rect x="4" y="10.5" width="16" height="3" rx="1" /><rect x="4" y="19" width="16" height="3" rx="1" /></>),
    dVCenter: svg(<><rect x="4" y="3" width="16" height="2.4" rx="1" /><rect x="4" y="10.8" width="16" height="2.4" rx="1" /><rect x="4" y="18.6" width="16" height="2.4" rx="1" /></>),
    dBottom: svg(<><rect x="4" y="2" width="16" height="3" rx="1" /><rect x="4" y="10.5" width="16" height="3" rx="1" /><rect x="4" y="19" width="16" height="3" rx="1" /></>),
    dLeft: svg(<><rect x="2" y="4" width="3" height="16" rx="1" /><rect x="10.5" y="4" width="3" height="16" rx="1" /><rect x="19" y="4" width="3" height="16" rx="1" /></>),
    dHCenter: svg(<><rect x="3" y="4" width="2.4" height="16" rx="1" /><rect x="10.8" y="4" width="2.4" height="16" rx="1" /><rect x="18.6" y="4" width="2.4" height="16" rx="1" /></>),
    dRight: svg(<><rect x="2" y="4" width="3" height="16" rx="1" /><rect x="10.5" y="4" width="3" height="16" rx="1" /><rect x="19" y="4" width="3" height="16" rx="1" /></>),
    spaceH: svg(<><rect x="2" y="6" width="5" height="12" rx="1" /><rect x="9.5" y="6" width="5" height="12" rx="1" /><rect x="17" y="6" width="5" height="12" rx="1" /></>),
    spaceV: svg(<><rect x="6" y="2" width="12" height="5" rx="1" /><rect x="6" y="9.5" width="12" height="5" rx="1" /><rect x="6" y="17" width="12" height="5" rx="1" /></>),
    toSel: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="4" y="4" width="16" height="16" strokeDasharray="3 3" /></svg>,
    toPage: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="5" y="3" width="14" height="18" rx="1" /></svg>,
    toKey: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="4" y="4" width="16" height="16" /><rect x="8" y="8" width="8" height="8" fill="currentColor" /></svg>,
    matchW: svg(<><rect x="3" y="5" width="18" height="5" rx="1" /><rect x="3" y="14" width="18" height="5" rx="1" opacity="0.55" /></>),
    matchH: svg(<><rect x="5" y="3" width="5" height="18" rx="1" /><rect x="14" y="3" width="5" height="18" rx="1" opacity="0.55" /></>),
    matchB: svg(<><rect x="4" y="4" width="9" height="9" rx="1" /><rect x="12" y="12" width="9" height="9" rx="1" opacity="0.55" /></>)
};