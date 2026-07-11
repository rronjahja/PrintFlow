import type { Dispatch } from 'react';
import { useEffect, useState } from 'react';
import { nextBinding } from '../utils/data-utils';
import type { EditorAction } from '../core/state';
import type { Layout, LayoutElement, LayoutWindow, Selection } from '../core/types';
import { BARCODE_HINTS, ELEMENT_TYPES, FONT_FAMILIES, layoutPages, SETTABLE_PROPS, QR_VARIANTS, QR_EC_LEVELS, WINDOW_TYPES } from '../core/types';
import { nextElementId, nextWindowId } from '../core/types';
import { ColorPicker } from './ColorPicker';
import type { Theme } from '../core/theme';
import { HintLabel, InfoTip, Num, Row, Txt } from './PanelPrimitives';
import { IconAlignBottom, IconAlignCenterH, IconAlignLeft, IconAlignMiddleV, IconAlignRight, IconAlignTop, IconBackward, IconForward, IconToBack, IconToFront } from './AppIcons';
import { barcodeOptions, FormatField } from './FormatControls';
import { ConditionBuilder, FillEditor, RulesEditor } from './RulesEditor';
import { ColumnsEditor, SubformTemplateEditor } from './TableEditors';

const SHAPE_STYLE_TYPES = ['RECTANGLE', 'ELLIPSE', 'TRIANGLE', 'POLYGON', 'CALLOUT', 'BACKGROUND'];
const NO_BINDING_TYPES = ['PAGE_NUMBER', 'LINE', 'RECTANGLE', 'CURRENT_DATE', 'ELLIPSE', 'TRIANGLE', 'POLYGON', 'ARROW', 'DIVIDER', 'SIGNATURE', 'BACKGROUND', 'PAGE_BORDER'];

/** Proper display names for the add-element buttons (acronyms the generic casing gets wrong). */
const ELEMENT_LABELS: Record<string, string> = {
  QR_CODE: 'QR code',
  BARCODE: 'barcode',
  PAGE_NUMBER: 'page number',
  PAGE_BORDER: 'page border',
  CURRENT_DATE: 'current date'
};

/** Editable, validated element ID. Rejects blanks, invalid chars, and IDs already used in the same window. */
function ElementIdField({ win, el, readOnly, dispatch, onSelect }: {
  win: LayoutWindow;
  el: LayoutElement;
  readOnly: boolean;
  dispatch: Dispatch<EditorAction>;
  onSelect: (s: Selection) => void;
}) {
  const [draft, setDraft] = useState(el.id);
  useEffect(() => { setDraft(el.id); }, [el.id]);

  const siblings = new Set((win.elements ?? []).filter((e) => e.id !== el.id).map((e) => e.id));
  const trimmed = draft.trim();
  const validChars = /^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed);
  const duplicate = siblings.has(trimmed);
  const error = !trimmed
    ? 'ID cannot be empty'
    : !validChars
      ? 'Letters, digits, _ only (start with a letter or _)'
      : duplicate
        ? `"${trimmed}" already exists in this window`
        : null;

  const commit = () => {
    if (error || trimmed === el.id) { setDraft(el.id); return; }
    dispatch({ type: 'rename-element', windowId: win.id, oldId: el.id, newId: trimmed });
    onSelect({ kind: 'element', windowId: win.id, elementId: trimmed });
  };

  return (
    <span className="el-id-field">
      <input
        className={`mono el-id-input${error && draft !== el.id ? ' invalid' : ''}`}
        value={draft}
        disabled={readOnly}
        spellCheck={false}
        title="Rename this element. It must be unique within its window"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          else if (e.key === 'Escape') { setDraft(el.id); (e.target as HTMLInputElement).blur(); }
        }}
      />
      {error && draft !== el.id && <em className="el-id-err">{error}</em>}
    </span>
  );
}
/* ── Element form ───────────────────────────────────────────────────── */
function ElementForm({
  win,
  el,
  theme,
  customFonts = [],
  readOnly,
  dispatch,
  onSelect,
  onPickAsset
}: {
  win: LayoutWindow;
  el: LayoutElement;
  theme?: Theme;
  customFonts?: string[];
  readOnly: boolean;
  dispatch: Dispatch<EditorAction>;
  onSelect: (s: Selection) => void;
  onPickAsset?: () => void;
}) {
  const patch = (p: Partial<LayoutElement>) =>
    dispatch({ type: 'update-element', windowId: win.id, elementId: el.id, patch: p });
  const positioned = typeof el.x === 'number';

  useEffect(() => {
    if (!readOnly && !(typeof el.fontSize === 'number' && el.fontSize >= 5)) {
      patch({ fontSize: 10 });
    }
  }, [el.id, el.fontSize, readOnly]);

  return (
    <div className="pform">
      <button className="linkish" onClick={() => onSelect({ kind: 'window', windowId: win.id })}>
        ← Window {win.id}
      </button>
      <h4 className="el-id-head">
        Element <ElementIdField win={win} el={el} readOnly={readOnly} dispatch={dispatch} onSelect={onSelect} /> · {el.type}
      </h4>
      {el.type === 'TEXT' || el.type === 'PAGE_NUMBER' || el.type === 'CALLOUT' || el.type === 'WATERMARK' ? (
        <Row label="Text"><Txt value={el.text} disabled={readOnly} onChange={(v) => patch({ text: v })} /></Row>
      ) : null}
      {!NO_BINDING_TYPES.includes(el.type) && (
        <Row label="Binding"><Txt value={el.binding} disabled={readOnly} mono placeholder="customer.name" onChange={(v) => patch({ binding: v })} /></Row>
      )}
      {el.type === 'IMAGE' && (
        <>
          <Row label="Asset">
            <span className="color-field">
              <span className="mono" style={{ fontSize: 10 }}>{el.assetId ? el.assetId.slice(0, 8) + '…' : '—'}</span>
              {onPickAsset && <button className="linkish" disabled={readOnly} onClick={onPickAsset}>choose…</button>}
              {el.assetId && <button className="linkish" disabled={readOnly} onClick={() => patch({ assetId: undefined })}>clear</button>}
            </span>
          </Row>
          <Row label="URL"><Txt value={el.url} disabled={readOnly} mono placeholder="https://… (or use an asset)" onChange={(v) => patch({ url: v })} /></Row>
          <Row label="Fit">
            <select value={el.fit ?? 'auto'} disabled={readOnly} onChange={(e) => patch({ fit: e.target.value === 'auto' ? undefined : (e.target.value as LayoutElement['fit']) })}>
              <option value="auto">stretch to box</option>
              <option value="contain">contain</option>
              <option value="cover">cover</option>
            </select>
          </Row>
          <div className="prow2">
            <Row label="W (cm)">
              <Num value={el.width !== undefined ? Math.round((el.width / 28.3465) * 100) / 100 : undefined} disabled={readOnly}
                onChange={(v) => v !== undefined && patch({ width: Math.max(6, Math.round(v * 28.3465)) })} />
            </Row>
            <Row label="H (cm)">
              <Num value={el.height !== undefined ? Math.round((el.height / 28.3465) * 100) / 100 : undefined} disabled={readOnly}
                onChange={(v) => v !== undefined && patch({ height: Math.max(6, Math.round(v * 28.3465)) })} />
            </Row>
          </div>
          <Row label="Size">
            <button className="linkish" disabled={readOnly || !el.assetId} onClick={() => {
              const img = new Image();
              img.onload = () => {
                const PT = 72 / 96;
                let w = img.naturalWidth * PT, h = img.naturalHeight * PT;
                if (!w || !h) return;
                const maxW = win.width - (el.x ?? 0), maxH = win.height - (el.y ?? 0);
                const k = Math.min(1, maxW / w, maxH / h);
                patch({ width: Math.max(6, Math.round(w * k)), height: Math.max(6, Math.round(h * k)) });
              };
              img.src = `/api/v1/assets/${el.assetId}`;
            }}>↺ original size{' '}(fit window)</button>
          </Row>
        </>
      )}
      {el.type === 'BARCODE' && (
        <>
          <Row label="Symbology">
            <select value={el.symbology ?? 'code128'} disabled={readOnly} onChange={(e) => patch({ symbology: e.target.value === 'code128' ? undefined : e.target.value })}>
              {barcodeOptions()}
            </select>
          </Row>
          <p className="barcode-hint">
            <span className="muted">Data format: </span>{BARCODE_HINTS[el.symbology ?? 'code128'] ?? 'Check this symbology’s allowed characters/length.'}
          </p>
          <Row label="Show text">
            <input type="checkbox" checked={el.showText !== false} disabled={readOnly} onChange={(e) => patch({ showText: e.target.checked ? undefined : false })} />
          </Row>
        </>
      )}
      {el.type === 'QR_CODE' && (
        <>
          <Row label="Variant">
            <select value={el.qrVariant ?? 'qr'} disabled={readOnly} onChange={(e) => patch({ qrVariant: e.target.value === 'qr' ? undefined : (e.target.value as LayoutElement['qrVariant']) })}>
              {QR_VARIANTS.map((v) => <option key={v.key} value={v.key}>{v.label}</option>)}
            </select>
          </Row>
          <div className="prow2">
            <Row label={<HintLabel text="Error corr." tip="How much of the code can be damaged or covered and still scan. Higher = more robust but denser (print it bigger). L 7% · M 15% · Q 25% · H 30%. Use H if you place a logo over the QR." />}>
              <select value={el.ecLevel ?? 'M'} disabled={readOnly} onChange={(e) => patch({ ecLevel: e.target.value === 'M' ? undefined : (e.target.value as LayoutElement['ecLevel']) })}>
                {QR_EC_LEVELS.map((l) => <option key={l.key} value={l.key}>{l.label}</option>)}
              </select>
            </Row>
            <Row label={<HintLabel text="Quiet zone" tip="The blank margin around the code (in modules — the small square units). Scanners need it to find the code; 4 is the standard, 0 removes it. If a printed code won't scan, too small a quiet zone is a common cause." />}>
              <Num value={el.margin} disabled={readOnly} min={0} onChange={(v) => patch({ margin: v })} />
            </Row>
          </div>
        </>
      )}
      {SHAPE_STYLE_TYPES.includes(el.type) && (
        <>
          <FillEditor value={el.fill} theme={theme} readOnly={readOnly} onChange={(v) => patch({ fill: v })} />
          {el.type !== 'BACKGROUND' && (
            <>
              <div className="prow2">
                <Row label="Border pt"><Num value={el.borderWidth ?? (el.type === 'RECTANGLE' ? 1 : 0)} disabled={readOnly} onChange={(v) => patch({ borderWidth: v })} /></Row>
                {(el.type === 'RECTANGLE' || el.type === 'CALLOUT') ? (
                  <Row label="Radius"><Num value={el.cornerRadius} disabled={readOnly} onChange={(v) => patch({ cornerRadius: v })} /></Row>
                ) : <span />}
              </div>
              <Row label="Border color">
                <ColorPicker value={el.borderColor} theme={theme} disabled={readOnly} onChange={(v) => patch({ borderColor: v })} />
              </Row>
              <Row label="Border style">
                <select value={el.borderStyle ?? 'solid'} disabled={readOnly} onChange={(e) => patch({ borderStyle: e.target.value === 'solid' ? undefined : (e.target.value as LayoutElement['borderStyle']) })}>
                  <option>solid</option><option>dashed</option><option>dotted</option>
                </select>
              </Row>
            </>
          )}
        </>
      )}
      {(el.type === 'TRIANGLE' || el.type === 'ARROW') && (
        <Row label="Direction">
          <select value={el.direction ?? (el.type === 'ARROW' ? 'right' : 'up')} disabled={readOnly} onChange={(e) => patch({ direction: e.target.value as LayoutElement['direction'] })}>
            <option>up</option><option>down</option><option>left</option><option>right</option>
          </select>
        </Row>
      )}
      {el.type === 'POLYGON' && (
        <div className="prow2">
          <Row label="Sides"><Num value={el.sides ?? 6} disabled={readOnly} min={3} onChange={(v) => patch({ sides: v })} /></Row>
          <Row label="Rotate°"><Num value={el.rotation} disabled={readOnly} onChange={(v) => patch({ rotation: v })} /></Row>
        </div>
      )}
      {el.type === 'ARROW' && (
        <div className="prow2">
          <Row label="Shaft pt"><Num value={el.thickness} disabled={readOnly} onChange={(v) => patch({ thickness: v })} /></Row>
          <Row label="Head pt"><Num value={el.headSize} disabled={readOnly} onChange={(v) => patch({ headSize: v })} /></Row>
        </div>
      )}
      {el.type === 'DIVIDER' && (
        <>
          <div className="prow2">
            <Row label="Line pt"><Num value={el.thickness ?? 1} disabled={readOnly} onChange={(v) => patch({ thickness: v })} /></Row>
            <Row label="Style">
              <select value={el.lineStyle ?? 'solid'} disabled={readOnly} onChange={(e) => patch({ lineStyle: e.target.value === 'solid' ? undefined : (e.target.value as LayoutElement['lineStyle']) })}>
                <option>solid</option><option>dashed</option><option>dotted</option><option>double</option>
              </select>
            </Row>
          </div>
          <Row label="Label bg">
            <ColorPicker value={el.labelBackground} theme={theme} disabled={readOnly} clearLabel="paper" onChange={(v) => patch({ labelBackground: v })} />
          </Row>
        </>
      )}
      {el.type === 'CALLOUT' && (
        <div className="prow2">
          <Row label="Accent">
            <ColorPicker value={el.accentColor} theme={theme} disabled={readOnly} onChange={(v) => patch({ accentColor: v })} />
          </Row>
          <Row label="Pad pt"><Num value={el.padding ?? 8} disabled={readOnly} onChange={(v) => patch({ padding: v })} /></Row>
        </div>
      )}
      {el.type === 'WATERMARK' && (
        <div className="prow2">
          <Row label="Angle°"><Num value={el.angle ?? -30} disabled={readOnly} onChange={(v) => patch({ angle: v })} /></Row>
          <Row label="Full page">
            <input type="checkbox" checked={!!el.fullPage} disabled={readOnly} onChange={(e) => patch({ fullPage: e.target.checked || undefined })} />
          </Row>
        </div>
      )}
      {el.type === 'SIGNATURE' && (
        <>
          <div className="prow2">
            <Row label="Date line">
              <input type="checkbox" checked={!!el.showDate} disabled={readOnly} onChange={(e) => patch({ showDate: e.target.checked || undefined })} />
            </Row>
            <Row label="Date label"><Txt value={el.dateLabel} disabled={readOnly} placeholder="Date" onChange={(v) => patch({ dateLabel: v })} /></Row>
          </div>
          <Row label="Label color">
            <ColorPicker value={el.labelColor} theme={theme} disabled={readOnly} onChange={(v) => patch({ labelColor: v })} />
          </Row>
        </>
      )}
      {el.type === 'PAGE_BORDER' && (
        <>
          <div className="prow2">
            <Row label="Inset pt"><Num value={el.inset ?? 12} disabled={readOnly} onChange={(v) => patch({ inset: v })} /></Row>
            <Row label="Border pt"><Num value={el.borderWidth ?? 1} disabled={readOnly} onChange={(v) => patch({ borderWidth: v })} /></Row>
          </div>
          <Row label="Border color">
            <ColorPicker value={el.borderColor} theme={theme} disabled={readOnly} onChange={(v) => patch({ borderColor: v })} />
          </Row>
          <div className="prow2">
            <Row label="Style">
              <select value={el.borderStyle ?? 'solid'} disabled={readOnly} onChange={(e) => patch({ borderStyle: e.target.value === 'solid' ? undefined : (e.target.value as LayoutElement['borderStyle']) })}>
                <option>solid</option><option>dashed</option><option>dotted</option><option>double</option>
              </select>
            </Row>
            <Row label="Radius"><Num value={el.cornerRadius} disabled={readOnly} onChange={(v) => patch({ cornerRadius: v })} /></Row>
          </div>
        </>
      )}
      {(SHAPE_STYLE_TYPES.includes(el.type) || el.type === 'ARROW' || el.type === 'WATERMARK' || el.type === 'IMAGE') && (
        <Row label="Opacity">
          <input type="range" min={0} max={1} step={0.05} value={el.opacity ?? 1} disabled={readOnly}
            onChange={(e) => patch({ opacity: Number(e.target.value) === 1 ? undefined : Number(e.target.value) })} />
          <span className="muted" style={{ fontSize: 11 }}>{Math.round((el.opacity ?? 1) * 100)}%</span>
        </Row>
      )}
      <Row label="Label"><Txt value={el.label} disabled={readOnly} onChange={(v) => patch({ label: v })} /></Row>
      <FormatField type={el.type} f={el} readOnly={readOnly} patch={patch} />
      {['TEXT', 'PAGE_NUMBER', 'CURRENT_DATE'].includes(el.type) && (
        <Row label="Font">
          <select value={el.fontFamily ?? 'Helvetica'} disabled={readOnly} onChange={(e) => patch({ fontFamily: e.target.value === 'Helvetica' ? undefined : e.target.value })}>
            {FONT_FAMILIES.map((f) => <option key={f}>{f}</option>)}
            {customFonts.map((f) => <option key={f} value={f}>{f} (custom)</option>)}
          </select>
        </Row>
      )}
      <div className="prow2">
        <Row label="Font pt"><Num value={el.fontSize ?? 10} disabled={readOnly} min={5} max={200} step={1} onChange={(v) => patch({ fontSize: v ?? 10 })} /></Row>
        <Row label="Align">
          <select value={el.alignment ?? 'left'} disabled={readOnly} onChange={(e) => patch({ alignment: e.target.value === 'left' ? undefined : (e.target.value as LayoutElement['alignment']) })}>
            <option>left</option>
            <option>center</option>
            <option>right</option>
          </select>
        </Row>
      </div>
      <div className="prow2">
        <Row label="Bold">
          <input type="checkbox" checked={!!el.bold} disabled={readOnly} onChange={(e) => patch({ bold: e.target.checked || undefined })} />
        </Row>
        <Row label="Italic">
          <input type="checkbox" checked={!!el.italic} disabled={readOnly} onChange={(e) => patch({ italic: e.target.checked || undefined })} />
        </Row>
      </div>
      {el.type !== 'BACKGROUND' && (
        <Row label="Color">
          <ColorPicker value={el.color} theme={theme} disabled={readOnly} clearLabel="default" onChange={(v) => patch({ color: v })} />
        </Row>
      )}
      {el.type === 'LINE' && (
        <>
          <div className="prow2">
            <Row label="Line style">
              <select value={el.lineStyle ?? el.borderStyle ?? 'solid'} disabled={readOnly}
                onChange={(e) => patch({ lineStyle: e.target.value === 'solid' ? undefined : (e.target.value as LayoutElement['lineStyle']), borderStyle: undefined })}>
                <option>solid</option><option>dashed</option><option>dotted</option><option>double</option>
              </select>
            </Row>
            <Row label="Direction">
              <select value={el.orientation ?? 'horizontal'} disabled={readOnly}
                onChange={(e) => patch({ orientation: e.target.value === 'horizontal' ? undefined : 'vertical' })}>
                <option>horizontal</option><option>vertical</option>
              </select>
            </Row>
          </div>
          <Row label="Line pt"><Num value={el.thickness ?? el.height ?? 1} disabled={readOnly} onChange={(v) => patch({ thickness: v })} /></Row>
        </>
      )}
      <Row label="Position">
        <select
          value={positioned ? 'absolute' : 'stacked'}
          disabled={readOnly}
          onChange={(e) =>
            e.target.value === 'stacked'
              ? patch({ x: undefined, y: undefined, width: undefined, height: undefined })
              : patch({ x: 0, y: 0 })
          }
        >
          <option value="stacked">stacked (top to bottom)</option>
          <option value="absolute">absolute (x/y in pt)</option>
        </select>
      </Row>
      {positioned && (
        <>
          <div className="prow2">
            <Row label="X-axis"><Num value={el.x} disabled={readOnly} onChange={(v) => patch({ x: v ?? 0 })} /></Row>
            <Row label="Y-axis"><Num value={el.y} disabled={readOnly} onChange={(v) => patch({ y: v ?? 0 })} /></Row>
          </div>
          <div className="prow2">
            <Row label="Width"><Num value={el.width} disabled={readOnly} onChange={(v) => patch({ width: v })} /></Row>
            <Row label="Height"><Num value={el.height} disabled={readOnly} onChange={(v) => patch({ height: v })} /></Row>
          </div>
        </>
      )}
      <Row label="Visible if">
        <Txt value={el.visibleIf} disabled={readOnly} mono placeholder="discount > 0" onChange={(v) => patch({ visibleIf: v })} />
      </Row>
      {!readOnly && <ConditionBuilder onApply={(expr) => patch({ visibleIf: expr })} />}
      <RulesEditor
        rules={el.rules}
        settable={[...SETTABLE_PROPS]}
        theme={theme}
        readOnly={readOnly}
        onChange={(rules) => patch({ rules })}
      />
      {positioned && (
        <Row label="Align">
          <span className="align-row">
            <button title="Align left" disabled={readOnly} onClick={() => patch({ x: 0 })}><IconAlignLeft /></button>
            <button title="Center horizontally" disabled={readOnly} onClick={() => patch({ x: Math.max(0, Math.round((win.width - (el.width ?? 0)) / 2)) })}><IconAlignCenterH /></button>
            <button title="Align right" disabled={readOnly} onClick={() => {
              const w = el.width ?? (el.text || el.label ? String(el.text || el.label).length * (el.fontSize ?? 10) * 0.6 : 60);
              patch({ x: Math.max(0, Math.round(win.width - w)) });
            }}><IconAlignRight /></button>
            <button title="Align top" disabled={readOnly} onClick={() => patch({ y: 0 })}><IconAlignTop /></button>
            <button title="Center vertically" disabled={readOnly} onClick={() => patch({ y: Math.max(0, Math.round((win.height - (el.height ?? (el.fontSize ?? 10) * 1.2)) / 2)) })}><IconAlignMiddleV /></button>
            <button title="Align bottom" disabled={readOnly} onClick={() => patch({ y: Math.max(0, Math.round(win.height - (el.height ?? (el.fontSize ?? 10) * 1.2))) })}><IconAlignBottom /></button>
          </span>
        </Row>
      )}
      <Row label="Arrange">
        <span className="arrange-row">
          <button title="Send to back" disabled={readOnly} onClick={() => dispatch({ type: 'element-z', windowId: win.id, elementId: el.id, to: 'back' })}><IconToBack /></button>
          <button title="Send backward" disabled={readOnly} onClick={() => dispatch({ type: 'reorder-element', windowId: win.id, elementId: el.id, direction: -1 })}><IconBackward /></button>
          <button title="Bring forward" disabled={readOnly} onClick={() => dispatch({ type: 'reorder-element', windowId: win.id, elementId: el.id, direction: 1 })}><IconForward /></button>
          <button title="Bring to front" disabled={readOnly} onClick={() => dispatch({ type: 'element-z', windowId: win.id, elementId: el.id, to: 'front' })}><IconToFront /></button>
        </span>
      </Row>
      <div className="btn-row">
        <button
          disabled={readOnly}
          onClick={() => {
            const newId = nextElementId(win, el.type);
            dispatch({ type: 'duplicate-element', windowId: win.id, elementId: el.id, newId });
            onSelect({ kind: 'element', windowId: win.id, elementId: newId });
          }}
        >
          Duplicate
        </button>
        <button
          className="danger"
          disabled={readOnly}
          onClick={() => {
            dispatch({ type: 'remove-element', windowId: win.id, elementId: el.id });
            onSelect({ kind: 'window', windowId: win.id });
          }}
        >
          Delete element
        </button>
      </div>
    </div>
  );
}

/* ── Window form ────────────────────────────────────────────────────── */
function WindowForm({
  layout,
  win,
  readOnly,
  dispatch,
  onSelect,
  onSaveBlock
}: {
  layout: Layout;
  win: LayoutWindow;
  readOnly: boolean;
  dispatch: Dispatch<EditorAction>;
  onSelect: (s: Selection) => void;
  onSaveBlock?: (name: string, windowJson: string) => void;
}) {
  const pageDimsOf = (l: Layout) => {
    const f = l.page?.format === 'LETTER' ? { width: 612, height: 792 } : { width: 595, height: 842 };
    return l.page?.orientation === 'landscape' ? { width: f.height, height: f.width } : f;
  };
  const pd = pageDimsOf(layout);
  const patch = (p: Partial<LayoutWindow>) => dispatch({ type: 'update-window', id: win.id, patch: p });
  return (
    <div className="pform">
      <h4>
        Window <span className="mono">{win.id}</span>
      </h4>
      <Row label="Name"><Txt value={win.name} disabled={readOnly} onChange={(v) => patch({ name: v })} /></Row>
      <Row label="Type">
        <select value={win.type} disabled={readOnly} onChange={(e) => patch({ type: e.target.value as LayoutWindow['type'] })}>
          {WINDOW_TYPES.map((t) => <option key={t}>{t}</option>)}
        </select>
      </Row>
      <div className="prow2">
        <Row label="X-axis"><Num value={win.x} disabled={readOnly} onChange={(v) => patch({ x: v ?? 0 })} /></Row>
        <Row label="Y-axis"><Num value={win.y} disabled={readOnly} onChange={(v) => patch({ y: v ?? 0 })} /></Row>
      </div>
      <div className="prow2">
        <Row label="Width"><Num value={win.width} disabled={readOnly} min={10} onChange={(v) => patch({ width: v ?? 10 })} /></Row>
        <Row label="Height"><Num value={win.height} disabled={readOnly} min={10} onChange={(v) => patch({ height: v ?? 10 })} /></Row>
      </div>
      <div className="prow2">
        <Row label="Page">
          <select
            value={win.repeatOnEveryPage ? 'all' : String(win.page ?? 1)}
            disabled={readOnly}
            onChange={(e) => {
              if (e.target.value === 'all') patch({ repeatOnEveryPage: true, page: undefined });
              else patch({ repeatOnEveryPage: undefined, page: Number(e.target.value) === 1 ? undefined : Number(e.target.value) });
            }}
          >
            {Array.from({ length: layoutPages(layout) }, (_, i) => (
              <option key={i + 1} value={String(i + 1)}>{i + 1}</option>
            ))}
            <option value="all">every page</option>
          </select>
        </Row>
        <Row label="Locked">
          <input type="checkbox" checked={!!win.locked} disabled={readOnly} onChange={(e) => patch({ locked: e.target.checked || undefined })} />
        </Row>
      </div>
      {!readOnly && (
        <Row label="Align">
          <span className="align-btns">
            <button title="Left" onClick={() => patch({ x: 0 })}>⇤</button>
            <button title="Center" onClick={() => patch({ x: Math.round((pd.width - win.width) / 2) })}>⇹</button>
            <button title="Right" onClick={() => patch({ x: pd.width - win.width })}>⇥</button>
            <button title="Top" onClick={() => patch({ y: 0 })}>⤒</button>
            <button title="Middle" onClick={() => patch({ y: Math.round((pd.height - win.height) / 2) })}>⇳</button>
            <button title="Bottom" onClick={() => patch({ y: pd.height - win.height })}>⤓</button>
          </span>
        </Row>
      )}
      <Row label="Visible if">
        <Txt value={win.visibleIf} disabled={readOnly} mono placeholder="status == 'paid'" onChange={(v) => patch({ visibleIf: v })} />
      </Row>
      <RulesEditor
        rules={win.rules}
        settable={['visible', 'x', 'y', 'width', 'height', 'background', 'borderColor', 'borderWidth', 'cornerRadius', 'opacity']}
        theme={layout.theme}
        readOnly={readOnly}
        onChange={(rules) => patch({ rules })}
      />
      <Row label="Background">
        <span className="color-field">
          <ColorPicker value={win.background} theme={layout.theme} disabled={readOnly} onChange={(v) => patch({ background: v })} />
          {win.background && <button className="linkish" disabled={readOnly} onClick={() => patch({ background: undefined })}>none</button>}
        </span>
      </Row>
      <div className="prow2">
        <Row label="Border pt"><Num value={win.borderWidth} disabled={readOnly} onChange={(v) => patch({ borderWidth: v || undefined })} /></Row>
        <Row label="Padding"><Num value={win.padding} disabled={readOnly} onChange={(v) => patch({ padding: v || undefined })} /></Row>
      </div>
      {win.borderWidth ? (
        <Row label="Border color">
          <span className="color-field">
            <ColorPicker value={win.borderColor} theme={layout.theme} disabled={readOnly} onChange={(v) => patch({ borderColor: v })} />
          </span>
        </Row>
      ) : null}

      {win.type === 'SUBFORM' ? (
        <>
          <Row label={<HintLabel text="Items binding" tip="Bind to an array. The child template below repeats once per item, and each child binding resolves relative to the item (e.g. material → item.material)." />}><Txt value={win.binding} disabled={readOnly} mono placeholder="positions" onChange={(v) => patch({ binding: v })} /></Row>
          <div className="prow2">
            <Row label="Grow">
              <input type="checkbox" checked={!!win.grow} disabled={readOnly} title="Flow items onto continuation pages" onChange={(e) => patch({ grow: e.target.checked || undefined })} />
            </Row>
            <Row label="Item pt"><Num value={win.itemHeight} disabled={readOnly} min={5} onChange={(v) => patch({ itemHeight: v || undefined })} /></Row>
          </div>
          <Row label="Separator">
            <input type="checkbox" checked={!!win.itemSeparator} disabled={readOnly} title="Draw a divider under each item" onChange={(e) => patch({ itemSeparator: e.target.checked || undefined })} />
          </Row>
          <SubformTemplateEditor win={win} readOnly={readOnly} onSelect={onSelect} dispatch={dispatch} layout={layout} />
        </>
      ) : win.type === 'TABLE' ? (
        <>
          <Row label="Rows binding"><Txt value={win.binding} disabled={readOnly} mono placeholder="items" onChange={(v) => patch({ binding: v })} /></Row>
          <div className="prow2">
            <Row label="Grow">
              <input type="checkbox" checked={!!win.grow} disabled={readOnly} title="Flow rows onto continuation pages" onChange={(e) => patch({ grow: e.target.checked || undefined })} />
            </Row>
            <Row label="Row height pt"><Num value={win.rowHeight ?? 16} disabled={readOnly} min={5} max={500} step={1} onChange={(v) => patch({ rowHeight: v ?? 16 })} /></Row>
          </div>
          <div className="prow2">
            <Row label="Wrap text">
              <input type="checkbox" checked={win.wrap !== false} disabled={readOnly} title="Cells wrap to multiple lines and the row grows to fit (Min row pt is the floor)" onChange={(e) => patch({ wrap: e.target.checked ? undefined : false })} />
            </Row>
            <Row label="Repeat header">
              <input type="checkbox" checked={!!win.repeatHeader} disabled={readOnly} onChange={(e) => patch({ repeatHeader: e.target.checked || undefined })} />
            </Row>
          </div>
          <ColumnsEditor win={win} readOnly={readOnly} dispatch={dispatch} />
        </>
      ) : (
        <div className="el-list">
          <div className="cols-head"><span>Elements</span></div>
          {(win.elements ?? []).map((el) => (
            <button key={el.id} className="el-item" onClick={() => onSelect({ kind: 'element', windowId: win.id, elementId: el.id })}>
              <span className="mono">{el.id}</span>
              <span className="muted">{el.type}{el.binding ? ` · {${el.binding}}` : ''}</span>
            </button>
          ))}
          {!readOnly && (
            <div className="el-add">
              {ELEMENT_TYPES.map((t) => (
                <button
                  key={t}
                  onClick={() => {
                    const binding = t === 'LINE' || t === 'PAGE_NUMBER' ? undefined : nextBinding(layout, { type: t });
                    const el: LayoutElement = {
                      id: nextElementId(win, t),
                      type: t,
                      ...(binding ? { binding } : {}),
                      ...(t === 'TEXT' ? { fontSize: 10 } : {}),
                      ...(t === 'LINE' ? { width: Math.min(120, win.width), height: 1 } : {}),
                      ...(t === 'PAGE_NUMBER' ? { text: 'Page {{page}} of {{pages}}' } : {})
                    };
                    dispatch({ type: 'add-element', windowId: win.id, element: el });
                    onSelect({ kind: 'element', windowId: win.id, elementId: el.id });
                  }}
                >
                  + {ELEMENT_LABELS[t] ?? t.toLowerCase().replace(/_/g, ' ')}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="btn-row">
        <button
          disabled={readOnly}
          onClick={() => {
            const newId = nextWindowId(layout);
            dispatch({ type: 'duplicate-window', id: win.id, newId });
            onSelect({ kind: 'window', windowId: newId });
          }}
        >
          Duplicate
        </button>
        {onSaveBlock && (
          <button
            onClick={() => {
              const name = window.prompt('Block name:', win.name || win.type);
              if (name) onSaveBlock(name, JSON.stringify({ ...win, id: 'BLOCK', page: undefined }));
            }}
            title="Save this window as a reusable block"
          >
            Save as block
          </button>
        )}
        <button
          className="danger"
          disabled={readOnly}
          onClick={() => {
            dispatch({ type: 'remove-window', id: win.id });
            onSelect(null);
          }}
        >
          Delete window
        </button>
      </div>
    </div>
  );
}

/* ── Panel ──────────────────────────────────────────────────────────── */
export function PropertiesPanel({
  layout,
  selection,
  readOnly,
  dispatch,
  onSelect,
  onSaveBlock,
  onPickAsset,
  moveSheet,
  onMoveSheet
}: {
  layout: Layout;
  selection: Selection;
  readOnly: boolean;
  dispatch: Dispatch<EditorAction>;
  onSelect: (s: Selection) => void;
  onSaveBlock?: (name: string, windowJson: string) => void;
  onPickAsset?: () => void;
  moveSheet?: boolean;
  onMoveSheet?: (v: boolean) => void;
}) {
  const win = selection ? layout.windows.find((w) => w.id === selection.windowId) : undefined;
  const el =
    selection?.kind === 'element' && win
      ? win.elements?.find((e) => e.id === selection.elementId)
      : undefined;

  if (el && win) return <ElementForm win={win} el={el} theme={layout.theme} customFonts={(layout.fonts ?? []).map((f) => f.name)} readOnly={readOnly} dispatch={dispatch} onSelect={onSelect} onPickAsset={onPickAsset} />;
  if (win) return <WindowForm layout={layout} win={win} readOnly={readOnly} dispatch={dispatch} onSelect={onSelect} onSaveBlock={onSaveBlock} />;

  return (
    <div className="pform">
      <h4>Page</h4>
      <Row label="Format">
        <select
          value={layout.page.format}
          disabled={readOnly}
          onChange={(e) => dispatch({ type: 'set-page', page: { ...layout.page, format: e.target.value as Layout['page']['format'] } })}
        >
          <option>A4</option>
          <option>LETTER</option>
        </select>
      </Row>
      <Row label="Orientation">
        <select
          value={layout.page.orientation ?? 'portrait'}
          disabled={readOnly}
          onChange={(e) => dispatch({ type: 'set-page', page: { ...layout.page, orientation: e.target.value as 'portrait' | 'landscape' } })}
        >
          <option>portrait</option>
          <option>landscape</option>
        </select>
      </Row>
      <div className="cols-head cols-head-tip" style={{ marginTop: 12 }}>
        <span>Canvas size</span>
        <InfoTip tip="Total length of each ruler axis in pt, measured from the 0 origin at the far-left/top corner so this matches the numbers on the rulers. Working area only; it does not change the PDF page size." />
      </div>
      <div className="prow2">
        <Row label="X length">
          <Num value={(layout.page.canvasWidth ?? 750) + (layout.page.sheetX ?? 250)} disabled={readOnly} min={200} suffix="pt"
            onChange={(v) => dispatch({ type: 'set-page', page: { ...layout.page, canvasWidth: v ? Math.max(50, v - (layout.page.sheetX ?? 250)) : undefined } })} />
        </Row>
        <Row label="Y length">
          <Num value={(layout.page.canvasHeight ?? 900) + (layout.page.sheetY ?? 0)} disabled={readOnly} min={200} suffix="pt"
            onChange={(v) => dispatch({ type: 'set-page', page: { ...layout.page, canvasHeight: v ? Math.max(50, v - (layout.page.sheetY ?? 0)) : undefined } })} />
        </Row>
      </div>
      <div className="cols-head cols-head-tip" style={{ marginTop: 12 }}>
        <span>Sheet position</span>
        <InfoTip tip="Where the sheet's top-left corner sits on the workspace, in pt. Turn on “Move sheet” to drag it, or type exact X/Y here. Designer view only. It does not change the PDF." />
      </div>
      <div className="prow2">
        <Row label="X-axis">
          <Num value={layout.page.sheetX ?? 250} disabled={readOnly} min={0} suffix="pt"
            onChange={(v) => dispatch({ type: 'set-page', page: { ...layout.page, sheetX: v === 250 ? undefined : v } })} />
        </Row>
        <Row label="Y-axis">
          <Num value={layout.page.sheetY ?? 0} disabled={readOnly} min={0} suffix="pt"
            onChange={(v) => dispatch({ type: 'set-page', page: { ...layout.page, sheetY: v || undefined } })} />
        </Row>
      </div>
      {onMoveSheet && (
        <label className="prow-check" title="Drag the sheet on the workspace to reposition it">
          <input type="checkbox" checked={!!moveSheet} disabled={readOnly} onChange={(e) => onMoveSheet(e.target.checked)} />
          <span>Move sheet (drag to reposition)</span>
        </label>
      )}
      <p className="panel-hint">Select a window on the sheet to edit it, or drag one in from the palette.</p>
    </div>
  );
}
