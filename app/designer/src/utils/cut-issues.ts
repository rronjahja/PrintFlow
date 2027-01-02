import { t } from '../core/i18n';
import { cutTexts } from '../core/rows';
import type { SheetData } from '../core/sheet';
import { labelOf, type ClientIssue } from '../core/state';
import { growsWithText, isList, mayGrow, sectionName, type Layout } from '../core/types';

/** Texts that nobody could read in the PDF, for the list of problems. */
export const cutIssues = (layout: Layout, s: SheetData): ClientIssue[] => layout.windows.flatMap((w) => cutTexts(w, s).map((el): ClientIssue => {
  const words = { element: labelOf(el), name: sectionName(w) };
  return {
    level: 'warning', windowId: w.id, elementId: el.id, cut: { name: w.name || w.id, canGrow: mayGrow(w) && !w.flow },
    text: isList(w) ? t('{element} needs more room than one entry of "{name}" has.', words) : growsWithText(w) ? t('{element} is cut off, because there is no room for all of its lines on the page.', words) : t('{element} is cut off, because "{name}" is not high enough.', words)
  };
}));
