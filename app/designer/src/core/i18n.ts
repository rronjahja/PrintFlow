import { createStore } from './store';
import { de, deMessages } from '../i18n/de';

/**
 * The language of the user interface. English texts are the keys; i18n/de.ts holds the
 * German ones. A text that is missing there simply stays English.
 */
export type Lang = 'en' | 'de';
export const LANGUAGES: { code: Lang; label: string }[] = [{ code: 'en', label: 'English' }, { code: 'de', label: 'Deutsch' }];

const store = createStore<Lang>(/^de\b/i.test(navigator.language) ? 'de' : 'en', 'printflow-lang', (v) => v === 'en' || v === 'de');
const mark = () => { document.documentElement.lang = store.get(); };
mark();
export const getLang = store.get;
export const useLang = store.use;
export const setLang = (l: Lang) => { store.set(l); mark(); };

type Vars = Record<string, string | number>;
/** t('Page {n} of {all}', { n: 1, all: 3 }) */
export function t(text: string, vars?: Vars): string {
  const out = store.get() === 'de' ? de[text] ?? text : text;
  return vars ? out.replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? String(vars[k]) : all)) : out;
}
/** One of two texts, depending on the number: tn(3, '{n} page', '{n} pages') */
export const tn = (n: number, one: string, many: string, vars?: Vars): string => t(n === 1 ? one : many, { n, ...vars });

const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const KEYS: [RegExp, string][] = [[/Ctrl/g, 'Strg'], [/Shift/g, 'Umschalt'], [/\bDel\b/, 'Entf'], [/Space/, 'Leertaste'], [/Click/, 'Klick'], [/Drag/, 'Ziehen'], [/Scroll/, 'Mausrad'], [/Page up/, 'Bild auf'], [/Page down/, 'Bild ab'], [/Enter/, 'Eingabe']];
/** "Ctrl+Z" as it is written on the keyboard of the user. */
export function keyText(keys: string): string {
  const own = store.get() === 'de' ? KEYS.reduce((s, [k, x]) => s.replace(k, x), keys) : keys;
  return MAC ? own.replace(/(Ctrl|Strg)\+/g, '\u2318').replace(/Alt\+/g, '\u2325').replace(/(Shift|Umschalt)\+/g, '\u21e7') : own;
}

const SECTION = /^Section ("[^"]*"|\S+?)(, column (\d+)(?: \("([^"]*)"\))?)?(, element ("[^"]*"))?(?=[ :,])(.*)$/s;
const INVOICE = /^The e-invoice does not satisfy EN 16931: (.*)$/s;

/** Messages that come from the server or the browser. */
export function tm(message: string): string {
  if (store.get() !== 'de' || !message) return message;
  if (de[message]) return de[message];
  for (const [pattern, text] of deMessages) if (pattern.test(message)) return message.replace(pattern, text as string);
  // 'Section "Items", column 2: no field selected.' names the place first
  const place = SECTION.exec(message);
  if (place) return `Bereich ${place[1]}${place[2] ? `, Spalte ${place[3]}${place[4] ? ` ("${place[4]}")` : ''}` : ''}${place[5] ? `, Element ${place[6]}` : ''}${tm(place[7])}`;
  // several messages, each with the number of its rule
  const list = INVOICE.exec(message);
  if (list) return `Die E-Rechnung erfüllt die EN 16931 nicht: ${list[1].split(/ (?=\[[A-Z])/).map((x) => x.replace(/^(\[[^\]]+\]) (.*)$/s, (_all, rule: string, text: string) => `${rule} ${tm(text.replace(/ Map "[\w.]+".*$/, ''))}`)).join(' ')}`;
  return message;
}
