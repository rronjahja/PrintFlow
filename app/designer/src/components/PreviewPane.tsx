import { useEffect, useRef, useState } from 'react';
import * as api from '../core/api';
import { pageDims } from '../core/types';
import type { Layout } from '../core/types';

/** Split-screen live preview: re-renders the unsaved layout as you edit. */
export function PreviewPane({
  layout,
  sampleData,
  locale
}: {
  layout: Layout;
  sampleData: string;
  locale: string;
}) {
  const [html, setHtml] = useState('');
  // scalePct is the user's zoom relative to "fit the whole page" (100% = whole page fits).
  const [scalePct, setScalePct] = useState(100);
  // fitZoom = CSS zoom that makes one full A4 page fit inside the panel (both axes).
  const [fitZoom, setFitZoom] = useState(0.3);
  const frameRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!frameRef.current) return;
    const el = frameRef.current;
    const compute = () => {
      // page size in CSS pixels (1pt = 4/3 px)
      const page = pageDims(layout);
      const w = (el.clientWidth - 24) / (page.width * 4 / 3);
      const h = (el.clientHeight - 24) / (page.height * 4 / 3);
      setFitZoom(Math.max(0.05, Math.min(w, h)));
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, [layout.page]);
  // Effective CSS zoom: whole-page fit, then the user's relative %.
  const zoom = Math.round(fitZoom * (scalePct / 100) * 100);
  const [pages, setPages] = useState(0);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const seq = useRef(0);

  useEffect(() => {
    setPending(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const mySeq = ++seq.current;
      try {
        let data: unknown = {};
        try {
          data = sampleData.trim() ? JSON.parse(sampleData) : {};
        } catch {
          /* render with empty data while the JSON is mid-edit */
        }
        const r = await api.renderHtml(layout, data, locale);
        if (mySeq !== seq.current) return; // stale
        // scale the A4 page down to the pane width (sandboxed iframe: CSS only)
        const zoomCss = `<style>html{zoom:${zoom / 100};background:#9a9a9a}body{margin:0}.page{margin:8px auto;box-shadow:0 2px 14px rgba(0,0,0,0.35)}</style>`;
        setHtml(r.html.replace('</head>', zoomCss + '</head>'));
        setPages(r.pages);
        setWarnings(r.warnings ?? []);
        setError(null);
      } catch (e) {
        if (mySeq === seq.current) setError((e as Error).message);
      } finally {
        if (mySeq === seq.current) setPending(false);
      }
    }, 700);
    return () => clearTimeout(timer.current);
  }, [layout, sampleData, locale, zoom]);

  return (
    <div className="preview-pane">
      <div className="cols-head">
        <span>Live preview{pages ? ` · ${pages} page${pages === 1 ? '' : 's'}` : ''}</span>
        <span className="spacer" />
        <span className="zoom-ctl">
          <button title="Zoom out" onClick={() => setScalePct((s) => Math.max(25, s - 10))}>−</button>
          <button title="Fit the whole page in the panel (100%). Resize the panel and the preview follows." className={scalePct === 100 ? 'active-tool' : ''} onClick={() => setScalePct(100)}>{scalePct === 100 ? `fit · ${zoom}%` : `${scalePct}%`}</button>
          <button title="Zoom in (scrollbars appear when the page is larger than the panel)" onClick={() => setScalePct((s) => Math.min(400, s + 10))}>+</button>
        </span>
        <span className={`live-dot${pending ? ' busy' : ''}`} title={pending ? 'Rendering…' : 'Up to date'} />
      </div>
      {error && <p className="issue error">{error}</p>}
      {warnings.map((w) => <p key={w} className="issue warning">{w}</p>)}
      <div className="preview-scroll" ref={frameRef}>
        <iframe title="preview" className="preview-frame" srcDoc={html} sandbox="allow-same-origin" />
      </div>
      <p className="panel-hint">Updates about a second after each change. Drawn by the same renderer as the PDF: same positions, page breaks and codes.</p>
    </div>
  );
}