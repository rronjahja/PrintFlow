import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Notify } from '../App';
import { DEMO_CHANGE_EVENT, DemoUsage, InvalidKeyError, getDemoKey, getDemoUsage, requestDemoKey, setDemoKey } from '../core/api';
import { IconCheck } from './AppIcons';

/** Small inline icons local to the demo-access UI (same stroke style as AppIcons). */
const ib = {
  width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none',
  stroke: 'currentColor', strokeWidth: 1.4,
  strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const
};
const IconRocket = () => (
  <svg {...ib}><path d="M9.2 10.8L5.2 6.8c1.8-3.2 4.6-5 8.3-5.3-.3 3.7-2.1 6.5-5.3 8.3zM5.2 6.8L2.6 7.9l2-.1M9.2 10.8l-1.1 2.6.1-2M4.3 11.7c-.8.8-1.1 2-1.1 2s1.2-.3 2-1.1" /><circle cx="9.9" cy="6.1" r="1.1" /></svg>
);
const IconKey = () => (
  <svg {...ib}><circle cx="5.4" cy="10.6" r="3" /><path d="M7.6 8.4L13.6 2.4M11 5l2 2M9 7l1.6 1.6" /></svg>
);
const IconMail = () => (
  <svg {...ib}><rect x="1.8" y="3.2" width="12.4" height="9.6" rx="1.4" /><path d="M2.2 4l5.8 4.6L13.8 4" /></svg>
);
const IconShield = () => (
  <svg {...ib}><path d="M8 1.8l5 1.8v3.9c0 3.3-2.1 5.6-5 6.7-2.9-1.1-5-3.4-5-6.7V3.6z" /><path d="M5.8 7.9l1.6 1.6 2.8-3" /></svg>
);

function fieldOk(v: string) { return v.trim().length > 0; }
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Modals render into <body> via a portal, so no toolbar/stacking context can
 *  trap them — they are always viewport-centered and fully visible. */
function ModalPortal({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden'; // freeze the page behind the modal
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);
  return createPortal(
    <div className="demo-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {children}
    </div>,
    document.body
  );
}

/* ── Modal: Request Demo API Key ─────────────────────────────────────── */
function RequestKeyModal({ onClose, notify }: { onClose: () => void; notify: Notify }) {
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ delivered: boolean; apiKey?: string; note?: string } | null>(null);
  const [touched, setTouched] = useState(false);

  const valid = fieldOk(firstName) && fieldOk(lastName) && EMAIL_RE.test(email.trim());

  const submit = async () => {
    setTouched(true);
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await requestDemoKey({
        firstName: firstName.trim(), lastName: lastName.trim(),
        email: email.trim(), company: company.trim() || undefined
      });
      setDone(r);
      notify('success', 'Demo key requested', r.delivered ? `We emailed your key to ${email.trim()}.` : r.note);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalPortal onClose={onClose}>
      <div className="demo-modal" role="dialog" aria-modal="true" aria-label="Request demo API key">
        <button className="demo-close" aria-label="Close" onClick={onClose}>×</button>
        <div className="demo-hero">
          <div className="demo-hero-badge"><IconRocket /></div>
          <h2>Try PrintFlow for free</h2>
          <p>Get a demo API key by email: 50 PDF generations, up to 5 templates. No credit card.</p>
        </div>

        {done ? (
          <div className="demo-body demo-success">
            <div className="demo-success-icon"><IconMail /></div>
            {done.delivered ? (
              <>
                <h3>Check your inbox 📬</h3>
                <p>We sent your demo API key to <strong>{email.trim()}</strong>.<br />
                  When it arrives, use <em>Request Demo → Insert API Key</em> to activate it.</p>
              </>
            ) : done.apiKey ? (
              <>
                <h3>Your demo key</h3>
                <p className="demo-note">{done.note}</p>
                <div className="demo-key-box mono">{done.apiKey}</div>
                <button className="linkish" onClick={() => { navigator.clipboard?.writeText(done.apiKey!); notify('success', 'Key copied'); }}>Copy key</button>
              </>
            ) : (
              <>
                <h3>Key created</h3>
                <p className="demo-note">{done.note}</p>
              </>
            )}
            <div className="demo-actions"><button className="primary" onClick={onClose}>Done</button></div>
          </div>
        ) : (
          <div className="demo-body">
            <div className="demo-grid">
              <label>
                <span>First name <em>*</em></span>
                <input value={firstName} autoFocus className={touched && !fieldOk(firstName) ? 'invalid' : ''}
                  onChange={(e) => setFirstName(e.target.value)} placeholder="Ada" />
              </label>
              <label>
                <span>Last name <em>*</em></span>
                <input value={lastName} className={touched && !fieldOk(lastName) ? 'invalid' : ''}
                  onChange={(e) => setLastName(e.target.value)} placeholder="Lovelace" />
              </label>
              <label className="demo-span2">
                <span>Work email <em>*</em></span>
                <input type="email" value={email} className={touched && !EMAIL_RE.test(email.trim()) ? 'invalid' : ''}
                  onChange={(e) => setEmail(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && submit()}
                  placeholder="ada@example.com" />
              </label>
              <label className="demo-span2">
                <span>Company <i className="demo-optional">optional</i></span>
                <input value={company} onChange={(e) => setCompany(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && submit()} placeholder="Analytical Engines Ltd." />
              </label>
            </div>
            {error && <div className="demo-error">{error}</div>}
            <p className="demo-fineprint"><IconShield /> One key per email address. We only use your email to send the key.</p>
            <div className="demo-actions">
              <button onClick={onClose}>Cancel</button>
              <button className="primary" disabled={busy || (touched && !valid)} onClick={submit}>
                {busy ? 'Sending…' : 'Email me my key'}
              </button>
            </div>
          </div>
        )}
      </div>
    </ModalPortal>
  );
}

/* ── Modal: Insert API Key ───────────────────────────────────────────── */
function InsertKeyModal({ onClose, notify, onActivated }: {
  onClose: () => void; notify: Notify; onActivated: () => void;
}) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [usage, setUsage] = useState<DemoUsage | null>(null);

  const activate = async () => {
    const k = key.trim();
    if (!k || busy) return;
    setBusy(true);
    setError(null);
    try {
      const u = await getDemoUsage(k); // validates before saving
      setDemoKey(k);                    // broadcasts DEMO_CHANGE_EVENT
      setUsage(u);
      notify('success', `Welcome, ${u.firstName}!`, 'Your demo workspace is active.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /* The key is live the moment `usage` is set. Whichever way this modal is
     dismissed - the X, the backdrop, Escape or "Start designing" - the parent
     has to hear about it, or the toolbar keeps showing the old state. */
  const finish = () => { if (usage) onActivated(); onClose(); };

  return (
    <ModalPortal onClose={finish}>
      <div className="demo-modal" role="dialog" aria-modal="true" aria-label="Insert API key">
        <button className="demo-close" aria-label="Close" onClick={finish}>×</button>
        <div className="demo-hero">
          <div className="demo-hero-badge"><IconKey /></div>
          <h2>Insert your API key</h2>
          <p>Paste the demo key from your email to activate your workspace.</p>
        </div>
        {usage ? (
          <div className="demo-body demo-success">
            <div className="demo-success-icon"><IconCheck /></div>
            <h3>You're in! 🎉</h3>
            <p>Licensed to <strong>{usage.licensedTo ?? `${usage.firstName} ${usage.lastName}`}</strong></p>
            <div className="demo-usage-cards">
              <div className="demo-usage-card">
                <b>{usage.unlimited ? 'Unlimited' : `${usage.generations.used}/${usage.generations.max}`}</b>
                <span>outputs used</span>
              </div>
              <div className="demo-usage-card">
                <b>{usage.unlimited ? 'Unlimited' : `${usage.templates.used}/${usage.templates.max}`}</b>
                <span>templates</span>
              </div>
            </div>
            <p className="demo-fineprint">Your licence badge now lives in the toolbar.</p>
            <div className="demo-actions">
              <button className="primary" onClick={finish}>Start designing</button>
            </div>
          </div>
        ) : (
          <div className="demo-body">
            <label className="demo-keyfield">
              <span>Demo API key</span>
              <input className="mono" value={key} autoFocus placeholder="pf_demo_…"
                onChange={(e) => setKey(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && activate()} />
            </label>
            {error && <div className="demo-error">{error}</div>}
            <div className="demo-actions">
              <button onClick={onClose}>Cancel</button>
              <button className="primary" disabled={busy || !key.trim()} onClick={activate}>
                {busy ? 'Checking…' : 'Activate'}
              </button>
            </div>
          </div>
        )}
      </div>
    </ModalPortal>
  );
}

/* ── Toolbar licence chip: "Licensed to Company · 0/50 outputs" ──────── */
export function DemoUsageBadge({ refreshToken }: { refreshToken?: number }) {
  const [usage, setUsage] = useState<DemoUsage | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(!!getDemoKey());
  const ref = useRef<HTMLDivElement | null>(null);

  const load = useCallback(() => {
    if (!getDemoKey()) { setUsage(null); return; }
    getDemoUsage().then(setUsage).catch((e) => { if (e instanceof InvalidKeyError) setUsage(null); }); // keep the last numbers while the server is unreachable
  }, []);

  useEffect(load, [load, refreshToken]);

  /* a key was inserted, removed or spent anywhere in the app */
  useEffect(() => {
    const onChange = () => { setActive(!!getDemoKey()); load(); };
    window.addEventListener(DEMO_CHANGE_EVENT, onChange);
    return () => window.removeEventListener(DEMO_CHANGE_EVENT, onChange);
  }, [load]);

  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(load, 20000);
    const onFocus = () => load();
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(t);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, load]);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  if (!active || !usage) return null;
  const g = usage.generations;
  const t = usage.templates;
  const licensedTo = usage.licensedTo ?? usage.company ?? `${usage.firstName} ${usage.lastName}`;
  const full = !usage.unlimited && g.used >= g.max;
  const of = (n: { used: number; max: number }) => (usage.unlimited ? `${n.used}` : `${n.used}/${n.max}`);
  const pct = Math.min(100, Math.round((g.used / Math.max(1, g.max)) * 100));

  return (
    <div className="demo-badge-wrap" ref={ref}>
      <button className={`demo-badge${full ? ' full' : ''}`} title="Licence details" onClick={() => setOpen((o) => !o)}>
        <span className="demo-badge-dot" />
        <span className="demo-badge-licensee">Hello <b>{usage.firstName}</b></span>
        <span className="demo-badge-sep" />
        <span className="demo-badge-count mono">{of(g)}</span>
        <span className="demo-badge-unit">outputs</span>
        {!usage.unlimited && <i className="demo-badge-bar"><i style={{ width: `${pct}%` }} /></i>}
      </button>
      {open && (
        <div className="demo-badge-pop">
          <div className="demo-pop-head">{licensedTo}<span>{usage.email}</span></div>
          <div className="demo-pop-row"><span>PDF outputs</span><b className="mono">{of(g)}</b></div>
          <div className="demo-pop-row"><span>Templates</span><b className="mono">{of(t)}</b></div>
          {full && (
            <div className="demo-pop-full">
              All {g.max} demo outputs are used, so the workspace is read-only.
              Request a new demo key from the toolbar to keep building.
            </div>
          )}
          <button className="linkish demo-remove" onClick={() => { setDemoKey(null); window.location.reload(); }}>
            Remove key from this browser
          </button>
        </div>
      )}
    </div>
  );
}

/* ── Toolbar dropdown: Request Demo ──────────────────────────────────── */
/** "Licensed to <company>" — quiet, grey, no chrome. Sits by the settings button. */
export function DemoLicensee({ refreshToken }: { refreshToken?: number }) {
  const [usage, setUsage] = useState<DemoUsage | null>(null);
  const [active, setActive] = useState(!!getDemoKey());

  const load = useCallback(() => {
    if (!getDemoKey()) { setUsage(null); return; }
    getDemoUsage().then(setUsage).catch(() => setUsage(null));
  }, []);

  useEffect(load, [load, refreshToken]);
  useEffect(() => {
    const onChange = () => { setActive(!!getDemoKey()); load(); };
    window.addEventListener(DEMO_CHANGE_EVENT, onChange);
    return () => window.removeEventListener(DEMO_CHANGE_EVENT, onChange);
  }, [load]);

  if (!active || !usage) return null;
  const licensedTo = usage.licensedTo ?? usage.company ?? `${usage.firstName} ${usage.lastName}`;

  return (
    <span className="demo-licensee" title={`Licensed to ${licensedTo}`}>
      Licensed to <b>{licensedTo}</b>
    </span>
  );
}

export function PricingMenu({ notify, onKeyActivated, refreshToken }: {
  notify: Notify;
  onKeyActivated: () => void;
  refreshToken?: number;
}) {
  /* A live key hides this menu. A spent key brings it back, so the visitor can ask for another. */
  const [hasKey, setHasKey] = useState(!!getDemoKey());
  const [spent, setSpent] = useState(false);

  const sync = useCallback(() => {
    const k = !!getDemoKey();
    setHasKey(k);
    if (!k) { setSpent(false); return; }
    getDemoUsage()
      .then((u) => setSpent(u.exhausted ?? (u.generations.used >= u.generations.max)))
      .catch(() => setSpent(false));
  }, []);

  useEffect(sync, [sync, refreshToken]);
  useEffect(() => {
    window.addEventListener(DEMO_CHANGE_EVENT, sync);
    return () => window.removeEventListener(DEMO_CHANGE_EVENT, sync);
  }, [sync]);

  const [open, setOpen] = useState(false);
  const [modal, setModal] = useState<'request' | 'insert' | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  // licensed and still has outputs left: nothing to ask for.
  // never disappear while one of our own modals is open, or it would unmount with us.
  if (hasKey && !spent && !modal) return null;

  return (
    <div className="appmenu" ref={ref}>
      <button className={`pricing-btn with-icon${spent ? ' spent' : ''}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <IconRocket /> {spent ? 'Request New Demo Key' : 'Request Demo'}
      </button>
      {open && (
        <div className="appmenu-pop pricing-pop" role="menu">
          <div className="pricing-plan">
            <div className="pricing-plan-name">Free demo</div>
            <div className="pricing-plan-desc">50 PDF generations · 5 templates · full designer</div>
          </div>
          <div className="menu-div" />
          <button className="menu-item" onClick={() => { setOpen(false); setModal('request'); }}>
            <span className="flag"><IconMail /></span>
            <span className="grow">Request Demo API Key</span>
          </button>
          <button className="menu-item" onClick={() => { setOpen(false); setModal('insert'); }}>
            <span className="flag"><IconKey /></span>
            <span className="grow">Insert API Key</span>
          </button>
        </div>
      )}
      {modal === 'request' && <RequestKeyModal onClose={() => setModal(null)} notify={notify} />}
      {modal === 'insert' && (
        <InsertKeyModal onClose={() => setModal(null)} notify={notify} onActivated={onKeyActivated} />
      )}
    </div>
  );
}