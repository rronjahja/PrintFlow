import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

/** Open dialogs, menus and popovers, topmost last: Escape closes only the one the user is looking at. */
const open: { close: () => void }[] = [];

window.addEventListener('keydown', (e) => {
  const top = open[open.length - 1];
  if (e.key !== 'Escape' || !top) return;
  e.stopPropagation(); // the designer underneath must not clear its selection as well
  e.preventDefault();
  top.close();
}, true);

/** Registers something that Escape closes while it is open. */
export function useEscape(active: boolean, onClose: () => void): void {
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => {
    if (!active) return;
    const entry = { close: () => latest.current() };
    open.push(entry);
    return () => { open.splice(open.indexOf(entry), 1); };
  }, [active]);
}
export const somethingOpen = (): boolean => open.length > 0;

/**
 * Dimmed page behind a dialog. Closes with Escape or a click next to the dialog. The click
 * has to START there: selecting text in a field and letting go outside keeps the dialog open.
 * The focus moves into the dialog, stays there, and returns to where it was.
 */
export function Backdrop({ onClose, className = '', children }: { onClose: () => void; className?: string; children: React.ReactNode }) {
  useEscape(true, onClose);
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const box = root.current!;
    if (!box.contains(document.activeElement)) (box.querySelector<HTMLElement>('[autofocus], [data-autofocus]') ?? box.querySelector<HTMLElement>('input:not([type=hidden]), textarea, select, button.primary, button'))?.focus();
    return () => { if (before?.isConnected) before.focus({ preventScroll: true }); };
  }, []);
  return createPortal(
    <div
      ref={root}
      className={`overlay ${className}`}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={(e) => {
        if (e.key !== 'Tab') return;
        const all = [...root.current!.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex="0"]')].filter((n) => !(n as HTMLButtonElement).disabled && n.offsetParent !== null);
        const first = all[0], last = all[all.length - 1];
        if (e.shiftKey ? document.activeElement === first : document.activeElement === last) { e.preventDefault(); (e.shiftKey ? last : first)?.focus(); }
      }}
    >
      {children}
    </div>,
    document.body
  );
}
