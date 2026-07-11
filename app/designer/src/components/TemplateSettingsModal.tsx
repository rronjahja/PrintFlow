import { useState } from 'react';
import type { Notify } from '../App';
import * as api from '../core/api';
import type { Template } from '../core/types';

export function TemplateSettingsModal({
  template,
  onClose,
  notify
}: {
  template: Template & { fileNamePattern?: string | null; defaultLocale?: string | null };
  onClose: (changed: boolean) => void;
  notify: Notify;
}) {
  const [pattern, setPattern] = useState(template.fileNamePattern ?? '');
  const [locale, setLocale] = useState(template.defaultLocale ?? '');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await api.updateTemplateSettings(template.ID, {
        fileNamePattern: pattern.trim() || null,
        defaultLocale: locale.trim() || null
      });
      notify('success', `Settings for "${template.name}" saved`);
      onClose(true);
    } catch (e) {
      notify('error', 'Save failed', (e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="overlay" onClick={() => onClose(false)}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <h3>Template settings — {template.name}</h3>

        <div className="prow">
          <label>File name pattern</label>
          <input value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="invoice-{invoice.number}-{date}.pdf" />
        </div>
        <p className="muted">
          Placeholders: any data path like <span className="mono">{'{invoice.number}'}</span>, plus{' '}
          <span className="mono">{'{date}'}</span>, <span className="mono">{'{time}'}</span>,{' '}
          <span className="mono">{'{template}'}</span>, <span className="mono">{'{version}'}</span>. Empty = automatic name.
        </p>

        <div className="prow">
          <label>Default locale</label>
          <select value={locale} onChange={(e) => setLocale(e.target.value)}>
            <option value="">— request decides —</option>
            <option>de-DE</option><option>en-US</option><option>fr-FR</option><option>it-IT</option><option>es-ES</option>
          </select>
        </div>

        <div className="btn-row">
          <button className="primary" disabled={busy} onClick={save}>Save settings</button>
          <button onClick={() => onClose(false)}>Cancel</button>
        </div>
      </div>
    </div>
  );
}