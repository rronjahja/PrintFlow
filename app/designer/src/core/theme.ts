/** Theme colours, fills and ready-made schemes; the same rules as in lib/style.js. */
import type { GradientFill, Layout } from './types';

export type Theme = NonNullable<Layout['theme']>;

/** '@primary' → theme.colors.primary; plain colors pass through. */
export function resolveColor(value: string | undefined, theme?: Theme): string | undefined {
  if (!value) return value;
  if (value.startsWith('@')) return theme?.colors?.[value.slice(1)] ?? '#111111';
  return value;
}

/** Colours of a new template. Everything that uses them changes with the theme. */
export const DEFAULT_COLORS: Record<string, string> = { primary: '#2456c4', accent: '#f59e0b', text: '#1b2430', muted: '#667085', line: '#d0d5dd', surface: '#f2f5fa' };

const COLOR = /^(color|fill|stripe|background|itemSeparator)$|(Color|Fill|Background)$/;
/** The same thing with other colors: `other` says what stands in for a theme color ("@name"), or nothing when it stays. */
export function recolor<T>(v: T, other: (name: string) => string | undefined): T {
  const go = (x: unknown, key: string): unknown => {
    if (typeof x === 'string') return COLOR.test(key) && x.startsWith('@') ? other(x.slice(1)) ?? x : x;
    if (Array.isArray(x)) return x.map((e) => go(e, key));
    return x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, e]) => [k, go(e, k)])) : x;
  };
  return go(v, '') as T;
}

/** Theme colors that a template does not have become real ones. */
export const knownColors = <T>(v: T, colors: Record<string, string> = {}): T => recolor(v, (name) => (colors[name] === undefined ? DEFAULT_COLORS[name] ?? '#111111' : undefined));

/** Fill (color | gradient) → CSS background value for the canvas preview. */
export function fillToCss(fill: string | GradientFill | undefined, theme?: Theme): string | undefined {
  if (!fill) return undefined;
  if (typeof fill === 'string') return resolveColor(fill, theme);
  if (fill.type === 'linear' && Array.isArray(fill.stops) && fill.stops.length >= 2) {
    const angle = (fill.angle ?? 0) + 90; // pdf angle 0 = left→right; css 90deg = left→right
    const stops = fill.stops
      .map((s) => `${resolveColor(s.color, theme) ?? '#000'} ${Math.round((s.at ?? 0) * 100)}%`)
      .join(', ');
    return `linear-gradient(${angle}deg, ${stops})`;
  }
  return undefined;
}

/* ── color math for the picker ───────────────────────────────────────── */

export function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/** WCAG relative-luminance contrast ratio between two hex colors. */
export function contrastRatio(hexA: string, hexB: string): number {
  const lum = (hex: string) => {
    const rgb = hexToRgb(hex);
    if (!rgb) return 1;
    const t = (v: number) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * t(rgb.r) + 0.7152 * t(rgb.g) + 0.0722 * t(rgb.b);
  };
  const a = lum(hexA) + 0.05, b = lum(hexB) + 0.05;
  return Math.round((Math.max(a, b) / Math.min(a, b)) * 100) / 100;
}
/** Is a text of this color meant for a dark ground? */
export const isLight = (color: string | undefined): boolean => !!color && !!hexToRgb(color) && contrastRatio(color, '#ffffff') < 2.4;
/** Color of a field name on the page, or of a field the data does not have. On a dark ground the text is light, so these are, too. */
export function nameColor(missing: boolean, own: string | undefined): string {
  const light = isLight(own);
  return missing ? (light ? '#ffb9ad' : '#b3372b') : light ? own! : '#2456c4';
}

/** What the colours of a theme are for. Templates may have more of their own. */
export const COLOR_NAMES: Record<string, string> = { primary: 'Main color', accent: 'Second color', text: 'Text', muted: 'Quiet text', line: 'Lines', surface: 'Light areas' };

/* ── ready-made colour schemes ─────────────────────────────────────────── */

export interface ThemePreset { name: string; colors: Record<string, string> }
const scheme = (name: string, primary: string, accent: string, text: string, muted: string, line: string, surface: string): ThemePreset => ({ name, colors: { primary, accent, text, muted, line, surface } });
export const THEME_PRESETS: ThemePreset[] = [
  scheme('Royal blue', '#2456c4', '#f59e0b', '#1b2430', '#667085', '#d0d5dd', '#f2f5fa'),
  scheme('Night blue', '#14284b', '#3f8efc', '#141c2b', '#5f6b80', '#cfd6e1', '#eef2f8'),
  scheme('Petrol', '#0b5563', '#e8a33d', '#13262b', '#5c7278', '#cddadd', '#eaf3f4'),
  scheme('Forest', '#1e6b45', '#d4a72c', '#16241c', '#5f7267', '#cfdcd4', '#ecf5ef'),
  scheme('Olive', '#5b6b2f', '#c2703d', '#22261a', '#6c715f', '#d7dac9', '#f3f4ea'),
  scheme('Bordeaux', '#7f1d1d', '#d99a4e', '#261414', '#7c6262', '#e3d3d3', '#faf1f0'),
  scheme('Brick', '#b4472e', '#2f5d73', '#2a1c18', '#7a675f', '#e4d6d0', '#fbf3ef'),
  scheme('Plum', '#6b3fa0', '#e0569b', '#231a2e', '#6f6480', '#dcd3e7', '#f5f0fb'),
  scheme('Graphite', '#2a2927', '#daa33c', '#23211f', '#6f6c68', '#d9d7d3', '#f5f4f2'),
  scheme('Slate', '#334155', '#0ea5e9', '#0f172a', '#64748b', '#cbd5e1', '#f1f5f9'),
  scheme('Turquoise', '#0e8a8a', '#f2784b', '#12292b', '#5b7375', '#cbdfdf', '#e9f6f6'),
  scheme('Black and white', '#111111', '#777777', '#111111', '#666666', '#cccccc', '#f4f4f4')
];
