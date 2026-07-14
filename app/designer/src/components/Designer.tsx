import { DndContext } from '@dnd-kit/core';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { Notify } from '../App';
import type { Block } from '../core/types';
import * as api from '../core/api';
import { clientChecks, editorReducer, type ClientIssue } from '../core/state';
import type {
  Layout,
  LayoutElement,
  LayoutWindow,
  Selection,
  Template,
  TemplateVersion
} from '../core/types';
import { emptyLayout, layoutPages, nextElementId, nextWindowId, pageDims } from '../core/types';
import { AssetsModal } from './AssetsModal';
import { Canvas, type Guides } from './Canvas';
import { DiffModal, HistoryModal } from './HistoryDiff';
import { PreviewPane } from './PreviewPane';
import { PostmanPane } from './PostmanPane';
import { EInvoicePane } from './EInvoicePane';
import { LayersPanel } from './LayersPanel';
import { Modals } from './Modals';
import { DataPanel } from './DataPanel';
import { PaintBar } from './PaintBar';
import { ThemePanel } from './ThemePanel';
import { Palette } from './Palette';
import { PropertiesPanel } from './PropertiesPanel';
import { AlignPanel } from './AlignPanel';
import { RulesModal } from './RulesModal';
import { collision, parseLayout } from '../utils/designer-utils';
import { alignBoxes, bboxOf, distributeBoxes, intersects, matchSize, spaceBoxes, type AlignOp, type AlignTo, type DistributeOp, type IBox, type MatchDim, type Pos, type Ref, type Size, type SpacingOp } from '../utils/align';

/** An item in a multi-selection: a whole window, or an element inside a window. */
type MultiItem = { kind: 'window'; windowId: string } | { kind: 'element'; windowId: string; elementId: string };
const keyOf = (m: MultiItem) => (m.kind === 'window' ? `w:${m.windowId}` : `e:${m.windowId}:${m.elementId}`);
import { useDesignerDnd } from '../hooks/useDesignerDnd';
import { BrandLogo, PRODUCT_NAME } from './Brand';
import { IconPaint, IconRedo, IconUndo } from './AppIcons';

export function Designer({
  templateId,
  onBack,
  notify
}: {
  templateId: string;
  onBack: () => void;
  notify: Notify;
}) {
  const [template, setTemplate] = useState<Template | null>(null);
  const [versionId, setVersionId] = useState<string | null>(null);
  const [state, dispatch] = useReducer(editorReducer, {
    layout: emptyLayout(),
    sampleData: '{}',
    past: [],
    future: [],
    dirty: false,
    activeSource: 'default'
  });
  const [selection, setSelection] = useState<Selection>(null);
  const [multi, setMulti] = useState<MultiItem[]>([]);
  const [keyItem, setKeyItem] = useState<string | null>(null); // key-object for "Align To: Key"
  const [styleClip, setStyleClip] = useState<Partial<LayoutElement> | null>(null); // copy/paste style
  // holds late-declared handlers so the keyboard effect can call them without TDZ / stale closures
  const actionsRef = useRef<{ doGroup: () => void; doUngroup: () => void; copyStyle: () => void; pasteStyle: () => void }>({ doGroup: () => { }, doUngroup: () => { }, copyStyle: () => { }, pasteStyle: () => { } });
  const [zoom, setZoom] = useState(1);
  const [zoomEdit, setZoomEdit] = useState<string | null>(null);
  const [grid, setGrid] = useState(true);
  const [repositionMode, setRepositionMode] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [modal, setModal] = useState<null | 'shortcuts' | 'api' | 'rules'>(null);
  const [dialog, setDialog] = useState<null | 'assets' | 'history' | 'diff'>(null);
  const [assetTarget, setAssetTarget] = useState<{ windowId: string; elementId: string } | null>(null);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [datasets, setDatasets] = useState<Record<string, string>>({});
  const [activeDataset, setActiveDataset] = useState('default');
  const [locale, setLocale] = useState('de-DE');
  const [bindingsLocked, setBindingsLocked] = useState(false);
  const [guides, setGuides] = useState<Guides>(null);
  const [paint, setPaint] = useState<{ on: boolean; color: string | null }>({ on: false, color: '#0a6ed1' });
  const [recentColors, setRecentColors] = useState<string[]>([]);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const refreshBlocks = useCallback(() => {
    api.listBlocks().then(setBlocks).catch(() => setBlocks([]));
  }, []);
  useEffect(() => { refreshBlocks(); }, [refreshBlocks]);
  const [tab, setTab] = useState<'props' | 'data' | 'preview' | 'einvoice' | 'postman'>('props');
  const hasDemoKey = !!api.getDemoKey();
  useEffect(() => { if (!hasDemoKey && tab === 'postman') setTab('props'); }, [hasDemoKey, tab]);
  const [issues, setIssues] = useState<ClientIssue[] | null>(null);
  const locked = api.isReadOnly(); // no API key: read-only showcase
  const [busy, setBusy] = useState<string | null>(null);
  const sheetEl = useRef<HTMLDivElement | null>(null);

  const versions = template?.versions ?? [];
  const version = versions.find((v) => v.ID === versionId) ?? null;
  const readOnly = !version || version.status !== 'DRAFT';

  /* E-invoicing only applies to invoices. The tab stays available for a template
     that already has a config, so it can still be inspected or turned off after
     someone changed the document type. */
  const showEInvoice =
    (template?.documentType || '').toUpperCase() === 'INVOICE' || !!state.layout.einvoice?.enabled;

  /* don't strand the user on a tab that just disappeared */
  useEffect(() => {
    if (!showEInvoice && tab === 'einvoice') setTab('props');
  }, [showEInvoice, tab]);
  const snap = useCallback((v: number) => (grid ? Math.round(v / 5) * 5 : Math.round(v)), [grid]);
  const pages = layoutPages(state.layout);
  useEffect(() => { if (currentPage > pages) setCurrentPage(pages); }, [pages, currentPage]);
  const zoomTo = useCallback((z: number) => setZoom(Math.min(2, Math.max(0.4, Math.round(z * 20) / 20))), []);
  const setZoomPct = useCallback((pct: number) => setZoom(Math.min(4, Math.max(0.1, pct / 100))), []);
  const fitWidth = useCallback(() => {
    const desk = document.querySelector('.desk');
    if (desk) zoomTo((desk.clientWidth - 90) / pageDims(state.layout).width);
  }, [state.layout, zoomTo]);

  /* ── Loading ── */
  const load = useCallback(
    async (preferVersion?: string) => {
      const t = await api.getTemplate(templateId);
      setTemplate(t);
      const vs = t.versions ?? [];
      const pick =
        vs.find((v) => v.ID === preferVersion) ??
        vs.find((v) => v.status === 'DRAFT') ??
        vs.find((v) => v.ID === t.activeVersion_ID) ??
        vs[0] ??
        null;
      setVersionId(pick?.ID ?? null);
      const content = pick?.ID ? await api.getVersionContent(pick.ID).catch(() => null) : null;
      dispatch({ type: 'load', layout: parseLayout(content?.layoutJson ?? pick?.layoutJson ?? null), sampleData: (content?.sampleDataJson ?? pick?.sampleDataJson) || '{}' });
      try {
        const ds = content?.sampleDatasets ?? pick?.sampleDatasets;
        setDatasets(ds ? JSON.parse(ds) : {});
      } catch {
        setDatasets({});
      }
      setActiveDataset('default');
      setSelection(null);
      setIssues(null);
    },
    [templateId]
  );

  /* Load ONCE per template.
     This effect dispatches { type: 'load' }, which replaces the whole layout with
     whatever is stored on the server. If it ever re-runs while the user is editing,
     every unsaved window and element is silently thrown away. It used to re-run on
     any re-render, because `onBack` arrived as a fresh arrow function each time and
     sat in the dependency array: adding a bound element fired a toast -> App
     re-rendered -> new onBack -> reload -> the work vanished.
     The ref makes that impossible regardless of how the props are passed. */
  const loadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (loadedFor.current === templateId) return;
    loadedFor.current = templateId;
    load().catch((e) => {
      const code = String((e as { code?: string })?.code ?? '');
      const msg = String(e?.message ?? e);
      // Template was deleted or its ID is stale (e.g. after a redeploy that reset the DB).
      // Don't strand the user on a dead template — send them back to the list.
      if (code === '404' || /\b404\b|not found/i.test(msg)) {
        loadedFor.current = null; // let a retry happen if they come back
        notify('error', 'Template not found', 'It may have been deleted. Returning to your templates.');
        onBack();
      } else {
        loadedFor.current = null;
        notify('error', 'Could not load template', msg);
      }
    });
  }, [templateId, load, notify, onBack]);

  /* Leave the editor without saving. Only asks when there is something to lose:
     a confirm on an unchanged draft is pure friction. The draft row itself is
     untouched, so the last saved state stays on the server. */
  const cancelDraft = () => {
    if (state.dirty && !window.confirm('Discard your unsaved changes and return to the template list?')) return;
    onBack();
  };

  const switchVersion = async (v: TemplateVersion) => {
    if (state.dirty && !window.confirm('Discard unsaved changes?')) return;
    setVersionId(v.ID);
    const content = await api.getVersionContent(v.ID).catch(() => null);
    dispatch({ type: 'load', layout: parseLayout(content?.layoutJson ?? v.layoutJson), sampleData: (content?.sampleDataJson ?? v.sampleDataJson) || '{}' });
    try { setDatasets(content?.sampleDatasets ? JSON.parse(content.sampleDatasets) : {}); } catch { /* keep */ }
    setSelection(null);
    setIssues(null);
  };

  /* ── Persistence and lifecycle ── */
  const save = useCallback(async (): Promise<boolean> => {
    if (!version) return false;
    try {
      setBusy('save');
      const ds = { ...datasets, [activeDataset]: state.sampleData };
      await api.saveVersion(version.ID, JSON.stringify(state.layout, null, 2), state.sampleData, JSON.stringify(ds));
      setDatasets(ds);
      dispatch({ type: 'saved' });
      notify('success', `Draft v${version.version} saved`);
      return true;
    } catch (e) {
      notify('error', 'Save failed', (e as Error).message);
      return false;
    } finally {
      setBusy(null);
    }
  }, [version, state.layout, state.sampleData, datasets, activeDataset, notify]);

  const publish = async () => {
    if (!version) return;
    if (state.dirty && !(await save())) return;
    try {
      setBusy('publish');
      await api.publishVersion(version.ID);
      notify('success', `Version ${version.version} published`);
      await load(version.ID);
    } catch (e) {
      const err = e as Error & { details?: { message?: string }[] };
      notify('error', 'Publish failed', err.details?.[0]?.message ?? err.message);
    } finally {
      setBusy(null);
    }
  };

  const newDraft = async () => {
    try {
      setBusy('draft');
      const d = await api.createDraft(templateId);
      notify('success', `Draft v${d.version} created`);
      await load(d.ID);
    } catch (e) {
      notify('error', 'Could not create draft', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const parseSample = (): unknown => {
    try {
      return JSON.parse(state.sampleData);
    } catch {
      return undefined;
    }
  };

  const runChecks = async () => {
    const local = clientChecks(state.layout, state.sampleData);
    setIssues(local);
    setTab('data');
    if (local.some((i) => i.level === 'error')) return;
    if (version && !readOnly && state.dirty && !(await save())) return;
    if (!version) return;
    try {
      setBusy('checks');
      await api.previewPdf(version.ID, parseSample(), locale);
      setIssues([]);
      notify('success', 'Layout and data check out — preview opened');
    } catch (e) {
      const err = e as Error & { code?: string; details?: { binding?: string; windowId?: string; message?: string }[] };
      if (err.code === 'PDF_RENDERING_FAILED') {
        setIssues([]);
        notify('info', 'Layout and data are valid', 'PDF rendering is unavailable on the server (Chromium missing) — HTML preview still works.');
        window.open(api.previewHtmlUrl(version.ID), '_blank');
      } else if (err.details?.length) {
        setIssues(
          err.details.map((d) => ({
            level: 'error',
            text: d.message ?? `Missing "${d.binding}"${d.windowId ? ` (window ${d.windowId})` : ''}`,
            windowId: d.windowId
          }))
        );
        notify('error', 'Checks found problems', err.message);
      } else {
        notify('error', 'Check failed', err.message);
      }
    } finally {
      setBusy(null);
    }
  };

  const preview = async () => {
    if (!version) return;
    if (!readOnly && state.dirty && !(await save())) return;
    try {
      setBusy('preview');
      await api.previewPdf(version.ID, parseSample(), locale);
    } catch (e) {
      const err = e as Error & { code?: string };
      if (err.code === 'PDF_RENDERING_FAILED') {
        notify('info', 'PDF rendering unavailable on the server', 'Opening the HTML preview instead.');
        window.open(api.previewHtmlUrl(version.ID), '_blank');
      } else {
        notify('error', 'Preview failed', err.message);
      }
    } finally {
      setBusy(null);
    }
  };

  /* ── Keyboard: undo/redo/save/delete/duplicate/nudge ── */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const editingField = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName);
      if (e.key === 'Escape') {
        setPaint((p) => (p.on ? { ...p, on: false } : p));
      } else if (mod && e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        dispatch({ type: 'undo' });
      } else if (mod && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
        e.preventDefault();
        dispatch({ type: 'redo' });
      } else if (mod && e.key === 's') {
        e.preventDefault();
        if (!readOnly) void save();
      } else if (mod && e.key === 'd' && selection && !readOnly && !editingField) {
        e.preventDefault();
        if (selection.kind === 'window') {
          const newId = nextWindowId(state.layout);
          dispatch({ type: 'duplicate-window', id: selection.windowId, newId });
          setSelection({ kind: 'window', windowId: newId });
        } else {
          const win = state.layout.windows.find((w) => w.id === selection.windowId);
          const el = win?.elements?.find((x) => x.id === selection.elementId);
          if (win && el) {
            const newId = nextElementId(win, el.type);
            dispatch({ type: 'duplicate-element', windowId: win.id, elementId: el.id, newId });
            setSelection({ kind: 'element', windowId: win.id, elementId: newId });
          }
        }
      } else if (mod && e.key === 'c' && selection && !editingField) {
        e.preventDefault();
        const w = state.layout.windows.find((x) => x.id === selection.windowId);
        if (selection.kind === 'window') {
          if (w) clipboard.current = { kind: 'window', data: JSON.parse(JSON.stringify(w)) };
        } else {
          const el = w?.elements?.find((x) => x.id === selection.elementId);
          if (el) clipboard.current = { kind: 'element', data: JSON.parse(JSON.stringify(el)) };
        }
      } else if (mod && e.key === 'v' && clipboard.current && !readOnly && !editingField) {
        e.preventDefault();
        const clip = clipboard.current;
        if (clip.kind === 'window') {
          const src = clip.data as LayoutWindow;
          const newId = nextWindowId(state.layout);
          dispatch({ type: 'add-window', window: { ...src, id: newId, name: src.name ? `${src.name} copy` : undefined, x: src.x + 12, y: src.y + 12 } });
          setSelection({ kind: 'window', windowId: newId });
        } else {
          const targetId = selection?.windowId ?? state.layout.windows[0]?.id;
          const win = state.layout.windows.find((x) => x.id === targetId);
          if (win) {
            const src = clip.data as LayoutElement;
            const newId = nextElementId(win, src.type);
            const el: LayoutElement = { ...src, id: newId, ...(typeof src.x === 'number' ? { x: (src.x ?? 0) + 8, y: (src.y ?? 0) + 8 } : {}) };
            dispatch({ type: 'add-element', windowId: win.id, element: el });
            setSelection({ kind: 'element', windowId: win.id, elementId: newId });
          }
        }
      } else if (mod && (e.key === ']' || e.key === '[') && selection?.kind === 'element' && !readOnly && !editingField) {
        e.preventDefault();
        dispatch({ type: 'reorder-element', windowId: selection.windowId, elementId: selection.elementId, direction: e.key === ']' ? 1 : -1 });
      } else if (mod && e.altKey && e.key.toLowerCase() === 'c' && !readOnly && !editingField) {
        e.preventDefault(); actionsRef.current.copyStyle();
      } else if (mod && e.altKey && e.key.toLowerCase() === 'v' && !readOnly && !editingField) {
        e.preventDefault(); actionsRef.current.pasteStyle();
      } else if (mod && e.key.toLowerCase() === 'g' && !readOnly && !editingField && multi.length >= 2) {
        e.preventDefault();
        if (e.shiftKey) actionsRef.current.doUngroup(); else actionsRef.current.doGroup();
      } else if (/^Arrow/.test(e.key) && selection && !readOnly && !editingField) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        if (e.altKey) {
          // Alt+Arrow resizes instead of moving
          if (selection.kind === 'window') {
            const w = state.layout.windows.find((x) => x.id === selection.windowId);
            if (w) dispatch({ type: 'update-window', id: w.id, patch: { width: Math.max(20, w.width + dx), height: Math.max(20, w.height + dy) } });
          } else {
            const w = state.layout.windows.find((x) => x.id === selection.windowId);
            const el = w?.elements?.find((x) => x.id === selection.elementId);
            if (el) dispatch({ type: 'update-element', windowId: selection.windowId, elementId: selection.elementId, patch: { width: Math.max(6, (el.width ?? 60) + dx), height: Math.max(6, (el.height ?? el.fontSize ?? 20) + dy) } });
          }
        } else if (selection.kind === 'window') {
          const w = state.layout.windows.find((x) => x.id === selection.windowId);
          if (w) dispatch({ type: 'update-window', id: w.id, patch: { x: Math.max(0, w.x + dx), y: Math.max(0, w.y + dy) } });
        } else {
          const w = state.layout.windows.find((x) => x.id === selection.windowId);
          const el = w?.elements?.find((x) => x.id === selection.elementId);
          if (el && typeof el.x === 'number' && typeof el.y === 'number')
            dispatch({
              type: 'update-element',
              windowId: selection.windowId,
              elementId: selection.elementId,
              patch: { x: Math.max(0, el.x + dx), y: Math.max(0, el.y + dy) }
            });
        }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selection && !readOnly && !editingField) {
        e.preventDefault();
        if (selection.kind === 'element')
          dispatch({ type: 'remove-element', windowId: selection.windowId, elementId: selection.elementId });
        else dispatch({ type: 'remove-window', id: selection.windowId });
        setSelection(null);
      } else if (e.key === 'Escape' && selection && !editingField) {
        setSelection(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [readOnly, save, selection, state.layout, multi]);

  /* ── Drag and drop ── */
  const dims = pageDims(state.layout);
  const { sensors, onDragMove, onDragEnd, onResize } = useDesignerDnd({
    layout: state.layout,
    dispatch,
    zoom,
    readOnly,
    currentPage,
    snap,
    dims,
    blocks,
    notify,
    setSelection,
    setGuides,
    sheetEl,
    multi
  });

  const [themeOpen, setThemeOpen] = useState(false);
  const [menu, setMenu] = useState<null | 'template' | 'more'>(null);
  const [colPick, setColPick] = useState<{ windowId: string; relPath: string } | null>(null);
  const [colTarget, setColTarget] = useState<{ windowId: string; col: number } | null>(null);
  useEffect(() => {
    // deselecting the table (or selecting anything else) drops the column target
    if (colTarget && (!selection || selection.windowId !== colTarget.windowId)) setColTarget(null);
    // leaving the multi-selection (or clearing selection) collapses to whatever remains valid
    if (multi.length && !selection) { setMulti([]); setKeyItem(null); }
  }, [selection, colTarget, multi]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('.menu-anchor')) setMenu(null);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menu]);
  const clipboard = useRef<{ kind: 'window' | 'element'; data: LayoutWindow | LayoutElement } | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const [sideW, setSideW] = useState(381);   // 296 + ~2cm
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const sideDrag = useRef<{ x: number; w: number } | null>(null);
  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (!sideDrag.current) return;
      setSideW(Math.min(720, Math.max(240, sideDrag.current.w + (sideDrag.current.x - e.clientX))));
    };
    const up = () => { sideDrag.current = null; document.body.style.cursor = ''; };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, []);

  const inspect = useCallback((sel: Selection) => {
    setSelection(sel);
    setTab('props');
  }, []);

  const [alignTo, setAlignTo] = useState<AlignTo>('selection');
  const multiKeys = useMemo(() => new Set(multi.map(keyOf)), [multi]);

  // a normal (non-ctrl) selection clears the multi-selection
  const clearMulti = useCallback(() => { setMulti((m) => (m.length ? [] : m)); setKeyItem(null); }, []);

  /** Plain selection: if the clicked element is grouped, select the whole group as a multi-selection. */
  const selectRespectingGroup = useCallback((sel: Selection) => {
    if (sel?.kind === 'element') {
      const win = state.layout.windows.find((w) => w.id === sel.windowId);
      const el = win?.elements?.find((e) => e.id === sel.elementId);
      if (el?.groupId) {
        const members: MultiItem[] = [];
        for (const w of state.layout.windows) {
          for (const e of w.elements ?? []) {
            if (e.groupId === el.groupId) members.push({ kind: 'element', windowId: w.id, elementId: e.id });
          }
        }
        if (members.length >= 2) {
          setMulti(members);
          setKeyItem(`e:${sel.windowId}:${sel.elementId}`);
          setSelection({ kind: 'window', windowId: sel.windowId });
          setTab('props');
          return;
        }
      }
    }
    clearMulti();
    setSelection(sel);
  }, [state.layout, clearMulti]);

  /** Ctrl/Cmd+click a window or element: toggle it in the multi-selection (by key). */
  const toggleMulti = useCallback((key: string) => {
    setTab('props');
    const parse = (k: string): MultiItem => k.startsWith('w:')
      ? { kind: 'window', windowId: k.slice(2) }
      : (() => { const [, windowId, elementId] = k.split(':'); return { kind: 'element', windowId, elementId }; })();
    setMulti((m) => {
      const keys = m.map(keyOf);
      // seed from the current single selection when starting a fresh multi
      let base = m;
      if (m.length === 0 && selection) {
        base = selection.kind === 'window'
          ? [{ kind: 'window', windowId: selection.windowId }]
          : [{ kind: 'element', windowId: selection.windowId, elementId: selection.elementId }];
      }
      const baseKeys = base.map(keyOf);
      return baseKeys.includes(key) ? base.filter((x) => keyOf(x) !== key) : [...base, parse(key)];
    });
    setKeyItem(key);
  }, [selection]);

  /** Marquee release: select windows the box touches — unless the box is inside one window, then its elements. */
  const onMarquee = useCallback((rect: { x: number; y: number; w: number; h: number }, additive: boolean) => {
    setTab('props');
    const onPage = state.layout.windows.filter((w) => w.repeatOnEveryPage || (w.page || 1) === currentPage);
    const winBox = (w: LayoutWindow) => ({ x: w.x, y: w.y, w: w.width, h: w.height });
    const container = onPage.find((w) => rect.x >= w.x && rect.y >= w.y && rect.x + rect.w <= w.x + w.width && rect.y + rect.h <= w.y + w.height);
    let hits: MultiItem[] = [];
    if (container) {
      // marquee sits inside one window → pick its elements that the box touches
      hits = (container.elements ?? [])
        .filter((el) => typeof el.x === 'number' && typeof el.y === 'number' &&
          intersects(rect, { x: container.x + (el.x as number), y: container.y + (el.y as number), w: el.width ?? 0, h: el.height ?? el.fontSize ?? 0 }))
        .map((el) => ({ kind: 'element', windowId: container.id, elementId: el.id }));
    } else {
      hits = onPage.filter((w) => intersects(rect, winBox(w))).map((w) => ({ kind: 'window', windowId: w.id }));
    }
    setMulti((prev) => {
      const start = additive ? prev : [];
      const seen = new Set(start.map(keyOf));
      return [...start, ...hits.filter((h) => !seen.has(keyOf(h)))];
    });
    if (hits.length) { setKeyItem(keyOf(hits[hits.length - 1])); setSelection({ kind: 'window', windowId: hits[0].windowId }); }
    else if (!additive) { setSelection(null); setKeyItem(null); }
  }, [state.layout, currentPage]);

  /** Build page-space boxes for the current multi-selection, keyed for write-back. */
  const alignBoxesCtx = useCallback((): { boxes: IBox[]; winOf: Map<string, LayoutWindow> } | null => {
    if (multi.length < 2) return null;
    const boxes: IBox[] = [];
    const winOf = new Map<string, LayoutWindow>();
    for (const it of multi) {
      const win = state.layout.windows.find((w) => w.id === it.windowId);
      if (!win) continue;
      if (it.kind === 'window') {
        boxes.push({ key: keyOf(it), x: win.x, y: win.y, w: win.width, h: win.height });
        winOf.set(keyOf(it), win);
      } else {
        const el = (win.elements ?? []).find((e) => e.id === it.elementId);
        if (!el || typeof el.x !== 'number' || typeof el.y !== 'number') continue;
        boxes.push({ key: keyOf(it), x: win.x + el.x, y: win.y + el.y, w: el.width ?? 0, h: el.height ?? el.fontSize ?? 0 });
        winOf.set(keyOf(it), win);
      }
    }
    return boxes.length >= 2 ? { boxes, winOf } : null;
  }, [multi, state.layout]);

  /** Convert page-space results back to window/element patches and commit as one undo step. */
  const commit = (positions: Pos[], winOf: Map<string, LayoutWindow>) => {
    const windows: { id: string; patch: { x: number; y: number } }[] = [];
    const elements: { windowId: string; id: string; patch: { x: number; y: number } }[] = [];
    for (const p of positions) {
      const win = winOf.get(p.key);
      if (!win) continue;
      if (p.key.startsWith('w:')) {
        windows.push({ id: win.id, patch: { x: Math.max(0, p.x), y: Math.max(0, p.y) } });
      } else {
        const [, , elId] = p.key.split(':');
        elements.push({ windowId: win.id, id: elId, patch: { x: Math.max(0, p.x - win.x), y: Math.max(0, p.y - win.y) } });
      }
    }
    if (windows.length || elements.length) dispatch({ type: 'update-items', windows, elements });
  };

  const refFor = (boxes: IBox[]): Ref => {
    if (alignTo === 'page') {
      const d = pageDims(state.layout);
      return { left: 0, top: 0, right: d.width, bottom: d.height, cx: d.width / 2, cy: d.height / 2 };
    }
    if (alignTo === 'key' && keyItem) {
      const k = boxes.find((b) => b.key === keyItem);
      if (k) return { left: k.x, top: k.y, right: k.x + k.w, bottom: k.y + k.h, cx: k.x + k.w / 2, cy: k.y + k.h / 2 };
    }
    const bb = bboxOf(boxes);
    return { left: bb.left, top: bb.top, right: bb.right, bottom: bb.bottom, cx: bb.cx, cy: bb.cy };
  };

  const doAlign = useCallback((op: AlignOp) => {
    const ctx = alignBoxesCtx();
    if (!ctx) return;
    const keep = alignTo === 'key' && keyItem && ctx.boxes.some((b) => b.key === keyItem) ? keyItem : undefined;
    commit(alignBoxes(ctx.boxes, op, refFor(ctx.boxes), { keep }), ctx.winOf);
  }, [alignBoxesCtx, alignTo, keyItem, state.layout]);

  const doDistribute = useCallback((op: DistributeOp) => {
    const ctx = alignBoxesCtx();
    if (ctx) commit(distributeBoxes(ctx.boxes, op), ctx.winOf);
  }, [alignBoxesCtx]);

  const doSpacing = useCallback((op: SpacingOp, gap?: number) => {
    const ctx = alignBoxesCtx();
    if (ctx) commit(spaceBoxes(ctx.boxes, op, gap), ctx.winOf);
  }, [alignBoxesCtx]);

  const doMatch = useCallback((dim: MatchDim) => {
    const ctx = alignBoxesCtx();
    if (!ctx) return;
    const keep = alignTo === 'key' && keyItem && ctx.boxes.some((b) => b.key === keyItem) ? keyItem : undefined;
    const sizes: Size[] = matchSize(ctx.boxes, dim, keep);
    const windows: { id: string; patch: { width?: number; height?: number } }[] = [];
    const elements: { windowId: string; id: string; patch: { width?: number; height?: number } }[] = [];
    for (const s of sizes) {
      const win = ctx.winOf.get(s.key);
      if (!win) continue;
      const patch = { ...(s.w !== undefined ? { width: s.w } : {}), ...(s.h !== undefined ? { height: s.h } : {}) };
      if (s.key.startsWith('w:')) windows.push({ id: win.id, patch });
      else { const [, , elId] = s.key.split(':'); elements.push({ windowId: win.id, id: elId, patch }); }
    }
    if (windows.length || elements.length) dispatch({ type: 'update-items', windows, elements });
  }, [alignBoxesCtx, alignTo, keyItem]);

  // Group / ungroup the ELEMENTS in the current multi-selection (windows aren't grouped).
  const elementItems = useMemo(() => multi.filter((m): m is Extract<MultiItem, { kind: 'element' }> => m.kind === 'element'), [multi]);
  const groupedInSel = useMemo(() => elementItems.some((it) => {
    const w = state.layout.windows.find((x) => x.id === it.windowId);
    return !!w?.elements?.find((e) => e.id === it.elementId)?.groupId;
  }), [elementItems, state.layout]);
  const doGroup = useCallback(() => {
    if (elementItems.length < 2) return;
    const groupId = `g${Date.now().toString(36)}`;
    dispatch({ type: 'group-elements', items: elementItems.map((it) => ({ windowId: it.windowId, elementId: it.elementId })), groupId });
  }, [elementItems]);
  const doUngroup = useCallback(() => {
    if (!elementItems.length) return;
    dispatch({ type: 'ungroup-elements', items: elementItems.map((it) => ({ windowId: it.windowId, elementId: it.elementId })) });
  }, [elementItems]);

  // Copy/paste style (eyedropper): visual props only — never geometry, id, binding, or text.
  const STYLE_KEYS: (keyof LayoutElement)[] = ['fontSize', 'bold', 'italic', 'color', 'alignment', 'fontFamily', 'borderWidth', 'borderColor', 'cornerRadius', 'opacity', 'format', 'padding'];
  const copyStyle = useCallback(() => {
    if (selection?.kind !== 'element') return;
    const win = state.layout.windows.find((w) => w.id === selection.windowId);
    const el = win?.elements?.find((e) => e.id === selection.elementId);
    if (!el) return;
    const style: Partial<LayoutElement> = {};
    for (const k of STYLE_KEYS) if (el[k] !== undefined) (style as Record<string, unknown>)[k] = el[k];
    setStyleClip(style);
  }, [selection, state.layout]);
  const pasteStyle = useCallback(() => {
    if (!styleClip) return;
    // apply to the whole multi-selection's elements, else the single selected element
    const targets = elementItems.length ? elementItems : (selection?.kind === 'element' ? [{ windowId: selection.windowId, elementId: selection.elementId }] : []);
    if (!targets.length) return;
    if (targets.length === 1) {
      dispatch({ type: 'update-element', windowId: targets[0].windowId, elementId: targets[0].elementId, patch: styleClip });
    } else {
      dispatch({ type: 'update-items', elements: targets.map((t) => ({ windowId: t.windowId, id: t.elementId, patch: styleClip })) });
    }
  }, [styleClip, elementItems, selection]);

  actionsRef.current = { doGroup, doUngroup, copyStyle, pasteStyle };

  /** Given a binding path from the data tree, select the matching element/window and scroll to it. */
  const locateBinding = useCallback((bindingPath: string) => {
    // table column paths look like "items[].material" → match the table bound to "items"
    const arrMatch = bindingPath.match(/^(.+)\[\]\.(.+)$/);
    for (const w of state.layout.windows) {
      if (arrMatch && w.type === 'TABLE' && w.binding === arrMatch[1]) {
        setSelection({ kind: 'window', windowId: w.id });
        setTab('props');
        // jump to the page the window is on
        if (!w.repeatOnEveryPage && (w.page || 1) !== currentPage) setCurrentPage(w.page || 1);
        requestAnimationFrame(() => document.querySelector('.win.selected')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
        return;
      }
      if (w.type === 'TABLE' && w.binding === bindingPath) {
        setSelection({ kind: 'window', windowId: w.id });
        setTab('props');
        if (!w.repeatOnEveryPage && (w.page || 1) !== currentPage) setCurrentPage(w.page || 1);
        requestAnimationFrame(() => document.querySelector('.win.selected')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
        return;
      }
      for (const el of w.elements ?? []) {
        if (el.binding === bindingPath) {
          setSelection({ kind: 'element', windowId: w.id, elementId: el.id });
          setTab('props');
          if (!w.repeatOnEveryPage && (w.page || 1) !== currentPage) setCurrentPage(w.page || 1);
          requestAnimationFrame(() => document.querySelector('.el.selected')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
          return;
        }
      }
    }
    notify('info', `No element is bound to "${bindingPath}"`, 'This field exists in the data but isn’t placed on the form yet.');
  }, [state.layout, currentPage, notify]);



  const rememberColor = (c: string | null) => {
    if (!c) return;
    setRecentColors((r) => [c, ...r.filter((x) => x !== c)].slice(0, 8));
  };

  /** Paint-bucket: fill whatever was clicked with the active color. */
  const applyPaint = useCallback(
    (sel: Selection) => {
      const c = paint.color ?? undefined;
      if (!sel) return;
      if (sel.kind === 'window') {
        dispatch({ type: 'update-window', id: sel.windowId, patch: { background: c } });
      } else {
        const win = state.layout.windows.find((w) => w.id === sel.windowId);
        const el = win?.elements?.find((x) => x.id === sel.elementId);
        if (!el) return;
        if (el.type === 'RECTANGLE') {
          dispatch({ type: 'update-element', windowId: sel.windowId, elementId: sel.elementId, patch: { fill: c } });
        } else {
          dispatch({ type: 'update-element', windowId: sel.windowId, elementId: sel.elementId, patch: { color: c } });
        }
      }
      rememberColor(paint.color);
    },
    [paint.color, state.layout]
  );

  const paintPage = useCallback(() => {
    dispatch({ type: 'set-page', page: { ...state.layout.page, background: paint.color ?? undefined } });
    rememberColor(paint.color);
  }, [paint.color, state.layout.page]);

  const statusChip = useMemo(
    () => version && <span className={`chip ${version.status}`}>{version.status}</span>,
    [version]
  );

  if (!template) return <div className="loading">Loading template…</div>;

  return (
    <DndContext sensors={sensors} collisionDetection={collision} onDragMove={onDragMove} onDragEnd={onDragEnd}>
      <input
        ref={fileInput}
        type="file"
        accept="application/json"
        style={{ display: 'none' }}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          try {
            if (!version || readOnly) throw new Error('Open a DRAFT version before importing.');
            const l = JSON.parse(await f.text());
            // tolerate older/flat exported shapes
            if (!l.page && l.pageFormat) l.page = { format: l.pageFormat, orientation: l.orientation ?? 'portrait' };
            if (!l.page) l.page = emptyLayout().page;
            if (!Array.isArray(l.windows)) throw new Error('File is not a layout — no "windows" array.');
            dispatch({ type: 'load', layout: l, sampleData: state.sampleData });
            // persist immediately via the LOB-safe PATCH so it survives a refresh
            const ds = { ...datasets, [activeDataset]: state.sampleData };
            await api.saveVersion(version.ID, JSON.stringify(l, null, 2), state.sampleData, JSON.stringify(ds));
            setDatasets(ds);
            dispatch({ type: 'saved' });
            notify('success', 'Layout imported', `Draft v${version.version} updated and saved.`);
          } catch (err) {
            notify('error', 'Import failed', (err as Error).message);
          } finally {
            e.target.value = '';
          }
        }}
      />
      <div className="toolbar">
        <button onClick={onBack} title="Back to templates">←</button>
        <BrandLogo showName={false} />
        <span className="brand doc-title">{template.name}</span>
        <select
          className="version-select"
          value={versionId ?? ''}
          onChange={(e) => {
            const v = versions.find((x) => x.ID === e.target.value);
            if (v) switchVersion(v);
          }}
        >
          {versions.map((v) => (
            <option key={v.ID} value={v.ID}>
              v{v.version} · {v.status}
            </option>
          ))}
        </select>
        {statusChip}
        {state.dirty ? <span className="dirty-dot" title="Unsaved changes" /> : null}
        <span className="spacer" />
        <button className="icon-btn tb" onClick={() => dispatch({ type: 'undo' })} disabled={!state.past.length || readOnly} title="Undo (Ctrl+Z)"><IconUndo /></button>
        <button className="icon-btn tb" onClick={() => dispatch({ type: 'redo' })} disabled={!state.future.length || readOnly} title="Redo (Ctrl+Y)"><IconRedo /></button>
        <span className="vr" />
        <button
          className="primary"
          title="Validates the layout & bindings, then renders the PDF"
          disabled={busy !== null}
          onClick={async () => { await runChecks(); }}
        >
          ▶ Preview &amp; check
        </button>
        <span className="vr" />
        <button
          className={`with-icon${paint.on ? ' active-tool' : ''}`}
          title="Colors: pick a color, click to fill (Esc to exit)"
          disabled={readOnly}
          onClick={() => setPaint((p) => ({ ...p, on: !p.on }))}
        >
          <IconPaint /> Colors
        </button>
        <span className="theme-anchor">
          <button
            className={themeOpen ? 'active-tool' : ''}
            title="Template theme colors (tokens & presets)"
            onClick={() => setThemeOpen((v) => !v)}
          >
            🎨 Theme
          </button>
          {themeOpen && (
            <ThemePanel
              theme={state.layout.theme}
              fonts={state.layout.fonts}
              readOnly={readOnly}
              onChange={(t) => dispatch({ type: 'set-theme', theme: t })}
              onFontsChange={(f) => dispatch({ type: 'set-fonts', fonts: f })}
              metadata={state.layout.metadata}
              output={state.layout.output}
              onOutputChange={(metadata, output) => dispatch({ type: 'set-output', metadata, output })}
              onClose={() => setThemeOpen(false)}
            />
          )}
        </span>
        <span className="vr" />
        <span className="menu-anchor">
          <button className={menu === 'template' ? 'active-tool' : ''} onClick={() => setMenu(menu === 'template' ? null : 'template')}>Template ▾</button>
          {menu === 'template' && <span className="menu-pop" onClick={() => setMenu(null)}>
            <button title="Download the layout as JSON" onClick={() => {
              const blob = new Blob([JSON.stringify(state.layout, null, 2)], { type: 'application/json' });
              const a = document.createElement('a');
              a.href = URL.createObjectURL(blob);
              a.download = `${template.name}-layout.json`;
              a.click();
              URL.revokeObjectURL(a.href);
            }}>⭳ Export layout</button>
            <button title="Import a layout JSON file" disabled={readOnly} onClick={() => fileInput.current?.click()}>⭱ Import layout</button>
            <button title="Manage uploaded images & fonts" onClick={() => { setAssetTarget(null); setDialog('assets'); }}>🖼 Assets</button>
          </span>}
        </span>
        <span className="menu-anchor">
          <button className={menu === 'more' ? 'active-tool' : ''} onClick={() => setMenu(menu === 'more' ? null : 'more')}>More ▾</button>
          {menu === 'more' && <span className="menu-pop" onClick={() => setMenu(null)}>
            <button title="Lifecycle history of this version" onClick={() => setDialog('history')}>🕘 Version history</button>
            <button title="Compare two versions side by side" onClick={() => setDialog('diff')} disabled={(versions.length || 0) < 2}>⇄ Compare versions</button>
            <button title="Business rules for this template" onClick={() => setModal('rules')}>⚖ Rules</button>
            <button title="How to call this template via the API" onClick={() => setModal('api')}>⌘ API usage</button>
            <button title="Keyboard shortcuts" onClick={() => setModal('shortcuts')}>⌨ Shortcuts</button>
          </span>}
        </span>
        <span className="vr" />
        {locked ? (
          <span className="pf-lock-chip" title='An API key is required. Click "Request Demo" in the toolbar to get a free one.'>
            &#128274; Read-only &middot; API key needed to edit
          </span>
        ) : readOnly ? (
          <button className="primary" onClick={newDraft} disabled={busy !== null}>New draft version</button>
        ) : (
          <>
            <button
              className="ghost"
              onClick={cancelDraft}
              disabled={busy !== null}
              title={state.dirty ? 'Discard unsaved changes and go back' : 'Go back to the template list'}
            >
              Discard draft
            </button>
            <button onClick={() => void save()} disabled={busy !== null || !state.dirty}>
              Save draft
            </button>
            <button className="primary publish" onClick={publish} disabled={busy !== null} title="Publish this version">Publish</button>
          </>
        )}
      </div>

      {readOnly && version && (
        <div className="banner">
          {`Version ${version.version} is ${version.status.toLowerCase()} and locked. Create a new draft version to make changes.`}
        </div>
      )}

      {paint.on && !readOnly && (
        <PaintBar
          color={paint.color}
          recents={recentColors}
          onColor={(c) => setPaint({ on: true, color: c })}
          onClose={() => setPaint((p) => ({ ...p, on: false }))}
        />
      )}
      <div className="designer">
        {leftOpen ? (
          <div className="leftcol">
            <button className="col-collapse left" title="Hide panels" onClick={() => setLeftOpen(false)}>‹</button>
            <Palette readOnly={readOnly} blocks={blocks} onDeleteBlock={async (id) => { await api.deleteBlock(id).catch(() => undefined); refreshBlocks(); }} />
            <LayersPanel
              layout={state.layout}
              currentPage={currentPage}
              selection={selection}
              readOnly={readOnly}
              dispatch={dispatch}
              onSelect={inspect}
            />
          </div>
        ) : (
          <button className="col-rail left" title="Show windows &amp; layers" onClick={() => setLeftOpen(true)}>
            <span className="rail-chevron">›</span>
            <span className="rail-label">Windows</span>
          </button>
        )}
        <Canvas
          layout={state.layout}
          zoom={zoom}
          grid={grid}
          guides={guides}
          currentPage={currentPage}
          paintMode={paint.on && !readOnly}
          repositionMode={repositionMode}
          multiKeys={multiKeys}
          onToggleMulti={toggleMulti}
          onMarquee={onMarquee}
          onGuidesChange={(g) => dispatch({ type: 'set-guides', guides: g })}
          onSheetClick={paint.on && !readOnly ? paintPage : undefined}
          selection={selection}
          readOnly={readOnly}
          onSelect={paint.on && !readOnly ? applyPaint : (sel) => { selectRespectingGroup(sel); }}
          onInspect={paint.on && !readOnly ? applyPaint : (sel) => { selectRespectingGroup(sel); setTab('props'); }}
          onResize={onResize}
          onResizeElement={(windowId, elementId, width, height) =>
            dispatch({ type: 'update-element', windowId, elementId, patch: { width, height } })
          }
          colTarget={colTarget}
          onSelectColumn={(windowId, col) => {
            if (!selection || selection.windowId !== windowId) setSelection({ kind: 'window', windowId });
            setColTarget({ windowId, col });
          }}
          onZoomDelta={(d) => zoomTo(zoom * (d > 0 ? 0.92 : 1.08))}
          onMoveSheet={(x, y) => dispatch({ type: 'set-page', page: { ...state.layout.page, sheetX: x || undefined, sheetY: y || undefined } })}
          registerSheet={(el) => (sheetEl.current = el)}
        />
        {rightOpen ? (
          <>
            <div
              className="side-resizer"
              title="Drag to resize the panel — widen it to inspect the rendered PDF"
              onPointerDown={(e) => { sideDrag.current = { x: e.clientX, w: sideW }; document.body.style.cursor = 'col-resize'; e.preventDefault(); }}
            />
            <aside className="side" style={{ width: sideW }}>
              <div className="tabs">
                <button className={tab === 'props' ? 'active' : ''} onClick={() => setTab('props')}>Properties</button>
                <button className={tab === 'data' ? 'active' : ''} onClick={() => setTab('data')}>
                  Data{issues?.length ? ` (${issues.length})` : ''}
                </button>
                <button className={tab === 'preview' ? 'active' : ''} onClick={() => setTab('preview')}>Preview</button>
                {showEInvoice && (
                  <button className={`tab-einvoice${tab === 'einvoice' ? ' active' : ''}`} onClick={() => setTab('einvoice')}>E-Invoice</button>
                )}
                {hasDemoKey && (
                  <button className={`tab-postman${tab === 'postman' ? ' active' : ''}`} onClick={() => setTab('postman')}>Try in Postman</button>
                )}
                <button className="tab-collapse" title="Hide panel" onClick={() => setRightOpen(false)}>›</button>
              </div>
              {tab === 'preview' ? (
                <PreviewPane layout={state.layout} sampleData={state.sampleData} locale={locale} />
              ) : tab === 'postman' ? (
                <PostmanPane
                  templateName={template.name}
                  sampleData={state.sampleData}
                  hasPublished={versions.some((v) => v.status === 'PUBLISHED')}
                  einvoiceEnabled={!!state.layout.einvoice?.enabled}
                />
              ) : tab === 'einvoice' ? (
                <EInvoicePane
                  cfg={state.layout.einvoice}
                  sampleData={state.sampleData}
                  readOnly={readOnly}
                  dispatch={dispatch}
                />
              ) : tab === 'props' ? (
                multi.length >= 2 ? (
                  <AlignPanel
                    count={multi.length}
                    elementCount={elementItems.length}
                    canDistribute={multi.length >= 3}
                    hasKey={!!keyItem && multiKeys.has(keyItem)}
                    grouped={groupedInSel}
                    alignTo={alignTo}
                    onAlignTo={setAlignTo}
                    onAlign={doAlign}
                    onDistribute={doDistribute}
                    onSpacing={doSpacing}
                    onMatch={doMatch}
                    onGroup={doGroup}
                    onUngroup={doUngroup}
                    readOnly={readOnly}
                  />
                ) : (
                  <PropertiesPanel
                    layout={state.layout}
                    selection={selection}
                    readOnly={readOnly}
                    dispatch={dispatch}
                    onSelect={setSelection}
                    moveSheet={repositionMode}
                    onMoveSheet={setRepositionMode}
                    onSaveBlock={async (name, windowJson) => {
                      try {
                        await api.saveBlock(name, windowJson);
                        refreshBlocks();
                        notify('success', `Block "${name}" saved`, 'Find it at the bottom of the palette.');
                      } catch (e) {
                        notify('error', 'Could not save block', (e as Error).message);
                      }
                    }}
                    onPickAsset={() => {
                      if (selection?.kind === 'element') setAssetTarget({ windowId: selection.windowId, elementId: selection.elementId });
                      setDialog('assets');
                    }}
                  />
                )
              ) : (
                <DataPanel
                  boundArray={
                    selection?.kind === 'window'
                      ? (state.layout.windows.find((w) => w.id === selection.windowId)?.type === 'TABLE'
                        ? state.layout.windows.find((w) => w.id === selection.windowId)?.binding ?? null
                        : null)
                      : null
                  }
                  bindTarget={
                    selection?.kind === 'element'
                      ? `element ${selection.elementId}`
                      : selection?.kind === 'window' && state.layout.windows.find((w) => w.id === selection.windowId)?.type === 'TABLE'
                        ? `table ${selection.windowId}`
                        : null
                  }
                  onBind={(path, isArray) => {
                    if (readOnly) return;
                    if (bindingsLocked) {
                      notify('info', 'Data bindings are locked', 'Unlock the 🔒 in the Data panel to change how fields map to the form.');
                      return;
                    }
                    const selWin = selection ? state.layout.windows.find((x) => x.id === selection.windowId) : undefined;
                    if (selection?.kind === 'element' && !isArray) {
                      dispatch({ type: 'update-element', windowId: selection.windowId, elementId: selection.elementId, patch: { binding: path } });
                      notify('success', `Bound to "${path}"`);
                    } else if (selection?.kind === 'window' && isArray) {
                      if (selWin?.type === 'TABLE') {
                        dispatch({ type: 'update-window', id: selWin.id, patch: { binding: path } });
                        notify('success', `Table rows bound to "${path}"`, 'Now click the fields inside it to map each column.');
                      } else notify('info', 'Select a TABLE window to bind an array');
                    } else if (
                      // column mapping: TABLE selected + clicked a field INSIDE its bound array
                      selection?.kind === 'window' && selWin?.type === 'TABLE' && !isArray &&
                      selWin.binding && path.startsWith(`${selWin.binding}.`)
                    ) {
                      const relPath = path.slice(selWin.binding.length + 1);
                      const cols = selWin.columns ?? [];
                      if (colTarget && colTarget.windowId === selWin.id && cols[colTarget.col]) {
                        // a column is selected on the canvas → map it directly, then advance
                        dispatch({
                          type: 'update-window', id: selWin.id,
                          patch: { columns: cols.map((x, j) => (j === colTarget.col ? { ...x, binding: relPath } : x)) }
                        });
                        notify('success', `Column "${cols[colTarget.col].label || colTarget.col + 1}" → ${relPath}`);
                        const next = cols.findIndex((x, j) => j > colTarget.col && !x.binding);
                        setColTarget(next >= 0 ? { windowId: selWin.id, col: next } : null);
                      } else {
                        setColPick({ windowId: selWin.id, relPath });
                      }
                    } else if (selection?.kind === 'window' && selWin?.type === 'TABLE' && !isArray) {
                      notify('info', selWin.binding
                        ? `This table reads rows from "${selWin.binding}" — click a field inside it to map a column.`
                        : 'First click the array (table badge) to bind the table rows, then map its fields to columns.');
                    } else if (isArray) notify('info', 'Arrays bind to TABLE windows — select one first');
                    else notify('info', 'Select an element on the sheet first');
                  }}
                  sampleData={state.sampleData}
                  readOnly={readOnly}
                  issues={issues}
                  dispatch={dispatch}
                  datasets={datasets}
                  activeDataset={activeDataset}
                  locale={locale}
                  onLocale={setLocale}
                  onDataset={(name) => {
                    setDatasets((d) => ({ ...d, [activeDataset]: state.sampleData }));
                    setActiveDataset(name);
                    dispatch({ type: 'set-sample', sampleData: datasets[name] ?? state.sampleData });
                  }}
                  onSaveDataset={(name) => {
                    setDatasets((d) => ({ ...d, [name]: state.sampleData }));
                    setActiveDataset(name);
                  }}
                  onDeleteDataset={(name) => {
                    setDatasets((d) => {
                      const n = { ...d };
                      delete n[name];
                      return n;
                    });
                    if (activeDataset === name) setActiveDataset('default');
                  }}
                  onSelectWindow={(id) => inspect({ kind: 'window', windowId: id })}
                  onLocate={locateBinding}
                  bindingsLocked={bindingsLocked}
                  onToggleBindingsLock={() => setBindingsLocked((v) => !v)}
                  onClearIssues={() => setIssues(null)}
                />
              )}
            </aside>
          </>
        ) : (
          <button className="col-rail right" title="Show properties" onClick={() => setRightOpen(true)}>
            <span className="rail-chevron">‹</span>
            <span className="rail-label">Properties</span>
          </button>
        )}
      </div>

      <div className="statusbar">
        <span>{dims.width}×{dims.height}pt · {state.layout.page.format}</span>
        <span className="pagenav">
          <button onClick={() => setCurrentPage(Math.max(1, currentPage - 1))} disabled={currentPage <= 1}>‹</button>
          Page {currentPage}/{pages}
          <button onClick={() => setCurrentPage(Math.min(pages, currentPage + 1))} disabled={currentPage >= pages}>›</button>
          {!readOnly && (
            <>
              <button title="Add a page" onClick={() => { dispatch({ type: 'set-page-count', count: pages + 1 }); setCurrentPage(pages + 1); }}>+</button>
              <button title="Remove the last page" disabled={pages <= 1} onClick={() => dispatch({ type: 'set-page-count', count: pages - 1 })}>−</button>
            </>
          )}
        </span>
        <span>{selection ? (selection.kind === 'window'
          ? (() => { const w = state.layout.windows.find((x) => x.id === selection.windowId); return w ? `${w.id}: ${w.x},${w.y} ${w.width}×${w.height}pt` : ''; })()
          : `${selection.windowId}/${selection.elementId}`) : `${state.layout.windows.length} windows`}</span>
        <span className="spacer" />
        <label>
          <input type="checkbox" checked={grid} onChange={(e) => setGrid(e.target.checked)} />
          Grid & snap 5pt
        </label>
        <span className="zoomctl">
          <button onClick={() => zoomTo(zoom * 0.87)} title="Zoom out (Ctrl+scroll)">−</button>
          {zoomEdit !== null ? (
            <input
              className="zoomval-input"
              autoFocus
              value={zoomEdit}
              onChange={(e) => setZoomEdit(e.target.value.replace(/[^0-9]/g, ''))}
              onBlur={() => { const n = parseInt(zoomEdit, 10); if (n) setZoomPct(n); setZoomEdit(null); }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { const n = parseInt(zoomEdit, 10); if (n) setZoomPct(n); setZoomEdit(null); }
                if (e.key === 'Escape') setZoomEdit(null);
              }}
            />
          ) : (
            <button className="zoomval" onDoubleClick={fitWidth} onClick={() => setZoomEdit(String(Math.round(zoom * 100)))} title="Click to type an exact %, double-click to fit width">{Math.round(zoom * 100)}%</button>
          )}
          <button onClick={() => zoomTo(zoom * 1.15)} title="Zoom in (Ctrl+scroll)">+</button>
        </span>
        <span className="status-brand">{PRODUCT_NAME} · a product of Invasoft</span>
      </div>
      <Modals modal={modal === 'rules' ? null : modal} onClose={() => setModal(null)} templateName={template.name} sampleData={state.sampleData} />
      {modal === 'rules' && (
        <RulesModal templateId={templateId} templateName={template.name} onClose={() => setModal(null)} notify={notify} />
      )}
      {colPick && (() => {
        const w = state.layout.windows.find((x) => x.id === colPick.windowId);
        const cols = w?.columns ?? [];
        return (
          <div className="modal-backdrop" onClick={() => setColPick(null)}>
            <div className="modal colmap" onClick={(e) => e.stopPropagation()}>
              <div className="tp-head">
                <strong>Map <span className="mono">{colPick.relPath}</span> to a column</strong>
                <span className="spacer" />
                <button onClick={() => setColPick(null)}>×</button>
              </div>
              <p className="palette-hint">Table <b>{w?.name ?? colPick.windowId}</b> · rows from <span className="mono">{w?.binding}</span></p>
              <div className="colmap-list">
                {cols.map((c, i) => (
                  <button
                    key={i}
                    onClick={() => {
                      dispatch({
                        type: 'update-window', id: colPick.windowId,
                        patch: { columns: cols.map((x, j) => (j === i ? { ...x, binding: colPick.relPath } : x)) }
                      });
                      notify('success', `Column "${c.label || i + 1}" → ${colPick.relPath}`);
                      setColPick(null);
                    }}
                  >
                    <b>{c.label || `Column ${i + 1}`}</b>
                    <span className="mono">{c.binding ? `currently: {${c.binding}}` : 'not mapped yet'}</span>
                  </button>
                ))}
                <button
                  className="colmap-new"
                  onClick={() => {
                    const label = colPick.relPath.split('.').pop() ?? colPick.relPath;
                    dispatch({
                      type: 'update-window', id: colPick.windowId,
                      patch: { columns: [...cols, { label, binding: colPick.relPath, width: 80 }] }
                    });
                    notify('success', `New column "${label}" → ${colPick.relPath}`);
                    setColPick(null);
                  }}
                >
                  ＋ Add as a new column
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      {dialog === 'assets' && (
        <AssetsModal
          onClose={() => { setDialog(null); setAssetTarget(null); }}
          onPick={assetTarget ? (a) => {
            const { windowId, elementId } = assetTarget;
            dispatch({ type: 'update-element', windowId, elementId, patch: { assetId: a.ID } });
            setDialog(null);
            setAssetTarget(null);
            notify('success', `Image "${a.fileName}" assigned`);
            // size the element to the image's ORIGINAL dimensions, scaled down to fit its window
            const img = new Image();
            img.onload = () => {
              const PT = 72 / 96; // css px → pt
              let w = img.naturalWidth * PT;
              let h = img.naturalHeight * PT;
              if (!w || !h) return;
              const win = stateRef.current.layout.windows.find((x) => x.id === windowId);
              const el = win?.elements?.find((x) => x.id === elementId);
              if (win) {
                const maxW = win.width - (el?.x ?? 0);
                const maxH = win.height - (el?.y ?? 0);
                const k = Math.min(1, maxW / w, maxH / h);
                w *= k; h *= k;
              }
              dispatch({ type: 'update-element', windowId, elementId, patch: { width: Math.max(6, Math.round(w)), height: Math.max(6, Math.round(h)) } });
            };
            img.src = `/api/v1/assets/${a.ID}`;
          } : undefined}
        />
      )}
      {dialog === 'history' && version && <HistoryModal versionId={version.ID} onClose={() => setDialog(null)} />}
      {dialog === 'diff' && <DiffModal template={template} onClose={() => setDialog(null)} />}
    </DndContext>
  );
}