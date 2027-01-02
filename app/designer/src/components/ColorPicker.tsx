import { useEffect, useState } from 'react';
import { t } from '../core/i18n';
import { createStore } from '../core/store';
import type { Theme } from '../core/theme';
import { COLOR_NAMES, contrastRatio, fillToCss, hexToRgb, resolveColor } from '../core/theme';
import type { GradientFill } from '../core/types';
import { Icon, IconButton, NumberInput, Popover, Segmented } from './ui';

/** Colours of the theme, a palette, the last ones used, the picker of the browser and a pipette. */

export const PALETTE = [
  '#111111', '#4b5563', '#9ca3af', '#d1d5db', '#ffffff',
  '#1d4ed8', '#0284c7', '#0f766e', '#15803d', '#65a30d',
  '#facc15', '#f59e0b', '#ea580c', '#dc2626', '#be185d',
  '#7e22ce', '#eff6ff', '#ecfdf5', '#fffbeb', '#fef2f2'
];
const recent = createStore<string[]>([], 'printflow-colors', Array.isArray);
export const rememberColor = (c: string | undefined): void => { if (c?.startsWith('#') && !PALETTE.includes(c)) recent.set([c, ...recent.get().filter((x) => x !== c)].slice(0, 10)); };

/** '@primary' -> "Main color", '#2456c4' -> '#2456C4' */
export const colorName = (v: string): string => { const name = v.slice(1); return !v.startsWith('@') ? v.toUpperCase() : Object.keys(COLOR_NAMES).includes(name) ? t(COLOR_NAMES[name]) : name; };

interface EyeDropperLike { open: () => Promise<{ sRGBHex: string }> }
const dropper = (window as unknown as { EyeDropper?: new () => EyeDropperLike }).EyeDropper;

export function ColorPanel({ value, theme, onPick, none, text }: {
  value: string | undefined; theme?: Theme; /** the last argument: the user is still choosing */ onPick: (v: string | undefined, more?: boolean) => void; none?: string; /** the colour of a text: warns when it is hard to read */ text?: boolean;
}) {
  const resolved = resolveColor(value, theme), list = recent.use();
  const [hex, setHex] = useState(resolved ?? '');
  useEffect(() => setHex(resolved ?? ''), [resolved]);
  const swatch = (c: string, v = c) => <button key={v} type="button" className={`swatch${value === v ? ' on' : ''}`} style={{ background: c }} aria-label={colorName(v)} data-tip={colorName(v)} onClick={() => onPick(v)} />;
  const ratio = text && resolved && hexToRgb(resolved) ? contrastRatio(resolved, '#ffffff') : null;
  return (
    <div className="color-panel">
      {Object.keys(theme?.colors ?? {}).length > 0 && (
        <><h4>{t('Colors of the theme')}</h4><div className="theme-swatches">{Object.entries(theme!.colors!).map(([name, c]) => (
          <button key={name} type="button" className={value === `@${name}` ? 'on' : ''} onClick={() => onPick(`@${name}`)}><i style={{ background: c }} />{colorName(`@${name}`)}</button>
        ))}</div></>
      )}
      <h4>{t('More colors')}</h4>
      <div className="swatches">{PALETTE.map((c) => swatch(c))}</div>
      {list.length > 0 && <div className="swatches recent">{list.map((c) => swatch(c))}</div>}
      <div className="color-row">
        <label className="native-color" data-tip={t('Mix a color')}><input type="color" value={resolved && hexToRgb(resolved) ? resolved : '#2456c4'} onChange={(e) => onPick(e.target.value, true)} /><Icon name="palette" size={15} /></label>
        {dropper && <IconButton icon="pipette" label={t('Pick a color from the screen')} onClick={() => { new dropper().open().then((r) => onPick(r.sRGBHex)).catch(() => undefined); }} />}
        <input className="mono" aria-label={t('Color code')} value={hex} placeholder="#2456C4" spellCheck={false} maxLength={7} onChange={(e) => { setHex(e.target.value); const v = e.target.value.trim(); if (hexToRgb(v)) onPick(v.startsWith('#') ? v.toLowerCase() : `#${v.toLowerCase()}`, true); }} />
        {none && <button type="button" className="link" disabled={value === undefined} onClick={() => onPick(undefined)}>{none}</button>}
      </div>
      {ratio !== null && ratio < 3 && <p className="color-note"><Icon name="warn" size={13} />{t('Hard to read on white paper')}</p>}
    </div>
  );
}

/** Shows the colour and opens the panel. */
export function ColorField({ value, theme, onChange, disabled, none, usual, text, label, start = false }: {
  value: string | undefined; theme?: Theme; onChange: (v: string | undefined) => void; disabled?: boolean; /** name of the choice "no colour"; without it there is none */ none?: string; /** the colour that is printed when nothing is chosen */ usual?: string; text?: boolean; label?: string; /** a new one: shows the colors at once */ start?: boolean;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null), [open, setOpen] = useState(start);
  const resolved = resolveColor(value, theme);
  return (
    <>
      <button ref={setAnchor} type="button" className={`color-field${open ? ' open' : ''}`} disabled={disabled} aria-label={label} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <i className={value || usual ? '' : 'none'} style={{ background: resolved ?? usual }} /><span>{value ? colorName(value) : none ?? usual?.toUpperCase() ?? t('Automatic')}</span>
      </button>
      {open && <Popover anchor={anchor} onClose={() => { rememberColor(value); setOpen(false); }} width={236}><ColorPanel value={value} theme={theme} none={none} text={text} onPick={(v, more) => { onChange(v); if (!more) { rememberColor(v); setOpen(false); } }} /></Popover>}
    </>
  );
}

const ANGLES = [['0', '→'], ['90', '↓'], ['45', '↘'], ['315', '↗']] as const;
/** One colour, two colours that blend, or nothing. */
export function FillField({ value, theme, onChange, disabled, none, usual }: { value: string | GradientFill | undefined; theme?: Theme; onChange: (v: string | GradientFill | undefined) => void; disabled?: boolean; none?: string; usual?: string }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null), [open, setOpen] = useState(false), [stop, setStop] = useState(0);
  const gradient = typeof value === 'object' && value !== null ? value : undefined, first = typeof value === 'string' ? value : gradient?.stops[0]?.color;
  const light = theme?.colors?.surface ? '@surface' : '#ffffff', main = theme?.colors?.primary ? '@primary' : '#2456c4';
  const put = (i: number, color: string) => onChange({ ...gradient!, stops: gradient!.stops.map((s, j) => (j === i ? { ...s, color } : s)) });
  return (
    <>
      <button ref={setAnchor} type="button" className={`color-field${open ? ' open' : ''}`} disabled={disabled} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <i className={value || usual ? '' : 'none'} style={{ background: fillToCss(value, theme) ?? usual }} /><span>{gradient ? t('Color gradient') : first ? colorName(first) : none ?? t('None')}</span>
      </button>
      {open && (
        <Popover anchor={anchor} onClose={() => { rememberColor(first); setOpen(false); }} width={236}>
          <div className="fill-kind"><Segmented value={gradient ? 'gradient' : value ? 'color' : 'none'} onChange={(k) => { setStop(0); onChange(k === 'none' ? undefined : k === 'color' ? first ?? light : { type: 'linear', angle: 90, stops: [{ at: 0, color: first ?? main }, { at: 1, color: light === first ? main : light }] }); }} options={[...(none === undefined ? [] : [{ value: 'none' as const, label: t('None') }]), { value: 'color' as const, label: t('Color') }, { value: 'gradient' as const, label: t('Gradient') }]} /></div>
          {gradient && (
            <div className="gradient-row">
              {gradient.stops.map((s, i) => <button key={i} type="button" className={`swatch big${stop === i ? ' on' : ''}`} style={{ background: resolveColor(s.color, theme) }} aria-label={i ? t('End color') : t('Start color')} data-tip={i ? t('End color') : t('Start color')} onClick={() => setStop(i)} />)}
              <Segmented value={String(((gradient.angle ?? 0) + 360) % 360)} onChange={(a) => onChange({ ...gradient, angle: Number(a) })} options={ANGLES.map(([v, l]) => ({ value: v as string, label: l, tip: t('Direction') }))} />
              <NumberInput value={gradient.angle ?? 0} suffix="°" label={t('Direction')} onChange={(v) => onChange({ ...gradient, angle: v ?? 0 })} />
            </div>
          )}
          {value && <ColorPanel key={gradient ? stop : 'one'} value={gradient ? gradient.stops[stop]?.color : first} theme={theme} onPick={(v, more) => { if (!v) return; if (gradient) put(stop, v); else { onChange(v); if (!more) { rememberColor(v); setOpen(false); } } }} />}
        </Popover>
      )}
    </>
  );
}
