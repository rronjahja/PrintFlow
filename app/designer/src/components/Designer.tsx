import { DndContext, DragOverlay } from '@dnd-kit/core';
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as api from '../core/api';
import { contrastRatio, DEFAULT_COLORS, recolor, resolveColor } from '../core/theme';
import { childrenOf, contentHeight, contentWidth, elementSize, isBoxed, isTextual, layoutPages, pageDims, pageMargin, sectionName, type Block, type Layout, type LayoutElement, type PaletteType, type Selection } from '../core/types';
import { t, useLang } from '../core/i18n';
import { loadKit } from '../core/kit';
import { messageOf, notify } from '../core/notify';
import { SheetContext, type SheetData } from '../core/sheet';
import { clientChecks, type ClientIssue, type ItemRef } from '../core/state';
import { leaving } from '../core/route';
import { DEFAULT_PAGE_WATERMARK, pageWatermark, withPageWatermark } from '../core/page-watermark';
import { createStore } from '../core/store';
import { fmtSize, fmtNumber, round2, toUnit, useUnit } from '../core/units';
import { renameInText, resolveValue, toSourceMap } from '../core/values';
import { useDocument } from '../hooks/useDocument';
import { useDesignerDnd, type PageThing } from '../hooks/useDesignerDnd';
import { useEditing } from '../hooks/useEditing';
import { importLayout, layoutFile } from '../utils/designer-utils';
import { parseData } from '../utils/fields';
import { cutIssues } from '../utils/cut-issues';
import { designed, nextPages, pagesDown, pageTop, settle, startGrowing } from '../utils/flow';
import { forgetFont, forgetWidths, learnFont, loadMetrics, onPage } from '../utils/geometry';
import { AddPanel } from './AddPanel';
import { ApiPane } from './ApiPane';
import { somethingOpen } from './Backdrop';
import { LogoMark } from './Brand';
import { Canvas, textCursor, type CanvasActions } from './Canvas';
import { ColorPanel, rememberColor } from './ColorPicker';
import { DataDialog, LoadDataDialog, loadedMessage } from './DataDialog';
import { contactLink, KeyDialog } from './Access';
import { EInvoicePane } from './EInvoicePane';
import { FieldsPanel, usedPaths } from './FieldsPanel';
import { choosePicture, FilesHost, showFiles, uploadPicture } from './FilesDialog';
import { ShortcutsDialog } from './Help';
import { elementLabel, Inspector, type InspectorActions } from './Inspector';
import { LayersPanel } from './LayersPanel';
import { PreviewDialog, PreviewPane, type Finding } from './PreviewPane';
import { RulesDialog } from './RulesDialog';
import { EmptyPage, FirstSteps, sawPreview } from './Start';
import { StatusBar } from './StatusBar';
import { TemplateSettings } from './TemplateSettings';
import { Button, ContextMenu, Dropdown, Icon, IconButton, inputDialog, openGroup, pickFile, saveFile, type IconName, type MenuItem } from './ui';
import { CompareDialog, HistoryDialog, PublishDialog, VersionMenu } from './Versions';

/** The designer: one template with everything around it. */

type LeftTab = 'add' | 'fields' | 'layers';
type RightTab = 'design' | 'preview' | 'einvoice' | 'api';
const view = createStore({ grid: true, outlines: true, names: false, left: 'add' as LeftTab | null, right: true, width: 330 }, 'printflow-view');
const LEFT: [LeftTab, IconName, string][] = [['add', 'plus', 'Add'], ['fields', 'field', 'Fields'], ['layers', 'layers', 'Layers']];

const ownFonts = new Map<string, { assetId: string; face?: FontFace }>();
/** Counts up when fonts have finished loading: texts are measured again. */
function useFonts(own: { name: string; assetId: string }[] | undefined): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const done = () => { forgetWidths(); setN((x) => x + 1); };
    document.fonts.addEventListener('loadingdone', done);
    void loadMetrics().then((ok) => ok && done());
    return () => document.fonts.removeEventListener('loadingdone', done);
  }, []);
  useEffect(() => {
    // the fonts of another template go: one of them can have the same name
    for (const [name, x] of ownFonts) if (!own?.some((f) => f.name === name && f.assetId === x.assetId)) { if (x.face) document.fonts.delete(x.face); ownFonts.delete(name); forgetFont(name); }
    for (const { name, assetId } of own ?? []) {
      if (ownFonts.has(name)) continue;
      const mine: { assetId: string; face?: FontFace } = { assetId };
      ownFonts.set(name, mine);
      fetch(api.assetUrl(assetId)).then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const file = await r.arrayBuffer(), face = await new FontFace(name, file).load();
        if (ownFonts.get(name) !== mine) return; // not wanted any more
        mine.face = face;
        document.fonts.add(face);
        learnFont(name, file);
        setN((x) => x + 1);
      }).catch(() => { if (ownFonts.get(name) === mine) ownFonts.delete(name); });
    }
  }, [own]);
  return n;
}

export function Designer({ templateId, onBack }: { templateId: string; onBack: () => void }) {
  useLang();
  const lock = api.lockedBecause(), locked = lock !== null, doc = useDocument(templateId, locked, onBack), { state, dispatch, readOnly, version, versions, template } = doc, { layout, sampleData } = state;
  const look = view.use(), setLook = (p: Partial<typeof look>) => view.set({ ...view.get(), ...p });
  const [page, setPage] = useState(1), [zoom, setZoom] = useState(1), [tab, setTab] = useState<RightTab>('design'), [editKey, setEditKey] = useState<string | null>(null), [column, setColumn] = useState<{ windowId: string; col: number } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; col?: number } | null>(null), [fill, setFill] = useState<{ on: boolean; color: string | undefined }>({ on: false, color: '@primary' }), [blocks, setBlocks] = useState<Block[]>([]);
  const [dialog, setDialog] = useState<null | 'data' | 'load' | 'preview' | 'publish' | 'shortcuts' | 'rules' | 'settings' | 'history' | 'compare' | 'key' | 'insert-key'>(null), [busy, setBusy] = useState<string | null>(null);
  const sheetEl = useRef<HTMLDivElement | null>(null), unit = useUnit(), pages = layoutPages(layout), dims = pageDims(layout);

  useEffect(() => { void loadKit(); }, []);
  // on a phone the panels would cover the whole page
  useEffect(() => {
    if (window.innerWidth >= 760) return;
    setLook({ left: null, right: false });
    if (window.innerWidth < 600) notify('info', t('Designing needs a larger screen'), t('Here you can look at templates and their preview. To design, open PrintFlow on a computer.'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const loadBlocks = useCallback(() => { api.listBlocks().then(setBlocks).catch(() => setBlocks([])); }, []);
  useEffect(loadBlocks, [loadBlocks]);
  useEffect(() => { if (page > pages) setPage(pages); }, [pages, page]);
  useEffect(() => { document.title = template ? `${template.name} · PrintFlow` : 'PrintFlow'; return () => { document.title = 'PrintFlow'; }; }, [template]);

  /* ── what the page shows ── */
  const fonts = useFonts(layout.fonts), payload = parseData(sampleData);
  const further = layout.windows.some((w) => w.own) ? Array.from({ length: pages }, (_, i) => nextPages(layout, i + 1).length) : [], ahead = further.slice(0, page - 1).reduce((a, n) => a + n, 0), printed = pages + further.reduce((a, n) => a + n, 0);
  const sheet = useMemo<SheetData>(() => {
    const data = toSourceMap(payload), cur = resolveValue(data, 'invoice.currency') ?? resolveValue(data, 'currency');
    return { data, locale: doc.locale, currency: typeof cur === 'string' && /^[A-Z]{3}$/.test(cur) ? cur : 'EUR', theme: layout.theme, names: look.names, page: page + ahead, pages: printed, fonts };
  }, [payload, doc.locale, layout.theme, look.names, page, ahead, printed, fonts]);
  const edit = useEditing({ layout, sampleData, sheet, dispatch, readOnly, currentPage: page }), { selected, setSelected, selection, select, keys, windowOf, elementOf } = edit;
  // tables that are as high as their rows, sections that grow with their texts, and what stands below them
  const settled = useRef<{ layout: Layout; sheet: SheetData } | null>(null);
  useLayoutEffect(() => {
    if (settled.current?.layout === layout && settled.current.sheet === sheet) return;
    const next = settle(layout, sheet);
    settled.current = { layout: next, sheet };
    if (next !== layout) dispatch({ type: 'settle', from: layout, layout: next });
  }, [layout, sheet, dispatch]);
  // checked a moment later, so that typing stays fluent
  const lateLayout = useDeferredValue(layout), lateData = useDeferredValue(sampleData), lang = useLang();
  const lateSheet = useDeferredValue(sheet);
  const issues = useMemo(() => (template ? [...clientChecks(lateLayout, lateData), ...cutIssues(lateLayout, lateSheet)] : []), [lateLayout, lateData, lateSheet, lang, template]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── zoom ── */
  const zoomTo = useCallback((z: number) => { const ok = Math.min(6, Math.max(0.15, Math.round(z * 100) / 100)); setZoom(ok); return ok; }, []);
  const toTop = useRef<number | null>(null), [, again] = useState(0);
  const fit = useCallback((mode: 'page' | 'width' | 'open') => {
    const desk = document.querySelector<HTMLElement>('.desk');
    if (!desk) return;
    const width = (desk.clientWidth - 96) / dims.width, whole = Math.min(width, (desk.clientHeight - 84) / dims.height);
    toTop.current = zoomTo(mode === 'page' ? whole : mode === 'width' ? width : Math.min(width, Math.max(1.3, Math.min(whole, 2.2))));
    again((n) => n + 1);
  }, [dims.width, dims.height, zoomTo]);
  // after the sheet has its new size
  useLayoutEffect(() => {
    const desk = document.querySelector<HTMLElement>('.desk');
    if (toTop.current !== zoom || !desk) return;
    toTop.current = null;
    desk.scrollTop = 0;
    desk.scrollLeft = (desk.scrollWidth - desk.clientWidth) / 2;
  });
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (!template || opened.current === `${template.ID}:${page}`) return;
    const first = opened.current === null;
    opened.current = `${template.ID}:${page}`;
    if (first) { fit('open'); if (!layout.windows.length && !readOnly) setLook({ left: 'add' }); }
  }, [template, page, fit]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── selecting on the page ── */
  const openRight = (x: RightTab) => { setTab(x); if (!look.right) setLook({ right: true }); };
  useEffect(() => { if (column && selection?.windowId !== column.windowId) setColumn(null); }, [selection, column]);
  const scrollTo = () => requestAnimationFrame(() => requestAnimationFrame(() => (document.querySelector('.sheet .el.selected, .sheet .win.selected') as HTMLElement | null)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })));
  // a section that finds no room any more moves to the next page, and the view goes with it
  const chosen = selection && layout.windows.find((w) => w.id === selection.windowId), down = chosen ? pagesDown(chosen.y, dims.height) : 0, seat = useRef({ id: '', down: 0 });
  useEffect(() => { const old = seat.current; seat.current = { id: chosen?.id ?? '', down }; if (chosen && old.id === chosen.id && old.down !== down) scrollTo(); }, [chosen?.id, down]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Selects something, on whatever page it is. */
  const reveal = (item: ItemRef) => {
    const w = layout.windows.find((x) => x.id === item.windowId);
    if (!w) return;
    if (!onPage(w, page)) setPage(w.page ?? 1);
    window.setTimeout(() => { setSelected([item]); openRight('design'); scrollTo(); }, 0);
  };
  const show = (f: Finding | ClientIssue) => { setDialog(null); if (f.windowId) reveal({ windowId: f.windowId, elementId: f.elementId }); };
  const uses = useRef<{ path: string; n: number }>({ path: '', n: 0 });
  /** Where a field of the data is shown; clicking again goes to the next place. */
  const locate = (path: string) => {
    const hits: ItemRef[] = layout.windows.flatMap((w): ItemRef[] => {
      const one = { ...layout, windows: [w] };
      if (!usedPaths(one).has(path)) return [];
      if (w.type === 'TABLE' || w.binding === path) return [{ windowId: w.id }];
      return childrenOf(w).filter((e) => usedPaths({ ...one, windows: [w.type === 'SUBFORM' ? { ...w, template: [e], elements: undefined } : { ...w, elements: [e] }] }).has(path)).map((e) => ({ windowId: w.id, elementId: e.id }));
    });
    if (!hits.length) return notify('info', t('"{field}" is not on any page', { field: path }), readOnly ? undefined : t('Click it in the list of the fields to add it.'));
    uses.current = { path, n: uses.current.path === path ? uses.current.n + 1 : 0 };
    reveal(hits[uses.current.n % hits.length]);
  };

  /** `y`: where it was clicked, to tell the titles of a table from its rows */
  const paint = useCallback((s: Selection, y = Infinity) => {
    const color = fill.color;
    if (!s) return dispatch({ type: 'set-page', page: { ...layout.page, background: color } });
    if (s.kind === 'window') {
      const w = windowOf(s), rows = document.querySelector<HTMLElement>(`.sheet [data-window="${s.windowId}"] .tbl-hit`);
      if (w?.type === 'TABLE' && rows && (y - rows.getBoundingClientRect().top) / zoom < Number(rows.dataset.head)) {
        // the letters stay readable on the new colour
        const hex = resolveColor(color, layout.theme), white = !!hex && contrastRatio(hex, '#ffffff') >= 3.5;
        return dispatch({ type: 'update-window', id: w.id, patch: { tableStyle: { ...w.tableStyle, headerFill: color, headerColor: white ? '#ffffff' : undefined } } });
      }
      return w?.auto ? undefined : dispatch({ type: 'update-window', id: s.windowId, patch: { background: color } });
    }
    const el = elementOf(s);
    if (!el) return;
    const area = ['RECTANGLE', 'ELLIPSE', 'TRIANGLE', 'POLYGON', 'CALLOUT', 'BACKGROUND', 'ARROW'].includes(el.type) || (isBoxed(el) && el.fill !== undefined);
    dispatch({ type: 'update-element', windowId: s.windowId, elementId: s.elementId, patch: area ? { fill: color } : { color } });
  }, [fill.color, dispatch, layout.page, layout.theme, windowOf, elementOf, zoom]);
  /** The next element under the mouse, for things that lie on top of each other (Alt+click). */
  const below = (e: { clientX: number; clientY: number }): ItemRef | null => {
    const stack = document.elementsFromPoint(e.clientX, e.clientY).map((n) => n.closest<HTMLElement>('[data-el]')?.dataset.el).filter((k, i, all): k is string => !!k && all.indexOf(k) === i);
    if (!stack.length) return null;
    const k = stack[(stack.findIndex((x) => keys.has(`e:${x}`)) + 1) % stack.length], i = k.indexOf(':');
    return { windowId: k.slice(0, i), elementId: k.slice(i + 1) };
  };
  const press: CanvasActions['press'] = (e, windowId, elementId) => {
    let item: ItemRef = { windowId, elementId };
    if (fill.on && !readOnly) { paint(elementId ? { kind: 'element', windowId, elementId } : { kind: 'window', windowId }, e.clientY); return false; }
    if (e.altKey && elementId) item = below(e) ?? item;
    const key = (i: ItemRef) => (i.elementId ? `e:${i.windowId}:${i.elementId}` : `w:${i.windowId}`), group = edit.withGroup(item), ids = new Set(group.map(key));
    if (e.ctrlKey || e.metaKey || (e.shiftKey && elementId)) { setSelected((old) => (old.some((i) => key(i) === key(item)) ? old.filter((i) => !ids.has(key(i))) : [...old.filter((i) => !ids.has(key(i))), ...group])); return false; }
    if (keys.has(key(item)) && edit.many) {
      // part of the selection: drag all of it; a click without dragging selects just this one
      const x = e.clientX, y = e.clientY;
      window.addEventListener('pointerup', (up) => { if (Math.abs(up.clientX - x) + Math.abs(up.clientY - y) < 4) setSelected(group); }, { once: true });
      return !readOnly;
    }
    setSelected(group);
    return !readOnly;
  };

  /* ── pictures ── */
  /** The frame gets the proportions of the picture: an empty one stays within its borders, an exchanged picture keeps its size. */
  const putPicture = useCallback(async (windowId: string, elementId: string, assetId: string) => {
    const w = windowOf({ windowId }), el = elementOf({ windowId, elementId }), size = await new Promise<{ w: number; h: number } | null>((done) => { const i = new Image(); i.onload = () => done({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = () => done(null); i.src = api.assetUrl(assetId); });
    const patch: Partial<LayoutElement> = { assetId, binding: undefined, url: undefined };
    if (w && el && size?.w && el.fit !== 'cover') {
      const old = elementSize(el), k = el.assetId ? Math.min(Math.sqrt((old.w * old.h) / (size.w * size.h)), (w.auto ? dims.width - w.x - (el.x ?? 0) : contentWidth(w) - (el.x ?? 0)) / size.w, (w.auto ? pageTop(w, dims.height) + dims.height - w.y - (el.y ?? 0) : contentHeight(w) - (el.y ?? 0)) / size.h) : Math.min(old.w / size.w, old.h / size.h);
      if (k > 0) Object.assign(patch, { width: round2(size.w * k), height: round2(size.h * k) });
    }
    dispatch({ type: 'update-element', windowId, elementId, patch });
  }, [windowOf, elementOf, dispatch, dims.height]);
  const pickPicture = async (windowId: string, elementId: string) => { const a = await choosePicture(); if (a) await putPicture(windowId, elementId, a.ID); };

  /* ── dragging and adding ── */
  const placed = (s: Selection, type: PaletteType, complete: boolean) => {
    select(s);
    openRight('design');
    if (s?.kind !== 'element' || complete) return;
    if (type === 'TEXT') setEditKey(`e:${s.windowId}:${s.elementId}`); // write right away
    if (type === 'VALUE') window.setTimeout(() => document.querySelector<HTMLElement>('.inspector .field-input input')?.focus(), 80); // which field?
    if (type === 'IMAGE') window.setTimeout(() => void pickPictureRef.current(s.windowId, s.elementId), 0);
  };
  const pickPictureRef = useRef(pickPicture);
  pickPictureRef.current = pickPicture;
  /** Watermark, letterhead and frame belong to the page: their settings are shown on the right. */
  const pageThing = async (what: PageThing) => {
    setSelected([]); openRight('design'); openGroup('page-background');
    window.setTimeout(() => document.querySelector('[data-group="page-background"]')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60);
    const now = layout.page;
    if (what === 'WATERMARK' && !pageWatermark(now)) dispatch({ type: 'set-page', page: withPageWatermark(now, { ...DEFAULT_PAGE_WATERMARK, text: t('DRAFT') }) });
    if (what === 'BORDER' && !now.border) { const m = pageMargin(layout); dispatch({ type: 'set-page', page: { ...now, border: { inset: Math.round(Math.min(m.left, m.top) / 2), borderWidth: 1, borderColor: layout.theme?.colors?.primary ? '@primary' : '#333333' } } }); }
    if (what === 'PICTURE') { const a = await choosePicture(); if (a) dispatch({ type: 'set-page', page: { ...now, picture: a.ID } }); }
  };
  const dnd = useDesignerDnd({ layout, sampleData, sheet, dispatch, zoom, readOnly, currentPage: page, grid: look.grid, dims, blocks, notify, select: (items) => { setSelected(items); openRight('design'); }, sheetEl, selected, onPlaced: placed, goToPage: setPage, onPageThing: (what) => void pageThing(what) });
  const add = (id: string) => { textCursor.done?.(); dnd.insert(id); scrollTo(); };
  const files = async (list: File[], at?: { x: number; y: number }) => {
    for (const f of list) {
      if (/\.json$/i.test(f.name) || f.type === 'application/json') {
        try { const j = JSON.parse(await f.text()); if (Array.isArray(j?.windows)) dispatch({ type: 'replace-layout', ...importLayout(JSON.stringify(j)) }); else { applyData(j, 'merge'); } } catch (e) { notify('error', t('The file could not be used'), messageOf(e)); }
        continue;
      }
      if (f.type === 'application/pdf') { notify('info', t('A PDF cannot be placed on a page'), t('To turn a PDF into a template, choose "New template" on the start page.')); continue; }
      setBusy(t('Uploading …'));
      try {
        const a = await uploadPicture(f), img = new Image();
        await new Promise((ok) => { img.onload = ok; img.onerror = ok; img.src = api.assetUrl(a.ID); });
        const w = Math.min((img.naturalWidth || 200) * 0.36, 200, dims.width * 0.5), h = img.naturalWidth ? (img.naturalHeight * w) / img.naturalWidth : w; // about 200 dpi
        dnd.insert('new-el:IMAGE', { assetId: a.ID, fit: 'contain', width: round2(w), height: round2(h) }, at);
      } catch (e) { notify('error', t('The picture could not be added'), messageOf(e)); }
      setBusy(null);
    }
  };

  /* ── data ── */
  function applyData(data: Record<string, unknown>, mode: 'replace' | 'merge') {
    const old = parseData(sampleData);
    dispatch({ type: 'set-sample', sampleData: JSON.stringify(mode === 'merge' && old && typeof old === 'object' ? { ...old, ...data } : data, null, 2), gesture: '' });
    setDialog(null);
    setLook({ left: 'fields' });
    loadedMessage();
  }
  const useField = (i: ClientIssue, field: string) => {
    const w = layout.windows.find((x) => x.id === i.windowId), old = i.field;
    if (!w || !old) return;
    if (w.binding === old) return dispatch({ type: 'update-window', id: w.id, patch: { binding: field } });
    if (w.type === 'TABLE') return dispatch({ type: 'update-window', id: w.id, patch: { columns: w.columns?.map((c) => (c.binding === old ? { ...c, binding: field } : c)) } });
    const el = childrenOf(w).find((e) => e.id === i.elementId);
    if (el) dispatch({ type: 'update-element', windowId: w.id, elementId: el.id, patch: el.binding === old ? { binding: field } : { text: el.text && renameInText(el.text, old, field), label: el.label === undefined ? undefined : renameInText(el.label, old, field) } });
  };

  /* ── preview, publishing, files ── */
  const preview = async () => {
    if (!version) return;
    if (!readOnly && doc.dirty) { setBusy(t('Saving …')); const ok = await doc.saveNow(); setBusy(null); if (!ok) return; }
    sawPreview();
    setDialog('preview');
  };
  const publish = async () => { (document.activeElement as HTMLElement | null)?.blur?.(); await new Promise((r) => window.setTimeout(r, 0)); if (await doc.saveNow()) setDialog('publish'); };
  // the back button here, the one of the browser, and every other way out: save first
  useEffect(() => { leaving.check = doc.settle; return () => { if (leaving.check === doc.settle) leaving.check = null; }; }, [doc.settle]);
  const exportLayout = () => template && saveFile(`${template.name}.layout.json`, layoutFile(designed(layout), sampleData), 'application/json');
  const importFile = async () => {
    const f = await pickFile('.json,application/json');
    if (!f) return;
    try { dispatch({ type: 'replace-layout', ...importLayout(await f.text()), gesture: '' }); setSelected([]); setPage(1); notify('success', t('Layout imported'), t('Ctrl+Z brings the previous one back.')); } catch (e) { notify('error', t('The file could not be used'), messageOf(e)); }
  };
  const saveBlock: InspectorActions['saveBlock'] = async (w) => {
    const name = await inputDialog({ title: t('Save as block'), text: t('You find it on the left under "My blocks", in every template.'), label: t('Name'), yes: t('Save'), value: w.name || t(sectionName(w)) });
    if (!name) return;
    const { auto: _a, page: _p, ...rest } = designed(layout).windows.find((x) => x.id === w.id) ?? w;
    // the usual colors take on those of the template it is used in, others come along
    const block = recolor({ ...rest, id: 'BLOCK', name: w.name ?? name }, (c) => (c in DEFAULT_COLORS ? undefined : layout.theme?.colors?.[c]));
    try { await api.saveBlock(name, JSON.stringify(block)); loadBlocks(); notify('success', t('Block "{name}" saved', { name })); } catch (e) { notify('error', t('The block could not be saved'), messageOf(e)); }
  };
  /** Stacked elements of older templates keep the place they have on the page. */
  const placeFreely = (windowId: string) => {
    const w = windowOf({ windowId }), node = sheetEl.current?.querySelector(`[data-window="${windowId}"]`)?.getBoundingClientRect();
    if (!w || !node) return;
    dispatch({ type: 'update-items', elements: childrenOf(w).filter((e) => typeof e.x !== 'number' || typeof e.y !== 'number').flatMap((e) => {
      const r = sheetEl.current!.querySelector(`[data-el="${CSS.escape(`${windowId}:${e.id}`).replace(/\\:/g, ':')}"]`)?.getBoundingClientRect();
      return r ? [{ windowId, id: e.id, patch: { x: round2((r.left - node.left) / zoom), y: round2((r.top - node.top) / zoom), width: e.width ?? round2(w.width - 2 * (w.padding ?? 0)) } }] : [];
    }) });
  };

  /* ── menus ── */
  const removeColumn = (windowId: string, col: number) => { const w = windowOf({ windowId }); if (w && (w.columns?.length ?? 0) > 1) dispatch({ type: 'update-window', id: windowId, patch: { columns: w.columns!.filter((_, i) => i !== col) } }); setColumn(null); };
  const canWrite = (el: LayoutElement | undefined): boolean => !!el && el.binding === undefined && (el.type === 'TEXT' || el.type === 'CALLOUT');
  const systemCopy = () => { const text = edit.copy(); if (text && !document.execCommand('copy')) void navigator.clipboard?.writeText(text).catch(() => undefined); };
  const menuItems = (col?: number): MenuItem[] => {
    const any = selected.length > 0, one = selected.length === 1 ? selected[0] : null, w = one ? windowOf(one) : undefined, el = one ? elementOf(one) : undefined, off = readOnly || !any, cols = w?.columns ?? [];
    const setCols = (columns: typeof cols) => w && dispatch({ type: 'update-window', id: w.id, patch: { columns } }), blank = { label: t('New column'), binding: `col${cols.length + 1}`, width: 60 };
    return [
      ...(w?.type === 'TABLE' && !one?.elementId && col !== undefined && !readOnly ? [
        { title: cols[col]?.label || t('Column {n}', { n: col + 1 }) },
        { label: t('Insert a column on the left'), icon: 'columns' as const, run: () => setCols([...cols.slice(0, col), blank, ...cols.slice(col)]) }, { label: t('Insert a column on the right'), icon: 'columns' as const, run: () => setCols([...cols.slice(0, col + 1), blank, ...cols.slice(col + 1)]) },
        { label: t('Move the column left'), icon: 'back' as const, disabled: col === 0, run: () => { const n = [...cols]; [n[col - 1], n[col]] = [n[col], n[col - 1]]; setCols(n); } }, { label: t('Move the column right'), icon: 'arrow' as const, disabled: col >= cols.length - 1, run: () => { const n = [...cols]; [n[col + 1], n[col]] = [n[col], n[col + 1]]; setCols(n); } },
        { label: t('Delete this column'), icon: 'trash' as const, danger: true, disabled: cols.length <= 1, run: () => removeColumn(w.id, col) }, 'line' as const
      ] : []),
      ...(canWrite(el) ? [{ label: t('Change the text'), icon: 'pencil' as const, keys: 'Enter', disabled: readOnly, run: () => setEditKey(`e:${one!.windowId}:${one!.elementId}`) }, 'line' as const] : el?.type === 'IMAGE' ? [{ label: t('Choose a picture'), icon: 'image' as const, disabled: readOnly, run: () => void pickPicture(one!.windowId, one!.elementId!) }, 'line' as const] : []),
      { label: t('Cut'), icon: 'cut', keys: 'Ctrl+X', disabled: off, run: () => { systemCopy(); edit.remove(); } }, { label: t('Copy'), icon: 'copy', keys: 'Ctrl+C', disabled: !any, run: systemCopy }, { label: t('Paste'), icon: 'paste', keys: 'Ctrl+V', disabled: readOnly || !edit.canPaste(), run: () => void edit.paste(null) }, { label: t('Duplicate'), icon: 'duplicate', keys: 'Ctrl+D', disabled: off, run: edit.duplicate },
      ...(any && selected.every((i) => i.elementId) ? ['line' as const, ...(el ? [{ label: t('Copy the look'), icon: 'brush' as const, keys: 'Ctrl+Alt+C', run: edit.copyStyle }] : []), { label: t('Apply the copied look'), icon: 'brush' as const, keys: 'Ctrl+Alt+V', disabled: off || !edit.canPasteStyle, run: edit.pasteStyle }] : []),
      'line',
      { label: t('Bring to front'), icon: 'front', keys: 'Ctrl+Shift+↑', disabled: off, run: () => edit.arrange('front') }, { label: t('Bring forward'), icon: 'arrow-up', keys: 'Ctrl+↑', disabled: off, run: () => edit.arrange('forward') }, { label: t('Send backward'), icon: 'arrow-down', keys: 'Ctrl+↓', disabled: off, run: () => edit.arrange('backward') }, { label: t('Send to back'), icon: 'behind', keys: 'Ctrl+Shift+↓', disabled: off, run: () => edit.arrange('back') },
      'line',
      ...(edit.groupable.length > 1 ? [{ label: t('Group'), icon: 'group' as const, keys: 'Ctrl+G', disabled: readOnly, run: edit.actions.group }] : []), ...(edit.grouped ? [{ label: t('Ungroup'), icon: 'ungroup' as const, keys: 'Ctrl+Shift+G', disabled: readOnly, run: edit.actions.ungroup }] : []),
      ...(w && one?.elementId && !w.auto ? [{ label: t('Select the section'), icon: 'section' as const, keys: 'Esc', run: () => select({ kind: 'window', windowId: w.id }) }] : []),
      ...(w && !one?.elementId ? [{ label: w.locked ? t('Unlock') : t('Lock'), icon: w.locked ? 'unlock' as const : 'lock' as const, disabled: readOnly, run: () => dispatch({ type: 'update-window', id: w.id, patch: { locked: !w.locked || undefined } }) }, { label: t('Save as block'), icon: 'block' as const, disabled: locked, run: () => void saveBlock(w) }] : []),
      { label: t('Select all'), icon: 'select', keys: 'Ctrl+A', run: edit.selectAll }, { label: t('Delete'), icon: 'trash', keys: 'Del', danger: true, disabled: off, run: edit.remove }
    ];
  };

  /* ── keyboard ── */
  const moves = useRef({ at: 0, id: 0 }), onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onKey.current = (e) => {
    if (dialog || somethingOpen()) return;
    const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase(), field = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName), run = (fn: () => void) => { e.preventDefault(); fn(); };
    if (mod && key === 's') return run(() => { (document.activeElement as HTMLElement | null)?.blur?.(); window.setTimeout(() => void doc.saveNow(), 0); });
    if (mod && key === 'p') return run(() => void preview());
    if (mod && key === 'z' && !readOnly) return run(() => dispatch({ type: e.shiftKey ? 'redo' : 'undo', gesture: '' }));
    if (mod && key === 'y' && !readOnly) return run(() => dispatch({ type: 'redo', gesture: '' }));
    if (mod && (key === '0' || key === '1') && !e.altKey) return run(() => fit(key === '0' ? 'page' : 'width'));
    if (mod && (key === '+' || key === '=')) return run(() => zoomTo(zoom * 1.2));
    if (mod && key === '-') return run(() => zoomTo(zoom / 1.2));
    if (field) return;
    if (e.key === 'Escape') {
      if (fill.on) return setFill((f) => ({ ...f, on: false }));
      // from the element to its section, then to nothing
      const w = selection && windowOf(selection);
      return select(selected.length === 1 && selection?.kind === 'element' && w && !w.auto ? { kind: 'window', windowId: selection.windowId } : null);
    }
    if (e.key === '?') return run(() => setDialog('shortcuts'));
    if (e.key === 'PageDown' && page < pages) return run(() => setPage(page + 1));
    if (e.key === 'PageUp' && page > 1) return run(() => setPage(page - 1));
    if (mod && key === 'a') return run(edit.selectAll);
    if (mod && e.altKey && key === 'c') return run(edit.copyStyle);
    if (readOnly) return;
    if (mod && e.altKey && key === 'v') return run(edit.pasteStyle);
    if (mod && key === 'd') return run(edit.duplicate);
    if (mod && key === 'g') return run(e.shiftKey ? edit.actions.ungroup : edit.actions.group);
    const texts = edit.groupable.map(elementOf).filter((x): x is LayoutElement => !!x && (isTextual(x.type) || x.type === 'CALLOUT'));
    if (mod && texts.length && ['b', 'i', 'u'].includes(key)) { const k = key === 'b' ? 'bold' : key === 'i' ? 'italic' : 'underline', on = texts.every((x) => x[k]); return run(() => edit.actions.patchAll({ [k]: on ? undefined : true })); }
    // Ctrl+arrows works on every keyboard; ] and [ need AltGr on German ones
    const up = e.key === 'ArrowUp' || e.key === ']', down = e.key === 'ArrowDown' || e.key === '[';
    if (mod && (up || down) && selected.length) return run(() => edit.arrange(up ? (e.shiftKey ? 'front' : 'forward') : e.shiftKey ? 'back' : 'backward'));
    if (/^Arrow/.test(e.key) && selected.length && !mod) {
      const step = e.shiftKey ? 10 : 1;
      if (e.timeStamp - moves.current.at > 800) moves.current.id += 1; // a pause starts a new undo step
      moves.current.at = e.timeStamp;
      return run(() => edit.nudge(e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0, e.altKey, `nudge:${moves.current.id}`));
    }
    if (e.key === 'Delete' || e.key === 'Backspace') return run(() => (column && selected.length === 1 ? removeColumn(column.windowId, column.col) : edit.remove()));
    if ((e.key === 'Enter' || e.key === 'F2') && selected.length === 1 && canWrite(elementOf(selected[0]))) run(() => setEditKey(`e:${selected[0].windowId}:${selected[0].elementId}`));
  };
  const onCopy = useRef<(e: ClipboardEvent) => void>(() => {}), onPaste = useRef<(e: ClipboardEvent) => void>(() => {});
  const typing = (e: Event) => /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement | null)?.tagName ?? '') || !!window.getSelection()?.toString();
  onCopy.current = (e) => {
    if (dialog || typing(e)) return;
    const text = edit.copy();
    if (!text) return;
    e.clipboardData?.setData('text/plain', text);
    e.preventDefault();
    if (e.type === 'cut') edit.remove();
  };
  onPaste.current = (e) => {
    if (dialog || readOnly || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement | null)?.tagName ?? '')) return;
    const pictures = [...(e.clipboardData?.files ?? [])], text = e.clipboardData?.getData('text/plain') ?? '';
    e.preventDefault();
    if (pictures.length) return void files(pictures);
    if (edit.paste(text || null)) return;
    if (text.trim()) dnd.insert('new-el:TEXT', { text: text.trim().slice(0, 4000), width: Math.min(260, dims.width * 0.5) });
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => onKey.current(e), c = (e: ClipboardEvent) => onCopy.current(e), p = (e: ClipboardEvent) => onPaste.current(e);
    window.addEventListener('keydown', k); window.addEventListener('copy', c); window.addEventListener('cut', c); window.addEventListener('paste', p);
    return () => { window.removeEventListener('keydown', k); window.removeEventListener('copy', c); window.removeEventListener('cut', c); window.removeEventListener('paste', p); };
  }, []);

  const registerSheet = useCallback((n: HTMLDivElement | null) => { sheetEl.current = n; }, []);

  if (doc.failed) return <div className="full-note"><Icon name="error" size={28} /><h2>{t('The template could not be opened')}</h2><p>{doc.failed}</p><span><Button onClick={onBack}>{t('Back to the templates')}</Button><Button kind="primary" icon="refresh" onClick={doc.retry}>{t('Try again')}</Button></span></div>;
  if (!template || !version) return <div className="full-note"><span className="spinner" /><p>{t('The template is being opened …')}</p></div>;

  const inspectorActions: InspectorActions = { select, duplicate: edit.duplicate, remove: edit.remove, arrange: edit.arrange, saveBlock, choosePicture: (w, e) => void pickPicture(w, e), placeFreely, menu: () => menuItems() };
  const one = selected.length === 1 ? selected[0] : null, oneWin = one && windowOf(one), oneEl = one && elementOf(one);
  const info = selected.length > 1 ? t('{n} things selected', { n: selected.length }) : oneWin ? (() => { const s = oneEl ? elementSize(oneEl) : { w: oneWin.width, h: oneWin.height }; return `${oneEl ? elementLabel(oneEl).slice(0, 28) : oneWin.name || t(sectionName(oneWin))}   X ${fmtNumber(toUnit(oneWin.x + (oneEl?.x ?? 0), unit))}  Y ${fmtNumber(toUnit(oneWin.y - pageTop(oneWin, dims.height) + (oneEl?.y ?? 0), unit))}   ${fmtSize(s.w, s.h, unit)}`; })() : '';
  // not for delivery notes, labels and the like; a template without a kind can be an invoice
  const kind = (template.documentType ?? '').toUpperCase(), isInvoice = !kind || kind === 'OTHER' || kind.includes('INVOICE') || !!layout.einvoice?.enabled;
  const tabs: [RightTab, string][] = [['design', 'Design'], ['preview', 'Preview'], ...(isInvoice ? [['einvoice', 'E-invoice'] as [RightTab, string]] : []), ...(locked ? [] : [['api', 'API'] as [RightTab, string]])], current = tabs.some(([k]) => k === tab) ? tab : 'design';
  const draft = versions.find((v) => v.status === 'DRAFT');
  const names = { saved: ['ok', 'Saved'], waiting: ['refresh', 'Saving …'], saving: ['refresh', 'Saving …'], failed: ['warn', 'Not saved'] } as const;

  const actions: CanvasActions = {
    press,
    double: (windowId, elementId) => {
      if (fill.on) return;
      const el = elementId ? elementOf({ windowId, elementId }) : undefined;
      openRight('design');
      if (!el || !elementId) return;
      setSelected([{ windowId, elementId }]); // inside a group, too
      if (readOnly) return;
      if (canWrite(el)) setEditKey(`e:${windowId}:${elementId}`);
      else if (el.type === 'IMAGE' && !el.binding) void pickPicture(windowId, elementId);
      else window.setTimeout(() => document.querySelector<HTMLElement>('.inspector .group:first-of-type input.mono, .inspector .group:first-of-type textarea, .inspector .group:first-of-type .group-body input')?.focus(), 30);
    },
    menu: (at, windowId, elementId, col) => {
      if (windowId) {
        const w = windowOf({ windowId }), item = w?.auto && !elementId ? null : { windowId, elementId };
        if (!item) setSelected([]); else if (!keys.has(elementId ? `e:${windowId}:${elementId}` : `w:${windowId}`)) setSelected(edit.withGroup(item));
      } else setSelected([]);
      setMenu({ ...at, col });
    },
    edited: (windowId, elementId, text) => {
      setEditKey(null);
      const el = elementOf({ windowId, elementId });
      if (!el || text === (el.text ?? '')) return;
      if (!text.trim() && el.type === 'TEXT' && !isBoxed(el)) return dispatch({ type: 'remove-items', items: [{ windowId, elementId }] }); // an empty text would be invisible
      dispatch({ type: 'update-element', windowId, elementId, patch: { text: text || undefined } });
    },
    marquee: edit.selectArea,
    guides: (g) => dispatch({ type: 'set-guides', guides: g }),
    clear: () => setSelected([]),
    resize: (windowId, elementId, r, gesture) => {
      if (!elementId) return dispatch({ type: 'update-window', id: windowId, patch: { ...(r.across ? { x: r.x, width: r.width } : {}), ...(r.down ? { y: r.y, height: r.height } : {}) }, gesture });
      const el = elementOf({ windowId, elementId });
      if (!el) return;
      const fixed = isTextual(el.type) && !(isBoxed(el) && el.height); // the height follows from the text
      const size = el.type === 'LINE' ? (el.orientation === 'vertical' ? { height: r.height } : { width: r.width }) : fixed ? { width: r.width } : { width: r.width, height: r.height };
      if (r.scale !== undefined) {
        const from = resizeStart.current?.gesture === gesture ? resizeStart.current : (resizeStart.current = { gesture, fs: el.fontSize ?? 10 });
        return dispatch({ type: 'update-element', windowId, elementId, patch: { ...size, x: r.x, y: r.y, fontSize: Math.max(4, Math.min(300, Math.round(from.fs * r.scale * 2) / 2)) }, gesture });
      }
      dispatch({ type: 'update-element', windowId, elementId, patch: typeof el.x === 'number' ? { ...size, x: r.x, ...(fixed && !el.rotation ? {} : { y: r.y }) } : size, gesture });
    },
    rotate: (windowId, elementId, angle, gesture) => dispatch({ type: 'update-element', windowId, elementId, patch: { rotation: angle || undefined }, gesture }),
    column: (windowId, col) => { setSelected([{ windowId }]); setColumn({ windowId, col }); openRight('design'); },
    columns: (windowId, columns, gesture) => dispatch({ type: 'update-window', id: windowId, patch: { columns }, gesture }),
    itemHeight: (windowId, h, gesture) => dispatch({ type: 'update-window', id: windowId, patch: { itemHeight: Math.min(h, round2(dims.height / 2)) }, gesture }),
    zoom: zoomTo,
    files: (f, at) => void files(f, at)
  };
  const more: MenuItem[] = [
    { label: t('Name, kind and file name'), icon: 'settings', disabled: locked, run: () => setDialog('settings') }, { label: t('Files'), icon: 'folder', hint: t('Pictures and fonts'), run: () => void showFiles() }, { label: t('Business rules'), icon: 'rules', hint: t('Another template or logo, depending on the data'), run: () => setDialog('rules') }, 'line',
    { label: t('Export the layout'), icon: 'download', run: exportLayout }, { label: t('Import a layout'), icon: 'upload', disabled: readOnly, run: () => void importFile() }, 'line',
    { label: t('Sample data'), icon: 'json', run: () => setDialog('data') }, { label: t('First steps'), icon: 'help', run: () => FirstSteps.show() }, { label: t('Keyboard shortcuts'), icon: 'keyboard', keys: '?', run: () => setDialog('shortcuts') }
  ];

  return (
    <SheetContext.Provider value={sheet}>
      <DndContext sensors={dnd.sensors} onDragStart={() => textCursor.done?.()} onDragMove={dnd.onDragMove} onDragEnd={dnd.onDragEnd} onDragCancel={dnd.onDragCancel}>
        <DragOverlay dropAnimation={null}>{dnd.drag?.chip ? <div className="drag-chip">{dnd.drag.chip}</div> : null}</DragOverlay>
        <header className="toolbar">
          <IconButton icon="back" label={t('All templates')} onClick={onBack} />
          <LogoMark />
          <TemplateName name={template.name} readOnly={locked} onRename={(name) => doc.update({ name })} />
          <VersionMenu versions={versions} current={version} readOnly={locked} onSwitch={(v) => void doc.switchTo(v).then(() => { setSelected([]); setPage(1); })} onHistory={() => setDialog('history')} onCompare={() => setDialog('compare')} onDeleteDraft={() => void doc.deleteDraft()} />
          {!readOnly && <button type="button" className={`save-state ${doc.save}`} disabled={doc.save !== 'failed'} data-tip={doc.save === 'failed' ? t('Click to try again') : undefined} onClick={() => void doc.saveNow()}><Icon name={names[doc.save][0]} size={14} />{t(names[doc.save][1])}</button>}
          {busy && <span className="busy-note"><span className="spinner" />{busy}</span>}
          <span className="spacer" />
          {!readOnly && (
            <>
              <IconButton icon="undo" label={t('Undo')} keys="Ctrl+Z" disabled={!state.past.length} onClick={() => dispatch({ type: 'undo' })} />
              <IconButton icon="redo" label={t('Redo')} keys="Ctrl+Y" disabled={!state.future.length} onClick={() => dispatch({ type: 'redo' })} />
              <IconButton icon="fill" label={t('Fill with a color: choose it, then click things on the page')} active={fill.on} onClick={() => setFill((f) => ({ ...f, on: !f.on }))} />
              <i className="bar-line" />
            </>
          )}
          <Dropdown className="icon-btn" align="end" label={t('More')} tip={t('More')} button={<Icon name="more" />} items={more} />
          <Button icon="preview" tip={t('Creates the real PDF')} keys="Ctrl+P" onClick={() => void preview()}>{t('Preview')}</Button>
          {lock === 'visitor' ? <Button kind="primary" icon="key" onClick={() => setDialog('key')}>{t('Get a free key')}</Button> : lock === 'spent' ? <a className="btn primary" href={contactLink()}><Icon name="mail" />{t('Ask for a full licence')}</a> : readOnly ? <Button kind="primary" icon="pencil" onClick={() => void doc.edit()}>{draft ? t('Open the draft') : t('Edit as new version')}</Button> : <Button kind="publish" icon="rocket" tip={t('Makes this version available to your systems')} onClick={() => void publish()}>{t('Publish')}</Button>}
        </header>

        <div className="studio">
          <nav className="rail" aria-label={t('Panels')} data-keep-editing>
            {LEFT.map(([k, icon, label]) => <button key={k} type="button" className={look.left === k && !fill.on ? 'on' : ''} aria-pressed={look.left === k && !fill.on} onClick={() => { setLook({ left: look.left === k && !fill.on ? null : k }); setFill((f) => ({ ...f, on: false })); }}><Icon name={icon} size={20} />{t(label)}</button>)}
          </nav>
          {fill.on && !readOnly ? (
            <aside className="left-panel" aria-label={t('Fill with a color')}>
              <div className="fill-bar"><h3>{t('Fill with a color')}</h3><p>{t('Choose a color, then click what should get it: a text, a shape, a section, the titles of a table or the empty page.')}</p><ColorPanel value={fill.color} theme={layout.theme} none={t('No color')} onPick={(c) => { setFill({ on: true, color: c }); rememberColor(c); }} /><Button kind="primary" onClick={() => setFill((f) => ({ ...f, on: false }))}>{t('Done')}</Button></div>
            </aside>
          ) : look.left && (
            <aside className="left-panel" data-keep-editing aria-label={t(LEFT.find(([k]) => k === look.left)![2])}>
              {look.left === 'add' ? <AddPanel layout={layout} blocks={blocks} readOnly={readOnly} locked={locked} onInsert={add} onKey={() => setDialog('key')} onNewVersion={() => void doc.edit()} onDeleteBlock={(b) => void api.deleteBlock(b.ID).then(loadBlocks).catch((e) => notify('error', t('The block could not be deleted'), messageOf(e)))} />
                : look.left === 'fields' ? <FieldsPanel layout={layout} sampleData={sampleData} readOnly={readOnly} dispatch={dispatch} onInsert={add} onLocate={locate} onEditData={() => setDialog('data')} onLoadData={() => setDialog('load')} datasets={doc.datasetNames} activeDataset={doc.dataset} onDataset={doc.switchDataset} writing={!!editKey} />
                  : <LayersPanel layout={layout} currentPage={page} selectedKeys={keys} readOnly={readOnly} dispatch={dispatch} onSelect={(item, plus) => { setSelected((old) => (plus ? [...old, item] : [item])); openRight('design'); scrollTo(); }} onMenu={(at, item) => { if (!keys.has(item.elementId ? `e:${item.windowId}:${item.elementId}` : `w:${item.windowId}`)) setSelected([item]); setMenu(at); }} />}
            </aside>
          )}
          <main className="middle">
            {readOnly && (
              <div className={`mode-bar ${lock ?? ''}`}>
                <Icon name="lock" size={15} />
                {lock === 'spent' ? <span>{t('All PDFs of this key are used. You can still look at your templates, but not change them.')}</span> : locked ? <><span>{t('This is an example to look at. With a free key you can change it and create your own.')}</span><button type="button" className="link" onClick={() => setDialog('key')}>{t('Get a free key')}</button><button type="button" className="link" onClick={() => setDialog('insert-key')}>{t('I have a key')}</button></>
                  : <><span>{version.status === 'PUBLISHED' ? t('Version {n} is live and cannot be changed.', { n: version.version }) : t('Version {n} is an earlier version and cannot be changed.', { n: version.version })}</span><button type="button" className="link" onClick={() => void doc.edit()}>{draft ? t('Open the draft (version {n})', { n: draft.version }) : t('Edit as new version')}</button></>}
              </div>
            )}
            <Canvas layout={layout} zoom={zoom} grid={look.grid && !readOnly} outlines={look.outlines} drag={dnd.drag} currentPage={page} painting={fill.on && !readOnly ? () => paint(null) : null} selection={edit.many ? null : selection} selectedKeys={keys} editKey={editKey} readOnly={readOnly} colTarget={column} actions={actions} registerSheet={registerSheet}>
              {!layout.windows.length && !readOnly && !dnd.drag && <EmptyPage onAdd={add} onLoad={() => setDialog('load')} onFields={() => setLook({ left: 'fields' })} hasData={Object.keys((payload as object) ?? {}).length > 0} />}
            </Canvas>
            {!readOnly && <FirstSteps layout={layout} sampleData={sampleData} versions={versions} onFields={() => setLook({ left: 'fields' })} onAdd={() => setLook({ left: 'add' })} onPreview={() => void preview()} onPublish={() => void publish()} />}
          </main>
          {look.right ? (
            <>
              <div className="side-resizer" role="separator" aria-orientation="vertical" aria-label={t('Width of the panel')} onPointerDown={(e) => {
                e.preventDefault();
                const x = e.clientX, w = look.width, move = (ev: PointerEvent) => setLook({ width: Math.min(620, Math.max(290, w + x - ev.clientX)) }), up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); document.body.classList.remove('resizing'); };
                document.body.classList.add('resizing'); window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
              }} />
              <aside className="right-panel" style={{ width: look.width }}>
                <div className="tabs" role="tablist">{tabs.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={current === k} className={current === k ? 'on' : ''} onClick={() => setTab(k)}>{t(label)}</button>)}<span className="spacer" /><IconButton icon="right" size={15} label={t('Hide the panel')} onClick={() => setLook({ right: false })} /></div>
                {current === 'design' ? <Inspector layout={layout} sampleData={sampleData} readOnly={readOnly} dispatch={dispatch} page={page} actions={inspectorActions} selected={selected} selection={selection} column={column?.windowId === selection?.windowId ? column?.col ?? null : null} onColumn={(i) => setColumn(i === null || !selection ? null : { windowId: selection.windowId, col: i })} grouped={edit.grouped} alignTo={edit.alignTo} onAlignTo={edit.setAlignTo} many={edit.actions} locale={doc.locale} onLocale={doc.setLocale} notify={notify} />
                  : current === 'preview' ? <PreviewPane layout={layout} data={payload} locale={doc.locale} onFull={() => void preview()} />
                    : current === 'einvoice' ? <EInvoicePane cfg={layout.einvoice} sampleData={sampleData} readOnly={readOnly} dispatch={dispatch} />
                      : <ApiPane templateName={template.name} sampleData={sampleData} hasPublished={versions.some((v) => v.status === 'PUBLISHED')} einvoiceEnabled={!!layout.einvoice?.enabled} onPublish={() => void publish()} />}
              </aside>
            </>
          ) : <button type="button" className="panel-open" aria-label={t('Show the settings')} data-tip={t('Show the settings')} onClick={() => setLook({ right: true })}><Icon name="left" size={15} /></button>}
        </div>

        <StatusBar layout={layout} currentPage={page} onPage={setPage} dispatch={dispatch} readOnly={readOnly} issues={issues} sampleData={sampleData} onShow={show} onUseField={useField} onGrow={(i) => { const w = layout.windows.find((x) => x.id === i.windowId); if (w) dispatch({ type: 'update-window', id: w.id, patch: startGrowing(w) }); }} selectionInfo={info} names={look.names} onNames={(names2) => setLook({ names: names2 })} grid={look.grid} onGrid={(grid) => setLook({ grid })} outlines={look.outlines} onOutlines={(outlines) => setLook({ outlines })} zoom={zoom} onZoom={zoomTo} onFit={fit} />

        {menu && <ContextMenu at={menu} items={menuItems(menu.col)} onClose={() => setMenu(null)} />}
        {dialog === 'data' && <DataDialog sampleData={sampleData} readOnly={readOnly} dispatch={dispatch} datasets={doc.datasets} active={doc.dataset} onDataset={doc.switchDataset} onDatasets={doc.changeDatasets} onLoad={() => setDialog('load')} onClose={() => setDialog(null)} />}
        {dialog === 'load' && <LoadDataDialog hasData={Object.keys((payload as object) ?? {}).length > 0} onApply={applyData} onClose={() => setDialog(null)} />}
        {dialog === 'preview' && <PreviewDialog versionId={version.ID} layout={layout} sampleData={sampleData} locale={doc.locale} datasets={doc.datasetNames} active={doc.dataset} onDataset={doc.switchDataset} onShow={show} onClose={() => setDialog(null)} demo={!!api.getDemoKey()} />}
        {dialog === 'publish' && <PublishDialog template={template} version={version} sampleData={sampleData} locale={doc.locale} problems={issues} einvoice={layout.einvoice?.enabled ? layout.einvoice : null} onPublish={doc.publish} onShow={show} onApi={() => { setDialog(null); openRight('api'); }} onClose={() => setDialog(null)} />}
        {dialog === 'shortcuts' && <ShortcutsDialog onClose={() => setDialog(null)} />}
        {dialog === 'rules' && <RulesDialog templateId={templateId} templateName={template.name} layout={layout} sampleData={sampleData} readOnly={locked} onClose={() => setDialog(null)} />}
        {dialog === 'settings' && <TemplateSettings template={template} sampleData={sampleData} onSave={doc.update} onClose={() => setDialog(null)} />}
        {dialog === 'history' && <HistoryDialog version={version} onClose={() => setDialog(null)} />}
        {dialog === 'compare' && <CompareDialog template={template} onClose={() => setDialog(null)} />}
        {(dialog === 'key' || dialog === 'insert-key') && <KeyDialog mode={dialog === 'key' ? 'request' : 'insert'} onClose={() => setDialog(null)} />}
        <FilesHost />
      </DndContext>
    </SheetContext.Provider>
  );
}
const resizeStart: { current: { gesture: string; fs: number } | null } = { current: null };

/** The name in the toolbar; a click makes it editable. */
function TemplateName({ name, readOnly, onRename }: { name: string; readOnly: boolean; onRename: (name: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null) return <button type="button" className="doc-name" disabled={readOnly} data-tip={readOnly ? undefined : t('Rename')} onClick={() => setDraft(name)}>{name}</button>;
  return <input className="doc-name" autoFocus value={draft} maxLength={100} aria-label={t('Name of the template')} style={{ width: `${Math.max(12, draft.length + 2)}ch` }} onFocus={(e) => e.target.select()} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setDraft(null); }} onBlur={async () => { const v = draft.trim(); setDraft(null); if (v && v !== name) await onRename(v); }} />;
}
