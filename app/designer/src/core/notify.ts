import { createStore } from './store';

/** Short messages at the bottom of the window. */
export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error';
  text: string;
  detail?: string;
  action?: { label: string; run: () => void };
}
export type Notify = (kind: Toast['kind'], text: string, detail?: string, action?: Toast['action']) => void;

const store = createStore<Toast[]>([]);
export const useToasts = store.use;
export const dismiss = (id: number): void => store.set(store.get().filter((t) => t.id !== id));

let seq = 0;
export const notify: Notify = (kind, text, detail, action) => {
  const id = ++seq;
  // the same message again replaces the old one, and the pile stays small
  store.set([...store.get().filter((t) => t.text !== text || t.detail !== detail).slice(-2), { id, kind, text, detail, action }]);
  // time to read it; problems stay longer
  window.setTimeout(() => dismiss(id), Math.min(12000, (kind === 'error' ? 6000 : 3200) + (detail?.length ?? 0) * 45 + (action ? 2500 : 0)));
};

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
