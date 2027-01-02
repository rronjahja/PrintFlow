import { useCallback, useEffect, useState } from 'react';
import * as api from '../core/api';
import { getLang, t, tm, tn } from '../core/i18n';
import { messageOf, notify } from '../core/notify';
import { createStore } from '../core/store';
import { Button, CopyButton, Dialog, Dropdown, Icon, MenuList } from './ui';

/** Getting a key, entering it, and how much of it is used. */

const MAIL = 'info@invasoft.io';
export const contactLink = (): string => `mailto:${MAIL}?subject=${encodeURIComponent(t('PrintFlow licence'))}`;

/* ── what is used ───────────────────────────────────────────────────────── */

const usage = createStore<api.DemoUsage | null>(null);
/** Reads the numbers again; keeps the last ones while the server does not answer. */
export async function readUsage(): Promise<void> {
  if (!api.getDemoKey()) return usage.set(null);
  try { usage.set(await api.getDemoUsage()); } catch (e) { if (e instanceof api.InvalidKeyError) usage.set(null); }
}
export function useUsage(): api.DemoUsage | null {
  const now = usage.use();
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') void readUsage(); };
    again();
    const timer = window.setInterval(again, 30000);
    window.addEventListener('focus', again); window.addEventListener(api.DEMO_CHANGE_EVENT, again);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', again); window.removeEventListener(api.DEMO_CHANGE_EVENT, again); };
  }, []);
  return now;
}

/** What the key still offers, in one sentence. */
function ready(u: api.DemoUsage): string {
  const pdfs = Math.max(0, u.generations.max - u.generations.used), templates = Math.max(0, u.templates.max - u.templates.used);
  const first = tn(pdfs, '{n} PDF', '{n} PDFs');
  return templates ? t('Ready for you: {pdfs} and {templates}.', { pdfs: first, templates: tn(templates, '{n} template of your own', '{n} templates of your own') }) : t('Ready for you: {pdfs}.', { pdfs: first });
}

/** Checks a key and starts working with it. */
async function takeKey(key: string): Promise<api.DemoUsage> {
  const u = await api.getDemoUsage(key);
  api.setDemoKey(key);
  usage.set(u);
  notify('success', u.unlimited ? t('Welcome back') : t('Welcome, {name}', { name: u.firstName }), u.unlimited ? undefined : ready(u));
  return u;
}
/** The link in the mail: .../designer/#key=pf_demo_... */
export async function keyFromLink(): Promise<void> {
  const key = /^#key=([^&]+)/.exec(window.location.hash)?.[1];
  if (!key) return;
  window.history.replaceState({}, '', window.location.pathname); // the key must not stay in the address
  if (decodeURIComponent(key) === api.getDemoKey()) return;
  try { await takeKey(decodeURIComponent(key)); } catch (e) { notify('error', t('The link could not be used'), messageOf(e)); }
}

/* ── dialogs ────────────────────────────────────────────────────────────── */

const isMail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());

export function KeyDialog({ mode: first, onClose }: { mode: 'request' | 'insert'; onClose: () => void }) {
  const [mode, setMode] = useState(first), [form, setForm] = useState({ firstName: '', lastName: '', email: '', company: '' }), [tried, setTried] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; code?: string } | null>(null), [sent, setSent] = useState<Awaited<ReturnType<typeof api.requestDemoKey>> | null>(null), [key, setKey] = useState('');
  const problems = { firstName: form.firstName.trim() ? '' : t('Please enter your first name.'), lastName: form.lastName.trim() ? '' : t('Please enter your last name.'), email: isMail(form.email) ? '' : form.email.trim() ? t('This email address is not complete.') : t('Please enter your email address.'), company: '' };
  const request = async () => {
    setTried(true); setError(null);
    const bad = (Object.keys(problems) as (keyof typeof problems)[]).find((k) => problems[k]);
    if (bad) return document.querySelector<HTMLInputElement>(`.key-form input[name=${bad}]`)?.focus();
    setBusy(true);
    try {
      const r = await api.requestDemoKey({ firstName: form.firstName.trim(), lastName: form.lastName.trim(), email: form.email.trim(), company: form.company.trim() || undefined, lang: getLang() });
      setSent(r); setKey(r.apiKey ?? '');
    } catch (e) { setError({ text: messageOf(e), code: (e as api.ApiError).code }); }
    setBusy(false);
  };
  const start = async () => {
    if (!key.trim()) return setError({ text: t('Please paste the key from the mail.') });
    setBusy(true); setError(null);
    try { await takeKey(key.trim()); onClose(); } catch (e) { setError({ text: e instanceof api.InvalidKeyError ? t('This key is not valid. Please copy it completely from the mail; it begins with "pf_".') : messageOf(e) }); setBusy(false); }
  };
  const field = (k: keyof typeof form, label: string, auto: string, type = 'text') => (
    <label className="stacked-field"><span>{label}{k === 'company' && <small> {t('optional')}</small>}</span><input name={k} type={type} autoComplete={auto} maxLength={k === 'email' ? 255 : 100} value={form[k]} aria-invalid={tried && !!problems[k]} onChange={(e) => { setForm({ ...form, [k]: e.target.value }); setError(null); }} />{tried && problems[k] && <em className="field-problem">{problems[k]}</em>}</label>
  );
  const wrong = error && <div className="notice error"><Icon name="error" /><div>{tm(error.text)}{error.code === 'EMAIL_ALREADY_REGISTERED' && <><br /><button type="button" className="link" onClick={() => { setMode('insert'); setError(null); }}>{t('I have the key')}</button></>}</div></div>;
  const keyField = <label className="stacked-field"><span>{t('Your key')}</span><input className="mono" value={key} autoComplete="off" spellCheck={false} placeholder="pf_demo_..." data-autofocus onChange={(e) => { setKey(e.target.value); setError(null); }} /></label>;

  if (sent?.pending) {
    return <Dialog size="small" title={t('Your request has arrived')} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>{t('Done')}</Button>}><p className="dialog-text">{t('We look at every request ourselves. As soon as it is approved, you receive a mail at {email} with a link that opens your workspace.', { email: form.email.trim() })}</p></Dialog>;
  }
  if (sent || mode === 'insert') {
    return (
      <Dialog size="small" title={sent ? (sent.apiKey ? t('Your key is ready') : t('Look into your inbox')) : t('Enter your key')} onClose={onClose}
        footer={<>{!sent && <button type="button" className="link left" onClick={() => { setMode('request'); setError(null); }}>{t('I do not have a key yet')}</button>}<Button onClick={onClose}>{t('Cancel')}</Button><Button kind="primary" busy={busy} onClick={() => void start()}>{t('Start')}</Button></>}>
        <form className="key-form" onSubmit={(e) => { e.preventDefault(); void start(); }}>
          <p className="dialog-text">{sent ? (sent.apiKey ? t('This server sends no mails at the moment, so the key is shown here. Keep it: you need it on other computers as well.') : t('We have sent a mail to {email}. The link in it opens your workspace. It can take a minute; please look into the spam folder, too.\n\nYou can also paste the key from the mail here:', { email: form.email.trim() })) : t('You find it in the mail from PrintFlow. The link in that mail does the same.')}</p>
          {keyField}{wrong}<button type="submit" hidden />
        </form>
      </Dialog>
    );
  }
  return (
    <Dialog size="small" title={t('Get a free key')} sub={t('{pdfs} PDFs and {templates} templates of your own, with all functions. No payment data.', { pdfs: api.offer.generations, templates: api.offer.templates })} onClose={onClose}
      footer={<><button type="button" className="link left" onClick={() => { setMode('insert'); setError(null); }}>{t('I have a key')}</button><Button onClick={onClose}>{t('Cancel')}</Button><Button kind="primary" busy={busy} onClick={() => void request()}>{t('Send me the key')}</Button></>}>
      <form className="key-form" noValidate onSubmit={(e) => { e.preventDefault(); void request(); }}>
        <div className="two-fields">{field('firstName', t('First name'), 'given-name')}{field('lastName', t('Last name'), 'family-name')}</div>
        {field('email', t('Work email'), 'email', 'email')}{field('company', t('Company'), 'organization')}
        {wrong}
        <p className="muted small-note">{t('One key per email address. We use your details to send you the key and to contact you about it.')}</p>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

/* ── the key in the toolbar of the start page ───────────────────────────── */

export function KeyStatus({ onKey }: { onKey: (mode: 'request' | 'insert') => void }) {
  const u = useUsage(), remove = useCallback(() => { api.setDemoKey(null); notify('info', t('The key was removed from this browser'), t('With the mail you can enter it again at any time.')); }, []);
  if (!api.isPublicDemo()) return null;
  if (!api.getDemoKey()) return <><Button kind="quiet" className="have-key" onClick={() => onKey('insert')}>{t('I have a key')}</Button><Button kind="primary" onClick={() => onKey('request')}>{t('Get a free key')}</Button></>;
  if (!u) return null;
  const name = u.licensedTo ?? u.company ?? `${u.firstName} ${u.lastName}`, { used, max } = u.generations, share = u.unlimited ? 0 : Math.min(1, used / Math.max(1, max));
  const meter = (label: string, n: { used: number; max: number }) => <div className="usage-row"><span>{label}</span><b>{u.unlimited ? n.used : t('{used} of {max}', { used: n.used, max: n.max })}</b>{!u.unlimited && <i><i style={{ width: `${Math.min(100, (n.used / Math.max(1, n.max)) * 100)}%` }} className={n.used >= n.max ? 'full' : ''} /></i>}</div>;
  return (
    <Dropdown className={`key-status${share >= 1 ? ' full' : ''}`} align="end" width={318} tip={t('Your key')} button={<><span>{t('Licensed to')} <b>{u.unlimited ? t('Owner') : name}</b></span>{!u.unlimited && <span className="key-count">{used}/{max} PDFs</span>}<Icon name="down" size={13} /></>}>
      {(close) => (
        <div className="usage">
          <div className="usage-who"><b>{u.unlimited ? t('Owner') : name}</b>{u.email && <span>{u.email}</span>}</div>
          {meter(t('PDFs created'), u.generations)}{meter(t('Templates of your own'), u.templates)}
          {share >= 1 && <p className="notice warning">{t('All PDFs of this key are used. You can still look at your templates, but not change them.')}</p>}
          {!u.unlimited && <a className="btn" href={contactLink()}><Icon name="mail" />{t('Ask for a full licence')}</a>}
          <div className="usage-key"><span className="mono">{api.getDemoKey()!.slice(0, 14)}...</span><CopyButton text={api.getDemoKey()!} label={t('Copy the key')} /></div>
          <MenuList onDone={close} items={[{ label: t('Use another key'), icon: 'key', run: () => onKey('insert') }, { label: t('Remove the key from this browser'), icon: 'leave', run: remove }]} />
        </div>
      )}
    </Dropdown>
  );
}
