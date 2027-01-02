import { createStore } from './store';
import { getLang, t } from './i18n';
import type { Layout } from './types';
import { knowFonts } from '../utils/geometry';

/** What the server offers for designing: fonts, icons and ready-made designs. */
export interface KitFont { name: string; kind: 'sans' | 'serif' | 'mono' | 'script'; styles: string[] }
export interface StarterInfo { key: string; name: string; description: string; group: string; documentType: string | null; page: Layout['page'] }
export interface Starter extends StarterInfo { layout: Layout; data: unknown; fileNamePattern: string | null }
export interface Kit { fonts: KitFont[]; icons: Record<string, Record<string, string>>; starters: StarterInfo[] }

const store = createStore<Kit>({ fonts: [], icons: {}, starters: [] });
export const useKit = store.use;
let loaded = '';

export async function loadKit(): Promise<void> {
  const lang = getLang();
  if (loaded === lang) return;
  loaded = lang;
  if (!document.getElementById('kit-fonts')) {
    const link = Object.assign(document.createElement('link'), { id: 'kit-fonts', rel: 'stylesheet', href: '/api/v1/fonts.css' });
    document.head.appendChild(link);
  }
  try {
    const res = await fetch(`/api/v1/design-kit?lang=${lang}`);
    if (!res.ok) throw new Error(String(res.status));
    const kit = await res.json() as Kit;
    knowFonts(kit.fonts.map((f) => f.name));
    store.set(kit);
  } catch { loaded = ''; } // the next screen tries again; everything works without the kit
}

/** Words people look for that differ from the name of the file. */
const ICON_WORDS: Record<string, string> = {
  'map-pin': 'Place, address', house: 'House, home', building: 'Building, company', 'at-sign': 'At sign, mail', mail: 'Letter, mail', 'message-circle': 'Message', globe: 'Globe, website',
  'file-text': 'Document', 'clipboard-check': 'Checklist', landmark: 'Bank, authority', scale: 'Scales, law', award: 'Medal, award', 'trending-up': 'Growth', package: 'Parcel', truck: 'Truck, delivery',
  'shield-check': 'Shield, guarantee', question: 'Question mark', warning: 'Warning, danger', zap: 'Flash, electricity', cog: 'Gear', plug: 'Plug, electricity', droplet: 'Drop, water', leaf: 'Leaf, nature',
  mic: 'Microphone', utensils: 'Cutlery, food', 'graduation-cap': 'Graduation, training', stethoscope: 'Stethoscope, health', 'book-open': 'Book', tag: 'Price tag'
};
/** What an icon shows, in the language of the interface. */
export function iconName(name: string): string {
  const key = `icon:${name}`, own = t(key);
  return own !== key ? own : ICON_WORDS[name] ?? (name.charAt(0).toUpperCase() + name.slice(1)).replace(/-/g, ' ');
}

export const isKitFont = (name: string): boolean => store.get().fonts.some((f) => f.name === name);
export const iconPath = (name?: string): string | undefined => {
  for (const group of Object.values(store.get().icons)) if (name && group[name]) return group[name];
  return undefined;
};
