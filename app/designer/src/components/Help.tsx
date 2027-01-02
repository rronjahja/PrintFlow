import { keyText, t } from '../core/i18n';
import { Dialog } from './ui';

const SHORTCUTS: [string, [string, string][]][] = [
  ['Editing', [['Ctrl+Z / Ctrl+Y', 'Undo and redo'], ['Ctrl+C / Ctrl+X / Ctrl+V', 'Copy, cut, paste; also into other templates, and pictures and texts from other programs'], ['Ctrl+D', 'Duplicate'], ['Del', 'Delete'], ['Enter', 'Write in the selected text'], ['Ctrl+B / Ctrl+I / Ctrl+U', 'Bold, italic, underlined'], ['Ctrl+Alt+C / Ctrl+Alt+V', 'Copy the look and apply it to something else']]],
  ['Selecting', [['Click', 'Select'], ['Ctrl+Click', 'Add to the selection or remove from it'], ['Alt+Click', 'Select what lies underneath'], ['Shift+Drag', 'Draw a frame inside a section'], ['Ctrl+A', 'Select all'], ['Esc', 'From the element to its section, then to the page'], ['Ctrl+G / Ctrl+Shift+G', 'Group and ungroup']]],
  ['Moving', [['↑ ↓ ← →', 'Move a little; with Shift further, with Alt change the size'], ['Alt+Drag', 'Move without snapping to lines'], ['Shift', 'While resizing: keep or free the proportions. While turning: steps of 15°'], ['Ctrl+↑ / Ctrl+↓', 'Forward and backward; with Shift to the front or back']]],
  ['View', [['Ctrl+Scroll', 'Zoom where the mouse is'], ['Ctrl+0 / Ctrl+1', 'Whole page, full width'], ['Space+Drag', 'Move the page'], ['Page up / Page down', 'Previous and next page'], ['Ctrl+P', 'Preview'], ['Ctrl+S', 'Save at once (happens by itself as well)']]]
];
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog size="large" title={t('Keyboard shortcuts')} onClose={onClose}>
      <div className="shortcuts">{SHORTCUTS.map(([group, list]) => <section key={group}><h3>{t(group)}</h3><dl>{list.map(([k, text]) => <div key={k}><dt>{k.split(' / ').map((x, i) => <span key={x}>{i > 0 && ' '}<kbd>{keyText(x)}</kbd></span>)}</dt><dd>{t(text)}</dd></div>)}</dl></section>)}</div>
    </Dialog>
  );
}
