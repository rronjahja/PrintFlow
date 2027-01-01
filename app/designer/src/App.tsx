import { useCallback, useEffect, useRef, useState } from 'react';
import { createTemplate, deleteTemplate, duplicateTemplate, importTemplatePdf, isReadOnly, listTemplates, renameTemplate } from './core/api';
import { StatsView } from './components/StatsView';
import type { Template } from './core/types';
import { Designer } from './components/Designer';
import { TemplateSettingsModal } from './components/TemplateSettingsModal';
import { IconChart, IconCheck, IconCopy, IconDoc, IconGear, IconMoon, IconPencil, IconPlus, IconRename, IconSearch, IconSliders, IconSun, IconTrash, IconTypeCertificate, IconTypeDeliveryNote, IconTypeGeneric, IconTypeInvoice, IconTypePurchaseOrder, IconTypeQuotation, IconTypeReport, IconUpload } from './components/AppIcons';
import { AppFooter, BrandLogo, PRODUCT_DESCRIPTION, PRODUCT_TAGLINE } from './components/Brand';
import { DemoUsageBadge, PricingMenu, DemoLicensee } from './components/DemoAccess';
import { About } from './components/About';
import { AboutMenu, AboutSection } from './components/AboutMenu';
import { EInvoiceChecker } from './components/EInvoiceChecker';

const LOCK_MSG = 'An API key is required. Click "Request Demo" in the toolbar to get a free one.';

/* Per-document-type card thumbnail: distinct icon + eye-catching tint.
   Colours are mid-tones chosen to read on both the white and dark cards. */
const TYPE_ICONS: Record<string, { Icon: () => JSX.Element; color: string }> = {
  INVOICE: { Icon: IconTypeInvoice, color: '#2e9e57' },
  PURCHASE_ORDER: { Icon: IconTypePurchaseOrder, color: '#3b74e0' },
  DELIVERY_NOTE: { Icon: IconTypeDeliveryNote, color: '#cf8a1e' },
  QUOTATION: { Icon: IconTypeQuotation, color: '#0e9bb0' },
  REPORT: { Icon: IconTypeReport, color: '#8a52c8' },
  CERTIFICATE: { Icon: IconTypeCertificate, color: '#cf4a3d' }
};
const GENERIC_TYPE_ICON = { Icon: IconTypeGeneric, color: '#7d8694' };

/* ── Toasts ─────────────────────────────────────────────────────────── */
export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error';
  text: string;
  detail?: string;
}
let toastSeq = 0;

export type Notify = (kind: Toast['kind'], text: string, detail?: string) => void;

function Toasts({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast is-${t.kind}`}>
          {t.text}
          {t.detail && <div className="toast-detail">{t.detail}</div>}
        </div>
      ))}
    </div>
  );
}

/* ── Template list ──────────────────────────────────────────────────── */
function TemplateList({
  onOpen,
  notify
}: {
  onOpen: (id: string) => void;
  notify: Notify;
}) {
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [name, setName] = useState('');
  const [docType, setDocType] = useState('INVOICE');
  const locked = isReadOnly();
  const [busy, setBusy] = useState(false);
  const [settingsFor, setSettingsFor] = useState<Template | null>(null);
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);

  const reload = useCallback(() => {
    listTemplates()
      .then(setTemplates)
      .catch((e) => notify('error', 'Could not load templates', e.message));
  }, [notify]);

  useEffect(reload, [reload]);

  const create = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const t = await createTemplate(name.trim(), docType);
      notify('success', `Template "${t.name}" created`);
      onOpen(t.ID);
    } catch (e) {
      notify('error', 'Create failed', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const duplicate = async (id: string) => {
    try {
      const copy = await duplicateTemplate(id);
      notify('success', `Duplicated as "${copy.name}"`);
      reload();
    } catch (e) {
      notify('error', 'Duplicate failed', (e as Error).message);
    }
  };

  const remove = async (t: Template) => {
    if (!window.confirm(`Delete template "${t.name}" and all its versions?`)) return;
    try {
      await deleteTemplate(t.ID);
      notify('success', `Template "${t.name}" deleted`);
      reload();
    } catch (e) {
      notify('error', 'Delete failed', (e as Error).message);
    }
  };

  const commitRename = async () => {
    if (!renaming) return;
    const value = renaming.value.trim();
    const current = templates?.find((t) => t.ID === renaming.id);
    setRenaming(null);
    if (!value || !current || value === current.name) return;
    try {
      await renameTemplate(current.ID, value);
      notify('success', `Renamed to "${value}"`);
      reload();
    } catch (e) {
      notify('error', 'Rename failed', (e as Error).message);
    }
  };

  const filtered = (templates ?? []).filter((t) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return t.name.toLowerCase().includes(q) || (t.documentType ?? '').toLowerCase().includes(q);
  });

  const fmtDate = (iso?: string) => {
    if (!iso) return null;
    try {
      return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    } catch { return null; }
  };

  return (
    <div className="list-page">
      <div className="list-head">
        <div style={{ flex: 1 }}>
          <h1>Templates</h1>
          <p className="sub">{PRODUCT_TAGLINE}</p>
          <p className="sub-desc">{PRODUCT_DESCRIPTION}</p>
        </div>
      </div>

      {locked && (
        <div className="pf-lock-bar">
          <span className="pf-lock-icon">&#128274;</span>
          <div>
            <strong>Read-only preview.</strong> Open any example below, inspect every element on the
            sheet and hit <strong>Preview &amp; check</strong> to render the real PDF from its sample data.
            Creating, editing, publishing and generating need an API key.
          </div>
          <span className="pf-lock-cta">Request Demo in the toolbar &#8594;</span>
        </div>
      )}

      <div className="new-form">
        <input
          placeholder="New template name, e.g. invoice-standard"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && create()}
          style={{ flex: 1 }}
          disabled={locked}
          title={locked ? LOCK_MSG : undefined}
        />
        <select value={docType} onChange={(e) => setDocType(e.target.value)} disabled={locked}>
          {['INVOICE', 'PURCHASE_ORDER', 'DELIVERY_NOTE', 'QUOTATION', 'REPORT', 'CERTIFICATE'].map(
            (t) => (
              <option key={t}>{t}</option>
            )
          )}
        </select>
        <button className="primary with-icon" onClick={create} disabled={locked || busy || !name.trim()} title={locked ? LOCK_MSG : undefined}>
          <IconPlus /> Create template
        </button>
        <label className={`btn-file with-icon${busy || locked ? ' disabled' : ''}`} title={locked ? LOCK_MSG : 'Upload an example PDF and the template is extracted automatically: logo, shapes, colors and text open as a draft for review.'}>
          <IconUpload /> Import PDF
          <input
            type="file"
            accept="application/pdf"
            style={{ display: 'none' }}
            disabled={busy || locked}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              setBusy(true);
              try {
                const tName = (name.trim() || f.name.replace(/\.pdf$/i, '')).toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
                const r = await importTemplatePdf(f, tName);
                const s = r.stats ?? {};
                notify('success', `Imported "${r.name}"`, `${s.textRuns ?? 0} texts, ${s.rects ?? 0} shapes, ${s.lines ?? 0} lines, ${s.images ?? 0} images auto-detected. Review the draft.`);
                onOpen(r.templateId);
              } catch (err) {
                notify('error', 'PDF import failed', (err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          />
        </label>
      </div>

      {templates !== null && templates.length > 0 && (
        <div className="list-tools">
          <div className="search-box">
            <IconSearch />
            <input
              placeholder="Search templates"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <span className="list-count">
            {filtered.length} of {templates.length} template{templates.length === 1 ? '' : 's'}
          </span>
        </div>
      )}

      {templates === null && <p className="muted">Loading…</p>}
      {templates && templates.length === 0 && (
        <div className="empty-state">
          <span className="empty-icon"><IconDoc /></span>
          <h3>No templates yet</h3>
          <p>Create your first template above, or import an existing PDF and let PrintFlow extract the layout for you.</p>
        </div>
      )}
      {templates && templates.length > 0 && filtered.length === 0 && (
        <div className="empty-state slim">No templates match “{query}”.</div>
      )}
      {filtered.map((t) => {
        const versions = t.versions ?? [];
        const published = versions.find((v) => v.status === 'PUBLISHED');
        const updated = fmtDate(t.modifiedAt);
        const isRenaming = renaming?.id === t.ID;
        const { Icon: TypeIcon, color: typeColor } = TYPE_ICONS[t.documentType ?? ''] ?? GENERIC_TYPE_ICON;
        return (
          <div className="tpl-card" key={t.ID}>
            <div className="tpl-thumb" aria-hidden="true" style={{ color: typeColor }}>
              <TypeIcon />
            </div>
            <div className="tpl-main">
              <div className="tpl-name-row">
                {isRenaming ? (
                  <input
                    className="rename-input"
                    autoFocus
                    value={renaming.value}
                    onChange={(e) => setRenaming({ id: t.ID, value: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void commitRename();
                      if (e.key === 'Escape') setRenaming(null);
                    }}
                    onBlur={() => void commitRename()}
                  />
                ) : (
                  <>
                    <span className="tpl-name">{t.name}</span>
                    <span className={`chip ${t.status}`}>{t.status}</span>
                  </>
                )}
              </div>
              <div className="tpl-meta">
                {t.documentType ?? 'No type'} · {versions.length} version{versions.length === 1 ? '' : 's'}
                {published ? ` · v${published.version} published` : ' · nothing published yet'}
                {updated ? ` · updated ${updated}` : ''}
              </div>
            </div>
            <div className="tpl-actions">
              <button className="primary with-icon" onClick={() => onOpen(t.ID)}>
                <IconPencil /> {locked ? 'View' : 'Edit'}
              </button>
              {!locked && (
                <>
                  <button className="icon-btn" onClick={() => setRenaming({ id: t.ID, value: t.name })} title="Rename template">
                    <IconRename />
                  </button>
                  <button className="icon-btn" onClick={() => setSettingsFor(t)} title="Settings: file name pattern, locale">
                    <IconGear />
                  </button>
                  <button className="icon-btn" onClick={() => duplicate(t.ID)} title="Duplicate template">
                    <IconCopy />
                  </button>
                  <button className="icon-btn danger" onClick={() => remove(t)} title="Delete template">
                    <IconTrash />
                  </button>
                </>
              )}
            </div>
          </div>
        );
      })}
      {settingsFor && (
        <TemplateSettingsModal
          template={settingsFor}
          notify={notify}
          onClose={(changed) => {
            setSettingsFor(null);
            if (changed) reload();
          }}
        />
      )}
    </div>
  );
}

/* ── App menu: appearance, language, monitoring ─────────────────────── */
const LANGS = [
  { code: 'en', flag: '🇬🇧', label: 'English' },
  { code: 'de', flag: '🇩🇪', label: 'Deutsch' },
  { code: 'fr', flag: '🇫🇷', label: 'Français' },
  { code: 'es', flag: '🇪🇸', label: 'Español' }
] as const;

function AppMenu({
  theme,
  onTheme,
  lang,
  onLang,
  onMonitoring
}: {
  theme: string;
  onTheme: (t: string) => void;
  lang: string;
  onLang: (code: string) => void;
  onMonitoring: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  return (
    <div className="appmenu" ref={ref}>
      <button className="icon-btn" title="Preferences" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <IconSliders />
      </button>
      {open && (
        <div className="appmenu-pop" role="menu">
          <div className="menu-sec">Appearance</div>
          <div className="seg-theme">
            <button className={theme === 'light' ? 'active' : ''} onClick={() => onTheme('light')}>
              <IconSun /> Light
            </button>
            <button className={theme === 'dark' ? 'active' : ''} onClick={() => onTheme('dark')}>
              <IconMoon /> Dark
            </button>
          </div>
          <div className="menu-div" />
          <div className="menu-sec">Language</div>
          {LANGS.map((l) => (
            <button key={l.code} className="menu-item" onClick={() => onLang(l.code)}>
              <span className="flag" aria-hidden="true">{l.flag}</span>
              <span className="grow">{l.label}</span>
              {lang === l.code && <span className="tick"><IconCheck /></span>}
            </button>
          ))}
          <div className="menu-div" />
          <button className="menu-item" onClick={() => { setOpen(false); onMonitoring(); }}>
            <span className="flag"><IconChart /></span>
            <span className="grow">Monitoring</span>
          </button>
        </div>
      )}
    </div>
  );
}

/* ── App shell ──────────────────────────────────────────────────────── */
export default function App() {
  /* The checker has its own shareable URL (/designer/e-rechnung-pruefen), so a
     cold load on that path opens it directly. Everything else starts at the list. */
  const CHECKER_PATH = '/designer/e-rechnung-pruefen';
  const [view, setView] = useState<
    | { page: 'list' }
    | { page: 'designer'; id: string }
    | { page: 'stats' }
    | { page: 'about'; section: AboutSection }
    | { page: 'checker' }
  >(() => (window.location.pathname.replace(/\/$/, '') === CHECKER_PATH ? { page: 'checker' } : { page: 'list' }));

  /* Keep the address bar honest for the checker, and support the back button. */
  const openChecker = useCallback(() => {
    window.history.pushState({}, '', CHECKER_PATH);
    setView({ page: 'checker' });
  }, []);
  const leaveChecker = useCallback(() => {
    window.history.pushState({}, '', '/designer/');
    setView({ page: 'list' });
  }, []);
  useEffect(() => {
    const onPop = () => {
      setView(window.location.pathname.replace(/\/$/, '') === CHECKER_PATH ? { page: 'checker' } : { page: 'list' });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [lang, setLang] = useState<string>(() => localStorage.getItem('formalize-lang') ?? 'en');
  const [theme, setTheme] = useState<string>(() => localStorage.getItem('formalize-theme') ?? 'light');
  const [demoRefresh, setDemoRefresh] = useState(0);

  useEffect(() => {
    localStorage.setItem('formalize-lang', lang);
  }, [lang]);

  useEffect(() => {
    localStorage.setItem('formalize-lang', lang);
  }, [lang]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.setAttribute('data-theme', 'dark');
    else root.removeAttribute('data-theme');
    localStorage.setItem('formalize-theme', theme);
  }, [theme]);

  const notify: Notify = useCallback((kind, text, detail) => {
    const id = ++toastSeq;
    // the same message again (saving repeatedly) replaces the old one, and the pile stays small
    setToasts((ts) => [...ts.filter((t) => t.text !== text || t.detail !== detail).slice(-2), { id, kind, text, detail }]);
    window.setTimeout(() => setToasts((ts) => ts.filter((t) => t.id !== id)), 5200);
  }, []);

  /* Must be referentially stable. Designer's load effect depends on it, and a
     fresh arrow on every render re-runs that effect, which re-fetches the saved
     version and throws away unsaved work. */
  const goToList = useCallback(() => setView({ page: 'list' }), []);

  return (
    <div className="shell">
      {view.page === 'list' ? (
        <>
          <div className="toolbar brandbar">
            <BrandLogo />
            <DemoUsageBadge refreshToken={demoRefresh} />
            <span className="spacer" />
            <DemoLicensee refreshToken={demoRefresh} />
            <AboutMenu onOpen={(section) => setView({ page: 'about', section })} onOpenChecker={openChecker} />
            <PricingMenu
              notify={notify}
              refreshToken={demoRefresh}
              onKeyActivated={() => { setDemoRefresh((n) => n + 1); setView({ page: 'list' }); window.location.reload(); }}
            />
            <AppMenu
              theme={theme}
              onTheme={setTheme}
              lang={lang}
              onLang={setLang}
              onMonitoring={() => setView({ page: 'stats' })}
            />
          </div>
          <TemplateList onOpen={(id) => setView({ page: 'designer', id })} notify={notify} />
          <AppFooter />
        </>
      ) : view.page === 'stats' ? (
        <StatsView onBack={() => setView({ page: 'list' })} notify={notify} />
      ) : view.page === 'about' ? (
        <About section={view.section} onBack={() => setView({ page: 'list' })} onOpenChecker={openChecker} />
      ) : view.page === 'checker' ? (
        <EInvoiceChecker onBack={leaveChecker} />
      ) : (
        <Designer
          templateId={view.id}
          onBack={goToList}
          notify={notify}
        />
      )}
      <Toasts toasts={toasts} />
    </div>
  );
}