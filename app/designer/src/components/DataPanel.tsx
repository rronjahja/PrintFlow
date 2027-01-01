import type { Dispatch } from 'react';
import { useState } from 'react';
import type { ClientIssue, EditorAction } from '../core/state';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useDraggable } from '@dnd-kit/core';
import { DataSourceWizard } from './DataSourceWizard';
import { InfoTip } from './PanelPrimitives';

/** Small question mark hint, same style as the properties panel. */
function Info({ tip }: { tip: string }) {
  return <InfoTip tip={tip} />;
}

/** "Did you mean …?" — closest existing path for a missing binding. */
function suggestFor(missingPath: string, sampleData: string): string | null {
  let data: unknown;
  try { data = JSON.parse(sampleData); } catch { return null; }
  if (!data || typeof data !== 'object') return null;
  const paths: string[] = [];
  const walk = (v: unknown, p: string, d: number) => {
    if (d > 6 || paths.length > 300) return;
    if (Array.isArray(v)) { if (v.length && typeof v[0] === 'object' && v[0] !== null) walk(v[0], p, d + 1); }
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, p ? `${p}.${k}` : k, d + 1);
    else if (p) paths.push(p);
  };
  walk(data, '', 0);
  const dist = (a: string, b: string) => {
    a = a.toLowerCase(); b = b.toLowerCase();
    const m = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) m[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
      m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    return m[a.length][b.length];
  };
  const leaf = missingPath.split('.').pop() ?? missingPath;
  let best: string | null = null;
  let bestD = 4; // only suggest close matches
  for (const p of paths) {
    const d = Math.min(dist(p, missingPath), dist(p.split('.').pop() ?? p, leaf));
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}

/* ── Bindable data tree: collapse/expand, click to locate, dbl-click to edit ── */
type TreeNode = {
  path: string;
  key: string;
  kind: 'value' | 'array' | 'object';
  preview: string;
  depth: number;
  value: unknown;
};

/** One level of children for `value` at `path`. Arrays descend into row [0]. */
function childrenOf(value: unknown, path: string, depth: number): TreeNode[] {
  const out: TreeNode[] = [];
  const push = (k: string, v: unknown, p: string) => {
    const kind = Array.isArray(v) ? 'array' : v !== null && typeof v === 'object' ? 'object' : 'value';
    out.push({
      path: p, key: k, kind, depth,
      value: v,
      preview: kind === 'array' ? `[${(v as unknown[]).length} rows]` : kind === 'object' ? '' : String(v ?? '')
    });
  };
  if (Array.isArray(value)) {
    // show the first row's fields (columns), pathed as arrayPath[].field for binding-locate
    const first = value.length && typeof value[0] === 'object' && value[0] !== null ? value[0] as Record<string, unknown> : {};
    for (const [k, v] of Object.entries(first)) push(k, v, `${path}[].${k}`);
  } else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) push(k, v, path ? `${path}.${k}` : k);
  }
  return out;
}

/** The name of a field. It can be dragged onto the sheet, a table column or an element. */
function FieldLabel({ node, readOnly, onClick }: { node: TreeNode; readOnly: boolean; onClick: () => void }) {
  const fixed = readOnly || node.kind === 'object';
  const { listeners, setNodeRef } = useDraggable({ id: `field:${node.kind}:${node.path}`, disabled: fixed });
  return (
    <button
      ref={setNodeRef}
      {...listeners}
      className={`dt-label${fixed ? '' : ' draggable'}`}
      title={node.kind === 'object' ? 'Click to collapse or expand' : node.kind === 'array' ? 'Drag onto the sheet to create a table' : 'Drag onto the sheet to show this field. Click to find it.'}
      onClick={onClick}
    >
      <span className={`mono dt-path ${node.kind}`}>{node.key}</span>
      {node.kind === 'array' && <span className="dt-badge">table</span>}
    </button>
  );
}

function DataTree({ sampleData, readOnly, onLocate, onEditValue }: {
  sampleData: string;
  readOnly: boolean;
  onLocate: (bindingPath: string) => void;
  onEditValue: (jsonPath: string, raw: string) => void;
}) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<{ path: string; draft: string } | null>(null);

  let root: unknown = null;
  try { root = sampleData.trim() ? JSON.parse(sampleData) : null; } catch { return <p className="palette-hint">Sample JSON isn’t valid. Fix it in the box below to see the tree.</p>; }
  if (!root || typeof root !== 'object') return null;

  const toggle = (p: string) => setCollapsed((c) => ({ ...c, [p]: !c[p] }));

  // recursive render
  const rows: JSX.Element[] = [];
  const walk = (nodes: TreeNode[]) => {
    for (const n of nodes) {
      const isBranch = n.kind === 'array' || n.kind === 'object';
      const isOpen = !collapsed[n.path];
      rows.push(
        <div key={n.path} className={`dt-row ${n.kind}`} style={{ paddingLeft: 6 + n.depth * 14 }}>
          {isBranch ? (
            <button className="dt-twist" onClick={() => toggle(n.path)} title={isOpen ? 'Collapse' : 'Expand'}>
              {isOpen ? '▾' : '▸'}
            </button>
          ) : <span className="dt-twist ph" />}

          <FieldLabel node={n} readOnly={readOnly} onClick={() => (isBranch ? toggle(n.path) : onLocate(n.path))} />

          {n.kind === 'value' && (
            editing?.path === n.path ? (
              <input
                className="mono dt-edit"
                autoFocus
                value={editing.draft}
                onChange={(e) => setEditing({ path: n.path, draft: e.target.value })}
                onBlur={() => { onEditValue(n.path, editing.draft); setEditing(null); }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { onEditValue(n.path, editing.draft); setEditing(null); }
                  else if (e.key === 'Escape') setEditing(null);
                }}
              />
            ) : (
              <span
                className="dt-preview"
                title="Double-click to edit this value"
                onDoubleClick={() => setEditing({ path: n.path, draft: n.preview })}
              >
                {n.preview.slice(0, 40)}
              </span>
            )
          )}
        </div>
      );
      if (isBranch && isOpen) walk(childrenOf(n.value, n.path, n.depth + 1));
    }
  };
  walk(childrenOf(root, '', 0));

  return (
    <div className="data-tree">
      <div className="dt-hint">Drag a field onto the sheet. Drag a list to create a table. Click a field to find it, double-click a value to edit it.</div>
      {rows}
    </div>
  );
}

/** Strips OData envelopes/annotations so only a clean, bindable payload reaches sample data. */
function cleanODataPayload(raw: string): string {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return raw; } // not JSON — leave as-is

  const strip = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(strip);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        // drop OData metadata/annotation keys: @odata.context, @odata.type, __metadata, foo@odata.bind, etc.
        if (k.startsWith('@') || k.includes('@odata.') || k === '__metadata') continue;
        out[k] = strip(val);
      }
      return out;
    }
    return v;
  };

  let data = parsed as Record<string, unknown> | unknown;
  // unwrap v2 envelope: { d: { results: [...] } } or { d: {...} }
  if (data && typeof data === 'object' && 'd' in (data as object)) {
    const d = (data as Record<string, unknown>).d;
    data = d && typeof d === 'object' && 'results' in (d as object) ? (d as Record<string, unknown>).results : d;
  }
  // unwrap v4 collection envelope: { @odata.context, value: [...] }
  if (data && typeof data === 'object' && !Array.isArray(data) && 'value' in (data as object) &&
    Array.isArray((data as Record<string, unknown>).value)) {
    data = (data as Record<string, unknown>).value;
  }

  return JSON.stringify(strip(data), null, 2);
}

function ConnectSourceButton({ readOnly, dispatch }: { readOnly: boolean; dispatch: Dispatch<EditorAction> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="linkish" disabled={readOnly} title="Connect SAP OData, CDS, an API, or paste a CPI/JSON payload. Generates a bindable sample" onClick={() => setOpen(true)}>
        ⚡ Connect source
      </button>
      {open && createPortal(
        <DataSourceWizard
          onClose={() => setOpen(false)}
          onApply={(json) => {
            dispatch({ type: 'set-sample', sampleData: cleanODataPayload(json) });
            setOpen(false);
          }}
        />,
        document.body
      )}
    </>
  );
}



export function DataPanel({
  sampleData,
  readOnly,
  issues,
  dispatch,
  datasets,
  activeDataset,
  locale,
  onLocale,
  onDataset,
  onSaveDataset,
  onDeleteDataset,
  onSelectWindow,
  onClearIssues,
  onLocate
}: {
  sampleData: string;
  readOnly: boolean;
  issues: ClientIssue[] | null;
  dispatch: Dispatch<EditorAction>;
  datasets: Record<string, string>;
  activeDataset: string;
  locale: string;
  onLocale: (l: string) => void;
  onDataset: (name: string) => void;
  onSaveDataset: (name: string) => void;
  onDeleteDataset: (name: string) => void;
  onSelectWindow: (windowId: string) => void;
  onClearIssues?: () => void;
  onLocate?: (bindingPath: string) => void;
}) {
  const names = Array.from(new Set(['default', ...Object.keys(datasets)]));
  // Proportional heights (no panel scroll ever): tree/json share a pool, drag shifts the split.
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [split, setSplit] = useState(0.5); // tree's share of the tree+json pool
  const vDrag = useRef<{ key: 'tree' | 'json'; y: number; split: number; poolPx: number } | null>(null);
  useEffect(() => {
    const move = (e: globalThis.PointerEvent) => {
      const d = vDrag.current;
      if (!d) return;
      const dSplit = (e.clientY - d.y) / d.poolPx;
      const next = d.key === 'tree' ? d.split + dSplit : d.split - dSplit;
      setSplit(Math.max(0.15, Math.min(0.85, next)));
    };
    const up = () => { vDrag.current = null; document.body.style.cursor = ''; };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, []);
  const startVDrag = (key: 'tree' | 'json', poolGrow: number) => (e: React.PointerEvent) => {
    const panelH = panelRef.current?.clientHeight ?? 600;
    vDrag.current = { key, y: e.clientY, split, poolPx: Math.max(120, panelH * (poolGrow / 100)) };
    document.body.style.cursor = 'row-resize';
    e.preventDefault();
  };
  let jsonOk = true;
  try {
    if (sampleData.trim()) JSON.parse(sampleData);
  } catch {
    jsonOk = false;
  }

  // Proportional split: no errors → tree 45 / json 45 / 10 empty; errors → 30 / 30 / 40.
  const hasErr = !!(issues && issues.length > 0);
  const poolGrow = hasErr ? 60 : 90;
  const treeGrow = +(poolGrow * split).toFixed(2);
  const jsonGrow = +(poolGrow * (1 - split)).toFixed(2);

  const formatJson = () => {
    try {
      dispatch({ type: 'set-sample', sampleData: JSON.stringify(JSON.parse(sampleData), null, 2) });
    } catch {
      /* leave as typed */
    }
  };

  /** Writes an edited leaf value back into the sample JSON. Coerces numbers/booleans. */
  const editValue = (jsonPath: string, raw: string) => {
    let data: Record<string, unknown>;
    try { data = JSON.parse(sampleData); } catch { return; }
    // parse "a.b[].c" or "a.b" — [] targets index 0 of that array
    const parts = jsonPath.replace(/\[\]/g, '.__ARR__').split('.');
    let cur: unknown = data;
    for (let i = 0; i < parts.length - 1; i++) {
      const k = parts[i];
      if (k === '__ARR__') { cur = Array.isArray(cur) ? (cur as unknown[])[0] : undefined; }
      else if (cur && typeof cur === 'object') cur = (cur as Record<string, unknown>)[k];
      if (cur === undefined || cur === null) return;
    }
    const last = parts[parts.length - 1];
    // coerce: number if numeric, boolean if true/false, else string
    let val: unknown = raw;
    if (/^-?\d+(\.\d+)?$/.test(raw.trim())) val = Number(raw);
    else if (raw === 'true') val = true;
    else if (raw === 'false') val = false;
    if (cur && typeof cur === 'object') (cur as Record<string, unknown>)[last] = val;
    dispatch({ type: 'set-sample', sampleData: JSON.stringify(data, null, 2) });
  };

  return (
    <div className="data-panel" ref={panelRef}>
      <div className="cols-head cols-head-tip">
        <span>Fields &amp; sample data</span>
        <Info tip="Entries appear automatically when you add bound elements; rename a binding and its entry moves with it. Or connect a real source to generate the payload." />
        <span className="spacer" />
      </div>
      <div style={{ flex: `${treeGrow} 1 0`, minHeight: 0 }} className="tree-host">
        <DataTree sampleData={sampleData} readOnly={readOnly} onLocate={onLocate ?? (() => { })} onEditValue={editValue} />
      </div>
      <div className="v-resizer" title="Drag to resize the field tree" onPointerDown={startVDrag('tree', poolGrow)} />
      <div className="cols-head cols-head-tip sub">
        <span>Raw JSON</span>
        <Info tip="The payload your template renders with. Drag the grip below the box to make it taller." />
        <span className="spacer" />
        <button className="linkish data-action-btn" onClick={formatJson} disabled={readOnly || !jsonOk}>Format</button>
        <button className="linkish data-action-btn" disabled={readOnly || !jsonOk} title="Generate a matching entry for every binding including tables, nested tables, and subforms, and fix any that are the wrong shape. Existing values you typed are kept." onClick={() => dispatch({ type: 'sync-data' })}>Sync structure</button>
      </div>
      <textarea
        className={`mono json-edit${jsonOk ? '' : ' invalid'}`}
        style={{ flex: `${jsonGrow} 1 0`, minHeight: 0 }}
        spellCheck={false}
        value={sampleData}
        readOnly={readOnly}
        onChange={(e) => dispatch({ type: 'set-sample', sampleData: e.target.value })}
      />
      <div className="v-resizer" title="Drag to resize the JSON editor" onPointerDown={startVDrag('json', poolGrow)} />
      {!jsonOk && <p className="issue error">Not valid JSON yet.</p>}

      {hasErr ? (
        <>
          <div className="cols-head cols-head-tip">
            <span>Checks ({issues!.length})</span>
            <Info tip="Validation of the layout and every binding against this data. Warnings suggest the closest matching field." />
            <span className="spacer" />
            {onClearIssues ? (
              <button className="linkish" title="Dismiss all issues" onClick={onClearIssues}>✕ Clear</button>
            ) : null}
          </div>
          <div className="issues-list" style={{ flex: '40 1 0', minHeight: 0, overflowY: 'auto' }}>
            {issues!.map((i, n) => {
              const missing = /['"]([A-Za-z0-9_.[\]]+)['"]/.exec(i.text);
              const hint = missing ? suggestFor(missing[1].replace(/\[\]/g, ''), sampleData) : null;
              return (
                <p key={n} className={`issue ${i.level}`}>
                  {i.text}
                  {hint && hint !== missing?.[1] && <em className="issue-hint"> Did you mean <span className="mono">{hint}</span>?</em>}
                  {i.windowId && (
                    <button className="linkish" onClick={() => onSelectWindow(i.windowId!)}>show</button>
                  )}
                </p>
              );
            })}
          </div>
        </>
      ) : (
        <div aria-hidden style={{ flex: '10 1 0' }} />
      )}
    </div>
  );
}