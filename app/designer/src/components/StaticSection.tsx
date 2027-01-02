import { useMemo } from 'react';
import { artSize, ready, rowsOf, SheetContext, useSheet, type SheetData } from '../core/sheet';
import { resolveColor } from '../core/theme';
import type { LayoutWindow } from '../core/types';
import { entryAt } from '../core/types';
import { toSourceMap } from '../core/values';
import { ElementArt } from './Art';
import { TableArt, useTable } from './TableArt';

/** A section as a picture, for the tiles of the ready-made blocks. */

function Body({ win }: { win: LayoutWindow }) {
  const s = useSheet(), list = win.type === 'SUBFORM', rows = list ? rowsOf(win, s) : [s.data];
  const items = useMemo(() => rows.slice(0, 6).map((r) => ({ scope: r, items: ready(win, r, s) })), [win, s]); // eslint-disable-line react-hooks/exhaustive-deps
  return <>{items.map(({ scope, items: list2 }, i) => list2.map((r) => { const at = list ? entryAt(win, i) : { x: 0, y: 0 }; const { w, h: eh } = artSize(r); return <div key={`${i}${r.el.id}`} className="el" style={{ position: 'absolute', left: (r.el.x ?? 0) + at.x, top: (r.el.y ?? 0) + r.dy + at.y, width: w, height: eh }}><ElementArt r={r} scope={scope} /></div>; }))}</>;
}
function Table({ win }: { win: LayoutWindow }) { return <TableArt win={win} table={useTable(win)} />; }

export function SectionPicture({ win, data, sheet, width, maxHeight }: { win: LayoutWindow; data: unknown; sheet: SheetData; width: number; maxHeight: number }) {
  const ctx = useMemo<SheetData>(() => ({ ...sheet, data: toSourceMap(data), names: false, page: 1, pages: 2 }), [sheet, data]);
  const scale = Math.min(0.62, width / win.width);
  return (
    <SheetContext.Provider value={ctx}>
      <div className="section-picture" style={{ height: Math.min(maxHeight, win.height * scale) }} aria-hidden="true">
        <div style={{ width: win.width, height: win.height, transform: `scale(${scale})`, marginLeft: Math.max(0, (width - win.width * scale) / 2), background: resolveColor(win.background, sheet.theme) }}>{win.type === 'TABLE' ? <Table win={win} /> : <Body win={win} />}</div>
      </div>
    </SheetContext.Provider>
  );
}
