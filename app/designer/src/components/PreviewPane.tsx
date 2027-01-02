import { useEffect, useMemo, useRef, useState } from 'react';
import * as api from '../core/api';
import { t, tm, tn } from '../core/i18n';
import { messageOf } from '../core/notify';
import type { Layout } from '../core/types';
import { pageDims } from '../core/types';
import { fileSize } from '../core/units';
import { designed } from '../utils/flow';
import { Button, Dialog, Icon, IconButton } from './ui';

/** The document as it will be printed: live beside the page, and as the real PDF in full size. */

/** A problem with the place where it is. */
export interface Finding { level: 'error' | 'warning'; text: string; windowId?: string; elementId?: string; field?: string }

/** All pages, drawn by the same code as the PDF, a moment after every change. */
export function PreviewPane({ layout: shown, data, locale, onFull }: { layout: Layout; data: unknown; locale: string; onFull?: () => void }) {
  const layout = useMemo(() => designed(shown), [shown]);
  const [html, setHtml] = useState(''), [pages, setPages] = useState(0), [warnings, setWarnings] = useState<string[]>([]), [error, setError] = useState<string | null>(null), [pending, setPending] = useState(true);
  const [width, setWidth] = useState(0), box = useRef<HTMLDivElement | null>(null), seq = useRef(0), frame = useRef<HTMLIFrameElement | null>(null), scroll = useRef(0);
  useEffect(() => {
    const el = box.current!, ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    setPending(true);
    const timer = window.setTimeout(async () => {
      const mine = ++seq.current;
      try {
        const r = await api.renderHtml(layout, data, locale);
        if (mine !== seq.current) return; // something newer is on its way
        scroll.current = frame.current?.contentDocument?.scrollingElement?.scrollTop ?? 0;
        setHtml(r.html); setPages(r.pages); setWarnings(r.warnings ?? []); setError(null);
      } catch (e) { if (mine === seq.current) setError(messageOf(e)); } finally { if (mine === seq.current) setPending(false); }
    }, html ? 500 : 0);
    return () => window.clearTimeout(timer);
  }, [layout, data, locale]); // eslint-disable-line react-hooks/exhaustive-deps
  const zoom = Math.max(0.1, (width - 28) / (pageDims(layout).width * 4 / 3)); // the page as wide as the panel
  return (
    <div className="preview-pane">
      <div className="preview-head"><span>{pages ? tn(pages, '{n} page', '{n} pages') : ''}</span>{pending && <span className="spinner" />}<span className="spacer" />{onFull && <Button size="small" icon="fit" onClick={onFull}>{t('Real PDF, full size')}</Button>}</div>
      {error && <div className="notice error"><Icon name="error" /><div>{tm(error)}</div></div>}
      {warnings.map((w) => <div key={w} className="notice warning"><Icon name="warn" /><div>{tm(w)}</div></div>)}
      <div className="preview-frame" ref={box}>
        {html && <iframe ref={frame} title={t('Preview')} sandbox="allow-same-origin" onLoad={() => { const s = frame.current?.contentDocument?.scrollingElement; if (s) s.scrollTop = scroll.current; }} srcDoc={html.replace('</head>', `<style>html{zoom:${zoom.toFixed(3)};background:transparent}body{padding:${10 / zoom}px ${14 / zoom}px}.page{margin:0 0 ${12 / zoom}px;box-shadow:0 1px ${5 / zoom}px rgba(20,24,33,.28)}</style></head>`)} />}
      </div>
    </div>
  );
}

/** What the server says about a document that could not be created, with the places. */
export function findingsOf(e: unknown): Finding[] {
  const err = e as api.ApiError;
  return err.details?.length ? err.details.map((d) => ({ level: 'error' as const, text: d.message ?? t('"{field}" is not in the sample data.', { field: d.binding ?? '' }), windowId: d.windowId, elementId: d.elementId, field: d.binding })) : [{ level: 'error', text: messageOf(e) }];
}
export function FindingList({ list, onShow }: { list: Finding[]; onShow: (f: Finding) => void }) {
  return <>{list.map((f, i) => <div key={i} className={`notice ${f.level}`}><Icon name={f.level === 'error' ? 'error' : 'warn'} /><div>{tm(f.text)}{f.windowId && <><br /><button type="button" className="link" onClick={() => onShow(f)}>{t('Show it')}</button></>}</div></div>)}</>;
}

/** The PDF itself. */
export function PreviewDialog({ versionId, layout, sampleData, locale, datasets, active, onDataset, onShow, onClose, demo }: {
  versionId: string; layout: Layout; sampleData: string; locale: string; datasets: string[]; active: string; onDataset: (name: string) => void; onShow: (f: Finding) => void; onClose: () => void; /** previews of trial keys carry a stamp */ demo: boolean;
}) {
  const [pdf, setPdf] = useState<{ url: string; fileName: string; warnings: string[]; size: number } | null>(null), [problems, setProblems] = useState<Finding[] | null>(null), [busy, setBusy] = useState(true);
  useEffect(() => {
    let live = true, url = '';
    setBusy(true); setProblems(null);
    let data: unknown;
    try { data = JSON.parse(sampleData || '{}'); } catch { data = {}; }
    api.previewPdf(versionId, data, locale).then((r) => { url = r.url; if (live) { setPdf(r); setProblems(r.warnings.map((text) => ({ level: 'warning' as const, text }))); } else URL.revokeObjectURL(r.url); })
      .catch((e) => { if (live) { setPdf(null); setProblems(findingsOf(e)); } }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; if (url) window.setTimeout(() => URL.revokeObjectURL(url), 60000); };
  }, [versionId, sampleData, locale]);
  const canShow = navigator.pdfViewerEnabled !== false;
  const save = () => { if (!pdf) return; const a = document.createElement('a'); a.href = pdf.url; a.download = pdf.fileName; a.click(); };
  return (
    <Dialog size="full" className="preview-dialog" title={t('Preview')} onClose={onClose} sub={pdf ? `${pdf.fileName}, ${fileSize(pdf.size)}` : undefined}>
      <div className="preview-columns">
        <div className="preview-main">
          {busy && <div className="preview-wait"><span className="spinner" />{t('The PDF is being created …')}</div>}
          {!busy && !pdf && <div className="preview-wait bad"><Icon name="error" size={26} /><b>{t('The PDF could not be created')}</b><span>{t('The reasons are on the right.')}</span></div>}
          {pdf && canShow && <iframe title="PDF" src={`${pdf.url}#navpanes=0&view=FitH`} />}
          {pdf && !canShow && <PreviewPane layout={layout} data={(() => { try { return JSON.parse(sampleData); } catch { return {}; } })()} locale={locale} />}
        </div>
        <aside>
          <Button kind="primary" icon="download" disabled={!pdf} onClick={save}>{t('Download PDF')}</Button>
          <Button icon="external" disabled={!pdf} onClick={() => { if (pdf && !window.open(pdf.url, '_blank')) save(); }}>{t('Open in a new tab')}</Button>
          {datasets.length > 1 && <label className="stacked-field"><span>{t('Example data')}</span><select value={active} onChange={(e) => onDataset(e.target.value)}>{datasets.map((d) => <option key={d} value={d}>{d === 'default' ? t('Standard') : d}</option>)}</select></label>}
          <h4>{t('Check')}</h4>
          {busy ? <p className="muted">{t('One moment …')}</p> : problems?.length ? <FindingList list={problems} onShow={onShow} /> : <div className="notice ok"><Icon name="ok" /><div>{t('Everything fits. No data is missing.')}</div></div>}
          {demo && <p className="muted small-note">{t('The stamp PREVIEW is only on previews with a free key. PDFs from the API do not have it.')}</p>}
        </aside>
      </div>
      <IconButton icon="x" className="only-reader" label={t('Close')} onClick={onClose} />
    </Dialog>
  );
}
