import { useDraggable } from '@dnd-kit/core';
import { memo, useMemo, useState } from 'react';
import { lockedBecause } from '../core/api';
import { buildBlock, READY_BLOCKS, type ReadyBlock } from '../core/blocks';
import { t } from '../core/i18n';
import { iconName } from '../core/kit';
import { useSheet } from '../core/sheet';
import type { Block, Layout, LayoutWindow, PaletteType } from '../core/types';
import { typeName } from '../core/types';
import { houseOf } from '../utils/house';
import { IconGrid, TYPE_ICONS } from './Inspector';
import { SectionPicture } from './StaticSection';
import { confirmDialog, Group, Hint, Icon, IconButton, SearchInput, type IconName } from './ui';

/** Everything that can be put on the page. A click adds it, dragging places it. */

export const TILE_WIDTH = 226;

function useTile(id: string, onInsert: (id: string) => void) {
  const { setNodeRef, listeners } = useDraggable({ id });
  return { ref: setNodeRef, ...listeners, onClick: () => onInsert(id) };
}
function Tile({ id, icon, label, tip, onInsert }: { id: string; icon: IconName; label: string; tip?: string; onInsert: (id: string) => void }) {
  return <button type="button" className="tile" data-tip={tip} {...useTile(id, onInsert)}><Icon name={icon} size={18} /><span>{label}</span></button>;
}
function IconTile({ name, path, onInsert }: { name: string; path: string; onInsert: (id: string) => void }) {
  return <button type="button" aria-label={iconName(name)} data-tip={iconName(name)} {...useTile(`new-icon:${name}`, onInsert)}><Icon path={path} size={19} /></button>;
}
const BlockTile = memo(function BlockTile({ block, layout, font, onInsert }: { block: ReadyBlock; layout: Layout; font?: string; onInsert: (id: string) => void }) {
  const sheet = useSheet();
  // only the colours and the size of the page change how a block looks
  const built = useMemo(() => buildBlock(block, { ...layout, windows: [] }, { font }), [block, layout.theme, layout.page, font]); // eslint-disable-line react-hooks/exhaustive-deps
  return <button type="button" className="block-tile" {...useTile(`new-ready:${block.key}`, onInsert)}><SectionPicture win={{ ...built.window, x: 0, y: 0 } as LayoutWindow} data={built.data} sheet={sheet} width={TILE_WIDTH - 18} maxHeight={74} /><span>{t(block.label)}</span></button>;
});
function SavedTile({ block, onInsert, onDelete }: { block: Block; onInsert: (id: string) => void; onDelete: () => void }) {
  const sheet = useSheet(), win = useMemo(() => { try { return JSON.parse(block.windowJson) as LayoutWindow; } catch { return null; } }, [block.windowJson]);
  return (
    <div className="saved-tile">
      <button type="button" className="block-tile" {...useTile(`new-block:${block.ID}`, onInsert)}>{win && <SectionPicture win={win} data={{}} sheet={{ ...sheet, names: true }} width={TILE_WIDTH - 18} maxHeight={60} />}<span>{block.name}</span></button>
      <IconButton icon="trash" size={14} danger label={t('Delete this block')} onClick={onDelete} />
    </div>
  );
}

interface Entry { id: string; icon: IconName; label: string; words?: string; tip?: string }
const el = (type: PaletteType, words = ''): Entry => ({ id: `new-el:${type}`, icon: type === 'VALUE' ? 'field' : TYPE_ICONS[type], label: typeName(type), words });
const GROUPS: { id: string; title: string; entries: Entry[]; closed?: boolean }[] = [
  { id: 'add-content', title: 'Content', entries: [
    el('TEXT', 'heading title paragraph überschrift absatz'), el('VALUE', 'field data feld daten variable'), el('IMAGE', 'picture logo photo bild foto'), { id: 'new-window:TABLE', icon: 'table', label: 'Table', words: 'items positions rows positionen artikel' },
    { id: 'new-window:SUBFORM', icon: 'list', label: 'Repeating list', words: 'cards entries loop karten einträge', tip: 'One free design for each entry of a list, e.g. cards with pictures' }, el('QR_CODE', 'giro link scan'), el('BARCODE', 'ean code128 scan'), el('CALLOUT', 'hint info hinweis'), el('SIGNATURE', 'sign unterschrift'), el('CURRENT_DATE', 'today heute datum'), el('PAGE_NUMBER', 'seite')
  ] },
  { id: 'add-shapes', title: 'Lines and shapes', entries: [el('LINE', 'rule strich'), el('DIVIDER', 'separator trennlinie'), el('RECTANGLE', 'box area fläche kasten'), el('ELLIPSE', 'oval kreis'), el('TRIANGLE', 'dreieck'), el('POLYGON', 'hexagon vieleck'), el('ARROW', 'pfeil')] },
  { id: 'add-sections', title: 'Empty sections', closed: true, entries: [
    { id: 'new-window:HEADER', icon: 'header', label: 'Header', words: 'kopfzeile letterhead', tip: 'At the top of every page' }, { id: 'new-window:FOOTER', icon: 'footer', label: 'Footer', words: 'fußzeile', tip: 'At the bottom of every page' },
    { id: 'new-window:FREE_SECTION', icon: 'section', label: 'Free section', words: 'area container bereich', tip: 'Holds things together that belong together' }, { id: 'new-window:TOTALS', icon: 'totals', label: 'Totals', words: 'sum summe', tip: 'After the last row of a table' }
  ] },
  { id: 'add-page', title: 'On every page', closed: true, entries: [
    { id: 'new-page:PICTURE', icon: 'image', label: 'Letterhead', words: 'background stationery briefpapier hintergrund', tip: 'Your existing letterhead as a picture behind everything' },
    { id: 'new-page:WATERMARK', icon: 'watermark', label: 'Watermark', words: 'draft copy entwurf kopie', tip: 'A light text over every page, such as DRAFT' }, { id: 'new-page:BORDER', icon: 'border', label: 'Frame', words: 'page border rahmen', tip: 'A line around every page' }
  ] }
];
const BLOCK_GROUPS: ReadyBlock['group'][] = ['Top of the page', 'Addresses and data', 'Tables and totals', 'Closing'];

export function AddPanel({ layout, blocks, readOnly, locked, onInsert, onDeleteBlock, onKey, onNewVersion }: {
  layout: Layout; blocks: Block[]; readOnly: boolean; /** visitor without a key */ locked: boolean; onInsert: (id: string) => void; onDeleteBlock: (b: Block) => void; onKey: () => void; onNewVersion: () => void;
}) {
  const [q, setQ] = useState(''), s = q.trim().toLowerCase(), spent = lockedBecause() === 'spent', font = houseOf(layout).font;
  if (readOnly) {
    return (
      <div className="panel-note">
        <Icon name="lock" size={22} />
        <h3>{spent ? t('All PDFs of this key are used') : locked ? t('This is an example to look at') : t('This version is published')}</h3>
        <p>{spent ? t('You can still look at your templates, but not change them.') : locked ? t('Click anything on the page to see how it is made, and open the preview to see the PDF. With a free key you can change everything and create your own documents.') : t('Published versions do not change, so your systems can rely on them. To edit, create a new version.')}</p>
        {!spent && <button type="button" className="btn primary" onClick={locked ? onKey : onNewVersion}><span>{locked ? t('Get a free key') : t('Edit as new version')}</span></button>}
      </div>
    );
  }
  const hit = (...texts: (string | undefined)[]) => !s || texts.some((x) => x?.toLowerCase().includes(s));
  const ready = READY_BLOCKS.filter((b) => hit(t(b.label), b.label, t(b.group))), groups = GROUPS.map((g) => ({ ...g, entries: g.entries.filter((e) => hit(t(e.label), e.label, e.words)) })).filter((g) => g.entries.length), mine = blocks.filter((b) => hit(b.name));
  const remove = async (b: Block) => { if (await confirmDialog({ title: t('Delete the block "{name}"?', { name: b.name }), text: t('Templates in which it was used stay as they are.'), yes: t('Delete'), danger: true })) onDeleteBlock(b); };
  const tiles = (g: (typeof groups)[number]) => <div className="tiles">{g.entries.map((e) => <Tile key={e.id} id={e.id} icon={e.icon} label={t(e.label)} tip={e.tip && t(e.tip)} onInsert={onInsert} />)}</div>;
  const icons = <div className="icon-tiles"><IconGrid q={s} render={(n, p) => <IconTile key={n} name={n} path={p} onInsert={onInsert} />} /></div>;
  return (
    <div className="add-panel">
      <div className="panel-search"><SearchInput value={q} onChange={setQ} placeholder={t('What do you want to add?')} /></div>
      <div className="panel-scroll">
        {s ? (
          <div className="search-results">
            {groups.map((g) => <div key={g.id}><h4>{t(g.title)}</h4>{tiles(g)}</div>)}
            {(ready.length > 0 || mine.length > 0) && <h4>{t('Ready-made blocks')}</h4>}
            {mine.map((b) => <SavedTile key={b.ID} block={b} onInsert={onInsert} onDelete={() => void remove(b)} />)}
            {ready.map((b) => <BlockTile key={b.key} block={b} layout={layout} font={font} onInsert={onInsert} />)}
            {icons}
          </div>
        ) : (
          <>
            <p className="panel-tip">{t('Click to add, or drag to where you want it.')}</p>
            <Group id={GROUPS[0].id} title={t(GROUPS[0].title)}>{tiles(groups[0])}</Group>
            <Group id="add-blocks" title={t('Ready-made blocks')} action={<Hint text={t('Complete sections with sample data. Everything in them can be changed afterwards.')} />}>
              {BLOCK_GROUPS.map((g) => <div key={g} className="block-group"><h4>{t(g)}</h4>{READY_BLOCKS.filter((b) => b.group === g).map((b) => <BlockTile key={b.key} block={b} layout={layout} font={font} onInsert={onInsert} />)}</div>)}
            </Group>
            {blocks.length > 0 && <Group id="add-mine" title={t('My blocks')} count={blocks.length}>{blocks.map((b) => <SavedTile key={b.ID} block={b} onInsert={onInsert} onDelete={() => void remove(b)} />)}</Group>}
            {groups.slice(1).map((g) => <Group key={g.id} id={g.id} title={t(g.title)} closed={g.closed}>{tiles(g)}</Group>)}
            <Group id="add-icons" title={t('Icons')} closed>{icons}</Group>
          </>
        )}
      </div>
    </div>
  );
}
