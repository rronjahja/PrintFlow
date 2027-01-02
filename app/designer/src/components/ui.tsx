import type React from 'react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { keyText, t, tm } from '../core/i18n';
import { dismiss, useToasts } from '../core/notify';
import { createStore } from '../core/store';
import { decimalComma, fromUnit, getUnit, toUnit, useUnit } from '../core/units';
import { Backdrop, useEscape } from './Backdrop';
import { ICONS, type IconName } from './icons';

/** The building blocks of the interface: icons, buttons, menus, dialogs, fields. */

export type { IconName };
export function Icon({ name, size = 16, path }: { name?: IconName; size?: number; path?: string }) {
  return (
    <svg className="icon-svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={size >= 22 ? 1.6 : 1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path ?? (name ? ICONS[name] : '')} />
    </svg>
  );
}

/* ── buttons ────────────────────────────────────────────────────────────── */

type ButtonProps = {
  icon?: IconName;
  kind?: 'default' | 'primary' | 'quiet' | 'danger' | 'publish';
  busy?: boolean;
  tip?: string;
  keys?: string;
  size?: 'small' | 'large';
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'title'>;

export function Button({ icon, kind = 'default', busy, tip, keys, size, children, className = '', disabled, ...rest }: ButtonProps) {
  return (
    <button type="button" className={`btn ${kind === 'default' ? '' : kind} ${size ?? ''} ${className}`} disabled={disabled || busy} data-tip={tip} data-keys={keys} aria-busy={busy || undefined} {...rest}>
      {busy ? <span className="spinner" aria-hidden="true" /> : icon && <Icon name={icon} size={size === 'small' ? 14 : 16} />}
      {children !== undefined && <span>{children}</span>}
    </button>
  );
}

/** A button with an icon only. `label` is its name, its tooltip and what a screen reader says. */
export function IconButton({ icon, label, keys, active, size = 16, className = '', danger, ...rest }: {
  icon: IconName; label: string; keys?: string; active?: boolean; size?: number; danger?: boolean;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'title'>) {
  return (
    <button type="button" className={`icon-btn${active ? ' active' : ''}${danger ? ' danger' : ''} ${className}`} aria-label={label} aria-pressed={active} data-tip={label} data-keys={keys} {...rest}>
      <Icon name={icon} size={size} />
    </button>
  );
}

export interface Choice<T extends string> { value: T; label?: string; icon?: IconName; tip?: string; disabled?: boolean }
/** One of a few values, all visible at once. */
export function Segmented<T extends string>({ value, options, onChange, disabled, label }: { value: T | undefined; options: Choice<T>[]; onChange: (v: T) => void; disabled?: boolean; label?: string }) {
  return (
    <span className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className={value === o.value ? 'on' : ''} disabled={disabled || o.disabled} aria-label={o.label ? undefined : o.tip} data-tip={o.tip} onClick={() => onChange(o.value)}>
          {o.icon && <Icon name={o.icon} size={15} />}
          {o.label && <span>{o.label}</span>}
        </button>
      ))}
    </span>
  );
}

/** Independent on/off buttons, e.g. bold and italic. */
export function Toggles({ items, disabled }: { items: { icon: IconName; label: string; on: boolean; onChange: (v: boolean) => void; keys?: string }[]; disabled?: boolean }) {
  return (
    <span className="segmented" role="group">
      {items.map((i) => (
        <button key={i.label} type="button" aria-pressed={i.on} className={i.on ? 'on' : ''} disabled={disabled} aria-label={i.label} data-tip={i.label} data-keys={i.keys} onClick={() => i.onChange(!i.on)}><Icon name={i.icon} size={15} /></button>
      ))}
    </span>
  );
}

export function Switch({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: React.ReactNode; hint?: string; disabled?: boolean }) {
  return (
    <label className={`switch${disabled ? ' disabled' : ''}`}>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <i aria-hidden="true" />
      <span><Caption label={label} hint={hint} /></span>
    </label>
  );
}

/* ── popovers and menus ─────────────────────────────────────────────────── */

/** A box next to `anchor`, always inside the window. Closes with Escape or a click elsewhere. */
export function Popover({ anchor, onClose, children, className = '', width, align = 'start', side = 'below', role }: {
  anchor: HTMLElement | null; onClose: () => void; children: React.ReactNode; className?: string; width?: number; align?: 'start' | 'end'; side?: 'below' | 'left'; role?: string;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  useEscape(true, onClose);
  const place = useCallback(() => {
    const a = anchor?.getBoundingClientRect(), b = box.current;
    if (!a || !b) return;
    const w = b.offsetWidth, h = b.scrollHeight + 2, vw = window.innerWidth, vh = window.innerHeight, gap = 6, edge = 8;
    let left = side === 'left' ? a.left - w - gap : align === 'end' ? a.right - w : a.left;
    let top = side === 'left' ? a.top : a.bottom + gap;
    let maxHeight = vh - 2 * edge;
    if (side === 'left') {
      if (left < edge) left = Math.min(a.right + gap, vw - w - edge);
      top = Math.max(edge, Math.min(top, vh - h - edge));
    } else {
      const below = vh - a.bottom - gap - edge, above = a.top - gap - edge;
      if (h > below && above > below) { top = Math.max(edge, a.top - gap - h); maxHeight = above; } else maxHeight = below;
    }
    left = Math.max(edge, Math.min(left, vw - w - edge));
    setPos((p) => (p && p.left === left && p.top === top && p.maxHeight === maxHeight ? p : { left, top, maxHeight }));
  }, [anchor, align, side]);
  useLayoutEffect(place);
  useEffect(() => {
    const outside = (e: Event) => {
      const n = e.target as Node;
      if (!box.current?.contains(n) && !anchor?.contains(n) && !(n as Element).closest?.('.popover')) onClose();
    };
    const again = () => place();
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', again);
    window.addEventListener('scroll', again, true);
    return () => { window.removeEventListener('pointerdown', outside, true); window.removeEventListener('resize', again); window.removeEventListener('scroll', again, true); };
  }, [anchor, onClose, place]);
  return createPortal(
    <div ref={box} role={role} className={`popover ${className}`} style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, width, maxHeight: pos?.maxHeight, visibility: pos ? undefined : 'hidden' }} onPointerDown={(e) => e.stopPropagation()}>
      {children}
    </div>,
    document.body
  );
}

export type MenuItem = { label: string; icon?: IconName; keys?: string; hint?: string; disabled?: boolean; danger?: boolean; checked?: boolean; run: () => void } | 'line' | { title: string };

/** The entries of a menu, operable with the arrow keys. */
export function MenuList({ items, onDone }: { items: MenuItem[]; onDone: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => { ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true }); }, []);
  return (
    <div
      ref={ref}
      className={`menu${items.some((i) => i !== 'line' && 'label' in i && (i.icon || i.checked !== undefined)) ? '' : ' plain'}`}
      role="menu"
      onKeyDown={(e) => {
        const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
        if (e.key !== 'Escape') e.stopPropagation();
        if (!step) return;
        e.preventDefault();
        const all = [...ref.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length]?.focus();
      }}
    >
      {items.map((it, i) => (it === 'line' ? <hr key={i} /> : 'title' in it ? <div key={i} className="menu-title">{it.title}</div> : (
        <button key={i} type="button" role="menuitem" className={it.danger ? 'danger' : undefined} disabled={it.disabled} onClick={() => { onDone(); it.run(); }}>
          <span className="menu-icon">{it.checked !== undefined ? it.checked && <Icon name="check" size={15} /> : it.icon && <Icon name={it.icon} size={15} />}</span>
          <span className="menu-label">{it.label}{it.hint && <small>{it.hint}</small>}</span>
          {it.keys && <kbd>{keyText(it.keys)}</kbd>}
        </button>
      )))}
    </div>
  );
}

/** A button that opens a menu or any other small window below itself. */
export function Dropdown({ button, items, children, align = 'start', width, className = '', popClass = '', tip, disabled, label }: {
  button: React.ReactNode; items?: MenuItem[]; children?: (close: () => void) => React.ReactNode; align?: 'start' | 'end'; width?: number; className?: string; popClass?: string; tip?: string; disabled?: boolean; label?: string;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => { setOpen(false); anchor?.focus({ preventScroll: true }); }, [anchor]);
  return (
    <>
      <button ref={setAnchor} type="button" className={`${className}${open ? ' open' : ''}`} aria-haspopup="menu" aria-expanded={open} aria-label={label} data-tip={open ? undefined : tip} disabled={disabled} onClick={() => setOpen((o) => !o)}>{button}</button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} align={align} width={width} className={popClass}>
          {items ? <MenuList items={items} onDone={() => setOpen(false)} /> : children?.(close)}
        </Popover>
      )}
    </>
  );
}

/** Right-click menu at the mouse position. */
export function ContextMenu({ at, items, onClose }: { at: { x: number; y: number }; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState(at);
  useEscape(true, onClose);
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({ x: Math.max(4, Math.min(at.x, window.innerWidth - r.width - 8)), y: Math.max(4, Math.min(at.y, window.innerHeight - r.height - 8)) });
  }, [at]);
  useEffect(() => {
    const outside = (e: Event) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('wheel', outside, true);
    window.addEventListener('blur', onClose);
    return () => { window.removeEventListener('pointerdown', outside, true); window.removeEventListener('wheel', outside, true); window.removeEventListener('blur', onClose); };
  }, [onClose]);
  return createPortal(
    <div ref={ref} className="popover ctx-menu" style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}><MenuList items={items} onDone={onClose} /></div>,
    document.body
  );
}

/** A small "?" with an explanation. */
/** A caption with its question mark, which never stands alone in the second line. */
export function Caption({ label, hint }: { label: React.ReactNode; hint?: string }) {
  if (!hint) return <>{label}</>;
  const at = typeof label === 'string' ? label.lastIndexOf(' ') + 1 : 0;
  return <>{typeof label === 'string' && label.slice(0, at)}<span className="with-hint">{typeof label === 'string' ? label.slice(at) : label}<Hint text={hint} /></span></>;
}
export function Hint({ text }: { text: string }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={setAnchor} type="button" className="hint-btn" aria-label={t('Explanation')} aria-expanded={open} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((o) => !o); }}>?</button>
      {open && <Popover anchor={anchor} onClose={() => setOpen(false)} className="hint-pop" width={250}><p>{text}</p></Popover>}
    </>
  );
}

/* ── dialogs ────────────────────────────────────────────────────────────── */

export function Dialog({ title, sub, onClose, children, footer, size = 'medium', className = '' }: {
  title: React.ReactNode; sub?: React.ReactNode; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; size?: 'small' | 'medium' | 'large' | 'full'; className?: string;
}) {
  const id = useId();
  return (
    <Backdrop onClose={onClose} className={size === 'full' ? 'for-full' : ''}>
      <div className={`dialog ${size} ${className}`} role="dialog" aria-modal="true" aria-labelledby={id}>
        <header>
          <div><h2 id={id}>{title}</h2>{sub && <p>{sub}</p>}</div>
          <IconButton icon="x" label={t('Close')} keys="Esc" onClick={onClose} />
        </header>
        <div className="dialog-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </Backdrop>
  );
}

interface Question {
  title: string; text?: string; yes: string; no?: string; danger?: boolean;
  input?: { label: string; value: string; placeholder?: string; check?: (v: string) => string | null };
  answer: (v: string | null) => void;
}
const question = createStore<Question | null>(null);
const pose = (q: Omit<Question, 'answer'>) => new Promise<string | null>((resolve) => question.set({ ...q, answer: (v) => { question.set(null); resolve(v); } }));
/** "Delete ...?": true when confirmed. */
export const confirmDialog = (q: { title: string; text?: string; yes: string; no?: string; danger?: boolean }): Promise<boolean> => pose(q).then((v) => v !== null);
/** Asks for one line of text; null when cancelled. */
export const inputDialog = (q: { title: string; text?: string; yes: string; label: string; value?: string; placeholder?: string; check?: (v: string) => string | null }): Promise<string | null> =>
  pose({ title: q.title, text: q.text, yes: q.yes, input: { label: q.label, value: q.value ?? '', placeholder: q.placeholder, check: q.check } });

function QuestionDialog({ q }: { q: Question }) {
  const [value, setValue] = useState(q.input?.value ?? '');
  const problem = q.input && value.trim() ? q.input.check?.(value.trim()) ?? null : null;
  const ready = !q.input || (!!value.trim() && !problem);
  const yes = () => { if (ready) q.answer(q.input ? value.trim() : 'yes'); };
  return (
    <Dialog
      title={q.title} size="small" onClose={() => q.answer(null)}
      footer={<><Button onClick={() => q.answer(null)}>{q.no ?? t('Cancel')}</Button><Button kind={q.danger ? 'danger' : 'primary'} disabled={!ready} onClick={yes} data-autofocus={q.input ? undefined : true}>{q.yes}</Button></>}
    >
      {q.text && <p className="dialog-text">{q.text}</p>}
      {q.input && (
        <label className="stacked-field">
          <span>{q.input.label}</span>
          <input data-autofocus value={value} placeholder={q.input.placeholder} onFocus={(e) => e.target.select()} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); yes(); } }} />
          {problem && <em className="field-problem">{problem}</em>}
        </label>
      )}
    </Dialog>
  );
}

export function Toasts() {
  const toasts = useToasts();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((x) => (
        <div key={x.id} className={`toast is-${x.kind}`}>
          <Icon name={x.kind === 'success' ? 'ok' : x.kind === 'error' ? 'error' : 'info'} />
          <div><b>{tm(x.text)}</b>{x.detail && <p>{tm(x.detail)}</p>}</div>
          {x.action && <button type="button" className="toast-action" onClick={() => { dismiss(x.id); x.action!.run(); }}>{x.action.label}</button>}
          <button type="button" className="toast-close" aria-label={t('Close')} onClick={() => dismiss(x.id)}><Icon name="x" size={14} /></button>
        </div>
      ))}
    </div>
  );
}

/** Tooltips of everything with data-tip, with the keyboard shortcut in data-keys. */
function Tooltips() {
  const [tip, setTip] = useState<{ text: string; keys?: string; x: number; y: number; above: boolean } | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    let timer = 0, warm = 0;
    const hide = () => { window.clearTimeout(timer); setTip((x) => { if (x) warm = Date.now(); return null; }); };
    const show = (e: Event) => {
      const n = (e.target as Element).closest?.<HTMLElement>('[data-tip]');
      window.clearTimeout(timer);
      if (!n || (e as PointerEvent).pointerType === 'touch') return setTip(null);
      // the next one right away while moving along a toolbar
      timer = window.setTimeout(() => {
        if (!n.isConnected || !n.dataset.tip) return;
        // next to the button; for long things such as the rulers next to the mouse
        const q = n.getBoundingClientRect(), { clientX: x, clientY: y } = e as PointerEvent, r = Math.max(q.width, q.height) > 400 ? { left: x, top: y - 4, bottom: y + 18, width: 0 } : q, above = r.bottom + 44 > window.innerHeight;
        setTip({ text: n.dataset.tip, keys: n.dataset.keys, x: r.left + r.width / 2, y: above ? r.top - 6 : r.bottom + 6, above });
      }, Date.now() - warm < 400 ? 40 : 450);
    };
    window.addEventListener('pointerover', show);
    window.addEventListener('pointerdown', hide, true);
    window.addEventListener('keydown', hide, true);
    window.addEventListener('wheel', hide, { passive: true, capture: true });
    return () => { window.removeEventListener('pointerover', show); window.removeEventListener('pointerdown', hide, true); window.removeEventListener('keydown', hide, true); window.removeEventListener('wheel', hide, true); window.clearTimeout(timer); };
  }, []);
  useLayoutEffect(() => {
    const b = box.current;
    if (!b || !tip) return;
    const w = b.offsetWidth;
    b.style.left = `${Math.max(6, Math.min(tip.x - w / 2, window.innerWidth - w - 6))}px`;
  }, [tip]);
  return tip && createPortal(<div ref={box} className={`tooltip${tip.above ? ' above' : ''}`} style={{ top: tip.y }}>{tip.text}{tip.keys && <kbd>{keyText(tip.keys)}</kbd>}</div>, document.body);
}

/** Everything that lies above the page: questions, messages, tooltips. */
export function Overlays() {
  const q = question.use();
  return <>{q && <QuestionDialog key={q.title} q={q} />}<Toasts /><Tooltips /></>;
}

/* ── fields ─────────────────────────────────────────────────────────────── */

/** Label on the left, control on the right. `stacked`: label above. */
export function Field({ label, hint, children, stacked, plain }: { label: React.ReactNode; hint?: string; children: React.ReactNode; stacked?: boolean; plain?: boolean }) {
  const Tag = plain ? 'div' : 'label'; // inside a <label> a click on the caption would press the first button
  return <Tag className={`field${stacked ? ' stacked' : ''}`}><span className="field-label"><Caption label={label} hint={hint} /></span><span className="field-control">{children}</span></Tag>;
}

const openGroups = createStore<Record<string, boolean>>({}, 'printflow-groups');
/** A group of settings that can be folded away; the program remembers which ones are open. */
export function Group({ id, title, children, closed, action, count }: { id: string; title: string; children: React.ReactNode; closed?: boolean; action?: React.ReactNode; count?: number }) {
  const all = openGroups.use();
  const open = all[id] ?? !closed;
  return (
    <section className={`group${open ? '' : ' closed'}`} data-group={id}>
      <div className="group-head">
        <button type="button" aria-expanded={open} onClick={() => openGroups.set({ ...all, [id]: !open })}><Icon name="down" size={14} />{title}{count ? <span className="count">{count}</span> : null}</button>
        {action}
      </div>
      {open && <div className="group-body">{children}</div>}
    </section>
  );
}
export const openGroup = (id: string): void => openGroups.set({ ...openGroups.get(), [id]: true });

/** "12,5", "12.5" and small sums such as "210/3" or "15+2.5" */
function readNumber(text: string): number | null {
  const s = text.replace(/,/g, '.').replace(/\s+|mm|pt|in|%|°/g, '');
  if (!s || !/^[-+*/().\d]+$/.test(s)) return null;
  const parts = s.match(/^-?\d*\.?\d+(?:[-+*/]-?\d*\.?\d+)*$/) ? s.match(/(?:^-)?\d*\.?\d+|[-+*/]/g) : null;
  if (!parts) return null;
  const stack = [Number(parts[0])];
  for (let i = 1; i < parts.length; i += 2) {
    const op = parts[i], v = Number(parts[i + 1]);
    if (op === '*') stack.push(stack.pop()! * v); else if (op === '/') stack.push(stack.pop()! / v); else stack.push(op === '-' ? -v : v);
  }
  const n = stack.reduce((a, b) => a + b, 0);
  return Number.isFinite(n) ? n : null;
}

/**
 * A number. While it has the focus it shows exactly what was typed; the layout follows with
 * every valid number. Arrow keys change it, Shift in larger steps. `length`: the value is a
 * length in points, shown in the unit of the user.
 */
export function NumberInput({ value, onChange, disabled, min, max, step, suffix, length, placeholder, icon, label, clear }: {
  value: number | undefined; onChange: (v: number | undefined) => void; disabled?: boolean; min?: number; max?: number; step?: number; suffix?: string; length?: boolean; placeholder?: string; icon?: string; label?: string;
  /** an empty field is a valid answer */
  clear?: boolean;
}) {
  const unit = useUnit();
  const [draft, setDraft] = useState<string | null>(null);
  const comma = decimalComma();
  const show = (v: number) => { const s = String(Math.round((length ? toUnit(v) : v) * 100) / 100); return comma ? s.replace('.', ',') : s; };
  const by = step ?? (length ? (unit === 'in' ? 0.05 : 1) : 1);
  const limit = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  const put = (shown: number) => { const v = length ? fromUnit(shown, getUnit()) : Math.round(shown * 1000) / 1000; const ok = limit(v); onChange(ok); return ok; };
  return (
    <span className={`num${disabled ? ' disabled' : ''}`}>
      {icon && <span className="num-icon" aria-hidden="true">{icon}</span>}
      <input
        inputMode="decimal"
        aria-label={label ?? icon}
        value={draft ?? (value === undefined ? '' : show(value))}
        placeholder={placeholder}
        disabled={disabled}
        onFocus={(e) => { setDraft(e.target.value); e.target.select(); }}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = readNumber(e.target.value);
          if (n === null || !/^-?[\d.,\s]+$/.test(e.target.value)) return; // sums are taken over when they are complete
          const v = length ? fromUnit(n) : n;
          if (v >= (min ?? -Infinity) && v <= (max ?? Infinity)) onChange(v);
        }}
        onBlur={() => {
          if (draft !== null) {
            const n = readNumber(draft);
            if (!draft.trim()) { if (clear && value !== undefined) onChange(undefined); } else if (n !== null && (value === undefined || show(length ? fromUnit(n) : n) !== show(value))) put(n);
          }
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') return (e.target as HTMLInputElement).blur();
          const d = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
          if (!d) return;
          e.preventDefault();
          const now = readNumber(draft ?? '') ?? (value === undefined ? 0 : length ? toUnit(value) : value);
          const ok = put(Math.round((now + d * by * (e.shiftKey ? 10 : 1)) * 1000) / 1000);
          setDraft(show(ok));
        }}
      />
      {(suffix || length) && <span className="num-unit" aria-hidden="true">{suffix ?? unit}</span>}
    </span>
  );
}

/** One line of text; typing changes the layout at once. */
export function TextInput({ value, onChange, disabled, mono, placeholder, label, autoFocus }: { value: string | undefined; onChange: (v: string | undefined) => void; disabled?: boolean; mono?: boolean; placeholder?: string; label?: string; autoFocus?: boolean }) {
  return <input className={mono ? 'mono' : undefined} aria-label={label} value={value ?? ''} disabled={disabled} placeholder={placeholder} autoFocus={autoFocus} spellCheck={!mono} onChange={(e) => onChange(e.target.value || undefined)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />;
}

export function SearchInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <span className="search">
      <Icon name="search" size={15} />
      <input type="search" value={value} placeholder={placeholder} aria-label={placeholder} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && value) { e.stopPropagation(); onChange(''); } }} />
      {value && <button type="button" aria-label={t('Clear the search')} onClick={() => onChange('')}><Icon name="x" size={13} /></button>}
    </span>
  );
}

export function CopyButton({ text, label, kind }: { text: string; label?: string; kind?: 'primary' }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const copy = async () => {
    try {
      if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
      else {
        // without HTTPS the browser has no clipboard for web pages: the old way still works
        const area = Object.assign(document.createElement('textarea'), { value: text });
        area.style.cssText = 'position:fixed;opacity:0';
        document.body.appendChild(area); area.select();
        const ok = document.execCommand('copy'); area.remove();
        if (!ok) throw new Error();
      }
      setState('done');
    } catch { setState('failed'); }
    window.setTimeout(() => setState('idle'), 1600);
  };
  const say = state === 'done' ? t('Copied') : state === 'failed' ? t('Press Ctrl+C') : label;
  return label ? <Button icon={state === 'done' ? 'check' : 'copy'} kind={kind} size="small" onClick={copy}>{say}</Button>
    : <IconButton icon={state === 'done' ? 'check' : 'copy'} label={state === 'done' ? t('Copied') : t('Copy')} onClick={copy} />;
}

/** A click opens the file dialog; files can be dropped on it as well. */
export function FileDrop({ accept, multiple, busy, onFiles, children }: { accept: string; multiple?: boolean; busy?: boolean; onFiles: (files: File[]) => void; children: React.ReactNode }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);
  return (
    <button
      type="button" className={`file-drop${over ? ' over' : ''}`} disabled={busy}
      onClick={() => input.current?.click()}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = [...e.dataTransfer.files]; if (f.length) onFiles(multiple ? f : f.slice(0, 1)); }}
    >
      {busy ? <span className="spinner" /> : <Icon name="upload" size={20} />}
      <span>{children}</span>
      <input ref={input} type="file" accept={accept} multiple={multiple} hidden onClick={(e) => e.stopPropagation()} onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) onFiles(f); }} />
    </button>
  );
}

/** Lets the user choose a file without a visible field. */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept });
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}
export function saveFile(name: string, content: BlobPart, type: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
