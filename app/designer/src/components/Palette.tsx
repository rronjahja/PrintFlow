import { useDraggable } from '@dnd-kit/core';
import type { Block } from '../core/types';
import { ELEMENT_TYPES, typeName, WINDOW_TYPES } from '../core/types';
import { WINDOW_ICON_SVGS, ELEMENT_ICON_SVGS } from './PaletteIcons';

function PaletteItem({ id, label, iconSvg }: { id: string; label: string; iconSvg?: JSX.Element }) {
  const { attributes, listeners, setNodeRef } = useDraggable({ id });
  return (
    <div className="palette-item" ref={setNodeRef} {...listeners} {...attributes}>
      {iconSvg
        ? <span className="win-icon svg" aria-hidden="true">{iconSvg}</span>
        : <span className="glyph" aria-hidden="true" />}
      {label}
    </div>
  );
}

export function Palette({
  readOnly,
  locked = false,
  blocks = [],
  onDeleteBlock
}: {
  readOnly: boolean;
  /** visitor without an API key */
  locked?: boolean;
  blocks?: Block[];
  onDeleteBlock?: (id: string) => void;
}) {
  if (readOnly) {
    return (
      <aside className="palette">
        <h3>Sections</h3>
        <p className="palette-hint">
          {locked ? 'With a free API key you drag sections, texts and tables from here onto the sheet.' : 'This version is published and locked. Create a new draft version to edit the layout.'}
        </p>
      </aside>
    );
  }
  return (
    <aside className="palette">
      <h3>Sections</h3>
      {WINDOW_TYPES.map((t) => (
        <PaletteItem key={t} id={`new-window:${t}`} label={typeName(t)} iconSvg={WINDOW_ICON_SVGS[t]} />
      ))}
      {([
        ['Content', ['TEXT', 'VALUE', 'IMAGE', 'CURRENT_DATE', 'PAGE_NUMBER', 'SIGNATURE']],
        ['Shapes', ['RECTANGLE', 'ELLIPSE', 'TRIANGLE', 'POLYGON', 'ARROW', 'LINE', 'DIVIDER', 'CALLOUT']],
        ['Codes', ['QR_CODE', 'BARCODE']]
      ] as [string, string[]][]).map(([group, types]) => (
        <details key={group} open={group === 'Content' || group === 'Shapes'}>
          <summary className="pal-group">{group}</summary>
          {types.filter((t) => t === 'VALUE' || (ELEMENT_TYPES as readonly string[]).includes(t)).map((t) => (
            <PaletteItem key={t} id={`new-el:${t}`} label={typeName(t)} iconSvg={ELEMENT_ICON_SVGS[t]} />
          ))}
        </details>
      ))}
      <details open>
        <summary className="pal-group">Whole page</summary>
        <PaletteItem id="new-page:WATERMARK" label="Watermark" iconSvg={ELEMENT_ICON_SVGS.WATERMARK} />
      </details>
      {blocks.length > 0 && (
        <>
          <h3>Blocks</h3>
          {blocks.map((b) => (
            <div className="block-item" key={b.ID}>
              <PaletteItem id={`new-block:${b.ID}`} label={b.name} />
              {onDeleteBlock && (
                <button className="icon danger" title="Delete block" onClick={() => onDeleteBlock(b.ID)}>×</button>
              )}
            </div>
          ))}
        </>
      )}
      <p className="palette-hint">
        Drag a section onto the sheet, then drop elements into it. Save any section as a reusable
        block from its properties.
      </p>
    </aside>
  );
}