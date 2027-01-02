import type { Dispatch } from 'react';
import { useState } from 'react';
import { assetUrl } from '../core/api';
import { t } from '../core/i18n';
import type { Notify } from '../core/notify';
import { DEFAULT_PAGE_WATERMARK, pageWatermark, withPageWatermark } from '../core/page-watermark';
import type { EditorAction } from '../core/state';
import { THEME_PRESETS } from '../core/theme';
import type { Layout, LayoutElement, PageConfig } from '../core/types';
import { childrenOf, CUSTOM_PAGE, isTextual, PAGE_FORMATS, pageDims, MARGINS_MAX, pageMargin, withChildren } from '../core/types';
import { sizeText } from '../core/units';
import { withTheme } from '../utils/house';
import { ColorField, FillField, colorName } from './ColorPicker';
import { choosePicture } from './FilesDialog';
import { addFont, FontSelect } from './FontSelect';
import { LOCALES } from './FormatControls';
import { Button, Dropdown, Field, Group, Icon, IconButton, inputDialog, NumberInput, Segmented, Switch, TextInput } from './ui';

/** What the right panel shows when nothing is selected: page, colours, fonts, document. */

const usesFont = (e: LayoutElement) => isTextual(e.type) || ['CALLOUT', 'DIVIDER', 'SIGNATURE', 'WATERMARK'].includes(e.type);
/** The font of all texts and tables; null when there are several. */
function commonFont(layout: Layout): string | undefined | null {
  const all = layout.windows.flatMap((w) => (w.type === 'TABLE' ? [w.tableStyle?.fontFamily] : childrenOf(w).filter(usesFont).map((e) => e.fontFamily)));
  return all.every((f) => f === all[0]) ? all[0] : null;
}
const withFont = (layout: Layout, fontFamily: string | undefined): Layout => ({
  ...layout,
  windows: layout.windows.map((w) => (w.type === 'TABLE' ? { ...w, tableStyle: { ...w.tableStyle, fontFamily } } : withChildren(w, childrenOf(w).map((e) => (usesFont(e) ? { ...e, fontFamily } : e)))))
});

export function PageSettings({ layout, readOnly: off, dispatch, locale, onLocale, notify }: { layout: Layout; readOnly: boolean; dispatch: Dispatch<EditorAction>; locale: string; onLocale: (l: string) => void; notify: Notify }) {
  const page = layout.page, d = pageDims(layout), m = pageMargin(layout), mark = pageWatermark(page), colors = layout.theme?.colors ?? {}, border = page.border;
  const [fresh, setFresh] = useState('');
  const [each, setEach] = useState(!(m.top === m.left && m.left === m.right && m.right === m.bottom));
  const set = (p: Partial<PageConfig>) => dispatch({ type: 'set-page', page: { ...page, ...p } });
  const resize = (p: Partial<PageConfig>) => {
    dispatch({ type: layout.windows.length ? 'resize-page' : 'set-page', page: { ...page, ...p } });
    if (layout.windows.length) notify('info', t('The content was adapted to the new size'), t('Check it once. Ctrl+Z brings the old size back.'));
  };
  const setColors = (c: Record<string, string>) => dispatch({ type: 'set-theme', theme: { colors: c } });
  const setMark = (p: Partial<NonNullable<typeof mark>>) => dispatch({ type: 'set-page', page: withPageWatermark(page, { ...DEFAULT_PAGE_WATERMARK, ...mark, ...p }) });
  const format = String(page.format ?? 'A4').toUpperCase(), font = commonFont(layout);
  const meta = (k: 'title' | 'author' | 'subject' | 'keywords', v: string | undefined) => dispatch({ type: 'set-output', metadata: { ...layout.metadata, [k]: v }, output: layout.output });
  return (
    <>
      <div className="inspector-head"><span className="head-icon"><Icon name="paper" size={17} /></span><div><b>{t('Page and document')}</b><small>{t('Click something on the page to change it.')}</small></div></div>

      <Group id="page-size" title={t('Page')}>
        <Field label={t('Format')}><select value={format} disabled={off} onChange={(e) => { const f = e.target.value; resize(f === 'CUSTOM' ? { format: f, width: d.width, height: d.height, orientation: undefined } : { format: f, width: undefined, height: undefined, orientation: page.orientation ?? 'portrait' }); }}>{Object.entries(PAGE_FORMATS).map(([k, f]) => <option key={k} value={k}>{t(f.label)} ({sizeText(f.size)})</option>)}<option value="CUSTOM">{t('Own size')}</option></select></Field>
        {format === 'CUSTOM' ? (
          <div className="quad"><NumberInput icon={t('W')} length value={d.width} min={CUSTOM_PAGE.min} max={CUSTOM_PAGE.max} disabled={off} label={t('Width')} onChange={(v) => v && resize({ width: v })} /><NumberInput icon={t('H')} length value={d.height} min={CUSTOM_PAGE.min} max={CUSTOM_PAGE.max} disabled={off} label={t('Height')} onChange={(v) => v && resize({ height: v })} /></div>
        ) : <Field label={t('Orientation')} plain><Segmented disabled={off} value={page.orientation ?? 'portrait'} onChange={(o) => o !== (page.orientation ?? 'portrait') && resize({ orientation: o })} options={[{ value: 'portrait', label: t('Portrait') }, { value: 'landscape', label: t('Landscape') }]} /></Field>}
        <Field label={t('Margins')} hint={t('The thin lines on the page. New things keep to them; nothing is cut off there.')}><NumberInput value={each ? undefined : m.left} length min={0} max={(Math.min(d.width, d.height) * MARGINS_MAX) / 2} placeholder={each ? t('Several') : undefined} disabled={off} label={t('All margins')} onChange={(v) => v !== undefined && set({ margin: { top: v, right: v, bottom: v, left: v } })} /><IconButton icon="sliders" size={15} active={each} label={t('Each side on its own')} onClick={() => setEach((x) => !x)} /></Field>
        {each && <div className="quad">{([['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right']] as const).map(([k, l]) => <NumberInput key={k} icon={t(l)} length value={m[k]} min={0} max={Math.max(0, (k === 'top' || k === 'bottom' ? d.height : d.width) * MARGINS_MAX - m[({ top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const)[k]])} disabled={off} onChange={(v) => v !== undefined && set({ margin: { ...m, [k]: v } })} />)}</div>}
      </Group>

      <Group id="page-colors" title={t('Colors')} action={!off && <Dropdown className="group-action" align="end" label={t('Color schemes')} tip={t('Color schemes')} button={<Icon name="palette" size={15} />} width={252}>{(close) => (
        <div className="schemes">{THEME_PRESETS.map((p) => <button key={p.name} type="button" onClick={() => { setColors({ ...colors, ...p.colors }); close(); }}><span>{['primary', 'accent', 'text', 'surface'].map((k) => <i key={k} style={{ background: p.colors[k] }} />)}</span>{t(p.name)}</button>)}</div>
      )}</Dropdown>}>
        <p className="group-note">{Object.keys(colors).length ? t('Everything that uses one of these colors changes with it.') : t('With theme colors one change is enough for the whole document. The colors that are used now are taken over.')}</p>
        {Object.entries(colors).map(([name, c]) => (
          <div className="theme-color" key={name}>
            <ColorField value={c} disabled={off} start={name === fresh} label={colorName(`@${name}`)} onChange={(v) => v && setColors({ ...colors, [name]: v })} /><span>{colorName(`@${name}`)}</span>
            {!off && !['primary', 'text'].includes(name) && <IconButton icon="x" size={13} label={t('Remove this color')} onClick={() => { const c2 = { ...colors }; delete c2[name]; setColors(c2); }} />}
          </div>
        ))}
        {!off && (Object.keys(colors).length ? <Button icon="plus" size="small" kind="quiet" onClick={async () => {
          const n = await inputDialog({ title: t('New color'), label: t('Name'), yes: t('Add a color'), placeholder: t('e.g. Brand color'), check: (v) => (!/^\p{L}[\p{L}\p{N} _-]*$/u.test(v) ? t('Letters, digits and spaces only, and a letter first.') : v.length > 30 ? t('At most 30 characters.') : Object.keys(colors).some((x) => [x, colorName(`@${x}`)].some((y) => y.toLowerCase() === v.toLowerCase())) ? t('This name exists already.') : null) });
          if (n) { setFresh(n); setColors({ ...colors, [n]: '#2456c4' }); }
        }}>{t('Add a color')}</Button> : <Button size="small" icon="palette" onClick={() => dispatch({ type: 'replace-layout', layout: withTheme(layout, THEME_PRESETS[0].colors) })}>{t('Use theme colors')}</Button>)}
      </Group>

      <Group id="page-fonts" title={t('Fonts')}>
        <Field label={t('All texts')} hint={t('Sets the font of all texts and tables of this template.')}><FontSelect value={font ?? undefined} mixed={font === null} fonts={layout.fonts} disabled={off} onChange={(f) => dispatch({ type: 'replace-layout', layout: withFont(layout, f) })} onFonts={(f) => dispatch({ type: 'set-fonts', fonts: f })} /></Field>
        {layout.fonts?.map((f) => <div className="own-font" key={f.name}><span style={{ fontFamily: `'${f.name}'` }}>{f.name}</span>{!off && <IconButton icon="x" size={13} label={t('Remove this font')} onClick={() => dispatch({ type: 'replace-layout', layout: { ...replaceFont(layout, f.name), fonts: layout.fonts!.filter((x) => x !== f) } })} />}</div>)}
        {!off && <Button icon="plus" size="small" kind="quiet" onClick={async () => { const f = await addFont(layout.fonts); if (f) dispatch({ type: 'set-fonts', fonts: [...(layout.fonts ?? []), f] }); }}>{t('Add your own font (TTF, OTF)')}</Button>}
      </Group>

      <Group id="page-background" title={t('Background')} closed={!page.background && !page.picture && !border && !mark}>
        <Field label={t('Color')}><FillField value={page.background} theme={layout.theme} none={t('White')} usual="#ffffff" disabled={off} onChange={(v) => set({ background: v })} /></Field>
        <Field label={t('Letterhead')} hint={t('A picture behind everything, for example your existing letterhead as PNG or JPEG in the size of the page.')}>
          <span className="letterhead">{page.picture && <img src={assetUrl(page.picture)} alt="" />}<Button size="small" icon="image" disabled={off} onClick={async () => { const a = await choosePicture(); if (a) set({ picture: a.ID }); }}>{page.picture ? t('Change') : t('Choose a picture')}</Button>{page.picture && <IconButton icon="x" size={14} label={t('Remove')} disabled={off} onClick={() => set({ picture: undefined, pictureFirstOnly: undefined })} />}</span>
        </Field>
        {page.picture && <Switch checked={!!page.pictureFirstOnly} disabled={off} label={t('Only on the first page')} onChange={(v) => set({ pictureFirstOnly: v || undefined })} />}
        <Switch checked={!!border} disabled={off} label={t('Frame around the page')} onChange={(v) => set({ border: v ? { inset: Math.round(Math.min(m.left, m.top) / 2), borderWidth: 1, borderColor: colors.primary ? '@primary' : '#333333' } : undefined })} />
        {border && (
          <>
            <Field label={t('Distance')}><NumberInput value={border.inset ?? 12} length min={0} max={300} disabled={off} label={t('Distance from the edge')} onChange={(v) => set({ border: { ...border, inset: v ?? 0 } })} /></Field>
            <Field label={t('Line')}><NumberInput value={border.borderWidth ?? 1} suffix="pt" min={0.25} max={40} step={0.25} disabled={off} label={t('Line width')} onChange={(v) => set({ border: { ...border, borderWidth: v } })} /><ColorField value={border.borderColor} usual="#111827" theme={layout.theme} disabled={off} onChange={(v) => set({ border: { ...border, borderColor: v } })} /></Field>
            <Field label={t('Style')}><select value={border.borderStyle ?? 'solid'} disabled={off} onChange={(e) => set({ border: { ...border, borderStyle: e.target.value === 'solid' ? undefined : e.target.value as LayoutElement['borderStyle'] } })}>{([['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted'], ['double', 'Double']] as const).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
            <Field label={t('Rounded corners')}><NumberInput value={border.cornerRadius ?? 0} length min={0} max={200} disabled={off} onChange={(v) => set({ border: { ...border, cornerRadius: v || undefined } })} /></Field>
          </>
        )}
        <Switch checked={!!mark} disabled={off} label={t('Watermark')} hint={t('A light text over every page, such as DRAFT or COPY.')} onChange={(v) => dispatch({ type: 'set-page', page: withPageWatermark(page, v ? { ...DEFAULT_PAGE_WATERMARK, text: t('DRAFT') } : undefined) })} />
        {mark && (
          <>
            <Field label={t('Text')}><TextInput value={mark.text} disabled={off} onChange={(v) => setMark({ text: v ?? '' })} /><ColorField value={mark.color} theme={layout.theme} disabled={off} onChange={(v) => setMark({ color: v })} /></Field>
            <Field label={t('Pattern')} plain><Segmented disabled={off} value={mark.repeat === false ? 'once' : 'repeat'} onChange={(v) => setMark(v === 'once' ? { repeat: false, fontSize: Math.max(90, mark.fontSize ?? 34) } : { repeat: true, fontSize: 34 })} options={[{ value: 'once', label: t('Once, large') }, { value: 'repeat', label: t('Repeated') }]} /></Field>
            <div className="quad"><NumberInput icon={t('Size')} suffix="pt" value={mark.fontSize ?? 34} min={8} max={300} step={2} disabled={off} onChange={(v) => setMark({ fontSize: v })} /><NumberInput icon={t('Angle')} suffix="°" value={mark.angle ?? -30} min={-90} max={90} step={5} disabled={off} onChange={(v) => setMark({ angle: v })} /></div>
            <Field label={t('Opacity')}><input type="range" min={3} max={50} value={Math.round((mark.opacity ?? 0.14) * 100)} disabled={off} onChange={(e) => setMark({ opacity: Number(e.target.value) / 100 })} /></Field>
            {mark.repeat !== false && <Field label={t('Distance')}><NumberInput value={mark.spacingY ?? 150} length min={40} max={800} disabled={off} label={t('Distance between the lines')} onChange={(v) => v && setMark({ spacingY: v, spacingX: Math.max(60, v * 1.4) })} /></Field>}
          </>
        )}
      </Group>

      <Group id="page-document" title={t('Document')} closed>
        <Field label={t('Language')} hint={t('Order of day and month, names of the months, decimal comma. The API can choose another language for each document.')}><select value={locale} onChange={(e) => onLocale(e.target.value)}>{LOCALES.map(([c, n]) => <option key={c} value={c}>{t(n)}</option>)}{!LOCALES.some(([c]) => c === locale) && <option value={locale}>{locale}</option>}</select></Field>
        {([['title', 'Title'], ['author', 'Author'], ['subject', 'Subject'], ['keywords', 'Keywords']] as const).map(([k, l]) => <Field key={k} label={t(l)}><TextInput value={layout.metadata?.[k]} disabled={off} placeholder={k === 'title' ? t('Name of the template') : undefined} onChange={(v) => meta(k, v)} /></Field>)}
        <Switch checked={!!layout.output?.pdfA || !!layout.einvoice?.enabled} disabled={off || !!layout.einvoice?.enabled} label={t('For long-term archiving (PDF/A-3)')} hint={t('Files for the archive contain all fonts and can still be read in many years. E-invoices always have this format.')} onChange={(v) => dispatch({ type: 'set-output', metadata: layout.metadata, output: { pdfA: v || undefined } })} />
      </Group>
    </>
  );
}

/** Texts in a font that is removed go back to the standard one. */
const replaceFont = (layout: Layout, name: string): Layout => ({
  ...layout,
  windows: layout.windows.map((w) => (w.type === 'TABLE' ? (w.tableStyle?.fontFamily === name ? { ...w, tableStyle: { ...w.tableStyle, fontFamily: undefined } } : w) : withChildren(w, childrenOf(w).map((e) => (e.fontFamily === name ? { ...e, fontFamily: undefined } : e)))))
});
