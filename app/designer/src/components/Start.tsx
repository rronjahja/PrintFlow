import { useEffect, useState } from 'react';
import { t } from '../core/i18n';
import { createStore } from '../core/store';
import type { Layout, TemplateVersion } from '../core/types';
import { usedPaths } from './FieldsPanel';
import { Icon, IconButton, type IconName } from './ui';

/** Help for the beginning: what to do with an empty page, and four first steps. */

export function EmptyPage({ onAdd, onLoad, onFields, hasData }: { onAdd: (id: string) => void; onLoad: () => void; onFields: () => void; hasData: boolean }) {
  const item = (icon: IconName, title: string, text: string, run: () => void) => <button type="button" onClick={run}><Icon name={icon} size={19} /><span><b>{title}</b><small>{text}</small></span></button>;
  return (
    <div className="empty-page" onPointerDown={(e) => e.stopPropagation()}>
      <h2>{t('What comes first?')}</h2>
      {item('building', t('A letterhead'), t('Logo, name and address at the top'), () => onAdd('new-ready:letterhead'))}
      {item('text', t('A text'), t('Click and write'), () => onAdd('new-el:TEXT'))}
      {item('image', t('A picture'), t('You can also drop it from your computer'), () => onAdd('new-el:IMAGE'))}
      {hasData ? item('field', t('Your data'), t('Drag fields and lists onto the page'), onFields) : item('database', t('Your data'), t('Load an example, then drag the fields onto the page'), onLoad)}
    </div>
  );
}

interface Progress { closed: boolean; folded: boolean; seen: string[] }
const progress = createStore<Progress>({ closed: false, folded: true, seen: [] }, 'printflow-steps');

export function FirstSteps({ layout, sampleData, versions, onAdd, onFields, onPreview, onPublish }: { layout: Layout; sampleData: string; versions: TemplateVersion[]; onAdd: () => void; onFields: () => void; onPreview: () => void; onPublish: () => void }) {
  const p = progress.use(), [cheer, setCheer] = useState(false), used = usedPaths(layout).size, { folded } = p;
  const done = { design: layout.windows.length > 0, data: used > 0 && sampleData.length > 4, preview: p.seen.includes('preview'), publish: versions.some((v) => v.status !== 'DRAFT') }, count = Object.values(done).filter(Boolean).length;
  useEffect(() => { if (count === 4 && !p.closed) { setCheer(true); const x = window.setTimeout(() => progress.set({ ...progress.get(), closed: true }), 6000); return () => window.clearTimeout(x); } setCheer(false); }, [count, p.closed]);
  if (p.closed) return null;
  const step = (k: keyof typeof done, title: string, text: string, run: () => void) => <li className={done[k] ? 'done' : ''}><button type="button" onClick={run}><i>{done[k] && <Icon name="check" size={12} />}</i><span><b>{title}</b>{!done[k] && <small>{text}</small>}</span></button></li>;
  return (
    <section className={`first-steps${folded ? ' folded' : ''}`} aria-label={t('First steps')}>
      <header><button type="button" aria-expanded={!folded} onClick={() => progress.set({ ...p, folded: !folded })}><Icon name={folded ? 'up' : 'down'} size={14} />{cheer ? t('Done. Your document is ready.') : t('First steps')}<span>{count}/4</span></button><IconButton icon="x" size={14} label={t('Do not show this any more')} onClick={() => progress.set({ ...p, closed: true })} /></header>
      {!folded && (
        <ol>
          {step('design', t('Design the page'), t('Click something under "Add" or drag it onto the page.'), onAdd)}
          {step('data', t('Connect your data'), t('Drag fields from "Fields" to where they belong.'), onFields)}
          {step('preview', t('Look at the PDF'), t('The preview shows it exactly as it will be printed.'), onPreview)}
          {step('publish', t('Publish'), t('Then your systems can create documents with it.'), onPublish)}
        </ol>
      )}
    </section>
  );
}
FirstSteps.show = (): void => progress.set({ ...progress.get(), closed: false, folded: false });
/** The preview was opened, from wherever. */
export const sawPreview = (): void => { if (!progress.get().seen.includes('preview')) progress.set({ ...progress.get(), seen: [...progress.get().seen, 'preview'] }); };
