import { useDraggable } from '@dnd-kit/core';
import type { Block } from '../core/types';
import { ELEMENT_TYPES, WINDOW_TYPES } from '../core/types';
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

/** Proper display names for types where the generic title-casing is wrong. */
const LABEL_OVERRIDES: Record<string, string> = {
  QR_CODE: 'QR Code',
  BARCODE: 'Barcode',
  PAGE_NUMBER: 'Page Number',
  PAGE_BORDER: 'Page Border',
  CURRENT_DATE: 'Current Date',
  FREE_SECTION: 'Free Section',
  VALUE: 'Value'
};

const pretty = (s: string) =>
  LABEL_OVERRIDES[s] ?? (s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' '));

export function Palette({
  readOnly,
  blocks = [],
  onDeleteBlock
}: {
  readOnly: boolean;
  blocks?: Block[];
  onDeleteBlock?: (id: string) => void;
}) {
  if (readOnly) {
    return (
      <aside className="palette">
        <h3>Windows</h3>
        <p className="palette-hint">
          This version is published and locked. Create a new draft version to edit the layout.
        </p>
      </aside>
    );
  }
  return (
    <aside className="palette">
      <h3>Windows</h3>
      {WINDOW_TYPES.map((t) => (
        <PaletteItem
          key={t}
          id={`new-window:${t}`}
          label={pretty(t)}
          iconSvg={WINDOW_ICON_SVGS[t]}
        />
      ))}

      <h3>Document</h3>

      <PaletteItem
        id="new-page:WATERMARK"
        label="Watermark"
        iconSvg={ELEMENT_ICON_SVGS.WATERMARK}
      />

      {([
        [
          'Content',
          [
            'TEXT',
            'VALUE',
            'IMAGE',
            'CURRENT_DATE',
            'PAGE_NUMBER',
            'SIGNATURE'
          ]
        ],
        [
          'Shapes',
          [
            'RECTANGLE',
            'ELLIPSE',
            'TRIANGLE',
            'POLYGON',
            'ARROW',
            'LINE',
            'DIVIDER',
            'CALLOUT'
          ]
        ],
        [
          'Codes',
          ['QR_CODE', 'BARCODE']
        ]
      ] as [string, string[]][]).map(([group, types]) => (
        <details key={group} open={group === 'Content' || group === 'Shapes'}>
          <summary className="pal-group">{group}</summary>
          {types.filter((t) => t === 'VALUE' || (ELEMENT_TYPES as readonly string[]).includes(t)).map((t) => (
            <PaletteItem key={t} id={`new-el:${t}`} label={pretty(t)} iconSvg={ELEMENT_ICON_SVGS[t]} />
          ))}
        </details>
      ))}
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
        Drag Watermark anywhere onto the sheet.
        Other content belongs inside a window.
        Save any window as a reusable block from
        its properties.
      </p>
    </aside>
  );
}