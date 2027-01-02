import { useEffect, useRef, useState } from 'react';
import { uploadAsset } from '../core/api';
import { t } from '../core/i18n';
import { isKitFont, useKit } from '../core/kit';
import { messageOf, notify } from '../core/notify';
import type { Layout } from '../core/types';
import { fontStack } from '../utils/geometry';
import { Icon, Popover, pickFile } from './ui';

export const STANDARD_FONTS = ['Helvetica', 'Times New Roman', 'Courier New'];
const KINDS: [string, string][] = [['sans', 'Modern'], ['serif', 'Classic'], ['mono', 'Typewriter'], ['script', 'Handwriting']];

export async function fileToBase64(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error(t('The file could not be read.')));
    r.readAsDataURL(f);
  });
}

/** Uploads a font file and returns it for layout.fonts; null when the user cancelled or it failed. */
export async function addFont(existing: Layout['fonts']): Promise<{ name: string; assetId: string } | null> {
  const f = await pickFile('.ttf,.otf');
  if (!f) return null;
  try {
    const name = f.name.replace(/\.(ttf|otf)$/i, '').replace(/[-_]+/g, ' ').replace(/[^\w .-]/g, '').replace(/\s+Regular$/i, '').trim().slice(0, 40) || 'Font';
    const face = new FontFace(name, await f.arrayBuffer());
    await face.load().catch(() => { throw new Error(t('"{file}" is not a font the PDF can use. Choose a TTF or OTF file.', { file: f.name })); });
    const asset = await uploadAsset(f.name, /\.otf$/i.test(f.name) ? 'font/otf' : 'font/ttf', await fileToBase64(f));
    let unique = name, i = 2;
    while (existing?.some((x) => x.name === unique) || STANDARD_FONTS.includes(unique) || isKitFont(unique)) unique = `${name} ${i++}`;
    notify('success', t('Font "{name}" added', { name: unique }));
    return { name: unique, assetId: asset.ID };
  } catch (e) { notify('error', t('The font could not be added'), messageOf(e)); return null; }
}

/** The fonts in their own letters. */
export function FontSelect({ value, fonts, onChange, onFonts, disabled, fallback = 'Helvetica', mixed }: {
  value: string | undefined; fonts: Layout['fonts']; onChange: (v: string | undefined) => void; /** a font was uploaded */ onFonts?: (fonts: NonNullable<Layout['fonts']>) => void; disabled?: boolean; fallback?: string; mixed?: boolean;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null), [open, setOpen] = useState(false), kit = useKit();
  const list = useRef<HTMLDivElement | null>(null);
  useEffect(() => { if (open) list.current?.querySelector<HTMLElement>('.on')?.scrollIntoView({ block: 'center' }); }, [open]);
  const now = value ?? fallback;
  const pick = (f: string) => { onChange(f === fallback ? undefined : f); setOpen(false); };
  const item = (f: string) => <button key={f} type="button" role="option" aria-selected={now === f} className={!mixed && now === f ? 'on' : ''} style={{ fontFamily: fontStack(f) }} onClick={() => pick(f)}>{f}{!mixed && now === f && <Icon name="check" size={14} />}</button>;
  const groups: [string, string[]][] = [
    ...(fonts?.length ? [[t('Your fonts'), fonts.map((f) => f.name)] as [string, string[]]] : []),
    [t('Standard'), [...STANDARD_FONTS, ...(now === 'Georgia' ? ['Georgia'] : [])]],
    ...KINDS.map(([kind, label]) => [t(label), kit.fonts.filter((f) => f.kind === kind).map((f) => f.name)] as [string, string[]]).filter(([, l]) => l.length)
  ];
  return (
    <>
      <button ref={setAnchor} type="button" className={`font-field${open ? ' open' : ''}`} disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-label={t('Font')} style={{ fontFamily: mixed ? undefined : fontStack(now) }} onClick={() => setOpen((o) => !o)}><span>{mixed ? t('Several') : now}</span><Icon name="down" size={13} /></button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} width={230}>
          <div ref={list} className="font-list" role="listbox" aria-label={t('Font')}>{groups.map(([label, names]) => <div key={label}><h4>{label}</h4>{names.map(item)}</div>)}</div>
          {onFonts && <button type="button" className="font-add" onClick={async () => { setOpen(false); const f = await addFont(fonts); if (f) { onFonts([...(fonts ?? []), f]); onChange(f.name); } }}><Icon name="plus" size={14} />{t('Add your own font (TTF, OTF)')}</button>}
        </Popover>
      )}
    </>
  );
}
