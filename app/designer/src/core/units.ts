import { createStore } from './store';

/**
 * Layouts are stored in points, as in a PDF. People measure in millimetres or inches,
 * so every length is shown and typed in the unit of their choice.
 */
export type Unit = 'mm' | 'pt' | 'in';
export const UNITS: Unit[] = ['mm', 'pt', 'in'];
const PER: Record<Unit, number> = { mm: 72 / 25.4, pt: 1, in: 72 };
const DIGITS: Record<Unit, number> = { mm: 1, pt: 1, in: 2 };
/** snap: distance of the grid things snap to; line: of the visible lines; tick / label: on the rulers (all in the unit). */
const SCALE: Record<Unit, { snap: number; line: number; tick: number; label: number; nudge: number }> = {
  mm: { snap: 1, line: 5, tick: 5, label: 10, nudge: 0.5 },
  pt: { snap: 5, line: 10, tick: 10, label: 50, nudge: 1 },
  in: { snap: 1 / 16, line: 1 / 4, tick: 1 / 8, label: 1, nudge: 1 / 32 }
};

const store = createStore<Unit>('mm', 'printflow-unit', (v) => UNITS.includes(v as Unit));
export const getUnit = store.get;
export const setUnit = store.set;
export const useUnit = store.use;

/** Two decimals of a point are far finer than any printer. */
export const round2 = (v: number): number => Math.round(v * 100) / 100;
export const toUnit = (pt: number, u: Unit = getUnit()): number => { const f = 10 ** DIGITS[u]; return Math.round((pt / PER[u]) * f) / f; };
export const fromUnit = (v: number, u: Unit = getUnit()): number => round2(v * PER[u]);

/** Distance of the snapping grid, of its visible lines and of the ruler marks, in points. */
export const gridStep = (u: Unit = getUnit()): number => SCALE[u].snap * PER[u];
export const gridLine = (u: Unit = getUnit()): number => SCALE[u].line * PER[u];
export const rulerStep = (u: Unit, zoom: number): { tick: number; label: number; per: number } => {
  const s = SCALE[u];
  // labels need about 34 pixels each
  let k = 1;
  while (s.label * k * PER[u] * zoom < 34) k *= k === 2 ? 2.5 : 2;
  return { tick: s.tick * k * PER[u], label: s.label * k * PER[u], per: PER[u] };
};
/** One press of an arrow key. */
export const nudgeStep = (u: Unit = getUnit()): number => SCALE[u].nudge * PER[u];

/** A free position, tidied up to a tenth of a millimetre (or a whole point). */
export const tidy = (pt: number, u: Unit = getUnit()): number => (u === 'pt' ? Math.round(pt) : round2(Math.round((pt / PER[u]) * (u === 'mm' ? 10 : 100)) / (u === 'mm' ? 10 : 100) * PER[u]));

export const decimalComma = (): boolean => /^(de|fr|es|it|nl|pl|pt|sq|da|sv|nb|fi|cs|tr)/.test(document.documentElement.lang || navigator.language);
/** "12.5" or "12,5", for reading. */
export const fmtNumber = (v: number): string => (decimalComma() ? String(v).replace('.', ',') : String(v));
/** '8.5 × 11 in' with the decimal comma of the language. */
export const sizeText = (size: string): string => (decimalComma() ? size.replace(/\./g, ',') : size);
/** '38 KB', '1.2 MB' or '1,2 MB' */
export const fileSize = (bytes: number): string => (bytes > 900_000 ? `${fmtNumber(Math.round(bytes / 104_857.6) / 10)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
export const fmtSize = (w: number, h: number, u: Unit = getUnit()): string => `${fmtNumber(toUnit(w, u))} × ${fmtNumber(toUnit(h, u))} ${u}`;
