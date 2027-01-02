import { useEffect, useMemo, useState } from 'react';
import * as api from '../core/api';
import { t, tm } from '../core/i18n';
import { messageOf, notify } from '../core/notify';
import { createStore } from '../core/store';
import type { AssetMeta } from '../core/types';
import { fileSize } from '../core/units';
import { fileToBase64 } from './FontSelect';
import { Button, confirmDialog, Dialog, FileDrop, Icon, IconButton, SearchInput } from './ui';

/** Pictures and fonts that were uploaded: choosing one, adding and deleting. */

export const isPicture = (a: { mimeType: string }): boolean => /^image\//.test(a.mimeType);
const request = createStore<{ pick: boolean; answer: (a: AssetMeta | null) => void } | null>(null);
const open = (pick: boolean) => new Promise<AssetMeta | null>((resolve) => request.set({ pick, answer: (a) => { request.set(null); resolve(a); } }));
/** Lets the user choose or upload a picture; null when cancelled. */
export const choosePicture = (): Promise<AssetMeta | null> => open(true);
export const showFiles = (): Promise<unknown> => open(false);

/** PNG and JPEG go into the PDF as they are; other pictures are converted here. */
export async function uploadPicture(f: File): Promise<AssetMeta> {
  let file = f;
  if (!/^image\//.test(f.type)) throw new Error(t('"{file}" is not a picture.', { file: f.name }));
  if (f.type !== 'image/png' && f.type !== 'image/jpeg') {
    const url = URL.createObjectURL(f), img = new Image();
    try {
      await new Promise((ok, bad) => { img.onload = ok; img.onerror = () => bad(new Error(t('This picture could not be read. Save it as PNG or JPEG.'))); img.src = url; });
      const k = /svg/.test(f.type) ? Math.max(1, 1600 / Math.max(img.naturalWidth || 800, img.naturalHeight || 800)) : 1, c = document.createElement('canvas'); // drawings stay sharp in print
      c.width = Math.round((img.naturalWidth || 800) * k); c.height = Math.round((img.naturalHeight || 800) * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise<Blob | null>((done) => c.toBlob(done, 'image/png'));
      if (!blob) throw new Error(t('This picture could not be read. Save it as PNG or JPEG.'));
      file = new File([blob], f.name.replace(/\.\w+$/, '.png'), { type: 'image/png' });
    } finally { URL.revokeObjectURL(url); }
  }
  if (file.size > 5 * 1024 * 1024) throw new Error(t('"{file}" is larger than 5 MB. Make it smaller first; 300 dpi are enough for print.', { file: f.name }));
  return api.uploadAsset(file.name, file.type, await fileToBase64(file));
}

function Files({ pick, answer }: { pick: boolean; answer: (a: AssetMeta | null) => void }) {
  const [files, setFiles] = useState<AssetMeta[] | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false), [q, setQ] = useState('');
  const load = () => api.listAssets().then((l) => { setFiles(l); setError(null); }).catch((e) => { setFiles([]); setError(messageOf(e)); });
  useEffect(() => { void load(); }, []);
  const shown = useMemo(() => (files ?? []).filter((a) => (!pick || isPicture(a)) && a.fileName.toLowerCase().includes(q.trim().toLowerCase())), [files, pick, q]);
  const upload = async (list: File[]) => {
    setBusy(true); setError(null);
    let last: AssetMeta | null = null;
    for (const f of list) { try { last = await uploadPicture(f); } catch (e) { setError(messageOf(e)); } }
    setBusy(false);
    if (pick && last && list.length === 1) return answer(last);
    await load();
  };
  const remove = async (a: AssetMeta) => {
    if (!(await confirmDialog({ title: t('Delete "{file}"?', { file: a.fileName }), text: t('The file is removed for good.'), yes: t('Delete'), danger: true }))) return;
    try { await api.deleteAsset(a.ID); notify('success', t('File deleted')); await load(); } catch (e) { setError(messageOf(e)); }
  };
  const readOnly = api.isReadOnly();
  return (
    <Dialog size="large" title={pick ? t('Choose a picture') : t('Files')} sub={pick ? undefined : t('Pictures and fonts for all your templates')} onClose={() => answer(null)}>
      <div className="files">
        {!readOnly && <FileDrop accept="image/png,image/jpeg,image/svg+xml,image/webp,image/gif" multiple busy={busy} onFiles={(f) => void upload(f)}>{busy ? t('Uploading …') : t('Drop pictures here or click to choose them')}</FileDrop>}
        {error && <div className="notice error"><Icon name="error" /><div>{tm(error)}</div></div>}
        {(files?.length ?? 0) > 6 && <SearchInput value={q} onChange={setQ} placeholder={t('Search the files')} />}
        {files === null ? <p className="muted">{t('Loading …')}</p> : !shown.length ? <p className="muted">{q ? t('No file is called like that.') : t('There are no files yet.')}</p> : (
          <div className="file-grid">
            {shown.map((a) => (
              <div key={a.ID} className="file-card">
                <button type="button" disabled={!pick} onClick={() => answer(a)} aria-label={a.fileName}>{isPicture(a) ? <img src={api.assetUrl(a.ID)} alt="" loading="lazy" /> : <Icon name="type-font" size={30} />}</button>
                <span><b title={a.fileName}>{a.fileName}</b><small>{fileSize(a.size)}</small></span>
                {!readOnly && <IconButton icon="trash" size={14} danger label={t('Delete')} onClick={() => void remove(a)} />}
              </div>
            ))}
          </div>
        )}
        {!pick && <p className="muted small-note">{t('Fonts are added under "Fonts" in the page settings.')}</p>}
      </div>
      {pick && !shown.length && readOnly && <Button onClick={() => answer(null)}>{t('Close')}</Button>}
    </Dialog>
  );
}
export function FilesHost() {
  const r = request.use();
  return r && <Files {...r} />;
}
