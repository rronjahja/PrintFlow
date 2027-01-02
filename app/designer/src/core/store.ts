import { useSyncExternalStore } from 'react';

/** What was saved before, possibly by another version: settings that are missing or of another kind have their default. */
function merged<T>(initial: T, saved: unknown): T {
  const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v), kind = (v: unknown) => (Array.isArray(v) ? 'array' : typeof v);
  if (!plain(initial)) return saved as T;
  if (!plain(saved)) return initial;
  return { ...initial, ...Object.fromEntries(Object.entries(saved).filter(([k, v]) => k in initial && (v === null || initial[k] === null || kind(v) === kind(initial[k])))) };
}

/** A value outside of React that components can follow. With `key` it survives a reload. */
export function createStore<T>(initial: T, key?: string, valid: (v: unknown) => boolean = () => true) {
  let value = initial;
  if (key) {
    try {
      const saved = localStorage.getItem(key);
      if (saved !== null) { const v = JSON.parse(saved); if (valid(v)) value = merged(initial, v); }
    } catch { /* storage blocked or an old format: start with the default */ }
  }
  const listeners = new Set<() => void>();
  const get = () => value;
  const set = (next: T) => {
    if (next === value) return;
    value = next;
    if (key) try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* private mode */ }
    listeners.forEach((l) => l());
  };
  const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
  return { get, set, use: () => useSyncExternalStore(subscribe, get) };
}
