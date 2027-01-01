/** Types mirroring the backend layout schema (srv/lib/layout-validator.js + samples). */

export const PAGE_FORMATS: Record<string, { width: number; height: number }> = {
  A4: { width: 595, height: 842 },
  LETTER: { width: 612, height: 792 }
};

export const WINDOW_TYPES = [
  'HEADER',
  'TABLE',
  'TOTALS',
  'FOOTER',
  'SUBFORM',
  'FREE_SECTION'
] as const;
export type WindowType = (typeof WINDOW_TYPES)[number];

export const ELEMENT_TYPES = [
  'TEXT',
  'IMAGE',
  'LINE',
  'RECTANGLE',
  'ELLIPSE',
  'TRIANGLE',
  'POLYGON',
  'ARROW',
  'DIVIDER',
  'CALLOUT',
  'WATERMARK',
  'SIGNATURE',
  'BACKGROUND',
  'PAGE_BORDER',
  'CURRENT_DATE',
  'QR_CODE',
  'BARCODE',
  'PAGE_NUMBER'
] as const;
export type ElementType = (typeof ELEMENT_TYPES)[number];

/** Text transforms. */
export const TEXT_FORMATS = [
  { key: 'text', label: 'Plain text' },
  { key: 'uppercase', label: 'UPPERCASE' },
  { key: 'lowercase', label: 'lowercase' },
  { key: 'capitalize', label: 'Capitalize Words' }
];

/** Date & time presets (locale-aware via the field's Locale). */
export const DATE_FORMATS = [
  { key: 'date', label: 'Short (08.07.2026)' },
  { key: 'date_medium', label: 'Medium (Jul 8, 2026)' },
  { key: 'date_long', label: 'Long (8 July 2026)' },
  { key: 'date_full', label: 'Full (Wed, 8 July 2026)' },
  { key: 'date_iso', label: 'ISO (2026-07-08)' },
  { key: 'month_year', label: 'Month & year (July 2026)' },
  { key: 'weekday', label: 'Weekday (Wednesday)' },
  { key: 'datetime', label: 'Date + time' },
  { key: 'datetime_long', label: 'Long date + time' },
  { key: 'time', label: 'Time (2:30 PM)' },
  { key: 'time_long', label: 'Time with seconds' }
];

/** Numeric categories — each exposes explicit decimals/separators/symbol controls. */
export const NUMBER_FORMATS = [
  { key: 'number', label: 'Number' },
  { key: 'currency', label: 'Currency' },
  { key: 'percent', label: 'Percent' }
];

/** Keys that are numeric (show the decimals/separator/symbol controls). Includes legacy keys. */
export const NUMERIC_FORMAT_KEYS = new Set([
  'number', 'currency', 'percent', 'percentage',
  'number_0', 'number_1', 'number_2', 'integer', 'currency_code', 'accounting', 'scientific'
]);

/**
 * What kind of formatting a given element/column type supports:
 *  'none'  → no Format control at all (barcodes, images, shapes, lines, checkboxes…)
 *  'date'  → only date/time formats (a dedicated date element)
 *  'value' → full catalog: text, date, number/currency/percent (generic bound text)
 */
export function formatKind(type: string): 'none' | 'date' | 'value' {
  if ([
    'BARCODE', 'QR_CODE', 'IMAGE', 'LINE', 'RECTANGLE', 'ELLIPSE', 'TRIANGLE', 'POLYGON',
    'ARROW', 'DIVIDER', 'CALLOUT', 'WATERMARK', 'SIGNATURE', 'BACKGROUND', 'PAGE_BORDER'
  ].includes(type)) return 'none';
  if (type === 'CURRENT_DATE') return 'date';
  return 'value';
}

/** Separator choices for the number-format controls. */
export const THOUSANDS_SEPS = [
  { key: 'none', label: 'none (1234.5)' },
  { key: ',', label: 'comma (1,234.5)' },
  { key: '.', label: 'dot (1.234,5)' },
  { key: 'space', label: 'space (1 234.5)' },
  { key: "'", label: "apostrophe (1'234.5)" }
];
export const DECIMAL_SEPS = [
  { key: '.', label: 'dot (0.00)' },
  { key: ',', label: 'comma (0,00)' }
];

/** Curated currency symbols for the dropdown — common European first, then a few others, then Other. */
export const CURRENCY_SYMBOLS = [
  { symbol: '€', label: '€ - Euro' },
  { symbol: '$', label: '$ - Dollar' },
  { symbol: '£', label: '£ - Pound' },
  { symbol: 'CHF', label: 'CHF - Franc' },
  { symbol: '¥', label: '¥ - Yen' },
  { symbol: 'kr', label: 'kr - Krona/Krone' },
  { symbol: 'zł', label: 'zł - Złoty' }
];

/** Flat list of every valid format key (validation / back-compat). */
export const FORMATS = [
  ...TEXT_FORMATS.map((f) => f.key),
  ...DATE_FORMATS.map((f) => f.key),
  ...NUMBER_FORMATS.map((f) => f.key),
  // legacy keys still accepted by the renderer
  'date_short', 'percentage', 'number_0', 'number_1', 'number_2', 'integer', 'currency_code', 'accounting', 'scientific'
];

export interface GradientStop { at: number; color: string }
/** Linear gradient fill. angle in degrees: 0 = left→right, 90 = top→bottom. */
export interface GradientFill { type: 'linear'; angle?: number; stops: GradientStop[] }

/**
 * A render rule. When `when` evaluates truthy against the
 * runtime data, every property in `set` is applied to the element/window.
 * Rules cascade in array order (later overrides earlier). A `set` value that is
 * a string beginning with "=" is evaluated as an expression
 * (e.g. "=upper(customer.name)", "=(win.width - 80) / 2").
 * `set.visible: false` hides the element even if `visibleIf` would show it.
 */
export interface RenderRule {
  when?: string;
  set: Record<string, string | number | boolean>;
}

/** Properties a render rule may set (mirrors srv/lib/element-rules.js SETTABLE_PROPS). */
export const SETTABLE_PROPS = [
  'visible',
  'x', 'y', 'width', 'height', 'alignment', 'rotation',
  'fontSize', 'bold', 'italic', 'color', 'fontFamily',
  'fill', 'opacity', 'borderColor', 'borderWidth', 'cornerRadius', 'background',
  'text', 'label', 'format', 'binding',
  'assetId', 'url', 'fit',
  'lineStyle', 'thickness'
] as const;
export type SettableProp = (typeof SETTABLE_PROPS)[number];

/** Expression helper functions available in conditions and computed values. */
export const EXPR_FUNCTIONS = [
  'round', 'len', 'abs', 'min', 'max',
  'upper', 'lower', 'trim', 'contains', 'startsWith', 'endsWith',
  'empty', 'coalesce', 'if', 'concat', 'substr'
] as const;

export interface LayoutElement {
  id: string;
  type: ElementType;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  /** Elements sharing a groupId move/align/select together. */
  groupId?: string;
  text?: string;
  binding?: string;
  label?: string;
  format?: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  alignment?: 'left' | 'right' | 'center';
  fontFamily?: string;
  borderStyle?: 'solid' | 'dashed' | 'dotted' | 'double';
  // shapes (RECTANGLE, ELLIPSE, TRIANGLE, POLYGON, CALLOUT, BACKGROUND, ...)
  fill?: string | GradientFill;
  opacity?: number; // 0..1
  // LINE / DIVIDER
  lineStyle?: 'solid' | 'dashed' | 'dotted' | 'double';
  orientation?: 'horizontal' | 'vertical';
  thickness?: number; // also ARROW shaft
  // TRIANGLE / ARROW
  direction?: 'up' | 'down' | 'left' | 'right';
  // POLYGON
  sides?: number;
  rotation?: number;
  // ARROW
  headSize?: number;
  // DIVIDER
  labelBackground?: string;
  // CALLOUT
  accentColor?: string;
  accentWidth?: number;
  padding?: number;
  // WATERMARK
  angle?: number;
  fullPage?: boolean;
  // SIGNATURE
  showDate?: boolean;
  dateLabel?: string;
  labelColor?: string;
  // PAGE_BORDER
  inset?: number;
  borderColor?: string;
  borderWidth?: number;
  cornerRadius?: number;
  // IMAGE
  assetId?: string;
  fit?: 'contain' | 'cover';
  url?: string;
  // BARCODE
  symbology?: string;
  showText?: boolean;
  // QR_CODE
  qrVariant?: 'qr' | 'micro' | 'gs1' | 'swiss';
  ecLevel?: 'L' | 'M' | 'Q' | 'H';
  margin?: number;
  /** per-field locale override for date/number/currency formatting (e.g. "de-DE") */
  locale?: string;
  /** per-field ISO currency code override for currency formats (e.g. "EUR") */
  currency?: string;
  /** explicit number formatting (number/currency/percent) */
  decimals?: number;
  thousandsSep?: 'none' | ',' | '.' | 'space' | "'";
  decimalSep?: '.' | ',';
  currencySymbol?: string;
  symbolPos?: 'before' | 'after';
  // conditional visibility (expression, e.g. "status == 'paid'")
  visibleIf?: string;
  /** conditional placement / styling / presence rules (evaluated in order) */
  rules?: RenderRule[];
  /** named data sources for multi-source binding; bind with "sourceId:path" */
  dataSources?: { id: string; label?: string; kind?: 'odata' | 'api' | 'paste' }[];
}

export const FONT_FAMILIES = ['Helvetica', 'Georgia', 'Times New Roman', 'Courier New'] as const;

export interface TableColumn {
  label: string;
  binding: string;
  width: number;
  format?: string;
  align?: 'left' | 'right' | 'center';
  /** per-column locale / currency override for formatting */
  locale?: string;
  currency?: string;
  /** explicit number formatting for numeric columns */
  decimals?: number;
  thousandsSep?: 'none' | ',' | '.' | 'space' | "'";
  decimalSep?: '.' | ',';
  currencySymbol?: string;
  symbolPos?: 'before' | 'after';
  /**
   * Nested sub-table: `binding` points to a sub-array on each parent row, and
   * `subtable.columns` bind relative to each sub-row. One level of nesting only.
   * Parent rows grow to fit their sub-table and never split across a page.
   */
  subtable?: {
    columns: TableColumn[];
    rowHeight?: number;
    repeatHeader?: boolean;
  };
}

export interface LayoutWindow {
  id: string;
  name?: string;
  type: WindowType;
  x: number;
  y: number;
  width: number;
  height: number;
  page?: number; // 1-based; windows with repeatOnEveryPage appear on all pages
  repeatOnEveryPage?: boolean;
  locked?: boolean; // protected from canvas dragging
  background?: string;
  borderWidth?: number;
  borderColor?: string;
  padding?: number;
  cornerRadius?: number;
  visibleIf?: string;
  /** conditional placement / decoration / presence rules (evaluated in order) */
  rules?: RenderRule[];
  binding?: string; // TABLE windows
  grow?: boolean; // TABLE: flow rows onto continuation pages
  continueY?: number; // TABLE/SUBFORM with grow: top position on continuation pages (default: same as the first page)
  lastPageOnly?: boolean; // other windows: print only on the last page of their page (totals below a growing table)
  wrap?: boolean; // TABLE: wrap long cell text and grow rows to fit (default true; false = single-line truncate)
  rowHeight?: number; // TABLE: pt per row for pagination (default 16)
  repeatHeader?: boolean; // TABLE windows
  columns?: TableColumn[]; // TABLE windows
  /** SUBFORM: array binding items repeat over; each child in `template` binds relative to the item */
  template?: LayoutElement[];
  itemHeight?: number; // SUBFORM: pt per repeated instance
  itemGap?: number; // SUBFORM: extra gap added when itemHeight is auto-derived
  itemSeparator?: boolean | string; // SUBFORM: draw a divider under each instance (true = default grey, or a color)
  elements?: LayoutElement[];
}

export interface PageConfig {
  format: keyof typeof PAGE_FORMATS;
  orientation?: 'portrait' | 'landscape';
  margin?: { top: number; right: number; bottom: number; left: number };
  background?: string;
  /** Designer workspace extent in pt (view-only; how far the rulers/canvas reach). */
  canvasWidth?: number;
  canvasHeight?: number;
  /** Designer-only placement of the sheet's top-left corner on the pasteboard, in pt. */
  sheetX?: number;
  sheetY?: number;
  /** Designer-only ruler guides (pt, page coords): vertical (x) and horizontal (y) lines. */
  guides?: { v?: number[]; h?: number[] };
}

export interface DataSourceRef {
  /** short id used as the binding prefix, e.g. "orders" → orders:BuyerName */
  id: string;
  /** human label shown in the source switcher (from the wizard) */
  label?: string;
  kind?: 'odata' | 'api' | 'paste';
}

/** ZUGFeRD / Factur-X e-invoice profiles supported by the server. */
export type EInvoiceProfile = 'MINIMUM' | 'BASIC' | 'EN16931' | 'XRECHNUNG';

/**
 * E-invoice configuration stored in the layout. `map` holds binding paths for
 * the invoice's logical fields (number, seller.name, lines, line.name, …).
 * Values starting with '=' are literal constants (e.g. "=DE", "=19").
 * Unset fields fall back to the server's default mapping.
 */
export interface EInvoiceConfig {
  enabled: boolean;
  profile: EInvoiceProfile;
  map?: Record<string, string>;
  /** VAT rate applied to lines without a mapped rate (e.g. 19) */
  defaultTaxPercent?: number;
  /** category for 0%-lines: Z (zero-rated, default), E (exempt), AE, K, G */
  zeroTaxCategory?: string;
  /** exemption reason text/code (BT-120/121) per category, overriding the built-in defaults */
  exemptionReasons?: Record<string, { reason?: string; code?: string }>;
}

export interface Layout {
  page: PageConfig;
  /**
   * Named data sources for multi-source binding. Bindings without a prefix use
   * the implicit "default" source; a prefixed binding "orders:BuyerName" reads
   * from the source with id "orders". Sample data is an object keyed by source
   * id: { default: {...}, orders: {...} }. Absent/empty ⇒ single-source (legacy).
   */
  dataSources?: DataSourceRef[];
  /** brand tokens: reference as '@primary' in any color field */
  theme?: { colors?: Record<string, string> };
  /** custom fonts: uploaded as assets (.ttf/.otf), embedded by the server renderer */
  fonts?: { name: string; assetId: string }[];
  /** PDF document properties, shown in viewers and used for search/archiving */
  metadata?: { title?: string; author?: string; subject?: string; keywords?: string };
  /** output options: pdfA emits tagged PDF/A-3b for archiving/accessibility */
  output?: { pdfA?: boolean };
  /** e-invoice: embeds an EN 16931 Factur-X/ZUGFeRD XML into a PDF/A-3b document */
  einvoice?: EInvoiceConfig;
  pageCount?: number;
  windows: LayoutWindow[];
  /** translations: { "de": { "Invoice": "Rechnung" }, ... } */
  i18n?: Record<string, Record<string, string>>;
}

export function layoutPages(layout: Layout): number {
  return Number.isInteger(layout.pageCount) && (layout.pageCount as number) > 0 ? (layout.pageCount as number) : 1;
}
/** The implicit source id used when a binding carries no "source:" prefix. */
export const DEFAULT_SOURCE = 'default';

/** Valid source id: starts with a letter/underscore, then word chars or '-'. */
const SOURCE_ID_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** Splits "orders:BuyerName" → { source:'orders', path:'BuyerName' }. No prefix ⇒ default. */
export function splitBinding(binding: string): { source: string; path: string } {
  if (typeof binding !== 'string' || binding.startsWith('=')) return { source: DEFAULT_SOURCE, path: binding };
  const i = binding.indexOf(':');
  if (i <= 0) return { source: DEFAULT_SOURCE, path: binding };
  const source = binding.slice(0, i);
  if (!SOURCE_ID_RE.test(source)) return { source: DEFAULT_SOURCE, path: binding };
  return { source, path: binding.slice(i + 1) };
}

/** Builds a binding string: prefixes with the source id unless it's the default. */
export function joinBinding(source: string, path: string): string {
  return !source || source === DEFAULT_SOURCE ? path : `${source}:${path}`;
}
export function pageDims(layout: Layout): { width: number; height: number } {
  const f = PAGE_FORMATS[String(layout.page?.format || 'A4').toUpperCase()] ?? PAGE_FORMATS.A4;
  return layout.page?.orientation === 'landscape' ? { width: f.height, height: f.width } : f;
}

export interface TemplateVersion {
  ID: string;
  version: number;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  layoutJson: string | null;
  sampleDataJson: string | null;
  sampleDatasets?: string | null;
  modifiedAt?: string;
}

export interface Block {
  ID: string;
  name: string;
  windowJson: string;
}

export interface VersionEvent {
  ID: string;
  action: string;
  comment?: string | null;
  createdAt: string;
  createdBy: string;
}

export interface AssetMeta {
  ID: string;
  fileName: string;
  mimeType: string;
  size: number;
}

/**
 * Full bwip-js barcode catalog, grouped by family. `key` is the bwip-js bcid
 * stored on the element; `label` is the human name shown in the dropdown.
 */
export const BARCODE_GROUPS: { group: string; items: { key: string; label: string }[] }[] = [
  {
    group: 'Retail (EAN/UPC)', items: [
      { key: 'ean13', label: 'EAN-13' },
      { key: 'ean8', label: 'EAN-8' },
      { key: 'ean5', label: 'EAN-5 add-on' },
      { key: 'ean2', label: 'EAN-2 add-on' },
      { key: 'upca', label: 'UPC-A' },
      { key: 'upce', label: 'UPC-E' },
      { key: 'isbn', label: 'ISBN' },
      { key: 'ismn', label: 'ISMN' },
      { key: 'issn', label: 'ISSN' }
    ]
  },
  {
    group: 'Code 128 / 39 / 93', items: [
      { key: 'code128', label: 'Code 128' },
      { key: 'gs1-128', label: 'GS1-128' },
      { key: 'code39', label: 'Code 39' },
      { key: 'code39ext', label: 'Code 39 Extended' },
      { key: 'code93', label: 'Code 93' },
      { key: 'code93ext', label: 'Code 93 Extended' },
      { key: 'code11', label: 'Code 11' },
      { key: 'code32', label: 'Code 32 (Italian Pharma)' },
      { key: 'codabar', label: 'Codabar' },
      { key: 'code16k', label: 'Code 16K' },
      { key: 'code49', label: 'Code 49' },
      { key: 'codablockf', label: 'Codablock F' }
    ]
  },
  {
    group: '2 of 5', items: [
      { key: 'interleaved2of5', label: 'Interleaved 2 of 5' },
      { key: 'itf14', label: 'ITF-14' },
      { key: 'code2of5', label: 'Code 2 of 5' },
      { key: 'industrial2of5', label: 'Industrial 2 of 5' },
      { key: 'iata2of5', label: 'IATA 2 of 5' },
      { key: 'matrix2of5', label: 'Matrix 2 of 5' },
      { key: 'coop2of5', label: 'COOP 2 of 5' },
      { key: 'datalogic2of5', label: 'Datalogic 2 of 5' }
    ]
  },
  {
    group: 'GS1 DataBar', items: [
      { key: 'databaromni', label: 'DataBar Omnidirectional' },
      { key: 'databarstacked', label: 'DataBar Stacked' },
      { key: 'databarstackedomni', label: 'DataBar Stacked Omni' },
      { key: 'databartruncated', label: 'DataBar Truncated' },
      { key: 'databarlimited', label: 'DataBar Limited' },
      { key: 'databarexpanded', label: 'DataBar Expanded' },
      { key: 'databarexpandedstacked', label: 'DataBar Expanded Stacked' }
    ]
  },
  {
    group: 'GS1 & logistics', items: [
      { key: 'gs1datamatrix', label: 'GS1 DataMatrix' },
      { key: 'gs1dotcode', label: 'GS1 DotCode' },
      { key: 'sscc18', label: 'SSCC-18' },
      { key: 'ean14', label: 'EAN-14' },
      { key: 'leitcode', label: 'Leitcode' },
      { key: 'identcode', label: 'Identcode' }
    ]
  },
  {
    group: '2D matrix', items: [
      { key: 'datamatrix', label: 'Data Matrix' },
      { key: 'datamatrixrectangular', label: 'Data Matrix Rectangular' },
      { key: 'pdf417', label: 'PDF417' },
      { key: 'pdf417compact', label: 'PDF417 Compact' },
      { key: 'micropdf417', label: 'MicroPDF417' },
      { key: 'azteccode', label: 'Aztec Code' },
      { key: 'azteccodecompact', label: 'Aztec Compact' },
      { key: 'aztecrune', label: 'Aztec Rune' },
      { key: 'maxicode', label: 'MaxiCode' },
      { key: 'dotcode', label: 'DotCode' },
      { key: 'codeone', label: 'Code One' },
      { key: 'ultracode', label: 'Ultracode' },
      { key: 'jabcode', label: 'JAB Code' }
    ]
  },
  {
    group: 'Postal', items: [
      { key: 'postnet', label: 'POSTNET' },
      { key: 'planet', label: 'PLANET' },
      { key: 'onecode', label: 'USPS Intelligent Mail' },
      { key: 'royalmail', label: 'Royal Mail (RM4SCC)' },
      { key: 'mailmark', label: 'Royal Mail Mailmark' },
      { key: 'kix', label: 'Dutch KIX' },
      { key: 'auspost', label: 'Australia Post' },
      { key: 'japanpost', label: 'Japan Post' },
      { key: 'daft', label: 'DAFT' }
    ]
  },
  {
    group: 'Pharma & healthcare', items: [
      { key: 'pharmacode', label: 'Pharmacode' },
      { key: 'pharmacode2', label: 'Pharmacode Two-Track' },
      { key: 'pzn', label: 'PZN' },
      { key: 'hibccode128', label: 'HIBC Code 128' },
      { key: 'hibccode39', label: 'HIBC Code 39' },
      { key: 'hibcdatamatrix', label: 'HIBC Data Matrix' },
      { key: 'hibcpdf417', label: 'HIBC PDF417' },
      { key: 'hibcmicropdf417', label: 'HIBC MicroPDF417' },
      { key: 'hibcazteccode', label: 'HIBC Aztec' },
      { key: 'hibccodablockf', label: 'HIBC Codablock F' }
    ]
  },
  {
    group: 'Other', items: [
      { key: 'msi', label: 'MSI Plessey' },
      { key: 'plessey', label: 'Plessey' },
      { key: 'telepen', label: 'Telepen' },
      { key: 'telepennumeric', label: 'Telepen Numeric' },
      { key: 'channelcode', label: 'Channel Code' },
      { key: 'posicode', label: 'PosiCode' },
      { key: 'bc412', label: 'BC412' },
      { key: 'flattermarken', label: 'Flattermarken' }
    ]
  }
];

/** Flat list of every valid barcode bcid (for validation / back-compat). */
export const BARCODE_SYMBOLOGIES = BARCODE_GROUPS.flatMap((g) => g.items.map((i) => i.key));

/** Input requirements + a valid example per symbology (shown as a hint in the panel). */
export const BARCODE_HINTS: Record<string, string> = {
  ean13: 'Exactly 12 or 13 digits. e.g. 5901234123457',
  ean8: 'Exactly 7 or 8 digits. e.g. 96385074',
  ean5: 'Exactly 5 digits. e.g. 52495',
  ean2: 'Exactly 2 digits. e.g. 05',
  upca: 'Exactly 11 or 12 digits. e.g. 012345678905',
  upce: '6–8 digits. e.g. 01234565',
  isbn: '13 digits starting 978/979, or a valid ISBN. e.g. 9781234567897',
  ismn: 'Valid ISMN. e.g. 9790260000438',
  issn: 'Valid ISSN. e.g. 9771234567898',
  interleaved2of5: 'Even number of digits. e.g. 12345670',
  itf14: 'Exactly 13 or 14 digits. e.g. 15400141288763',
  code39: 'Uppercase letters, digits, and - . $ / + % space',
  code93: 'Uppercase letters, digits, and - . $ / + % space',
  code32: 'Exactly 8 or 9 digits (Italian pharma). e.g. 000123456',
  pzn: '6 or 7 digits. e.g. 1234562',
  pharmacode: 'A number 3–131070. e.g. 12345',
  pharmacode2: 'A number (two-track). e.g. 12345',
  msi: 'Digits only. e.g. 1234567',
  gs1datamatrix: 'GS1 element string. e.g. (01)09501101020917',
  'gs1-128': 'GS1 element string. e.g. (01)09501101020917',
  sscc18: '18 digits. e.g. 106141412345678908',
  royalmail: 'Uppercase letters and digits',
  auspost: 'Digits (DPID/format). e.g. 5956439111ABA 9',
  japanpost: 'Uppercase letters and digits',
  onecode: '20, 25, 29 or 31 digits (USPS IMb)',
  maxicode: 'Structured message; needs mode-specific data',
  code128: 'Any text or digits, most flexible.'
};

/** QR code variants and error-correction levels. */
export const QR_VARIANTS = [
  { key: 'qr', label: 'Standard QR' },
  { key: 'micro', label: 'Micro QR' },
  { key: 'gs1', label: 'GS1 QR' },
  { key: 'swiss', label: 'Swiss QR' }
] as const;
export const QR_EC_LEVELS = [
  { key: 'L', label: 'L: 7%' },
  { key: 'M', label: 'M: 15%' },
  { key: 'Q', label: 'Q: 25%' },
  { key: 'H', label: 'H: 30%' }
] as const;

export interface Template {
  ID: string;
  name: string;
  description?: string | null;
  documentType?: string | null;
  status: string;
  activeVersion_ID?: string | null;
  fileNamePattern?: string | null;
  defaultLocale?: string | null;
  modifiedAt?: string;
  versions?: TemplateVersion[];
}

export interface MissingField {
  binding: string;
  elementId?: string;
  windowId?: string;
}

export interface ValidationResult {
  valid: boolean;
  missingFields: MissingField[];
  warnings: string[];
}

export type Selection =
  | { kind: 'window'; windowId: string }
  | { kind: 'element'; windowId: string; elementId: string }
  | null;

/** The elements inside a window. A SUBFORM keeps them in `template`, every other window in `elements`. */
export const childrenOf = (w: LayoutWindow): LayoutElement[] => (w.type === 'SUBFORM' ? w.template ?? w.elements : w.elements) ?? [];
export const withChildren = (w: LayoutWindow, list: LayoutElement[]): LayoutWindow =>
  w.type === 'SUBFORM' ? { ...w, template: list, elements: undefined } : { ...w, elements: list };

/** Height of one repeated item (same rule as subformItemHeight in lib/pdfkit-renderer.js). */
export function subformItemHeight(w: LayoutWindow): number {
  if (typeof w.itemHeight === 'number' && w.itemHeight > 4) return w.itemHeight;
  const bottom = Math.max(0, ...childrenOf(w).map((e) => (e.y ?? 0) + (e.height || (e.fontSize ? e.fontSize * 1.4 : 16))));
  return Math.max(16, Math.round(bottom) + (w.itemGap ?? 4));
}
/** The area elements can use, in pt: the whole window, or one item of a subform. */
export const contentHeight = (w: LayoutWindow): number => (w.type === 'SUBFORM' ? Math.min(w.height, subformItemHeight(w)) : w.height);

/** Size of an element, estimated where the layout leaves it open. */
export function elementSize(e: LayoutElement): { w: number; h: number } {
  const fs = e.fontSize ?? 10;
  return {
    w: e.width ?? Math.max(20, String(e.label ?? '').length * fs * 0.55 + String(e.text ?? e.binding ?? '').length * fs * 0.55),
    h: isTextual(e.type) ? Math.max(e.height ?? 0, fs * 1.35) : e.height ?? (e.type === 'LINE' || e.type === 'DIVIDER' ? 1 : e.width ?? 20)
  };
}
export const isTextual = (t: ElementType): boolean => t === 'TEXT' || t === 'CURRENT_DATE' || t === 'PAGE_NUMBER';

/** VALUE is a palette entry, not a type: a TEXT that shows a number from the data. */
export type PaletteType = ElementType | 'VALUE';

/** Display name of a section or element type: "PAGE_NUMBER" -> "Page Number" */
export const typeName = (t: string): string =>
  t === 'QR_CODE' ? 'QR Code' : t.toLowerCase().split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

/** What a new element looks like. Every entry has a size, so it can be resized and aligned at once. */
const ELEMENT_DEFAULTS: Record<PaletteType, Partial<LayoutElement>> = {
  TEXT: { width: 120, fontSize: 10, text: 'Text' },
  VALUE: { width: 100, fontSize: 10, format: 'number', decimals: 2, alignment: 'right' },
  IMAGE: { width: 100, height: 60, fit: 'contain' },
  CURRENT_DATE: { width: 120, fontSize: 10, label: 'Date', format: 'date' },
  PAGE_NUMBER: { width: 100, fontSize: 9, text: 'Page {{page}} of {{pages}}' },
  LINE: { width: 120, height: 1 },
  RECTANGLE: { width: 80, height: 40, borderWidth: 1, borderColor: '#333333' },
  ELLIPSE: { width: 80, height: 50, fill: '#0a6ed1' },
  TRIANGLE: { width: 60, height: 52, fill: '#0a6ed1' },
  POLYGON: { width: 60, height: 60, sides: 6, fill: '#0a6ed1' },
  ARROW: { width: 90, height: 26, color: '#0a6ed1' },
  DIVIDER: { width: 200, height: 12 },
  CALLOUT: { width: 200, height: 50, text: 'Note' },
  WATERMARK: { width: 180, height: 60, text: 'DRAFT' },
  SIGNATURE: { width: 170, height: 40 },
  BACKGROUND: { width: 90, height: 20, fill: '#f8fafc' },
  PAGE_BORDER: { width: 90, height: 20, inset: 14, borderWidth: 1, borderColor: '#333333' },
  QR_CODE: { width: 70, height: 70 },
  BARCODE: { width: 150, height: 45 }
};
/** These show data and get a sample entry when they are created. */
export const DATA_BOUND: PaletteType[] = ['VALUE', 'QR_CODE', 'BARCODE'];

export const elementTypeOf = (t: PaletteType): ElementType => (t === 'VALUE' ? 'TEXT' : t);

/** A new element that fits into the window. */
export function newElement(win: LayoutWindow, t: PaletteType, over: Partial<LayoutElement> = {}): LayoutElement {
  const d = ELEMENT_DEFAULTS[t];
  const type = elementTypeOf(t);
  const width = Math.min(d.width ?? 100, win.width);
  const height = d.height === undefined ? undefined : Math.min(d.height, Math.max(1, contentHeight(win)));
  return { id: nextElementId(win, type), type, x: 0, y: 0, ...d, width, ...(height === undefined ? {} : { height }), ...over };
}
export const paletteSize = (t: PaletteType): { w: number; h: number } => ({ w: ELEMENT_DEFAULTS[t].width ?? 100, h: ELEMENT_DEFAULTS[t].height ?? 14 });

/** Default geometry when a window type is dropped onto the sheet. */
export const WINDOW_DEFAULTS: Record<WindowType, { width: number; height: number }> = {
  HEADER: { width: 535, height: 60 },
  TABLE: { width: 535, height: 220 },
  TOTALS: { width: 220, height: 80 },
  FOOTER: { width: 535, height: 50 },
  SUBFORM: { width: 535, height: 180 },
  FREE_SECTION: { width: 250, height: 100 }
};

/** Legacy window types folded into FREE_SECTION (they never had special rendering). */
export const LEGACY_WINDOW_ALIASES: Record<string, WindowType> = {
  ADDRESS: 'FREE_SECTION',
  METADATA: 'FREE_SECTION'
};

export function emptyLayout(): Layout {
  return {
    page: { format: 'A4', orientation: 'portrait', margin: { top: 30, right: 30, bottom: 30, left: 30 }, sheetX: 250 },
    windows: []
  };
}

/** Window ids in the SAP tradition: A, B, C … then W8, W9 … */
export function nextWindowId(layout: Layout): string {
  const used = new Set(layout.windows.map((w) => w.id));
  for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') if (!used.has(c)) return c;
  let i = 1;
  while (used.has(`W${i}`)) i += 1;
  return `W${i}`;
}

/** `taken`: further IDs that are about to be used in the same window. */
export function nextElementId(win: LayoutWindow, type: ElementType, taken: string[] = []): string {
  const base = type.toLowerCase().replace(/_(\w)/g, (_, c: string) => c.toUpperCase());
  const used = new Set([...childrenOf(win).map((e) => e.id), ...taken]);
  if (!used.has(base)) return base;
  let i = 2;
  while (used.has(`${base}${i}`)) i += 1;
  return `${base}${i}`;
}