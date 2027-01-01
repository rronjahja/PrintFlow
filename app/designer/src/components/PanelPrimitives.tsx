import type React from 'react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ZMove } from '../core/state';
import { IconBackward, IconForward, IconToBack, IconToFront } from './AppIcons';

/* ── Small form primitives shared across the properties panel ────────── */

/** `plain` for rows of buttons: inside a <label> a click on the caption would press the first one. */
export function Row({ label, children, plain }: { label: React.ReactNode; children: React.ReactNode; plain?: boolean }) {
  const Tag = plain ? 'div' : 'label';
  return (
    <Tag className="prow">
      <span>{label}</span>
      {children}
    </Tag>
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

/**
 * Number field. While it has the focus it shows exactly what was typed, so it can be
 * cleared and retyped; the layout follows with every valid number.
 */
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
  const [draft, setDraft] = useState<string | null>(null);
  const input = (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft ?? value ?? ''}
      disabled={disabled}
      onFocus={(e) => { setDraft(e.target.value); e.target.select(); }}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value !== '' && Number.isFinite(n) && n >= min && (max === undefined || n <= max)) onChange(n);
      }}
      onBlur={() => {
        if (draft === '' && value !== undefined) onChange(undefined);
        setDraft(null);
      }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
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

/**
 * Path into the data, with the existing fields as suggestions. It is applied when the
 * field is left or Enter is pressed: half a path ("cust") would move data around.
 */
export function BindingInput({ value, onChange, disabled, placeholder, paths }: {
  value: string | undefined;
  onChange: (v: string | undefined) => void;
  disabled?: boolean;
  placeholder?: string;
  paths: string[];
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const list = useId();
  return (
    <>
      <input
        className="mono"
        list={list}
        value={draft ?? value ?? ''}
        disabled={disabled}
        placeholder={placeholder}
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const v = (draft ?? '').trim();
          if (draft !== null && v !== (value ?? '')) onChange(v || undefined);
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') { e.stopPropagation(); setDraft(value ?? ''); }
        }}
      />
      <datalist id={list}>{paths.map((p) => <option key={p} value={p} />)}</datalist>
    </>
  );
}

/** Stacking order of whatever is selected. */
export function ArrangeButtons({ disabled, onArrange }: { disabled?: boolean; onArrange: (to: ZMove) => void }) {
  return (
    <span className="arrange-row">
      <button type="button" title="Bring to front (Ctrl+Shift+↑)" aria-label="Bring to front" disabled={disabled} onClick={() => onArrange('front')}><IconToFront /></button>
      <button type="button" title="Bring forward (Ctrl+↑)" aria-label="Bring forward" disabled={disabled} onClick={() => onArrange('forward')}><IconForward /></button>
      <button type="button" title="Send backward (Ctrl+↓)" aria-label="Send backward" disabled={disabled} onClick={() => onArrange('backward')}><IconBackward /></button>
      <button type="button" title="Send to back (Ctrl+Shift+↓)" aria-label="Send to back" disabled={disabled} onClick={() => onArrange('back')}><IconToBack /></button>
    </span>
  );
}
