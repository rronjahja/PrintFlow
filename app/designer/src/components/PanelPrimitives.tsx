import type React from 'react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/* ── Small form primitives shared across the properties panel ────────── */

export function Row({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <label className="prow">
      <span>{label}</span>
      {children}
    </label>
  );
}

/** Compact "?" affordance that reveals help text on click and keeps the popup inside the properties panel. */
export function InfoTip({ tip }: { tip: string }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0, width: 240 });

  const rootRef = useRef<HTMLSpanElement | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLSpanElement | null>(null);

  const updatePosition = useCallback(() => {
    const btn = btnRef.current;
    if (!btn) return;

    const btnRect = btn.getBoundingClientRect();
    const panel = btn.closest('.side') as HTMLElement | null;
    const form = btn.closest('.pform') as HTMLElement | null;
    const boundary = panel ?? form;
    const boundaryRect = boundary?.getBoundingClientRect();

    const padding = 12;
    const viewportPadding = 8;

    const minLeft = boundaryRect ? boundaryRect.left + padding : viewportPadding;
    const maxRight = boundaryRect ? boundaryRect.right - padding : window.innerWidth - viewportPadding;

    const availableWidth = Math.max(160, maxRight - minLeft);
    const width = Math.min(260, availableWidth);

    let left = btnRect.left;
    left = Math.max(minLeft, Math.min(left, maxRight - width));

    const popHeight = popRef.current?.offsetHeight ?? 0;
    let top = btnRect.bottom + 6;

    if (popHeight && top + popHeight > window.innerHeight - viewportPadding) {
      top = Math.max(viewportPadding, btnRect.top - popHeight - 6);
    }

    setPos({ left, top, width });
  }, []);

  useLayoutEffect(() => {
    if (open) updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    updatePosition();

    const btn = btnRef.current;
    const panel = btn?.closest('.side') as HTMLElement | null;
    const form = btn?.closest('.pform') as HTMLElement | null;

    const onReposition = () => updatePosition();

    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(onReposition)
        : null;

    if (panel && resizeObserver) resizeObserver.observe(panel);
    if (form && resizeObserver) resizeObserver.observe(form);

    return () => {
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
      resizeObserver?.disconnect();
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current && !rootRef.current.contains(target)) {
        setOpen(false);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <span className="info-tip" ref={rootRef}>
      <button
        ref={btnRef}
        type="button"
        className="info-tip-btn"
        aria-label="Show hint"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        ?
      </button>

      {open && (
        <span
          ref={popRef}
          className="info-tip-pop"
          role="tooltip"
          style={{
            left: pos.left,
            top: pos.top,
            width: pos.width
          }}
        >
          {tip}
        </span>
      )}
    </span>
  );
}

export function HintLabel({ text, tip }: { text: string; tip: string }) {
  return (
    <span className="hint-label">
      {text}
      <InfoTip tip={tip} />
    </span>
  );
}

export function Num({
  value,
  onChange,
  disabled,
  min = 0,
  max,
  step = 1,
  suffix
}: {
  value: number | undefined;
  onChange: (v: number | undefined) => void;
  disabled?: boolean;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
}) {
  const input = (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={value ?? ''}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
    />
  );

  if (!suffix) return input;

  return (
    <span className="num-unit">
      {input}
      <span className="unit" aria-hidden="true">{suffix}</span>
    </span>
  );
}

export function Txt({
  value,
  onChange,
  disabled,
  mono,
  placeholder
}: {
  value: string | undefined;
  onChange: (v: string | undefined) => void;
  disabled?: boolean;
  mono?: boolean;
  placeholder?: string;
}) {
  return (
    <input
      className={mono ? 'mono' : undefined}
      value={value ?? ''}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value || undefined)}
    />
  );
}
