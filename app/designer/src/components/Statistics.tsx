import { useEffect, useMemo, useState } from 'react';
import { listLogs, listTemplates, type LogRow } from '../core/api';
import { getLang, t, tm, tn } from '../core/i18n';
import { messageOf } from '../core/notify';
import { Button, Icon, Segmented } from './ui';

/** How many documents were created, how long it took, and what went wrong. */

const dayOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function Statistics({ onBack }: { onBack: () => void }) {
  const [rows, setRows] = useState<LogRow[] | null>(null), [names, setNames] = useState<Record<string, string>>({}), [error, setError] = useState<string | null>(null), [span, setSpan] = useState<'7' | '30'>('7');
  const load = () => { setError(null); listLogs().then(setRows).catch((e) => { setRows([]); setError(messageOf(e)); }); listTemplates().then((l) => setNames(Object.fromEntries(l.map((x) => [x.ID, x.name])))).catch(() => undefined); };
  useEffect(() => { load(); document.title = `${t('Statistics')} · PrintFlow`; }, []);
  const s = useMemo(() => {
    const n = Number(span), days = Array.from({ length: n }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - (n - 1 - i)); return { key: dayOf(d), date: d, ok: 0, bad: 0 }; }), byDay = new Map(days.map((d) => [d.key, d]));
    const mine = (rows ?? []).filter((r) => r.createdAt && byDay.has(dayOf(new Date(r.createdAt))));
    for (const r of mine) { const d = byDay.get(dayOf(new Date(r.createdAt!)))!; if (r.status === 'SUCCESS') d.ok += 1; else d.bad += 1; }
    const ok = mine.filter((r) => r.status === 'SUCCESS'), times = ok.map((r) => r.durationMs ?? 0).filter((x) => x > 0).sort((a, b) => a - b), count = (list: LogRow[], k: (r: LogRow) => string) => { const m = new Map<string, number>(); for (const r of list) m.set(k(r), (m.get(k(r)) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
    return { days, all: mine.length, ok: ok.length, bad: mine.filter((r) => r.status !== 'SUCCESS'), middle: times[Math.floor(times.length / 2)], templates: count(mine.filter((r) => r.template_ID), (r) => r.template_ID!).slice(0, 8) };
  }, [rows, span]);
  const top = Math.max(1, ...s.days.map((d) => d.ok + d.bad)), fmt = new Intl.DateTimeFormat(getLang() === 'de' ? 'de-DE' : 'en-GB', span === '7' ? { weekday: 'short', day: 'numeric' } : { day: 'numeric' }), long = new Intl.DateTimeFormat(getLang() === 'de' ? 'de-DE' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }), day = new Intl.DateTimeFormat(getLang() === 'de' ? 'de-DE' : 'en-GB', { dateStyle: 'medium' });
  return (
    <main className="statistics">
      <div className="home-head"><Button kind="quiet" icon="back" onClick={onBack}>{t('Templates')}</Button><h2>{t('Statistics')}</h2><span className="spacer" /><Segmented value={span} label={t('Period')} options={[{ value: '7', label: t('7 days') }, { value: '30', label: t('30 days') }]} onChange={setSpan} /></div>
      {error && <div className="notice error"><Icon name="error" /><div>{tm(error)} <button type="button" className="link" onClick={load}>{t('Try again')}</button></div></div>}
      {rows === null ? <p className="muted">{t('Loading …')}</p> : !s.all ? <div className="empty-home"><Icon name="chart" size={34} /><h3>{t('No documents in this period')}</h3><p>{t('Every document that is created through the API or as a preview appears here.')}</p></div> : (
        <>
          <p className="stat-line">{s.bad.length ? t('{all} documents, {ok} of them created without problems.', { all: s.all, ok: s.ok }) : tn(s.all, '{n} document, created without problems.', '{n} documents, all created without problems.')} {s.middle ? t('Creating one usually takes {n} ms.', { n: s.middle }) : ''}</p>
          <div className="stat-chart" role="img" aria-label={t('Documents per day')}>{s.days.map((d) => <div key={d.key} data-tip={`${day.format(d.date)}: ${tn(d.ok + d.bad, '{n} document', '{n} documents')}${d.bad ? `, ${t('{n} failed', { n: d.bad })}` : ''}`}><span>{d.ok + d.bad || ''}</span><i className="bad" style={{ height: `${(d.bad / top) * 100}%` }} /><i style={{ height: `${(d.ok / top) * 100}%` }} /><small>{fmt.format(d.date)}</small></div>)}</div>
          <div className="stat-columns">
            <section><h3>{t('Most used templates')}</h3>{s.templates.length ? <table><tbody>{s.templates.map(([id, n]) => <tr key={id}><td>{names[id] ?? t('deleted template')}</td><td>{n}</td></tr>)}</tbody></table> : <p className="muted">{t('Nothing yet.')}</p>}</section>
            <section><h3>{t('Latest errors')}</h3>{s.bad.length ? <table><tbody>{s.bad.slice(0, 8).map((r) => <tr key={r.ID}><td><b>{names[r.template_ID ?? ''] ?? ''}</b><br />{tm(r.errorMessage ?? '') || r.errorCode || r.status}</td><td>{long.format(new Date(r.createdAt!))}</td></tr>)}</tbody></table> : <p className="muted">{t('None.')}</p>}</section>
          </div>
        </>
      )}
    </main>
  );
}
