import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from './core/api';
import { LANGUAGES, setLang, t, useLang } from './core/i18n';
import { loadKit } from './core/kit';
import { go, leaving, useView } from './core/route';
import { createStore } from './core/store';
import { About, ABOUT_ORDER, aboutTitle } from './components/About';
import { KeyDialog, KeyStatus, keyFromLink } from './components/Access';
import { BrandLogo } from './components/Brand';
import { Designer } from './components/Designer';
import { EInvoiceChecker } from './components/EInvoiceChecker';
import { Home } from './components/Home';
import { Statistics } from './components/Statistics';
import { Dropdown, Icon, Overlays, type MenuItem } from './components/ui';

/** The frame around every page: which one is shown, light or dark, language, key. */

const theme = createStore<'light' | 'dark'>(window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light', 'printflow-theme', (v) => v === 'light' || v === 'dark');
const paint = () => document.documentElement.setAttribute('data-theme', theme.get());
paint();

function TopBar({ onKey }: { onKey: (mode: 'request' | 'insert') => void }) {
  const lang = useLang(), look = theme.use(), view = useView();
  const settings: MenuItem[] = [
    { title: t('Appearance') }, { label: t('Light'), checked: look === 'light', run: () => { theme.set('light'); paint(); } }, { label: t('Dark'), checked: look === 'dark', run: () => { theme.set('dark'); paint(); } }, 'line',
    { title: t('Language') }, ...LANGUAGES.map((l) => ({ label: l.label, checked: lang === l.code, run: () => setLang(l.code) })),
    ...(api.lockedBecause() === 'visitor' ? [] : ['line' as const, { label: t('Statistics'), icon: 'chart' as const, run: () => void go({ page: 'statistics' }) }])
  ];
  return (
    <header className="topbar">
      <button type="button" className="brand-btn" aria-label={t('All templates')} onClick={() => void go({ page: 'home' })}><BrandLogo /></button>
      <nav>
        <button type="button" className={view.page === 'home' ? 'on' : ''} onClick={() => void go({ page: 'home' })}>{t('Templates')}</button>
        <Dropdown className={view.page === 'about' ? 'on' : ''} button={<>{t('How it works')}<Icon name="down" size={13} /></>} items={ABOUT_ORDER.map((s) => ({ label: aboutTitle(lang, s), run: () => void go({ page: 'about', section: s }) }))} />
        <button type="button" className={view.page === 'checker' ? 'on' : ''} onClick={() => void go({ page: 'checker' })}>{t('Check an e-invoice')}</button>
      </nav>
      <span className="spacer" />
      <KeyStatus onKey={onKey} />
      <Dropdown className="icon-btn" align="end" label={t('Settings')} tip={t('Appearance and language')} button={<Icon name="settings" />} items={settings} />
    </header>
  );
}

export default function App() {
  const view = useView(), lang = useLang(), [key, setKey] = useState(api.getDemoKey()), [, again] = useState(0), [dialog, setDialog] = useState<'request' | 'insert' | null>(null);
  const last = useRef(key);
  useEffect(() => {
    void keyFromLink();
    const changed = () => {
      const now = api.getDemoKey();
      // another key means another workspace: the template that is open does not exist there
      if (last.current !== now) { leaving.check = null; void go({ page: 'home' }); }
      last.current = now;
      setKey(now);
      again((n) => n + 1);
    };
    window.addEventListener(api.DEMO_CHANGE_EVENT, changed);
    return () => window.removeEventListener(api.DEMO_CHANGE_EVENT, changed);
  }, []);
  useEffect(() => { void loadKit(); }, [lang]);
  const open = useCallback((id: string) => void go({ page: 'designer', id }), []), home = useCallback(() => void go({ page: 'home' }), []);
  return (
    <div className="shell" key={lang}>
      {view.page === 'designer' ? <Designer key={`${view.id}:${key}`} templateId={view.id} onBack={home} /> : (
        <>
          <TopBar onKey={setDialog} />
          {view.page === 'home' ? <Home key={key ?? ''} onOpen={open} /> : view.page === 'statistics' ? <Statistics onBack={home} /> : view.page === 'about' ? <About section={view.section} onChecker={() => void go({ page: 'checker' })} /> : <EInvoiceChecker onProduct={home} />}
        </>
      )}
      {dialog && <KeyDialog key={dialog} mode={dialog} onClose={() => setDialog(null)} />}
      <Overlays />
    </div>
  );
}
