import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import { t } from '../core/i18n';
import { isValidPath, withoutDoc } from '../core/values';
import { labelFor, tokenFor, type FieldInfo } from '../utils/fields';
import { Icon, Popover } from './ui';

/** Choosing fields of the data: as the content of an element, or inside a text. */

function FieldRows({ fields, filter, active, onPick, create }: { fields: FieldInfo[]; filter: string; active: number; onPick: (f: FieldInfo) => void; /** last row: a field that does not exist yet */ create?: { name: string; run: () => void } }) {
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => { box.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' }); }, [active]);
  return (
    <div ref={box} className="field-rows" role="listbox">
      {fields.map((f, i) => (
        <Fragment key={f.path}>{f.doc && !fields[i - 1]?.doc && <h6>{t('Fields of the document')}</h6>}<button type="button" role="option" aria-selected={i === active} className={i === active ? 'active' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(f)}>
          <span className="mono">{withoutDoc(f.path)}</span><small>{f.kind === 'list' ? t('{n} entries', { n: (f.value as unknown[]).length }) : f.preview}</small>
        </button></Fragment>
      ))}
      {create && <button type="button" role="option" aria-selected={active === fields.length} className={`create${active === fields.length ? ' active' : ''}`} onMouseDown={(e) => e.preventDefault()} onClick={create.run}><Icon name="plus" size={13} /><span>{t('New field "{name}"', { name: create.name })}</span></button>}
      {!fields.length && !create && <p>{filter ? t('No field is called like that.') : t('The sample data has no fields yet.')}</p>}
    </div>
  );
}
const matching = (fields: FieldInfo[], q: string) => {
  const s = q.trim().toLowerCase();
  return s ? fields.filter((f) => f.path.toLowerCase().includes(s) || labelFor(f.path).toLowerCase().includes(s) || f.preview.toLowerCase().includes(s)) : fields;
};

/**
 * The field an element shows. Typing filters the list; a name that does not exist yet can be
 * created at the end of the list and is added to the sample data. "=" starts a formula.
 */
export function FieldInput({ value, onChange, fields, disabled, placeholder, clear, autoFocus }: {
  value: string | undefined; onChange: (v: string | undefined) => void; fields: FieldInfo[]; disabled?: boolean; placeholder?: string; /** may be emptied */ clear?: boolean; autoFocus?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null), [active, setActive] = useState(0), [open, setOpen] = useState(false);
  const [box, setBox] = useState<HTMLElement | null>(null), input = useRef<HTMLInputElement | null>(null), id = useId();
  // a field of the document is shown by its own name; that it is not one of the entry says the list below
  const mine = withoutDoc(value ?? '');
  const typed = draft !== null && draft !== mine, shown = useMemo(() => (typed && !draft!.startsWith('=') ? matching(fields, draft!) : fields), [fields, draft, typed]);
  const known = !value || value.startsWith('=') || fields.some((f) => f.path === value), preview = fields.find((f) => f.path === value)?.preview;
  const take = (v: string) => { setDraft(null); setOpen(false); const s = v.trim(), next = fields.some((f) => f.path === s) ? s : fields.find((f) => f.doc && withoutDoc(f.path) === s)?.path ?? s; if (next !== (value ?? '') && (next ? isValidPath(next) : clear)) onChange(next || undefined); };
  const name = typed ? draft!.trim() : '', bad = !!name && !isValidPath(name), exact = fields.some((f) => withoutDoc(f.path) === name);
  const fresh = !!name && !bad && !exact, rows = shown.length + (fresh ? 1 : 0), formula = name.startsWith('=');
  return (
    <span ref={setBox} className={`field-input${known ? '' : ' unknown'}${bad ? ' bad' : ''}`}>
      <Icon name="field" size={13} />
      <input
        ref={input} className="mono" value={draft ?? mine} disabled={disabled} placeholder={placeholder ?? t('Choose a field')} spellCheck={false} autoFocus={autoFocus} role="combobox" aria-expanded={open} aria-controls={id}
        onFocus={(e) => { setDraft(mine); e.target.select(); setActive(Math.max(0, fields.findIndex((f) => f.path === value))); setOpen(true); }}
        onChange={(e) => { setDraft(e.target.value); setActive(0); setOpen(true); }}
        onBlur={() => {
          // half a name ("cust") is not taken over, a complete or a new one is
          if (typed && (!name || exact || formula || (fresh && !shown.length))) take(name);
          setDraft(null); setOpen(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); setActive((a) => (rows ? (a + (e.key === 'ArrowDown' ? 1 : -1) + rows) % rows : 0)); }
          if (e.key === 'Enter') {
            e.preventDefault();
            if (!typed && !open) return;
            if (!name && typed) take('');
            else if (!bad) take(exact || formula || active >= shown.length ? name || (value ?? '') : shown[active]?.path ?? '');
            input.current?.blur();
          }
          if (e.key === 'Escape' && open) { e.stopPropagation(); setDraft(null); setOpen(false); input.current?.blur(); }
        }}
      />
      {!typed && preview && <small>{preview}</small>}
      {open && !disabled && (
        <Popover anchor={box} onClose={() => setOpen(false)} width={Math.max(260, box?.offsetWidth ?? 0)} className="field-pop">
          <div id={id}>
            <FieldRows fields={shown} filter={name} active={active} onPick={(f) => { take(f.path); input.current?.blur(); }} create={fresh ? { name, run: () => { take(name); input.current?.blur(); } } : undefined} />
            {bad && <p className="field-note bad">{t('A field name has letters, digits and _, with dots between the levels.')}</p>}
          </div>
        </Popover>
      )}
    </span>
  );
}

const SPECIAL = (): FieldInfo[] => [['today', t("Today's date")], ['page', t('Number of this page')], ['pages', t('Number of pages')]].map(([path, preview]) => ({ path, preview, value: null, kind: 'value' }));
/** Button that puts {{a.field}} into a text. */
export function InsertField({ fields, onPick, disabled, label, special = SPECIAL() }: { fields: FieldInfo[]; onPick: (path: string) => void; disabled?: boolean; label?: string; /** values that do not come from the data */ special?: FieldInfo[] }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null), [open, setOpen] = useState(false), [q, setQ] = useState(''), [active, setActive] = useState(0);
  const shown = matching([...fields, ...special], q);
  const pick = (f: FieldInfo) => { setOpen(false); setQ(''); onPick(f.path); };
  return (
    <>
      <button ref={setAnchor} type="button" className="insert-field" data-keep-editing disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => { setActive(0); setOpen((o) => !o); }}><Icon name="field" size={13} />{label ?? t('Insert field')}</button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} width={290} align="end" className="field-pop">
          <div data-keep-editing>
            <input className="field-search" autoFocus value={q} placeholder={t('Search the fields')} onChange={(e) => { setQ(e.target.value); setActive(0); }} onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => (shown.length ? (a + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length : 0)); }
              if (e.key === 'Enter' && shown[active]) { e.preventDefault(); pick(shown[active]); }
            }} />
            <FieldRows fields={shown} filter={q} active={active} onPick={pick} />
          </div>
        </Popover>
      )}
    </>
  );
}

/** A text that can contain fields. */
export function TextWithFields({ value, onChange, fields, disabled, rows = 3, placeholder, label, raw }: { value: string | undefined; onChange: (v: string | undefined) => void; fields: FieldInfo[]; /** insert the value as it is in the data, without a format: for codes */ raw?: boolean; disabled?: boolean; rows?: number; placeholder?: string; label?: string }) {
  const ref = useRef<HTMLTextAreaElement | null>(null), at = useRef<[number, number] | null>(null);
  const keep = () => { const n = ref.current; if (n) at.current = [n.selectionStart, n.selectionEnd]; };
  return (
    <span className="text-with-fields">
      <textarea ref={ref} rows={rows} aria-label={label ?? t('Text')} value={value ?? ''} disabled={disabled} placeholder={placeholder} onChange={(e) => { onChange(e.target.value || undefined); keep(); }} onSelect={keep} onBlur={keep} />
      <InsertField fields={fields} disabled={disabled} onPick={(path) => {
        const now = value ?? '', [a, b] = at.current ?? [now.length, now.length], f = fields.find((x) => x.path === path), add = raw || !f ? `{{${path}}}` : tokenFor(path, f.value);
        onChange(now.slice(0, a) + add + now.slice(b));
        requestAnimationFrame(() => { ref.current?.focus(); ref.current?.setSelectionRange(a + add.length, a + add.length); });
      }} />
    </span>
  );
}
