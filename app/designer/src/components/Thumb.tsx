import { useEffect, useRef, useState } from 'react';
import { Icon } from './ui';

/**
 * The first page of a document, drawn like the PDF. It is loaded when it comes into view.
 * Every drawing lives in a shadow root of its own: the names of clip paths and gradients
 * inside are the same in all of them.
 */
export function Thumb({ load, id, ratio, className = '' }: { load: () => Promise<string>; /** loads again when this changes */ id: string; /** height / width while nothing is known yet */ ratio?: number; className?: string }) {
  const box = useRef<HTMLSpanElement | null>(null), [svg, setSvg] = useState<string | null>(null), [failed, setFailed] = useState(false);
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    let live = true;
    const seen = new IntersectionObserver((e) => {
      if (!e.some((x) => x.isIntersecting)) return;
      seen.disconnect();
      latest.current().then((s) => { if (live) { setSvg(s); setFailed(false); } }).catch(() => { if (live) setFailed(true); });
    }, { rootMargin: '300px' });
    seen.observe(box.current!);
    return () => { live = false; seen.disconnect(); };
  }, [id]);
  useEffect(() => {
    if (!svg || !box.current) return;
    const root = box.current.shadowRoot ?? box.current.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>svg{display:block;width:100%;height:auto;background:#fff}text{white-space:pre;text-rendering:geometricPrecision}</style>${svg}`;
  }, [svg]);
  const size = svg && /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg), shape = size ? `${size[1]} / ${size[2]}` : `1 / ${ratio ?? 1.414}`;
  return <span className={`thumb ${className}${svg ? '' : ' waiting'}${size && Number(size[1]) > Number(size[2]) ? ' wide' : ''}`} style={{ aspectRatio: shape }}><span ref={box} aria-hidden="true" />{failed && !svg && <span className="thumb-failed"><Icon name="doc" size={26} /></span>}</span>;
}
