import { DndContext, DragOverlay } from '@dnd-kit/core';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { Notify } from '../App';
import type { Block } from '../core/types';
import * as api from '../core/api';
import { clientChecks, editorReducer, type ClientIssue, type EditorAction, type ItemRef, type ZMove } from '../core/state';
import type {
  Layout,
  LayoutElement,
  LayoutWindow,
  Selection,
  Template,
  TemplateVersion
} from '../core/types';
import { childrenOf, contentHeight, elementSize, emptyLayout, isTextual, layoutPages, nextElementId, nextWindowId, pageDims } from '../core/types';
import { AssetsModal } from './AssetsModal';
import { Canvas } from './Canvas';
import { ContextMenu, type MenuItem } from './ContextMenu';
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
import { importLayout, parseLayout } from '../utils/designer-utils';
import { onPage } from '../utils/geometry';
import { alignBoxes, bboxOf, distributeBoxes, intersects, matchSize, spaceBoxes, type AlignOp, type AlignTo, type DistributeOp, type IBox, type MatchDim, type Pos, type Ref, type Size, type SpacingOp } from '../utils/align';

import { keyOfItem, useDesignerDnd } from '../hooks/useDesignerDnd';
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
  const [state, rawDispatch] = useReducer(editorReducer, {
    layout: emptyLayout(),
    sampleData: '{}',
    past: [],
    future: [],
    dirty: false,
    activeSource: 'default'
  });
  // Everything typed into one field is one undo step, not one per key.
  const fieldNo = useRef(0);
  useEffect(() => {
    const next = () => { fieldNo.current += 1; };
    window.addEventListener('focusin', next);
    window.addEventListener('focusout', next);
    return () => { window.removeEventListener('focusin', next); window.removeEventListener('focusout', next); };
  }, []);
  const dispatch = useCallback((a: EditorAction) => {
    const f = document.activeElement;
    const typing = f instanceof HTMLTextAreaElement || (f instanceof HTMLInputElement && !/^(checkbox|radio|button|file)$/.test(f.type));
    rawDispatch(a.gesture === undefined && typing ? { ...a, gesture: `field:${fieldNo.current}` } : a);
  }, []);
  /** Everything that is selected. The last item is the one the panels describe. */
  const [selected, setSelected] = useState<ItemRef[]>([]);
  const selection = useMemo<Selection>(() => {
    const last = selected[selected.length - 1];
    if (!last) return null;
    return last.elementId ? { kind: 'element', windowId: last.windowId, elementId: last.elementId } : { kind: 'window', windowId: last.windowId };
  }, [selected]);
  const setSelection = useCallback((sel: Selection) => {
    setSelected(sel ? [sel.kind === 'element' ? { windowId: sel.windowId, elementId: sel.elementId } : { windowId: sel.windowId }] : []);
  }, []);
  const multi = selected.length >= 2;
  const [editKey, setEditKey] = useState<string | null>(null); // element whose text is being typed on the sheet
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; col?: number } | null>(null);
  const [styleClip, setStyleClip] = useState<Partial<LayoutElement> | null>(null); // copy/paste style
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
  const [busy, setBusy] = useState<string | null>(null);
  const sheetEl = useRef<HTMLDivElement | null>(null);

  const versions = template?.versions ?? [];
  const version = versions.find((v) => v.ID === versionId) ?? null;
  const locked = api.isReadOnly(); // no API key: read-only showcase
  const readOnly = locked || !version || version.status !== 'DRAFT';

  /* E-invoicing only applies to invoices. The tab stays available for a template
     that already has a config, so it can still be inspected or turned off after
     someone changed the document type. */
  const showEInvoice =
    (template?.documentType || '').toUpperCase() === 'INVOICE' || !!state.layout.einvoice?.enabled;

  /* don't strand the user on a tab that just disappeared */
  useEffect(() => {
    if (!showEInvoice && tab === 'einvoice') setTab('props');
  }, [showEInvoice, tab]);

  const pages = layoutPages(state.layout);
  useEffect(() => { if (currentPage > pages) setCurrentPage(pages); }, [pages, currentPage]);
  const zoomTo = useCallback((z: number) => setZoom(Math.min(4, Math.max(0.25, Math.round(z * 100) / 100))), []);
  /** Shows the whole page (or its full width). */
  const fitPage = useCallback((widthOnly: boolean) => {
    const desk = document.querySelector('.desk');
    if (!desk) return;
    const d = pageDims(state.layout);
    const x = state.layout.page.sheetX ?? 250;
    zoomTo(Math.min((desk.clientWidth - 70) / d.width, widthOnly ? 99 : (desk.clientHeight - 60) / d.height));
    // after the new size is on the screen
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const r = desk.querySelector('.sheet')?.getBoundingClientRect(), b = desk.getBoundingClientRect();
      if (r) desk.scrollTo({ left: desk.scrollLeft + r.left - b.left - (x ? 40 : 0), top: 0 });
    }));
  }, [state.layout, zoomTo]);

  /* ── Loading ── */
  const load = useCallback(
    async (preferVersion?: string) => {
      const t = await api.getTemplate(templateId);
      setTemplate(t);
      if (t.defaultLocale) setLocale(t.defaultLocale);
      const vs = t.versions ?? [];
      const pick =
        vs.find((v) => v.ID === preferVersion) ??
        vs.find((v) => v.status === 'DRAFT') ??
        vs.find((v) => v.ID === t.activeVersion_ID) ??
        vs[0] ??
        null;
      // If the content cannot be loaded this throws and nothing is editable. Opening an
      // empty sheet instead would let the next save overwrite the real layout.
      const content = pick?.ID ? await api.getVersionContent(pick.ID) : null;
      setVersionId(pick?.ID ?? null);
      dispatch({ type: 'load', layout: parseLayout(content?.layoutJson ?? null), sampleData: content?.sampleDataJson || '{}' });
      try {
        const ds = content?.sampleDatasets;
        setDatasets(ds ? JSON.parse(ds) : {});
      } catch {
        setDatasets({});
      }
      setActiveDataset('default');
      setSelection(null);
      setIssues(null);
    },
    [templateId, setSelection]
  );

  // Runs once per template. It must not depend on anything that changes while editing:
  // loading again replaces the unsaved work with the saved version.
  const onLoadError = useRef<(e: Error & { code?: string }) => void>(() => { });
  onLoadError.current = (e) => {
    // Template was deleted or its ID is stale (e.g. after a redeploy that reset the DB).
    // Don't strand the user on a dead template: send them back to the list.
    if (e?.code === '404' || /\b404\b|not found/i.test(String(e?.message ?? e))) {
      notify('error', 'Template not found', 'It may have been deleted. Returning to your templates.');
      onBack();
    } else notify('error', 'Could not load template', String(e?.message ?? e));
  };
  useEffect(() => {
    load().catch((e) => onLoadError.current(e));
  }, [load]);

  /* Leave the editor without saving. Only asks when there is something to lose:
     a confirm on an unchanged draft is pure friction. The draft row itself is
     untouched, so the last saved state stays on the server. */
  const cancelDraft = () => {
    if (state.dirty && !window.confirm('Discard your unsaved changes and return to the template list?')) return;
    onBack();
  };

  const switchVersion = async (v: TemplateVersion) => {
    if (state.dirty && !window.confirm('Discard unsaved changes?')) return;
    let content;
    try {
      content = await api.getVersionContent(v.ID);
    } catch (e) {
      notify('error', `Could not open version ${v.version}`, (e as Error).message);
      return; // stay on the version that is open
    }
    setVersionId(v.ID);
    dispatch({ type: 'load', layout: parseLayout(content.layoutJson ?? null), sampleData: content.sampleDataJson || '{}' });
    try { setDatasets(content.sampleDatasets ? JSON.parse(content.sampleDatasets) : {}); } catch { setDatasets({}); }
    setActiveDataset('default');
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
      rawDispatch({ type: 'saved', layout: state.layout, sampleData: state.sampleData });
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
      const left = await api.previewPdf(version.ID, parseSample(), locale);
      setIssues(left.map((text) => ({ level: 'warning' as const, text })));
      if (left.length) notify('info', 'The PDF is incomplete', left[0]);
      else notify('success', 'Layout and data check out', 'The preview is open in a new tab.');
    } catch (e) {
      const err = e as Error & { code?: string; details?: { binding?: string; windowId?: string; message?: string }[] };
      if (err.code === 'PDF_RENDERING_FAILED') {
        setIssues([]);
        setTab('preview');
        notify('error', 'Layout and data are valid, but the PDF failed', err.message);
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
      const left = await api.previewPdf(version.ID, parseSample(), locale);
      if (left.length) notify('info', 'The PDF is incomplete', left.join(' '));
    } catch (e) {
      notify('error', 'Preview failed', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  /* ── Ask before the tab closes with unsaved changes ── */
  useEffect(() => {
    if (readOnly || !state.dirty) return;
    const ask = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [readOnly, state.dirty]);

  /* ── Selection ── */
  const layoutRef = useRef(state.layout);
  layoutRef.current = state.layout;
  const windowOf = useCallback((i: ItemRef) => layoutRef.current.windows.find((w) => w.id === i.windowId), []);
  const elementOf = useCallback((i: ItemRef) => childrenOf(windowOf(i) ?? ({} as LayoutWindow)).find((e) => e.id === i.elementId), [windowOf]);
  // undo, a deleted window or another page can remove what is selected
  useEffect(() => {
    setSelected((old) => {
      const still = old.filter((i) => {
        const w = state.layout.windows.find((x) => x.id === i.windowId);
        return !!w && onPage(w, currentPage) && (!i.elementId || childrenOf(w).some((e) => e.id === i.elementId));
      });
      return still.length === old.length ? old : still;
    });
  }, [state.layout, currentPage]);

  /** An element stands for its whole group. */
  const withGroup = useCallback((i: ItemRef): ItemRef[] => {
    const groupId = i.elementId && elementOf(i)?.groupId;
    if (!groupId) return [i];
    const mates = layoutRef.current.windows.flatMap((w) => childrenOf(w).filter((e) => e.groupId === groupId).map((e) => ({ windowId: w.id, elementId: e.id })));
    return [...mates.filter((m) => m.elementId !== i.elementId || m.windowId !== i.windowId), i];
  }, [elementOf]);
  const selectedKeys = useMemo(() => new Set(selected.map(keyOfItem)), [selected]);

  /** The next element below the mouse, for things that lie under each other (Alt+click). */
  const below = (e: { clientX: number; clientY: number }, windowId: string): ItemRef | null => {
    const stack = document.elementsFromPoint(e.clientX, e.clientY)
      .map((n) => n.closest<HTMLElement>('[data-el]')?.dataset.el).filter((k, i, all): k is string => !!k && all.indexOf(k) === i && k.startsWith(`${windowId}:`));
    if (!stack.length) return null;
    const now = stack.findIndex((k) => selectedKeys.has(`e:${k}`));
    return { windowId, elementId: stack[(now + 1) % stack.length].slice(windowId.length + 1) };
  };

  /** Mouse button down on an item. Returns whether it may be dragged. */
  const press = (e: React.PointerEvent, windowId: string, elementId?: string): boolean => {
    let item: ItemRef = { windowId, elementId };
    if (paint.on && !readOnly) { applyPaint(elementId ? { kind: 'element', windowId, elementId } : { kind: 'window', windowId }); return false; }
    if (e.altKey && elementId) item = below(e, windowId) ?? item;
    const group = withGroup(item);
    const keys = new Set(group.map(keyOfItem));
    if (e.ctrlKey || e.metaKey) {
      setSelected((old) => (old.some((i) => keyOfItem(i) === keyOfItem(item)) ? old.filter((i) => !keys.has(keyOfItem(i))) : [...old.filter((i) => !keys.has(keyOfItem(i))), ...group]));
      return false;
    }
    if (selectedKeys.has(keyOfItem(item)) && multi) {
      // Part of the selection: drag all of it. A click without dragging selects just this one.
      const x = e.clientX, y = e.clientY;
      window.addEventListener('pointerup', (up) => { if (Math.abs(up.clientX - x) + Math.abs(up.clientY - y) < 4) setSelected(group); }, { once: true });
      return !readOnly;
    }
    setSelected(group);
    return !readOnly;
  };

  const double = (windowId: string, elementId?: string) => {
    if (paint.on) return;
    const el = elementId && elementOf({ windowId, elementId });
    setTab('props');
    setRightOpen(true);
    if (!el) return;
    setSelected([{ windowId, elementId }]); // inside a group, too
    if (!readOnly && !el.binding && (el.type === 'TEXT' || el.type === 'CALLOUT')) setEditKey(`e:${windowId}:${elementId}`);
  };

  /** Rubber band: elements if it stays inside one section, otherwise whole sections. */
  const onMarquee = useCallback((r: { x: number; y: number; w: number; h: number }, additive: boolean, inside?: string) => {
    const windows = layoutRef.current.windows.filter((w) => onPage(w, currentPage));
    const elementsIn = (w: LayoutWindow): ItemRef[] => childrenOf(w)
      .filter((el) => typeof el.x === 'number' && typeof el.y === 'number')
      .filter((el) => { const s = elementSize(el); return intersects(r, { x: w.x + el.x!, y: w.y + el.y!, w: s.w, h: s.h }); })
      .map((el) => ({ windowId: w.id, elementId: el.id }));
    const around = [...windows].reverse().filter((w) => r.x >= w.x && r.y >= w.y && r.x + r.w <= w.x + w.width && r.y + r.h <= w.y + w.height);
    const home = inside ? windows.find((w) => w.id === inside) : undefined;
    let hits = home ? elementsIn(home) : around.map(elementsIn).find((x) => x.length) ?? [];
    if (!hits.length && !around.length) hits = windows.filter((w) => !w.locked && intersects(r, { x: w.x, y: w.y, w: w.width, h: w.height })).map((w) => ({ windowId: w.id }));
    const keys = new Set(hits.map(keyOfItem));
    setSelected((old) => (additive ? [...old.filter((i) => !keys.has(keyOfItem(i))), ...hits] : hits));
    if (hits.length) setTab('props');
  }, [currentPage]);

  /* ── Editing what is selected ── */
  const removeSelected = useCallback(() => {
    if (!selected.length) return;
    dispatch({ type: 'remove-items', items: selected });
    setSelected([]);
  }, [selected, dispatch]);

  const arrangeSelected = useCallback((to: ZMove) => {
    if (selected.length) dispatch({ type: 'arrange', items: selected, to, page: currentPage });
  }, [selected, currentPage, dispatch]);

  /** Puts copies of elements and windows on the sheet and selects them. */
  const insert = useCallback((windows: LayoutWindow[], elements: { windowId: string; el: LayoutElement }[], shift: number) => {
    const chosen: ItemRef[] = [];
    let layout = layoutRef.current;
    const dims = pageDims(layout);
    for (const src of windows) {
      const w: LayoutWindow = JSON.parse(JSON.stringify(src));
      w.id = nextWindowId(layout);
      w.name = `${src.name || src.id} copy`;
      w.x = Math.max(0, Math.min(src.x + shift, dims.width - w.width));
      w.y = Math.max(0, Math.min(src.y + shift, dims.height - w.height));
      if (!w.repeatOnEveryPage) w.page = currentPage > 1 ? currentPage : undefined;
      for (const e of childrenOf(w)) if (e.groupId) e.groupId = `${e.groupId}-${w.id}`; // a group of its own
      layout = { ...layout, windows: [...layout.windows, w] };
      dispatch({ type: 'add-window', window: w });
      chosen.push({ windowId: w.id });
    }
    const taken = new Map<string, string[]>();
    const stamp = Date.now().toString(36);
    const items = elements.flatMap(({ windowId, el }) => {
      const w = layout.windows.find((x) => x.id === windowId);
      if (!w || w.type === 'TABLE') return [];
      const used = taken.get(windowId) ?? [];
      const id = nextElementId(w, el.type, used);
      taken.set(windowId, [...used, id]);
      const s = elementSize(el);
      const element: LayoutElement = {
        ...JSON.parse(JSON.stringify(el)), id,
        ...(typeof el.x === 'number' && typeof el.y === 'number'
          ? { x: Math.max(0, Math.min(el.x + shift, w.width - s.w)), y: Math.max(0, Math.min(el.y + shift, contentHeight(w) - s.h)) } : {}),
        ...(el.groupId ? { groupId: `${el.groupId}-${stamp}` } : {})
      };
      chosen.push({ windowId, elementId: id });
      return [{ windowId, element }];
    });
    if (items.length) dispatch({ type: 'add-elements', items });
    if (chosen.length) setSelected(chosen);
  }, [currentPage, dispatch]);

  const pickSelected = useCallback(() => ({
    windows: selected.filter((i) => !i.elementId).flatMap((i) => windowOf(i) ?? []),
    elements: selected.filter((i) => i.elementId).flatMap((i) => { const el = elementOf(i); return el ? [{ windowId: i.windowId, el }] : []; })
  }), [selected, windowOf, elementOf]);

  const clipboard = useRef<ReturnType<typeof pickSelected> | null>(null);
  const copySelected = useCallback(() => { if (selected.length) clipboard.current = JSON.parse(JSON.stringify(pickSelected())); }, [selected, pickSelected]);
  const duplicateSelected = useCallback(() => { const p = pickSelected(); insert(p.windows, p.elements, 10); }, [pickSelected, insert]);
  const paste = useCallback(() => {
    const clip = clipboard.current;
    if (!clip) return;
    // elements go into the selected section, otherwise back to where they came from
    const into = selected.length ? selected[selected.length - 1].windowId : undefined;
    const target = (from: string) => into ?? (layoutRef.current.windows.some((w) => w.id === from) ? from : layoutRef.current.windows.find((w) => w.type !== 'TABLE')?.id ?? '');
    if (clip.elements.length && layoutRef.current.windows.find((w) => w.id === target(clip.elements[0].windowId))?.type === 'TABLE') {
      notify('info', 'Tables take columns, not elements', 'Select the section the copy should go into, then paste.');
      return;
    }
    insert(clip.windows, clip.elements.map(({ windowId, el }) => ({ windowId: target(windowId), el })), 10);
  }, [selected, insert, notify]);

  /** Moves (or with `resize` sizes) everything selected by a few points. */
  const nudge = useCallback((dx: number, dy: number, resize: boolean, gesture: string) => {
    const dims = pageDims(layoutRef.current);
    const windows: { id: string; patch: Partial<LayoutWindow> }[] = [];
    const elements: { windowId: string; id: string; patch: Partial<LayoutElement> }[] = [];
    for (const i of selected) {
      const w = windowOf(i);
      if (!w) continue;
      if (!i.elementId) {
        if (w.locked) continue;
        windows.push({
          id: w.id, patch: resize
            ? { width: Math.max(20, Math.min(dims.width - w.x, w.width + dx)), height: Math.max(15, Math.min(dims.height - w.y, w.height + dy)) }
            : { x: Math.max(0, Math.min(dims.width - w.width, w.x + dx)), y: Math.max(0, Math.min(dims.height - w.height, w.y + dy)) }
        });
        continue;
      }
      const el = elementOf(i);
      if (!el || typeof el.x !== 'number' || typeof el.y !== 'number' || selectedKeys.has(`w:${w.id}`)) continue;
      const s = elementSize(el), room = contentHeight(w);
      elements.push({
        windowId: w.id, id: el.id, patch: resize
          ? { ...(dx ? { width: Math.max(5, Math.min(w.width - el.x, s.w + dx)) } : {}), ...(dy && !isTextual(el.type) ? { height: Math.max(1, Math.min(room - el.y, s.h + dy)) } : {}) }
          : { x: Math.max(0, Math.min(w.width - s.w, el.x + dx)), y: Math.max(0, Math.min(room - s.h, el.y + dy)) }
      });
    }
    if (windows.length || elements.length) dispatch({ type: 'update-items', windows, elements, gesture });
  }, [selected, selectedKeys, windowOf, elementOf, dispatch]);

  const selectAll = useCallback(() => {
    // inside a section: its elements; otherwise every section of the page
    const w = selection && windowOf(selection);
    const inside = w && childrenOf(w).length && w.type !== 'TABLE' ? childrenOf(w).map((e) => ({ windowId: w.id, elementId: e.id })) : null;
    setSelected(inside ?? layoutRef.current.windows.filter((x) => onPage(x, currentPage) && !x.locked).map((x) => ({ windowId: x.id })));
  }, [selection, windowOf, currentPage]);

  /* ── Keyboard ── */
  const [colTarget, setColTarget] = useState<{ windowId: string; col: number } | null>(null);
  const removeColumn = useCallback((windowId: string, col: number) => {
    const w = layoutRef.current.windows.find((x) => x.id === windowId);
    if (w) dispatch({ type: 'update-window', id: windowId, patch: { columns: (w.columns ?? []).filter((_, i) => i !== col) } });
    setColTarget(null);
  }, [dispatch]);
  const moveKey = useRef({ at: 0, id: 0 });
  const onKey = useRef<(e: KeyboardEvent) => void>(() => { });
  const saveRef = useRef(save);
  saveRef.current = save;
  onKey.current = (e) => {
    if (modal || dialog) return;
    const mod = e.ctrlKey || e.metaKey;
    const field = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName);
    const key = e.key.toLowerCase();
    const run = (fn: () => void) => { e.preventDefault(); fn(); };
    if (mod && key === 's') {
      return run(() => {
        (document.activeElement as HTMLElement | null)?.blur?.(); // fields take over their value when they lose the focus
        if (!readOnly) window.setTimeout(() => void saveRef.current(), 0);
      });
    }
    if (mod && key === 'z' && !readOnly) return run(() => dispatch({ type: e.shiftKey ? 'redo' : 'undo', gesture: '' }));
    if (mod && key === 'y' && !readOnly) return run(() => dispatch({ type: 'redo', gesture: '' }));
    if (e.key === 'Escape' && (menu || themeOpen)) { setMenu(null); return setThemeOpen(false); }
    if (e.key === 'Escape' && paint.on) return setPaint((p) => ({ ...p, on: false }));
    if (field) return;
    if (e.key === 'Escape') {
      // from the element to its section, then to nothing
      return setSelection(selected.length === 1 && selection?.kind === 'element' ? { kind: 'window', windowId: selection.windowId } : null);
    }
    if (mod && key === 'a') return run(selectAll);
    if (mod && key === 'c') return e.altKey ? run(copyStyle) : run(copySelected);
    if (readOnly) return;
    if (mod && key === 'x') return run(() => { copySelected(); removeSelected(); });
    if (mod && key === 'v') return e.altKey ? run(pasteStyle) : run(paste);
    if (mod && key === 'd') return run(duplicateSelected);
    if (mod && key === 'g') return run(e.shiftKey ? doUngroup : doGroup);
    // Ctrl+arrows works on every keyboard; ] and [ need AltGr on German ones
    const up = e.key === 'ArrowUp' || e.code === 'BracketRight' || e.key === ']', down = e.key === 'ArrowDown' || e.code === 'BracketLeft' || e.key === '[';
    if (mod && (up || down) && selected.length) return run(() => arrangeSelected(up ? (e.shiftKey ? 'front' : 'forward') : e.shiftKey ? 'back' : 'backward'));
    if (/^Arrow/.test(e.key) && selected.length && !mod) {
      const step = e.shiftKey ? 10 : 1;
      if (e.timeStamp - moveKey.current.at > 800) moveKey.current.id += 1; // a pause starts a new undo step
      moveKey.current.at = e.timeStamp;
      return run(() => nudge(
        e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0,
        e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0,
        e.altKey, `nudge:${moveKey.current.id}`
      ));
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      return run(() => (colTarget && selected.length === 1 ? removeColumn(colTarget.windowId, colTarget.col) : removeSelected()));
    }
    if (e.key === 'Enter' || e.key === 'F2') {
      const el = selected.length === 1 && elementOf(selected[0]);
      if (el && !el.binding && (el.type === 'TEXT' || el.type === 'CALLOUT')) run(() => setEditKey(keyOfItem(selected[0])));
    }
  };
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);

  /* ── Drag and drop ── */
  const dims = pageDims(state.layout);
  const { sensors, drag, onDragMove, onDragEnd, onDragCancel } = useDesignerDnd({
    layout: state.layout,
    sampleData: state.sampleData,
    dispatch,
    zoom,
    readOnly,
    currentPage,
    grid,
    dims,
    blocks,
    notify,
    select: setSelected,
    sheetEl,
    selected,
    onPlaced: (sel, type) => {
      setSelection(sel);
      setTab('props');
      if (sel?.kind === 'element' && type === 'TEXT') setEditKey(`e:${sel.windowId}:${sel.elementId}`); // start typing right away
    }
  });

  const [themeOpen, setThemeOpen] = useState(false);
  const [menu, setMenu] = useState<null | 'template' | 'more'>(null);
  useEffect(() => {
    // deselecting the table (or selecting anything else) drops the column target
    if (colTarget && (!selection || selection.windowId !== colTarget.windowId)) setColTarget(null);
  }, [selection, colTarget]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('.menu-anchor')) setMenu(null);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menu]);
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
  }, [setSelection]);

  const [alignTo, setAlignTo] = useState<AlignTo>('selection');
  const keyItem = selected.length ? keyOfItem(selected[selected.length - 1]) : null; // the last clicked one, for "Align to: key"

  /** Build page-space boxes for the current multi-selection, keyed for write-back. */
  const alignBoxesCtx = useCallback((): { boxes: IBox[]; winOf: Map<string, LayoutWindow> } | null => {
    if (!multi) return null;
    const boxes: IBox[] = [];
    const winOf = new Map<string, LayoutWindow>();
    for (const it of selected) {
      const win = state.layout.windows.find((w) => w.id === it.windowId);
      if (!win) continue;
      const key = keyOfItem(it);
      if (!it.elementId) boxes.push({ key, x: win.x, y: win.y, w: win.width, h: win.height });
      else {
        const el = childrenOf(win).find((e) => e.id === it.elementId);
        if (!el || typeof el.x !== 'number' || typeof el.y !== 'number') continue;
        const s = elementSize(el);
        boxes.push({ key, x: win.x + el.x, y: win.y + el.y, w: s.w, h: s.h });
      }
      winOf.set(key, win);
    }
    return boxes.length >= 2 ? { boxes, winOf } : null;
  }, [multi, selected, state.layout]);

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
  const elementItems = useMemo(() => selected.filter((i): i is Required<ItemRef> => !!i.elementId), [selected]);
  const groupedInSel = useMemo(() => elementItems.some((i) => !!elementOf(i)?.groupId), [elementItems, elementOf, state.layout]);
  const doGroup = useCallback(() => {
    if (elementItems.length < 2) return;
    const groupId = `g${Date.now().toString(36)}`;
    dispatch({ type: 'group-elements', items: elementItems, groupId });
  }, [elementItems, dispatch]);
  const doUngroup = useCallback(() => {
    if (!elementItems.length) return;
    dispatch({ type: 'ungroup-elements', items: elementItems });
  }, [elementItems, dispatch]);

  // Copy/paste style (eyedropper): visual props only — never geometry, id, binding, or text.
  const STYLE_KEYS: (keyof LayoutElement)[] = ['fontSize', 'bold', 'italic', 'color', 'alignment', 'fontFamily', 'borderWidth', 'borderColor', 'cornerRadius', 'opacity', 'format', 'padding'];
  const copyStyle = useCallback(() => {
    const el = selection?.kind === 'element' && elementOf(selection);
    if (!el) return;
    const style: Partial<LayoutElement> = {};
    for (const k of STYLE_KEYS) if (el[k] !== undefined) (style as Record<string, unknown>)[k] = el[k];
    setStyleClip(style);
  }, [selection, state.layout]);
  const pasteStyle = useCallback(() => {
    const targets = elementItems;
    if (!styleClip || !targets.length) return;
    if (targets.length === 1) {
      dispatch({ type: 'update-element', windowId: targets[0].windowId, elementId: targets[0].elementId, patch: styleClip });
    } else {
      dispatch({ type: 'update-items', elements: targets.map((t) => ({ windowId: t.windowId, id: t.elementId, patch: styleClip })) });
    }
  }, [styleClip, elementItems, dispatch]);

  /** Given a binding path from the data tree, select the matching element/window and scroll to it. */
  const locateBinding = useCallback((bindingPath: string) => {
    // table column paths look like "items[].material" → match the table bound to "items"
    const arrMatch = bindingPath.match(/^(.+)\[\]\.(.+)$/);
    for (const w of state.layout.windows) {
      const inItem = arrMatch && w.type === 'SUBFORM' && w.binding === arrMatch[1] ? childrenOf(w).find((e) => e.binding === arrMatch[2]) : undefined;
      if (inItem) {
        setSelection({ kind: 'element', windowId: w.id, elementId: inItem.id });
        setTab('props');
        if (!w.repeatOnEveryPage && (w.page || 1) !== currentPage) setCurrentPage(w.page || 1);
        return;
      }
      if (arrMatch && w.type === 'TABLE' && w.binding === arrMatch[1]) {
        setSelection({ kind: 'window', windowId: w.id });
        setTab('props');
        // jump to the page the window is on
        if (!w.repeatOnEveryPage && (w.page || 1) !== currentPage) setCurrentPage(w.page || 1);
        requestAnimationFrame(() => document.querySelector('.win.selected')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
        return;
      }
      if ((w.type === 'TABLE' || w.type === 'SUBFORM') && w.binding === bindingPath) {
        setSelection({ kind: 'window', windowId: w.id });
        setTab('props');
        if (!w.repeatOnEveryPage && (w.page || 1) !== currentPage) setCurrentPage(w.page || 1);
        requestAnimationFrame(() => document.querySelector('.win.selected')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
        return;
      }
      for (const el of w.type === 'SUBFORM' ? [] : childrenOf(w)) {
        if (el.binding === bindingPath) {
          setSelection({ kind: 'element', windowId: w.id, elementId: el.id });
          setTab('props');
          if (!w.repeatOnEveryPage && (w.page || 1) !== currentPage) setCurrentPage(w.page || 1);
          requestAnimationFrame(() => document.querySelector('.el.selected')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
          return;
        }
      }
    }
    notify('info', `No element is bound to "${bindingPath}"`, 'Drag it from this list onto the sheet to show it.');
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
        const el = win && childrenOf(win).find((x) => x.id === sel.elementId);
        if (!el) return;
        if (['RECTANGLE', 'ELLIPSE', 'TRIANGLE', 'POLYGON', 'CALLOUT', 'BACKGROUND'].includes(el.type)) {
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

  const registerSheet = useCallback((el: HTMLDivElement | null) => { sheetEl.current = el; }, []);

  /** Right-click menu for what is selected. */
  const menuItems = (col?: number): MenuItem[] => {
    const any = selected.length > 0, one = selected.length === 1 ? selected[0] : null;
    const w = one && windowOf(one), el = one && elementOf(one);
    const cols = w?.columns ?? [];
    const setCols = (columns: typeof cols) => w && dispatch({ type: 'update-window', id: w.id, patch: { columns } });
    const column: MenuItem[] = w?.type === 'TABLE' && col !== undefined && !readOnly ? [
      { label: 'Insert column left', run: () => setCols([...cols.slice(0, col), { label: '', binding: '', width: 80 }, ...cols.slice(col)]) },
      { label: 'Insert column right', run: () => setCols([...cols.slice(0, col + 1), { label: '', binding: '', width: 80 }, ...cols.slice(col + 1)]) },
      { label: 'Move column left', disabled: col === 0, run: () => setCols(cols.map((c, i) => (i === col - 1 ? cols[col] : i === col ? cols[col - 1] : c))) },
      { label: 'Move column right', disabled: col >= cols.length - 1, run: () => setCols(cols.map((c, i) => (i === col + 1 ? cols[col] : i === col ? cols[col + 1] : c))) },
      { label: 'Delete column', danger: true, disabled: cols.length <= 1, run: () => removeColumn(w.id, col) },
      'line'
    ] : [];
    const off = readOnly || !any;
    return [
      ...column,
      ...(el && !el.binding && (el.type === 'TEXT' || el.type === 'CALLOUT') ? [{ label: 'Edit text', keys: 'Enter', disabled: readOnly, run: () => setEditKey(keyOfItem(one!)) }, 'line' as const] : []),
      { label: 'Cut', keys: 'Ctrl+X', disabled: off, run: () => { copySelected(); removeSelected(); } },
      { label: 'Copy', keys: 'Ctrl+C', disabled: !any, run: copySelected },
      { label: 'Paste', keys: 'Ctrl+V', disabled: readOnly || !clipboard.current, run: paste },
      { label: 'Duplicate', keys: 'Ctrl+D', disabled: off, run: duplicateSelected },
      'line',
      { label: 'Bring to front', keys: 'Ctrl+Shift+↑', disabled: off, run: () => arrangeSelected('front') },
      { label: 'Bring forward', keys: 'Ctrl+↑', disabled: off, run: () => arrangeSelected('forward') },
      { label: 'Send backward', keys: 'Ctrl+↓', disabled: off, run: () => arrangeSelected('backward') },
      { label: 'Send to back', keys: 'Ctrl+Shift+↓', disabled: off, run: () => arrangeSelected('back') },
      'line',
      ...(elementItems.length >= 2 ? [{ label: 'Group', keys: 'Ctrl+G', disabled: readOnly, run: doGroup }] : []),
      ...(groupedInSel ? [{ label: 'Ungroup', keys: 'Ctrl+Shift+G', disabled: readOnly, run: doUngroup }] : []),
      ...(w && !one?.elementId ? [{ label: w.locked ? 'Unlock section' : 'Lock section', disabled: readOnly, run: () => dispatch({ type: 'update-window', id: w.id, patch: { locked: !w.locked || undefined } }) }] : []),
      { label: 'Select all', keys: 'Ctrl+A', run: selectAll },
      { label: 'Delete', keys: 'Del', danger: true, disabled: off, run: removeSelected }
    ];
  };

  const statusChip = useMemo(
    () => version && <span className={`chip ${version.status}`}>{version.status}</span>,
    [version]
  );

  if (!template) return <div className="loading">Loading template…</div>;

  return (
    <DndContext sensors={sensors} onDragMove={onDragMove} onDragEnd={onDragEnd} onDragCancel={onDragCancel}>
      <DragOverlay dropAnimation={null}>{drag?.chip ? <div className="drag-chip">{drag.chip}</div> : null}</DragOverlay>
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
            const l = importLayout(await f.text());
            dispatch({ type: 'replace-layout', layout: l });
            setSelected([]);
            // persist immediately via the LOB-safe PATCH so it survives a refresh
            const ds = { ...datasets, [activeDataset]: state.sampleData };
            await api.saveVersion(version.ID, JSON.stringify(l, null, 2), state.sampleData, JSON.stringify(ds));
            setDatasets(ds);
            rawDispatch({ type: 'saved', layout: l, sampleData: state.sampleData });
            notify('success', 'Layout imported', `Draft v${version.version} is saved. Ctrl+Z brings the previous layout back.`);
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
            }}>Export layout</button>
            <button title="Import a layout JSON file" disabled={readOnly} onClick={() => fileInput.current?.click()}>Import layout</button>
            <button title="Manage uploaded images & fonts" onClick={() => { setAssetTarget(null); setDialog('assets'); }}>Assets</button>
          </span>}
        </span>
        <span className="menu-anchor">
          <button className={menu === 'more' ? 'active-tool' : ''} onClick={() => setMenu(menu === 'more' ? null : 'more')}>More ▾</button>
          {menu === 'more' && <span className="menu-pop" onClick={() => setMenu(null)}>
            <button title="Lifecycle history of this version" onClick={() => setDialog('history')}>Version history</button>
            <button title="Compare two versions side by side" onClick={() => setDialog('diff')} disabled={(versions.length || 0) < 2}>Compare versions</button>
            <button title="Business rules for this template" onClick={() => setModal('rules')}>Rules</button>
            <button title="How to call this template via the API" onClick={() => setModal('api')}>API usage</button>
            <button title="Keyboard shortcuts" onClick={() => setModal('shortcuts')}>Keyboard shortcuts</button>
          </span>}
        </span>
        <span className="vr" />
        {locked ? (
          <span className="pf-lock-chip" title='An API key is required. Click "Request Demo" in the toolbar to get a free one.'>
            &#128274; Read-only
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
          {locked ? 'Read-only preview. Look at every element and run "Preview & check". A free API key ("Request Demo" on the start page) unlocks editing.' : `Version ${version.version} is ${version.status.toLowerCase()} and locked. Create a new draft version to make changes.`}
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
            <Palette readOnly={readOnly} locked={locked} blocks={blocks} onDeleteBlock={async (id) => { await api.deleteBlock(id).catch(() => undefined); refreshBlocks(); }} />
            <LayersPanel
              layout={state.layout}
              currentPage={currentPage}
              selectedKeys={selectedKeys}
              readOnly={readOnly}
              dispatch={dispatch}
              onSelect={inspect}
              onMenu={(at, item) => { if (!selectedKeys.has(keyOfItem(item))) setSelected([item]); setCtxMenu(at); }}
            />
          </div>
        ) : (
          <button className="col-rail left" title="Show palette &amp; layers" onClick={() => setLeftOpen(true)}>
            <span className="rail-chevron">›</span>
            <span className="rail-label">Palette</span>
          </button>
        )}
        <Canvas
          layout={state.layout}
          zoom={zoom}
          grid={grid}
          drag={drag}
          currentPage={currentPage}
          paintMode={paint.on && !readOnly}
          repositionMode={repositionMode}
          selection={multi ? null : selection}
          selectedKeys={selectedKeys}
          editKey={editKey}
          readOnly={readOnly}
          colTarget={colTarget}
          onPress={press}
          onDouble={double}
          onMenu={(at, windowId, elementId, col) => {
            if (windowId) {
              const item = { windowId, elementId };
              if (!selectedKeys.has(keyOfItem(item))) setSelected(withGroup(item));
            } else setSelected([]);
            setCtxMenu({ ...at, col });
          }}
          onEdited={(windowId, elementId, text) => {
            setEditKey(null);
            if (text !== (elementOf({ windowId, elementId })?.text ?? '')) dispatch({ type: 'update-element', windowId, elementId, patch: { text: text || undefined } });
          }}
          onMarquee={onMarquee}
          onGuidesChange={(g) => dispatch({ type: 'set-guides', guides: g })}
          onSheetClick={paint.on && !readOnly ? paintPage : undefined}
          onClear={() => setSelected([])}
          onResize={(windowId, elementId, r, gesture) => {
            if (!elementId) return dispatch({ type: 'update-window', id: windowId, patch: r, gesture });
            const el = elementOf({ windowId, elementId });
            if (!el) return;
            const { x, y, width, height } = r;
            // texts and lines have no height of their own; stacked elements have no position
            const patch: Partial<LayoutElement> = isTextual(el.type) || (el.type === 'LINE' && el.orientation !== 'vertical') ? { width } : el.type === 'LINE' ? { height } : { width, height };
            dispatch({ type: 'update-element', windowId, elementId, patch: typeof el.x === 'number' ? { x, ...(isTextual(el.type) ? {} : { y }), ...patch } : patch, gesture });
          }}
          onSelectColumn={(windowId, col) => {
            setSelected([{ windowId }]);
            setColTarget({ windowId, col });
          }}
          onColumns={(windowId, columns, gesture) => dispatch({ type: 'update-window', id: windowId, patch: { columns }, gesture })}
          onItemHeight={(windowId, itemHeight, gesture) => dispatch({ type: 'update-window', id: windowId, patch: { itemHeight }, gesture })}
          onZoom={zoomTo}
          onMoveSheet={(x, y) => dispatch({ type: 'set-page', page: { ...state.layout.page, sheetX: x, sheetY: y || undefined }, gesture: 'move-sheet' })}
          registerSheet={registerSheet}
        />
        {rightOpen ? (
          <>
            <div
              className="side-resizer"
              title="Drag to resize the panel"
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
                multi ? (
                  <AlignPanel
                    count={selected.length}
                    elementCount={elementItems.length}
                    canDistribute={selected.length >= 3}
                    hasKey={!!keyItem}
                    grouped={groupedInSel}
                    alignTo={alignTo}
                    onAlignTo={setAlignTo}
                    onAlign={doAlign}
                    onDistribute={doDistribute}
                    onSpacing={doSpacing}
                    onMatch={doMatch}
                    onGroup={doGroup}
                    onUngroup={doUngroup}
                    onArrange={arrangeSelected}
                    onDuplicate={duplicateSelected}
                    onDelete={removeSelected}
                    readOnly={readOnly}
                  />
                ) : (
                  <PropertiesPanel
                    layout={state.layout}
                    selection={selection}
                    sampleData={state.sampleData}
                    readOnly={readOnly}
                    dispatch={dispatch}
                    onSelect={setSelection}
                    onArrange={arrangeSelected}
                    onDuplicate={duplicateSelected}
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
                    dispatch({ type: 'switch-dataset', sampleData: datasets[name] ?? state.sampleData });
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
        <span>{multi ? `${selected.length} selected` : selection ? (selection.kind === 'window'
          ? (() => { const w = state.layout.windows.find((x) => x.id === selection.windowId); return w ? `${w.id}: ${w.x},${w.y} ${w.width}×${w.height}pt` : ''; })()
          : (() => { const el = elementOf(selection); return el ? `${selection.windowId}/${el.id}: ${el.x === undefined ? 'stacked' : `${el.x},${el.y}`} ${el.width ? `${el.width}${el.height ? `×${el.height}` : ''}pt` : 'automatic size'}` : ''; })()) : `${state.layout.windows.length} sections`}</span>
        <span className="spacer" />
        <label>
          <input type="checkbox" checked={grid} onChange={(e) => setGrid(e.target.checked)} />
          Grid & snap 5pt
        </label>
        <span className="zoomctl">
          <button onClick={() => fitPage(false)} title="Show the whole page">Fit</button>
          <button onClick={() => zoomTo(zoom * 0.87)} title="Zoom out (Ctrl+scroll)">−</button>
          {zoomEdit !== null ? (
            <input
              className="zoomval-input"
              autoFocus
              value={zoomEdit}
              onChange={(e) => setZoomEdit(e.target.value.replace(/[^0-9]/g, ''))}
              onBlur={() => { const n = parseInt(zoomEdit, 10); if (n) zoomTo(n / 100); setZoomEdit(null); }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { const n = parseInt(zoomEdit, 10); if (n) zoomTo(n / 100); setZoomEdit(null); }
                if (e.key === 'Escape') setZoomEdit(null);
              }}
            />
          ) : (
            <button className="zoomval" onClick={() => setZoomEdit(String(Math.round(zoom * 100)))} title="Click to type an exact percentage">{Math.round(zoom * 100)}%</button>
          )}
          <button onClick={() => zoomTo(zoom * 1.15)} title="Zoom in (Ctrl+scroll)">+</button>
        </span>
        <span className="status-brand">{PRODUCT_NAME} · a product of Invasoft</span>
      </div>
      <Modals modal={modal === 'rules' ? null : modal} onClose={() => setModal(null)} templateName={template.name} sampleData={state.sampleData} />
      {modal === 'rules' && (
        <RulesModal templateId={templateId} templateName={template.name} onClose={() => setModal(null)} notify={notify} />
      )}
      {ctxMenu && <ContextMenu at={ctxMenu} items={menuItems(ctxMenu.col)} onClose={() => setCtxMenu(null)} />}
      {dialog === 'assets' && (
        <AssetsModal
          onClose={() => { setDialog(null); setAssetTarget(null); }}
          onPick={assetTarget ? (a) => {
            const { windowId, elementId } = assetTarget;
            dispatch({ type: 'update-element', windowId, elementId, patch: { assetId: a.ID, binding: undefined, url: undefined } }); // the chosen picture replaces any other source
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
              const win = layoutRef.current.windows.find((x) => x.id === windowId);
              const el = win && childrenOf(win).find((x) => x.id === elementId);
              if (win) {
                const maxW = win.width - (el?.x ?? 0);
                const maxH = contentHeight(win) - (el?.y ?? 0);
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