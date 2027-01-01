import { useEffect, useRef } from 'react';

/** Open dialogs, topmost last: Escape closes only the one the user is looking at. */
const open: { close: () => void }[] = [];

window.addEventListener('keydown', (e) => {
  const top = open[open.length - 1];
  if (e.key !== 'Escape' || !top) return;
  e.stopPropagation(); // the designer underneath must not clear its selection as well
  top.close();
}, true);

/**
 * Dimmed page behind a dialog. Closes with Escape or a click next to the dialog. The click
 * has to START there: selecting text in a field and letting go outside keeps the dialog open.
 */
export function Backdrop({ onClose, className = 'overlay', children }: {
  onClose: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  const latest = useRef(onClose);
  latest.current = onClose;

  useEffect(() => {
    const entry = { close: () => latest.current() };
    open.push(entry);
    return () => { open.splice(open.indexOf(entry), 1); };
  }, []);

  return (
    <div className={className} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {children}
    </div>
  );
}
