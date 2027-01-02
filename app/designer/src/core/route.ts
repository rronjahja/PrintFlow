import { createStore } from './store';

/**
 * Which page is shown. It is kept in the address, so reloading, bookmarks and the back button
 * of the browser work: #/template/<id>, #/statistics, #/about/<section>.
 */
export type AboutSection = 'overview' | 'designer' | 'einvoice' | 'api' | 'architecture';
export type View = { page: 'home' } | { page: 'designer'; id: string } | { page: 'statistics' } | { page: 'about'; section: AboutSection } | { page: 'checker' };

const BASE = import.meta.env.BASE_URL, CHECKER = `${BASE}e-rechnung-pruefen`;

function read(): View {
  if (window.location.pathname.replace(/\/$/, '') === CHECKER) return { page: 'checker' };
  const [page, arg] = window.location.hash.replace(/^#\/?/, '').split('/');
  if (page === 'template' && arg) return { page: 'designer', id: decodeURIComponent(arg) };
  if (page === 'statistics') return { page };
  if (page === 'about') return { page, section: (['overview', 'designer', 'einvoice', 'api', 'architecture'].includes(arg) ? arg : 'overview') as AboutSection };
  return { page: 'home' };
}
const address = (v: View): string => (v.page === 'checker' ? CHECKER : v.page === 'designer' ? `${BASE}#/template/${encodeURIComponent(v.id)}` : v.page === 'statistics' ? `${BASE}#/statistics` : v.page === 'about' ? `${BASE}#/about/${v.section}` : BASE);

const store = createStore<View>(read());
export const useView = store.use;

/** The designer puts a function here that saves, or asks; false means: stay. */
export const leaving: { check: (() => Promise<boolean>) | null } = { check: null };

export async function go(v: View): Promise<void> {
  if (leaving.check && !(await leaving.check())) return;
  leaving.check = null;
  if (address(v) !== address(store.get())) window.history.pushState({}, '', address(v));
  store.set(v);
}
window.addEventListener('popstate', async () => {
  const next = read(), now = store.get();
  if (address(next) === address(now)) return;
  if (leaving.check && !(await leaving.check())) return window.history.pushState({}, '', address(now));
  leaving.check = null;
  store.set(next);
});
