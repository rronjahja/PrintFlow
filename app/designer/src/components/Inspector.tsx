import type { Dispatch } from 'react';
import { useEffect, useState } from 'react';
import type { Notify } from '../core/notify';
import { t } from '../core/i18n';
import { iconName, useKit } from '../core/kit';
import { useSheet } from '../core/sheet';
import type { EditorAction, ItemRef, ZMove } from '../core/state';
import type { Theme } from '../core/theme';
import type { ElementType, Layout, LayoutElement, LayoutWindow, Selection, WindowType } from '../core/types';
import { BARCODE_GROUPS, BARCODE_HINTS, childrenOf, contentHeight, contentWidth, elementSize, isBoxed, isList, isTextual, layoutPages, mayGrow, pageDims, pageMargin, perRow, QR_EC_LEVELS, sectionName, SECTION_NAMES, SETTABLE_PROPS, typeName } from '../core/types';
import { round2 } from '../core/units';
import { alignBoxes, type AlignOp, type AlignTo, type MatchDim, type SpacingOp } from '../utils/align';
import { withNames, withoutDoc } from '../core/values';
import { listFields, rowFields, valueAt } from '../utils/fields';
import { couldFollow, flowLists, pageTop, startGrowing, stopGrowing } from '../utils/flow';
import { moveTo, ownSection } from '../utils/placing';
import { useCodeProblem } from './Art';
import { ColorField, FillField } from './ColorPicker';
import { RulesEditor, VisibleWhen } from './Conditions';
import { FieldInput, TextWithFields } from './FieldPicker';
import { FontSelect } from './FontSelect';
import { alignIcons, FormatControls } from './FormatControls';
import { PageSettings } from './PageSettings';
import { ManyRows, TableSettings } from './TableSettings';
import { Button, Dropdown, Field, Group, Hint, Icon, IconButton, NumberInput, openGroup, Popover, SearchInput, Segmented, Switch, TextInput, Toggles, type IconName, type MenuItem } from './ui';

/** The right panel: everything about what is selected, or about the page when nothing is. */

export const TYPE_ICONS: Record<ElementType | WindowType, IconName> = {
  TEXT: 'text', IMAGE: 'image', LINE: 'line', RECTANGLE: 'square', ELLIPSE: 'circle', TRIANGLE: 'triangle', POLYGON: 'hexagon', ARROW: 'arrow', DIVIDER: 'divider', CALLOUT: 'note', WATERMARK: 'watermark', SIGNATURE: 'signature',
  BACKGROUND: 'background', PAGE_BORDER: 'border', CURRENT_DATE: 'calendar', QR_CODE: 'qr', BARCODE: 'barcode', PAGE_NUMBER: 'hash', ICON: 'smile',
  HEADER: 'header', TABLE: 'table', TOTALS: 'totals', FOOTER: 'footer', SUBFORM: 'list', FREE_SECTION: 'section'
};

/** What an element is called in lists and headlines. */
export const elementLabel = (e: LayoutElement): string => e.name || (e.binding ? withoutDoc(e.binding) : isTextual(e.type) || e.type === 'CALLOUT' ? withNames(e.text ?? '').replace(/\s+/g, ' ').slice(0, 40) || t(typeName(e.type)) : e.type === 'ICON' && e.icon ? `${t('Icon')}: ${e.icon}` : t(typeName(e.type)));

export interface InspectorActions {
  select: (s: Selection) => void;
  duplicate: () => void;
  remove: () => void;
  arrange: (to: ZMove) => void;
  saveBlock: (w: LayoutWindow) => void;
  choosePicture: (windowId: string, elementId: string) => void;
  /** stacked elements of older templates get a position of their own */
  placeFreely: (windowId: string) => void;
  /** entries for the "..." menu */
  menu: () => MenuItem[];
}
interface Common { layout: Layout; sampleData: string; readOnly: boolean; dispatch: Dispatch<EditorAction>; page: number; actions: InspectorActions }

function Head({ icon, kind, name, placeholder, onName, readOnly, actions, parent }: { icon: IconName; kind: string; name?: string; placeholder?: string; onName?: (v: string | undefined) => void; readOnly: boolean; actions: InspectorActions; parent?: { label: string; run: () => void } }) {
  return (
    <div className="inspector-head">
      <span className="head-icon"><Icon name={icon} size={17} /></span>
      <div>
        {onName ? <input value={name ?? ''} placeholder={placeholder ?? kind} disabled={readOnly} aria-label={t('Name')} data-tip={readOnly ? undefined : t('Give it a name')} onChange={(e) => onName(e.target.value || undefined)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} /> : <b>{kind}</b>}
        {/* not the same word twice */}
        <small>{!readOnly && onName && !parent && (name || placeholder || kind) === kind ? t('Click to rename') : kind}{parent && <> {t('in')} <button type="button" className="link" onClick={parent.run}>{parent.label}</button></>}</small>
      </div>
      {!readOnly && <><IconButton icon="duplicate" label={t('Duplicate')} keys="Ctrl+D" onClick={actions.duplicate} /><IconButton icon="trash" danger label={t('Delete')} keys="Del" onClick={actions.remove} /></>}
      <Dropdown className="icon-btn" align="end" label={t('More')} button={<Icon name="more" />} items={actions.menu()} />
    </div>
  );
}

/* ── groups that several kinds of things share ──────────────────────────── */

const SIDES = [['left', 'o-left', 'Left'], ['center', 'o-center', 'Centered'], ['right', 'o-right', 'Right'], ['top', 'o-top', 'Top'], ['middle', 'o-middle', 'In the middle'], ['bottom', 'o-bottom', 'Bottom']] as const;
function AlignRow({ onAlign, disabled, tip }: { onAlign: (s: AlignOp) => void; disabled?: boolean; tip?: string }) {
  return <div className="align-row" role="group" aria-label={t('Align')}>{SIDES.map(([side, icon, label]) => <IconButton key={side} icon={icon} label={tip ? `${t(label)} (${tip})` : t(label)} disabled={disabled} onClick={() => onAlign(side)} />)}</div>;
}
function ArrangeRow({ onArrange, disabled }: { onArrange: (to: ZMove) => void; disabled?: boolean }) {
  return (
    <Field label={t('Order')} plain>
      <span className="icon-row">
        <IconButton icon="front" label={t('Bring to front')} keys="Ctrl+Shift+↑" disabled={disabled} onClick={() => onArrange('front')} />
        <IconButton icon="arrow-up" label={t('Bring forward')} keys="Ctrl+↑" disabled={disabled} onClick={() => onArrange('forward')} />
        <IconButton icon="arrow-down" label={t('Send backward')} keys="Ctrl+↓" disabled={disabled} onClick={() => onArrange('backward')} />
        <IconButton icon="behind" label={t('Send to back')} keys="Ctrl+Shift+↓" disabled={disabled} onClick={() => onArrange('back')} />
      </span>
    </Field>
  );
}

type Patch = (p: Partial<LayoutElement>) => void;
function BorderFields({ el, patch, theme, off, radius, label }: { el: Partial<LayoutElement>; patch: Patch; theme?: Theme; off: boolean; radius?: boolean; label?: string }) {
  return (
    <>
      <Field label={label ?? t('Border')}><NumberInput value={el.borderWidth ?? 0} suffix="pt" min={0} max={50} step={0.5} disabled={off} label={t('Border width')} onChange={(v) => patch({ borderWidth: v || undefined, ...(v && !el.borderColor ? { borderColor: theme?.colors?.line ? '@line' : '#333333' } : {}) })} />{(el.borderWidth ?? 0) > 0 && <ColorField value={el.borderColor} usual="#333333" theme={theme} disabled={off} onChange={(v) => patch({ borderColor: v })} />}</Field>
      {(el.borderWidth ?? 0) > 0 && <LineStyle value={el.borderStyle} off={off} double={false} onChange={(v) => patch({ borderStyle: v })} />}
      {radius && <Field label={t('Rounded corners')}><NumberInput value={el.cornerRadius ?? 0} length min={0} max={500} disabled={off} onChange={(v) => patch({ cornerRadius: v || undefined })} /></Field>}
    </>
  );
}
function LineStyle({ value, onChange, off, double = true }: { value: LayoutElement['lineStyle']; onChange: (v: LayoutElement['lineStyle']) => void; off: boolean; double?: boolean }) {
  const line = (d?: string) => `M1 5h22${d ?? ''}`;
  return (
    <Field label={t('Line style')} plain>
      <span className="segmented line-styles" role="radiogroup">{([['solid', undefined, 'Solid'], ['dashed', '5 3', 'Dashed'], ['dotted', '0.1 3.5', 'Dotted'], ...(double ? [['double', undefined, 'Double']] : [])] as [NonNullable<LayoutElement['lineStyle']>, string | undefined, string][]).map(([k, dash, name]) => (
        <button key={k} type="button" role="radio" aria-checked={(value ?? 'solid') === k} className={(value ?? 'solid') === k ? 'on' : ''} disabled={off} aria-label={t(name)} data-tip={t(name)} onClick={() => onChange(k === 'solid' ? undefined : k)}>
          <svg width="24" height="10"><path d={k === 'double' ? 'M1 3.500h22M1 6.500h22' : line()} stroke="currentColor" strokeWidth={k === 'double' ? 1.1 : 1.8} strokeDasharray={dash} strokeLinecap={k === 'dotted' ? 'round' : undefined} /></svg>
        </button>
      ))}</span>
    </Field>
  );
}
function Opacity({ value, fallback = 1, patch, off }: { value: number | undefined; fallback?: number; patch: Patch; off: boolean }) {
  const v = Math.round((value ?? fallback) * 100);
  return <Field label={t('Opacity')}><input type="range" min={0} max={100} step={1} value={v} disabled={off} onChange={(e) => patch({ opacity: Number(e.target.value) === fallback * 100 ? undefined : Number(e.target.value) / 100 })} /><span className="fixed-num"><NumberInput value={v} suffix="%" min={0} max={100} disabled={off} label={t('Opacity')} onChange={(n) => patch({ opacity: n === undefined || n === fallback * 100 ? undefined : n / 100 })} /></span></Field>;
}

/** Font, size, colour and alignment; for one text or for many at once. */
function TextStyle({ list, patch, theme, fonts, onFonts, off }: { list: LayoutElement[]; patch: Patch; theme?: Theme; fonts: Layout['fonts']; onFonts: (f: NonNullable<Layout['fonts']>) => void; off: boolean }) {
  const [more, setMore] = useState(false);
  const same = <K extends keyof LayoutElement>(k: K): LayoutElement[K] | undefined => (list.every((e) => e[k] === list[0][k]) ? list[0][k] : undefined), mixed = (k: keyof LayoutElement) => list.some((e) => e[k] !== list[0][k]);
  const all = (ok: (e: LayoutElement) => boolean) => list.every(ok), types = (...names: ElementType[]) => all((e) => names.includes(e.type));
  const text = all((e) => isTextual(e.type)), plain = text && all((e) => e.label === undefined), size = same('fontSize') ?? (mixed('fontSize') ? undefined : types('DIVIDER', 'SIGNATURE') ? 8 : types('WATERMARK') ? undefined : 10);
  return (
    <>
      <Field label={t('Font')}><FontSelect value={same('fontFamily')} mixed={mixed('fontFamily')} fonts={fonts} disabled={off} onChange={(v) => patch({ fontFamily: v })} onFonts={onFonts} /></Field>
      <Field label={t('Size')}><NumberInput value={size} suffix="pt" min={3} max={400} step={types('WATERMARK') ? 2 : 0.5} placeholder={mixed('fontSize') ? t('Several') : t('automatic')} disabled={off} clear={types('WATERMARK')} label={t('Font size')} onChange={(v) => patch({ fontSize: v })} /><ColorField value={same('color')} theme={theme} text disabled={off} none={mixed('color') ? t('Several') : t('Black')} usual={mixed('color') ? undefined : '#111111'} label={t('Text color')} onChange={(v) => patch({ color: v })} /></Field>
      {(text || types('CALLOUT', 'WATERMARK')) && (
        <Field label={t('Style')} plain>
          <Toggles disabled={off} items={[
            { icon: 'bold', label: t('Bold'), keys: 'Ctrl+B', on: all((e) => e.bold ?? e.type === 'WATERMARK'), onChange: (v) => patch({ bold: v ? (types('WATERMARK') ? undefined : true) : types('WATERMARK') ? false : undefined }) },
            ...(types('WATERMARK') ? [] : [{ icon: 'italic' as const, label: t('Italic'), keys: 'Ctrl+I', on: all((e) => !!e.italic), onChange: (v: boolean) => patch({ italic: v || undefined }) }]),
            ...(plain ? [{ icon: 'underline' as const, label: t('Underlined'), keys: 'Ctrl+U', on: all((e) => !!e.underline), onChange: (v: boolean) => patch({ underline: v || undefined }) }, { icon: 'strike' as const, label: t('Crossed out'), on: all((e) => !!e.strike), onChange: (v: boolean) => patch({ strike: v || undefined }) }] : [])
          ]} />
        </Field>
      )}
      {(plain || types('CALLOUT')) && <Field label={t('Alignment')} plain><Segmented disabled={off} value={mixed('alignment') ? undefined : same('alignment') ?? 'left'} onChange={(a) => patch({ alignment: a === 'left' ? undefined : a })} options={(['left', 'center', 'right', ...(text || types('CALLOUT') ? ['justify' as const] : [])] as const).map((a) => ({ value: a, icon: alignIcons[a], tip: t(a === 'left' ? 'Left' : a === 'center' ? 'Centered' : a === 'right' ? 'Right' : 'Justified') }))} /></Field>}
      {plain && (
        <>
          <button type="button" className="more-toggle" aria-expanded={more} onClick={() => setMore((m) => !m)}><Icon name={more ? 'down' : 'right'} size={13} />{t('Spacing and long texts')}</button>
          {more && (
            <>
              <Field label={t('Line spacing')}><NumberInput value={same('lineHeight') ?? (mixed('lineHeight') ? undefined : 1.5)} suffix="×" min={0.7} max={5} step={0.1} disabled={off} onChange={(v) => patch({ lineHeight: v === 1.5 ? undefined : v })} /></Field>
              <Field label={t('Letter spacing')}><NumberInput value={same('letterSpacing') ?? 0} suffix="pt" min={-5} max={50} step={0.25} disabled={off} onChange={(v) => patch({ letterSpacing: v || undefined })} /></Field>
              <Field label={t('If too long')} hint={t('"Smaller first" reduces the font size by up to 4 pt. If that is not enough, the text continues in further lines and everything below it moves down.')}>
                <select value={same('overflow') ?? 'shrink'} disabled={off} onChange={(e) => patch({ overflow: e.target.value === 'shrink' ? undefined : e.target.value as LayoutElement['overflow'] })}><option value="shrink">{t('Smaller first, then more lines')}</option><option value="wrap">{t('More lines')}</option><option value="cut">{t('Cut it with "…"')}</option></select>
              </Field>
            </>
          )}
        </>
      )}
    </>
  );
}

/** Position on the page, whatever section the element is in. */
function ElementPosition({ win, el, ...c }: Common & { win: LayoutWindow; el: LayoutElement }) {
  const { layout, dispatch, page, readOnly: off, actions } = c, s = elementSize(el), auto = isTextual(el.type) && !(isBoxed(el) && el.height), patch: Patch = (p) => dispatch({ type: 'update-element', windowId: win.id, elementId: el.id, patch: p });
  const go = (x: number, y: number) => { const a = moveTo(layout, page, win.id, el.id, x, y); if (a) { dispatch(a); if (a.type === 'update-items') actions.select({ kind: 'element', windowId: a.elements![0].to!, elementId: el.id }); } };
  /** Settings that an automatic section cannot have for one of its elements alone. */
  const alone = (p: Partial<LayoutWindow>) => { const a = ownSection(layout, page, win.id, el.id, p); if (a) { dispatch(a); if (a.type === 'update-items') actions.select({ kind: 'element', windowId: a.elements![0].to!, elementId: el.id }); } };
  if (typeof el.x !== 'number' || typeof el.y !== 'number') {
    return <div className="notice"><Icon name="info" /><div>{t('The elements of this section are stacked one below the other.')}<br /><button type="button" className="link" disabled={off} onClick={() => actions.placeFreely(win.id)}>{t('Place them freely')}</button></div></div>;
  }
  const d = pageDims(layout), m = pageMargin(layout), top = pageTop(win, d.height), x = win.x + el.x, y = win.y + el.y;
  const area = win.auto ? { x: m.left, y: top + m.top, w: d.width - m.left - m.right, h: d.height - m.top - m.bottom } : { x: win.x, y: win.y, w: contentWidth(win), h: contentHeight(win) };
  const maxW = win.auto ? d.width - x : contentWidth(win) - el.x, maxH = win.auto ? d.height - (y - top) : contentHeight(win) - el.y;
  return (
    <>
      <div className="quad">
        <NumberInput icon="X" length value={x} min={0} disabled={off} label={t('Distance from the left edge of the page')} onChange={(v) => v !== undefined && go(v, y)} />
        <NumberInput icon="Y" length value={round2(y - top)} min={0} disabled={off} label={t('Distance from the upper edge of the page')} onChange={(v) => v !== undefined && go(x, v + top)} />
        <NumberInput icon={t('W')} length value={el.type === 'LINE' && el.orientation === 'vertical' ? undefined : s.w} min={1} max={Math.max(1, maxW)} disabled={off || (el.type === 'LINE' && el.orientation === 'vertical')} label={t('Width')} onChange={(v) => patch({ width: v })} />
        <NumberInput icon={t('H')} length value={auto || (el.type === 'LINE' && el.orientation !== 'vertical') ? undefined : s.h} min={0} max={Math.max(1, maxH)} placeholder={auto ? t('auto') : '–'} disabled={off || auto || (el.type === 'LINE' && el.orientation !== 'vertical')} label={t('Height')} onChange={(v) => patch({ height: v })} />
      </div>
      <Field label={t('Align')} plain><AlignRow tip={win.auto ? t('within the margins') : t('within the section')} disabled={off} onAlign={(side) => go(side === 'left' ? area.x : side === 'center' ? area.x + (area.w - s.w) / 2 : side === 'right' ? area.x + area.w - s.w : x, side === 'top' ? area.y : side === 'middle' ? area.y + (area.h - s.h) / 2 : side === 'bottom' ? area.y + area.h - s.h : y)} /></Field>
      {el.type !== 'WATERMARK' && <Field label={t('Rotation')}><NumberInput value={el.rotation ?? 0} suffix="°" min={-360} max={360} disabled={off} onChange={(v) => patch({ rotation: v || undefined })} /><IconButton icon="rotate" label={t('Turn by 90°')} disabled={off} onClick={() => patch({ rotation: (((el.rotation ?? 0) + 90 + 180) % 360) - 180 || undefined })} /></Field>}
      <ArrangeRow disabled={off} onArrange={actions.arrange} />
      {win.auto && <PrintWhere win={win} layout={layout} disabled={off} onChange={(p) => alone({ ...p, page: p.repeatOnEveryPage || page < 2 ? undefined : page })} />}
      {win.auto && mayGrow(win) && !win.lastPageOnly && !couldFollow(layout, win) && <KeepsPlace win={win} disabled={off} onChange={alone} />}
    </>
  );
}

/* ── one element ────────────────────────────────────────────────────────── */

const PAGE_TEXTS = ['Page {{page}} of {{pages}}', '{{page}} / {{pages}}', '{{page}}'];

function IconChoice({ value, onChange, off }: { value?: string; onChange: (v: string) => void; off: boolean }) {
  const kit = useKit(), [anchor, setAnchor] = useState<HTMLElement | null>(null), [open, setOpen] = useState(false), [q, setQ] = useState(''), path = Object.values(kit.icons).find((g) => value && g[value])?.[value!];
  return (
    <>
      <button ref={setAnchor} type="button" className="icon-choice" disabled={off} aria-expanded={open} onClick={() => setOpen((o) => !o)}>{path && <Icon path={path} size={20} />}<span>{value ?? 'star'}</span><Icon name="down" size={13} /></button>
      {open && <Popover anchor={anchor} onClose={() => setOpen(false)} width={274}><div className="icon-pop"><SearchInput value={q} onChange={setQ} placeholder={t('Search the icons')} /><IconGrid q={q} value={value} onPick={(n) => { onChange(n); setOpen(false); }} /></div></Popover>}
    </>
  );
}
export function IconGrid({ q, value, onPick, render }: { q: string; value?: string; onPick?: (name: string) => void; render?: (name: string, path: string) => React.ReactNode }) {
  const kit = useKit(), s = q.trim().toLowerCase();
  const groups = Object.entries(kit.icons).map(([g, list]) => [g, Object.entries(list).filter(([n]) => !s || n.includes(s) || iconName(n).toLowerCase().includes(s) || t(g).toLowerCase().includes(s))] as const).filter(([, l]) => l.length);
  return <>{groups.map(([g, list]) => <div key={g}><h4>{t(g)}</h4><div className="icon-grid">{list.map(([n, p]) => render?.(n, p) ?? <button key={n} type="button" className={value === n ? 'on' : ''} aria-label={iconName(n)} data-tip={iconName(n)} onClick={() => onPick?.(n)}><Icon path={p} size={19} /></button>)}</div></div>)}{!groups.length && <p className="group-note">{t('No icon is called like that.')}</p>}</>;
}

function ElementSettings({ win, el, ...c }: Common & { win: LayoutWindow; el: LayoutElement }) {
  const { layout, sampleData, readOnly: off, dispatch, actions } = c, theme = layout.theme, sheet = useSheet();
  const patch: Patch = (p) => dispatch({ type: 'update-element', windowId: win.id, elementId: el.id, patch: p });
  const fields = rowFields(sampleData, win), type = el.type, inList = win.type === 'SUBFORM';
  const sample = el.binding ? valueAt(sampleData, inList ? `${win.binding}[].${el.binding}` : el.binding) : undefined;
  const onFonts = (f: NonNullable<Layout['fonts']>) => dispatch({ type: 'set-fonts', fonts: f });
  const scope = inList ? (() => { const v = valueAt(sampleData, `${win.binding}[]`); return v ?? {}; })() : sheet.data;
  const source = (
    <Field label={t('Content')} plain><Segmented disabled={off} value={el.binding !== undefined ? 'field' : 'text'} onChange={(v) => patch(v === 'field' ? { binding: fields.find((f) => !f.preview.startsWith('http'))?.path ?? 'text1' } : { binding: undefined, text: el.text || (sample !== undefined ? String(sample) : undefined) })} options={[{ value: 'text', label: t('Own text') }, { value: 'field', label: t('Field of the data') }]} /></Field>
  );
  const fieldInput = <Field label={t('Field')}><FieldInput value={el.binding} fields={fields} disabled={off} onChange={(v) => v && patch({ binding: v })} /></Field>;
  return (
    <>
      <Head icon={TYPE_ICONS[type]} kind={t(el.binding && type === 'TEXT' ? 'Data field' : typeName(type))} name={el.name} placeholder={elementLabel(el)} readOnly={off} actions={actions} onName={(v) => patch({ name: v })} parent={win.auto ? undefined : { label: win.name || t(sectionName(win)), run: () => actions.select({ kind: 'window', windowId: win.id }) }} />

      {/* ── what it shows ── */}
      {type === 'TEXT' && (
        <Group id="el-content" title={t('Content')}>
          {source}
          {el.binding === undefined ? <TextWithFields value={el.text} fields={fields} disabled={off} rows={Math.min(8, Math.max(3, (el.text ?? '').split('\n').length))} placeholder={t('Write something …')} onChange={(v) => patch({ text: v })} /> : (
            <>{fieldInput}<FormatControls value={el} sample={sample} disabled={off} patch={(p) => patch(p as Partial<LayoutElement>)} /></>
          )}
          <Switch checked={el.label !== undefined} disabled={off} label={t('Description on the left')} hint={t('Shows a word on the left and the value on the right, on one line, e.g. "Date … 14.01.2027".')} onChange={(v) => patch({ label: v ? t('Description') : undefined, ...(v && !el.width ? { width: 180 } : {}) })} />
          {el.label !== undefined && <Field label={t('Description')}><TextInput value={el.label} disabled={off} onChange={(v) => patch({ label: v ?? '' })} /><ColorField value={el.labelColor} theme={theme} none={t('Gray')} usual="#555555" disabled={off} onChange={(v) => patch({ labelColor: v })} /></Field>}
        </Group>
      )}
      {type === 'CURRENT_DATE' && <Group id="el-content" title={t('Content')}><p className="group-note">{t('The day on which the PDF is created.')}</p><FormatControls value={el} only="date" disabled={off} patch={(p) => patch(p as Partial<LayoutElement>)} /></Group>}
      {type === 'PAGE_NUMBER' && (
        <Group id="el-content" title={t('Content')}>
          <div className="text-choices">{PAGE_TEXTS.map((x) => <button key={x} type="button" disabled={off} className={(el.text ?? PAGE_TEXTS[0]) === t(x) || el.text === x ? 'on' : ''} onClick={() => patch({ text: t(x) })}>{t(x).replace(/\{\{page\}\}/g, '1').replace(/\{\{pages\}\}/g, '3')}</button>)}</div>
          <TextWithFields value={el.text ?? PAGE_TEXTS[0]} fields={[]} rows={2} disabled={off} onChange={(v) => patch({ text: v })} />
        </Group>
      )}
      {type === 'CALLOUT' && <Group id="el-content" title={t('Content')}>{source}{el.binding === undefined ? <TextWithFields value={el.text} fields={fields} disabled={off} onChange={(v) => patch({ text: v })} /> : fieldInput}</Group>}
      {type === 'WATERMARK' && <Group id="el-content" title={t('Content')}>{source}{el.binding === undefined ? <Field label={t('Text')}><TextInput value={el.text} placeholder="DRAFT" disabled={off} onChange={(v) => patch({ text: v })} /></Field> : fieldInput}<Field label={t('Angle')}><NumberInput value={el.angle ?? -30} suffix="°" min={-180} max={180} disabled={off} onChange={(v) => patch({ angle: v })} /></Field></Group>}
      {type === 'DIVIDER' && <Group id="el-content" title={t('Content')}><Field label={t('Title')}><TextInput value={el.label} disabled={off} placeholder={t('without')} onChange={(v) => patch({ label: v })} /></Field><Field label={t('Behind the title')}><ColorField value={el.labelBackground} theme={theme} none={t('White')} usual="#ffffff" disabled={off} onChange={(v) => patch({ labelBackground: v })} /></Field></Group>}
      {type === 'SIGNATURE' && (
        <Group id="el-content" title={t('Content')}>
          <Field label={t('Below the line')}><TextInput value={el.label} placeholder="Signature" disabled={off} onChange={(v) => patch({ label: v })} /></Field>
          <Switch checked={!!el.showDate} disabled={off} label={t('Second line for the date')} onChange={(v) => patch({ showDate: v || undefined })} />
          {el.showDate && <Field label={t('Below it')}><TextInput value={el.dateLabel} placeholder="Date" disabled={off} onChange={(v) => patch({ dateLabel: v })} /></Field>}
        </Group>
      )}
      {type === 'IMAGE' && <PictureSettings {...c} win={win} el={el} patch={patch} fields={fields} />}
      {type === 'ICON' && <Group id="el-content" title={t('Icon')}><Field label={t('Icon')}><IconChoice value={el.icon} off={off} onChange={(v) => patch({ icon: v })} /></Field><Field label={t('Color')}><ColorField value={el.color} theme={theme} disabled={off} onChange={(v) => patch({ color: v })} /></Field><Field label={t('Fill')}><FillField value={el.fill} theme={theme} none={t('None')} disabled={off} onChange={(v) => patch({ fill: v })} /></Field><Field label={t('Line width')}><NumberInput value={el.thickness ?? 2} min={0.5} max={4} step={0.25} disabled={off} onChange={(v) => patch({ thickness: v === 2 ? undefined : v })} /></Field><Opacity value={el.opacity} patch={patch} off={off} /></Group>}
      {(type === 'QR_CODE' || type === 'BARCODE') && <CodeSettings el={el} patch={patch} fields={fields} off={off} scope={scope} source={source} fieldInput={fieldInput} />}

      {/* ── how it looks ── */}
      {(isTextual(type) || ['CALLOUT', 'WATERMARK', 'DIVIDER', 'SIGNATURE'].includes(type)) && (
        <Group id="el-text" title={t('Text')}>
          <TextStyle list={[el]} patch={patch} theme={theme} fonts={layout.fonts} onFonts={onFonts} off={off} />
          {type === 'SIGNATURE' && <Field label={t('Color below')}><ColorField value={el.labelColor} theme={theme} none={t('Gray')} usual="#6b7280" disabled={off} onChange={(v) => patch({ labelColor: v })} /></Field>}
          {(type === 'WATERMARK' || isTextual(type)) && el.label === undefined && <Opacity value={el.opacity} fallback={type === 'WATERMARK' ? 0.14 : 1} patch={patch} off={off} />}
        </Group>
      )}
      {type === 'TEXT' && el.label === undefined && (
        <Group id="el-box" title={t('Box around the text')} closed={!isBoxed(el)}>
          <Field label={t('Background')}><FillField value={el.fill} theme={theme} none={t('None')} disabled={off} onChange={(v) => patch({ fill: v, ...(v && el.padding === undefined ? { padding: 6 } : {}) })} /></Field>
          <BorderFields el={el} patch={(p) => patch({ ...p, ...(p.borderWidth && el.padding === undefined ? { padding: 6 } : {}) })} theme={theme} off={off} radius />
          <Field label={t('Inner spacing')}><NumberInput value={el.padding ?? 0} length min={0} max={200} disabled={off} onChange={(v) => patch({ padding: v || undefined })} /></Field>
          <Field label={t('Height')} hint={t('Empty: as high as the text. With a height the text can stand at the top, in the middle or at the bottom.')}><NumberInput value={isBoxed(el) ? el.height : undefined} length min={4} clear placeholder={t('automatic')} disabled={off} onChange={(v) => patch({ height: v, ...(v && !isBoxed(el) ? { valign: 'top' } : {}) })} /></Field>
          <Field label={t('Text position')} plain><Segmented disabled={off} value={el.valign ?? 'top'} onChange={(v) => patch({ valign: v, ...(el.height ? {} : { height: round2(elementSize(el).h + 12) }) })} options={[{ value: 'top', icon: 'v-top', tip: t('Top') }, { value: 'middle', icon: 'v-middle', tip: t('In the middle') }, { value: 'bottom', icon: 'v-bottom', tip: t('Bottom') }]} /></Field>
        </Group>
      )}
      {['RECTANGLE', 'ELLIPSE', 'TRIANGLE', 'POLYGON', 'ARROW', 'CALLOUT'].includes(type) && (
        <Group id="el-shape" title={type === 'CALLOUT' ? t('Box') : t('Shape')}>
          <Field label={t('Fill')}><FillField value={el.fill ?? (type === 'ARROW' ? el.color : undefined)} theme={theme} none={type === 'ARROW' || type === 'CALLOUT' ? undefined : t('None')} disabled={off} onChange={(v) => patch({ fill: v, ...(type === 'ARROW' ? { color: undefined } : {}) })} /></Field>
          <BorderFields el={el} patch={patch} theme={theme} off={off} radius={type === 'RECTANGLE' || type === 'CALLOUT'} />
          {(type === 'TRIANGLE' || type === 'ARROW') && <Field label={t('Points to')} plain><Segmented disabled={off} value={el.direction ?? (type === 'ARROW' ? 'right' : 'up')} onChange={(d) => patch({ direction: d, ...(type === 'ARROW' && ['up', 'down'].includes(d) !== ['up', 'down'].includes(el.direction ?? 'right') ? { width: el.height, height: el.width } : {}) })} options={([['up', '↑', 'Up'], ['right', '→', 'Right'], ['down', '↓', 'Down'], ['left', '←', 'Left']] as const).map(([value, label, tip]) => ({ value, label, tip: t(tip) }))} /></Field>}
          {type === 'POLYGON' && <Field label={t('Corners')}><NumberInput value={el.sides ?? 6} min={3} max={24} disabled={off} onChange={(v) => patch({ sides: Math.round(v ?? 6) })} /></Field>}
          {type === 'ARROW' && <><Field label={t('Shaft')}><NumberInput value={el.thickness ?? (['up', 'down'].includes(el.direction ?? '') ? el.width ?? 0 : el.height ?? 0) * 0.4} length min={0.5} disabled={off} onChange={(v) => patch({ thickness: v })} /></Field><Field label={t('Head')}><NumberInput value={el.headSize ?? (['up', 'down'].includes(el.direction ?? '') ? el.height ?? 0 : el.width ?? 0) * 0.35} length min={1} disabled={off} onChange={(v) => patch({ headSize: v })} /></Field></>}
          {type === 'CALLOUT' && <><Field label={t('Stripe')}><ColorField value={el.accentColor} usual="#2563eb" theme={theme} disabled={off} onChange={(v) => patch({ accentColor: v })} /><NumberInput value={el.accentWidth ?? 3} suffix="pt" min={0} max={40} disabled={off} label={t('Width of the stripe')} onChange={(v) => patch({ accentWidth: v })} /></Field><Field label={t('Inner spacing')}><NumberInput value={el.padding ?? 8} length min={0} max={100} disabled={off} onChange={(v) => patch({ padding: v })} /></Field></>}
          <Opacity value={el.opacity} patch={patch} off={off} />
        </Group>
      )}
      {(type === 'LINE' || type === 'DIVIDER' || type === 'SIGNATURE') && (
        <Group id="el-line" title={t('Line')}>
          <Field label={t('Line width')}><NumberInput value={el.thickness ?? (type === 'LINE' && el.orientation !== 'vertical' && el.height ? el.height : 1)} suffix="pt" min={0.1} max={100} step={0.25} disabled={off} label={t('Line width')} onChange={(v) => patch({ thickness: v })} />{type !== 'DIVIDER' && type !== 'SIGNATURE' && <ColorField value={el.color} usual="#333333" theme={theme} disabled={off} onChange={(v) => patch({ color: v })} />}</Field>
          {type !== 'SIGNATURE' && <LineStyle value={el.lineStyle} off={off} onChange={(v) => patch({ lineStyle: v })} />}
          {type === 'LINE' && <Field label={t('Direction')} plain><Segmented disabled={off} value={el.orientation === 'vertical' ? 'vertical' : 'horizontal'} onChange={(o) => o !== (el.orientation ?? 'horizontal') && patch(o === 'vertical' ? { orientation: 'vertical', height: el.width ?? 60, width: undefined, thickness: el.thickness ?? el.height ?? 1 } : { orientation: undefined, width: el.height ?? 60, height: undefined, thickness: el.thickness ?? 1 })} options={[{ value: 'horizontal', label: t('Across') }, { value: 'vertical', label: t('Upright') }]} /></Field>}
        </Group>
      )}
      {type === 'BACKGROUND' && <Group id="el-shape" title={t('Page background')}><Field label={t('Color')}><FillField value={el.fill} theme={theme} disabled={off} onChange={(v) => patch({ fill: v })} /></Field><Opacity value={el.opacity} patch={patch} off={off} /></Group>}
      {type === 'PAGE_BORDER' && <Group id="el-shape" title={t('Page border')}><Field label={t('Distance from the edge')}><NumberInput value={el.inset ?? 12} length min={0} disabled={off} onChange={(v) => patch({ inset: v })} /></Field><BorderFields el={{ borderWidth: 1, ...el }} patch={patch} theme={theme} off={off} radius /></Group>}

      {/* ── where, and when ── */}
      {type !== 'BACKGROUND' && type !== 'PAGE_BORDER' && <Group id="el-position" title={t('Position and size')}><ElementPosition {...c} win={win} el={el} /></Group>}
      <Group id="el-when" title={t('Conditions')} closed={!el.visibleIf && !el.rules?.length} count={(el.visibleIf ? 1 : 0) + (el.rules?.length ?? 0)}>
        <VisibleWhen value={el.visibleIf} fields={fields} disabled={off} onChange={(v) => patch({ visibleIf: v })} />
        <p className="group-note">{t('Rules change the look, for example red when something is overdue.')}</p>
        <RulesEditor rules={el.rules} settable={[...SETTABLE_PROPS]} theme={theme} fonts={layout.fonts} fields={fields} disabled={off} onChange={(rules) => patch({ rules })} />
      </Group>
      <Group id="el-more" title={t('For developers')} closed><IdField win={win} el={el} readOnly={off} dispatch={dispatch} onSelect={actions.select} /></Group>
    </>
  );
}

function PictureSettings({ win, el, patch, fields, readOnly: off, layout, actions }: Common & { win: LayoutWindow; el: LayoutElement; patch: Patch; fields: ReturnType<typeof listFields> }) {
  const kind = el.assetId ? 'file' : el.binding !== undefined ? 'field' : el.url !== undefined ? 'url' : 'file', [chosen, setChosen] = useState(kind), now = el.assetId ? 'file' : chosen;
  const original = () => {
    const img = new Image();
    img.onload = () => { const k = Math.min(1, (contentWidth(win) - (el.x ?? 0)) / (img.naturalWidth * 0.75), (contentHeight(win) - (el.y ?? 0)) / (img.naturalHeight * 0.75)); patch({ width: round2(img.naturalWidth * 0.75 * k), height: round2(img.naturalHeight * 0.75 * k) }); };
    img.src = `/api/v1/assets/${el.assetId}`;
  };
  return (
    <Group id="el-content" title={t('Picture')}>
      <Field label={t('Source')} plain><Segmented disabled={off} value={now} onChange={(k) => { setChosen(k); if (k === 'field' && el.binding === undefined) patch({ assetId: undefined, url: undefined, binding: fields.find((f) => /logo|image|picture|bild|photo|foto/i.test(f.path))?.path ?? 'image1' }); if (k === 'url') patch({ assetId: undefined, binding: undefined, url: el.url ?? '' }); if (k === 'file') patch({ binding: undefined, url: undefined }); }} options={[{ value: 'file', label: t('File') }, { value: 'field', label: t('Data') }, { value: 'url', label: t('Web address') }]} /></Field>
      {now === 'file' && <div className="picture-choice">{el.assetId && <img src={`/api/v1/assets/${el.assetId}`} alt="" />}<Button icon="image" size="small" disabled={off} onClick={() => actions.choosePicture(win.id, el.id)}>{el.assetId ? t('Choose another one') : t('Choose a picture')}</Button>{el.assetId && <button type="button" className="link" disabled={off} onClick={original}>{t('Original size')}</button>}</div>}
      {now === 'field' && <Field label={t('Field')} hint={t('The field contains the address of a PNG or JPEG picture, or the picture itself as Base64.')}><FieldInput value={el.binding} fields={fields} disabled={off} onChange={(v) => v && patch({ binding: v })} /></Field>}
      {now === 'url' && <Field label={t('Address')}><TextInput value={el.url} mono placeholder="https://…/logo.png" disabled={off} onChange={(v) => patch({ url: v ?? '' })} /></Field>}
      <Field label={t('In the frame')} plain><Segmented disabled={off} value={el.fit ?? 'stretch'} onChange={(v) => patch({ fit: v === 'stretch' ? undefined : v })} options={[{ value: 'contain', label: t('Whole'), tip: t('The whole picture is visible') }, { value: 'cover', label: t('Filled'), tip: t('Fills the frame, the edges may be cut off') }, { value: 'stretch', label: t('Stretched'), tip: t('Changes the proportions') }]} /></Field>
      <BorderFields el={el} patch={patch} theme={layout.theme} off={off} radius />
      <Opacity value={el.opacity} patch={patch} off={off} />
    </Group>
  );
}

function CodeSettings({ el, patch, fields, off, scope, source, fieldInput }: { el: LayoutElement; patch: Patch; fields: ReturnType<typeof listFields>; off: boolean; scope: unknown; source: React.ReactNode; fieldInput: React.ReactNode }) {
  const sheet = useSheet(), problem = useCodeProblem(el, scope, sheet), qr = el.type === 'QR_CODE', giro = el.qrVariant === 'giro';
  const setGiro = (p: NonNullable<LayoutElement['giro']>) => patch({ giro: { ...el.giro, ...p } });
  const guess = (...names: RegExp[]) => { for (const n of names) { const f = fields.find((x) => n.test(x.path)); if (f) return `{{${f.path}}}`; } return undefined; };
  return (
    <Group id="el-content" title={t('Content')}>
      {qr && <Field label={t('Purpose')}><select value={el.qrVariant ?? 'qr'} disabled={off} onChange={(e) => { const v = e.target.value as NonNullable<LayoutElement['qrVariant']>; patch({ qrVariant: v === 'qr' ? undefined : v, ...(v === 'giro' && !el.giro ? { binding: undefined, giro: { name: guess(/^(seller|company|sender|lieferant)\.name$/i, /name$/i), iban: guess(/iban/i), bic: guess(/bic/i), amount: guess(/(gross|total|due|brutto)/i), text: guess(/(invoice|rechnung).*(number|nummer|no)$/i, /number$/i) } } : {}) }); }}><option value="qr">{t('Link, number or text')}</option><option value="giro">{t('GiroCode: scan to pay')}</option><option value="micro">{t('Micro QR (short numbers)')}</option><option value="gs1">{t('GS1 QR')}</option><option value="swiss">{t('Swiss QR')}</option></select></Field>}
      {!qr && <Field label={t('Kind')}><select value={el.symbology ?? 'code128'} disabled={off} onChange={(e) => patch({ symbology: e.target.value === 'code128' ? undefined : e.target.value })}>{BARCODE_GROUPS.map((g) => <optgroup key={g.group} label={t(g.group)}>{g.items.map((i) => <option key={i.key} value={i.key}>{i.label}</option>)}</optgroup>)}</select></Field>}
      {!qr && BARCODE_HINTS[el.symbology ?? 'code128'] && <p className="group-note">{t(BARCODE_HINTS[el.symbology ?? 'code128'])}</p>}
      {giro ? (
        <>
          <p className="group-note">{t('Banking apps read the payment from this code. Receiver and IBAN are required.')}</p>
          {([['name', 'Receiver'], ['iban', 'IBAN'], ['bic', 'BIC'], ['amount', 'Amount'], ['text', 'Purpose']] as const).map(([k, l]) => <Field key={k} label={t(l === 'Purpose' ? 'Reference' : l)} stacked><TextWithFields raw value={el.giro?.[k]} rows={1} fields={fields} disabled={off} label={t(l)} onChange={(v) => setGiro({ [k]: v })} /></Field>)}
        </>
      ) : <>{source}{el.binding === undefined ? <TextWithFields raw value={el.text} rows={2} fields={fields} disabled={off} placeholder={qr ? 'https://www.example.com/{{invoice.number}}' : '4006381333931'} onChange={(v) => patch({ text: v })} /> : fieldInput}</>}
      {problem && <div className="notice error"><Icon name="warn" /><div>{problem}</div></div>}
      {!qr && <Switch checked={el.showText !== false} disabled={off} label={t('Show the digits below')} onChange={(v) => patch({ showText: v ? undefined : false })} />}
      {qr && (
        <>
          <Field label={t('Robustness')} hint={t('How much of the code may be dirty or covered and it can still be read. Choose 30% when a logo lies on it.')}><select value={el.ecLevel ?? 'M'} disabled={off} onChange={(e) => patch({ ecLevel: e.target.value === 'M' ? undefined : e.target.value as LayoutElement['ecLevel'] })}>{QR_EC_LEVELS.map((l) => <option key={l.key} value={l.key}>{l.label.split(': ')[1]}</option>)}</select></Field>
          <Field label={t('White edge')} hint={t('Free space around the code, in units of its small squares. On a white page 0 is fine; on a colored area scanners need 4.')}><NumberInput value={el.margin ?? 1} min={0} max={20} disabled={off} onChange={(v) => patch({ margin: v })} /></Field>
        </>
      )}
    </Group>
  );
}

/** The ID is used by business rules and in error messages of the API. */
function IdField({ win, el, readOnly, dispatch, onSelect }: { win: LayoutWindow; el: LayoutElement; readOnly: boolean; dispatch: Dispatch<EditorAction>; onSelect: (s: Selection) => void }) {
  const [draft, setDraft] = useState(el.id);
  useEffect(() => setDraft(el.id), [el.id]);
  const id = draft.trim(), problem = id === el.id ? null : !/^[A-Za-z_][A-Za-z0-9_]*$/.test(id) ? t('Letters, digits and _ only, and a letter first.') : childrenOf(win).some((e) => e.id === id) ? t('"{name}" exists already in this section.', { name: id }) : null;
  const commit = () => { if (problem || id === el.id) return setDraft(el.id); dispatch({ type: 'rename-element', windowId: win.id, oldId: el.id, newId: id }); onSelect({ kind: 'element', windowId: win.id, elementId: id }); };
  return <><Field label="ID" hint={t('Business rules address an element by this ID, e.g. to exchange a logo.')}><input className="mono" value={draft} disabled={readOnly} spellCheck={false} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { e.stopPropagation(); setDraft(el.id); } }} /></Field>{problem && <em className="field-problem">{problem}</em>}</>;
}

/** On which page a section is printed, and whether it moves along with the table above it. */
function PrintWhere({ win, layout, pages, disabled, onChange }: { win: LayoutWindow; layout: Layout; /** pages it can be moved to */ pages?: number; disabled: boolean; onChange: (p: Partial<LayoutWindow>) => void }) {
  const own = win.page ?? 1, follows = couldFollow(layout, win), value = win.repeatOnEveryPage ? 'every' : follows && !win.fixed ? 'below' : win.lastPageOnly ? 'last' : String(own);
  return (
    <Field label={t('Print it')} hint={follows ? t('It moves along with the last row of the table above. Choose a page, and it keeps its place there.') : t('"On the last page" is for totals and signatures below a table that can run over several pages.')}>
      <select value={value} disabled={disabled} onChange={(e) => {
        const v = e.target.value, page = v === 'every' ? undefined : Number(v) ? (Number(v) > 1 ? Number(v) : undefined) : win.page;
        onChange({ repeatOnEveryPage: v === 'every' || undefined, lastPageOnly: v === 'last' || undefined, fixed: (follows && v !== 'every' && v !== 'below' && (page ?? 1) === own) || undefined, page });
      }}>
        {follows && <option value="below">{t('Directly below the table')}</option>}
        {(pages ? Array.from({ length: pages }, (_, i) => i + 1) : [own]).map((n) => <option key={n} value={n}>{t('On page {n}', { n })}</option>)}
        <option value="every">{t('On every page')}</option>
        {!win.grow && <option value="last">{t('On the last page')}</option>}
      </select>
    </Field>
  );
}

function KeepsPlace({ win, disabled, onChange }: { win: LayoutWindow; disabled: boolean; onChange: (p: Partial<LayoutWindow>) => void }) {
  return <Switch checked={!!win.fixed} disabled={disabled} label={t('Keep its place')} hint={t('Longer texts above do not push it down. When there is no more room for them, they go on to the next page. Good for something at the bottom of the page.')} onChange={(v) => onChange({ fixed: v || undefined })} />;
}

/* ── a section ──────────────────────────────────────────────────────────── */

function SectionSettings({ win, column, onColumn, ...c }: Common & { win: LayoutWindow; column: number | null; onColumn: (i: number | null) => void }) {
  const { layout, sampleData, readOnly: off, dispatch, actions } = c, theme = layout.theme, d = pageDims(layout), m = pageMargin(layout), pages = layoutPages(layout), sheet = useSheet();
  // a section the user gives settings to is no longer an automatic one
  const patch = (p: Partial<LayoutWindow>) => dispatch({ type: 'update-window', id: win.id, patch: win.auto ? { ...p, auto: undefined } : p });
  const fields = listFields(sampleData), rowsHigh = flowLists(layout.windows, win.page ?? 1).includes(win), top = pageTop(win, d.height);
  /** To the margins; one that is wider than the room between them stays on the page. */
  const align = (op: AlignOp) => {
    const [to] = alignBoxes([{ key: '', x: win.x, y: win.y, w: win.width, h: win.height }], op, { left: m.left, top: m.top, right: d.width - m.right, bottom: d.height - m.bottom }), on = (v: number, room: number) => round2(Math.max(0, Math.min(v, room)));
    if (to.x !== undefined) patch({ x: on(to.x, d.width - win.width) }); else if (to.y !== undefined && !top) patch({ y: on(to.y, d.height - win.height) });
  };
  useEffect(() => { if (column !== null && win.type === 'TABLE') openGroup('table-columns'); }, [column, win.type]);
  return (
    <>
      <Head icon={TYPE_ICONS[win.type]} kind={t(SECTION_NAMES[win.type])} name={win.name} placeholder={win.auto ? t('Area') : t(SECTION_NAMES[win.type])} readOnly={off} actions={actions} onName={(v) => patch({ name: v })} />
      {win.type === 'TABLE' && <TableSettings win={win} layout={layout} sampleData={sampleData} readOnly={off} dispatch={dispatch} column={column} onColumn={onColumn} onFonts={(f) => dispatch({ type: 'set-fonts', fonts: f })} />}
      {win.type === 'SUBFORM' && (
        <Group id="list-entries" title={t('Entries')}>
          <Field label={t('Entries from')} hint={t('The list in your data. What you put into the first entry is repeated for every entry in it.')}><FieldInput value={win.binding} fields={listFields(sampleData, undefined, 'list')} disabled={off} placeholder={t('Choose a list')} onChange={(v) => v && patch({ binding: v })} /></Field>
          <Field label={t('Side by side')} hint={t('Cards, labels or pictures: several entries next to each other before the next line begins.')}><NumberInput value={perRow(win)} min={1} max={12} disabled={off} label={t('Entries side by side')} onChange={(v) => patch({ itemsPerRow: v && v > 1 ? Math.round(v) : undefined, ...(v && v > 1 && win.columnGap === undefined ? { columnGap: 14.17 } : {}) })} /></Field>
          {perRow(win) > 1 && <Field label={t('Distance')}><NumberInput value={win.columnGap ?? 0} length min={0} max={200} disabled={off} label={t('Distance between them')} onChange={(v) => patch({ columnGap: v ?? 0 })} /></Field>}
          <Field label={t('Height of one')}><NumberInput value={contentHeight(win)} length min={8} max={rowsHigh ? d.height : win.height} disabled={off} onChange={(v) => patch({ itemHeight: v })} /></Field>
          <ManyRows win={win} disabled={off} patch={patch} />
          <Switch checked={!!win.itemSeparator} disabled={off} label={t('Line between the entries')} onChange={(v) => patch({ itemSeparator: v ? (theme?.colors?.line ? '@line' : true) : undefined })} />
          {win.itemSeparator && <Field label={t('Color')}><ColorField value={typeof win.itemSeparator === 'string' ? win.itemSeparator : '#dddddd'} theme={theme} disabled={off} onChange={(v) => v && patch({ itemSeparator: v })} /></Field>}
        </Group>
      )}
      <Group id="section-look" title={t('Background and border')} closed={win.type === 'TABLE' && !win.background && !win.borderWidth}>
        <Field label={t('Background')}><ColorField value={win.background} theme={theme} none={t('None')} disabled={off} onChange={(v) => patch({ background: v })} /></Field>
        <Field label={t('Border')}><NumberInput value={win.borderWidth ?? 0} suffix="pt" min={0} max={50} step={0.5} disabled={off} label={t('Border width')} onChange={(v) => patch({ borderWidth: v || undefined, ...(v && !win.borderColor ? { borderColor: theme?.colors?.line ? '@line' : '#333333' } : {}) })} />{(win.borderWidth ?? 0) > 0 && <ColorField value={win.borderColor} usual="#333333" theme={theme} disabled={off} onChange={(v) => patch({ borderColor: v })} />}</Field>
        <Field label={t('Rounded corners')}><NumberInput value={win.cornerRadius ?? 0} length min={0} max={200} disabled={off} onChange={(v) => patch({ cornerRadius: v || undefined })} /></Field>
      </Group>
      <Group id="section-position" title={t('Position and size')}>
        {top > 0 && <p className="group-note">{t('In the PDF this section stands on the next page, because there is no room for it on this one.')}</p>}
        <div className="quad">
          <NumberInput icon="X" length value={win.x} min={0} max={Math.max(0, d.width - win.width)} disabled={off} label={t('Distance from the left edge of the page')} onChange={(v) => patch({ x: v ?? 0 })} />
          <NumberInput icon="Y" length value={round2(win.y - top)} min={0} max={Math.max(0, d.height - win.height)} disabled={off || top > 0} label={t('Distance from the upper edge of the page')} onChange={(v) => patch({ y: v ?? 0 })} />
          <NumberInput icon={t('W')} length value={win.width} min={10} max={d.width - win.x} disabled={off} label={t('Width')} onChange={(v) => v !== undefined && patch({ width: v })} />
          <NumberInput icon={t('H')} length value={rowsHigh ? undefined : win.height} placeholder={rowsHigh ? t('auto') : undefined} min={10} max={d.height - win.y + top} disabled={off || rowsHigh} label={rowsHigh ? t('As high as the rows') : t('Height')} onChange={(v) => v !== undefined && patch({ height: v })} />
        </div>
        <Field label={t('Align')} plain><AlignRow tip={t('within the margins')} disabled={off} onAlign={align} /></Field>
        <ArrangeRow disabled={off} onArrange={actions.arrange} />
        <PrintWhere win={win} layout={layout} pages={pages} disabled={off} onChange={patch} />
        {!win.auto && mayGrow(win) && !win.lastPageOnly && !couldFollow(layout, win) && <KeepsPlace win={win} disabled={off} onChange={patch} />}
        {!win.auto && mayGrow(win) && <Switch checked={!!win.flow} disabled={off} label={t('Grow with its text')} hint={t('When a text is longer than in the example, the section gets higher and what is below gives way. Without this, the text is cut off.')} onChange={(v) => patch(v ? startGrowing(win) : stopGrowing(win, sheet))} />}
        <Switch checked={!!win.locked} disabled={off} label={t('Locked')} hint={t('A locked section cannot be moved by accident. Things can be placed on top of it.')} onChange={(v) => patch({ locked: v || undefined })} />
      </Group>
      <Group id="section-when" title={t('Conditions')} closed={!win.visibleIf && !win.rules?.length} count={(win.visibleIf ? 1 : 0) + (win.rules?.length ?? 0)}>
        <VisibleWhen value={win.visibleIf} fields={fields} disabled={off} onChange={(v) => patch({ visibleIf: v })} />
        <RulesEditor rules={win.rules} settable={['visible', 'background', 'borderColor', 'borderWidth', 'cornerRadius', 'x', 'y', 'width', 'height']} theme={theme} fonts={layout.fonts} fields={fields} disabled={off} onChange={(rules) => patch({ rules })} />
      </Group>
      {!off && <div className="inspector-foot"><Button icon="block" size="small" onClick={() => actions.saveBlock(win)}>{t('Save as block')}</Button><Hint text={t('Keeps this section with everything in it. You find it on the left under "My blocks" in every template.')} /></div>}
    </>
  );
}

/* ── several things at once ─────────────────────────────────────────────── */

export interface ManyActions { align: (op: AlignOp) => void; spacing: (op: SpacingOp, gap?: number) => void; match: (d: MatchDim) => void; group: () => void; ungroup: () => void; patchAll: (p: Partial<LayoutElement>) => void }
function ManySettings({ items, grouped, alignTo, onAlignTo, many, layout, readOnly: off, dispatch, actions }: Common & { items: ItemRef[]; grouped: boolean; alignTo: AlignTo; onAlignTo: (a: AlignTo) => void; many: ManyActions }) {
  const [gap, setGap] = useState<number | undefined>();
  const elements = items.flatMap((i) => { const w = layout.windows.find((x) => x.id === i.windowId), e = w && i.elementId ? childrenOf(w).find((x) => x.id === i.elementId) : undefined; return e ? [e] : []; });
  const styled = elements.length === items.length && elements.every((e) => isTextual(e.type) || e.type === 'CALLOUT'), shapes = elements.length === items.length && elements.every((e) => ['RECTANGLE', 'ELLIPSE', 'TRIANGLE', 'POLYGON'].includes(e.type));
  const three = items.length >= 3;
  return (
    <>
      <div className="inspector-head"><span className="head-icon"><Icon name="select" size={17} /></span><div><b>{t('{n} things selected', { n: items.length })}</b><small>{t('Changes apply to all of them.')}</small></div>{!off && <><IconButton icon="duplicate" label={t('Duplicate')} keys="Ctrl+D" onClick={actions.duplicate} /><IconButton icon="trash" danger label={t('Delete')} keys="Del" onClick={actions.remove} /></>}</div>
      <Group id="many-align" title={t('Align')}>
        <AlignRow tip={alignTo === 'page' ? t('within the margins') : undefined} disabled={off} onAlign={many.align} />
        <Field label={t('Align to')} plain><Segmented disabled={off} value={alignTo} onChange={onAlignTo} options={[{ value: 'selection', label: t('Selection') }, { value: 'page', label: t('Page') }, { value: 'key', label: t('Last clicked'), tip: t('The one you clicked last stays where it is') }]} /></Field>
      </Group>
      <Group id="many-space" title={t('Spacing and size')}>
        <Field label={t('Distance')}><NumberInput value={gap} length min={0} clear placeholder={t('even')} disabled={off} label={t('Distance between them')} onChange={setGap} /><Button size="small" disabled={off || (!three && gap === undefined)} tip={t('Side by side with this distance. Empty: spread evenly.')} onClick={() => many.spacing('space-h', gap)}>↔</Button><Button size="small" disabled={off || (!three && gap === undefined)} tip={t('One below the other with this distance. Empty: spread evenly.')} onClick={() => many.spacing('space-v', gap)}>↕</Button></Field>
        <Field label={t('Same size')} plain><span className="icon-row"><Button size="small" disabled={off} onClick={() => many.match('w')}>{t('Width')}</Button><Button size="small" disabled={off} onClick={() => many.match('h')}>{t('Height')}</Button><Button size="small" disabled={off} onClick={() => many.match('both')}>{t('Both')}</Button></span></Field>
        <ArrangeRow disabled={off} onArrange={actions.arrange} />
        {elements.length >= 2 && <Field label={t('Group')} plain><span className="icon-row"><Button icon="group" size="small" disabled={off} keys="Ctrl+G" tip={t('Move and select them together')} onClick={many.group}>{t('Group')}</Button>{grouped && <Button icon="ungroup" size="small" disabled={off} keys="Ctrl+Shift+G" tip={t('Separate them again')} onClick={many.ungroup}>{t('Ungroup')}</Button>}</span></Field>}
      </Group>
      {styled && <Group id="el-text" title={t('Text')}><TextStyle list={elements} patch={many.patchAll} theme={layout.theme} fonts={layout.fonts} onFonts={(f) => dispatch({ type: 'set-fonts', fonts: f })} off={off} /></Group>}
      {shapes && <Group id="el-shape" title={t('Shape')}><Field label={t('Fill')}><FillField value={elements.every((e) => e.fill === elements[0].fill) ? elements[0].fill : undefined} theme={layout.theme} none={t('None')} disabled={off} onChange={(fill) => many.patchAll({ fill })} /></Field><BorderFields el={elements[0]} patch={many.patchAll} theme={layout.theme} off={off} /></Group>}
    </>
  );
}

export function Inspector({ selected, selection, column, onColumn, grouped, alignTo, onAlignTo, many, locale, onLocale, notify, ...c }: Common & {
  selected: ItemRef[]; selection: Selection; column: number | null; onColumn: (i: number | null) => void; grouped: boolean; alignTo: AlignTo; onAlignTo: (a: AlignTo) => void; many: ManyActions; locale: string; onLocale: (l: string) => void; notify: Notify;
}) {
  const win = selection ? c.layout.windows.find((w) => w.id === selection.windowId) : undefined, el = win && selection?.kind === 'element' ? childrenOf(win).find((e) => e.id === selection.elementId) : undefined;
  return (
    <div className="inspector" key={selected.length > 1 ? 'many' : el ? `${win!.id}:${el.id}` : win?.id ?? 'page'}>
      {selected.length > 1 ? <ManySettings {...c} items={selected} grouped={grouped} alignTo={alignTo} onAlignTo={onAlignTo} many={many} />
        : win && el ? <ElementSettings {...c} win={win} el={el} /> : win ? <SectionSettings {...c} win={win} column={column} onColumn={onColumn} />
          : <PageSettings layout={c.layout} readOnly={c.readOnly} dispatch={c.dispatch} locale={locale} onLocale={onLocale} notify={notify} />}
    </div>
  );
}
