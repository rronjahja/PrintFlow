import { DEFAULT_COLORS, knownColors } from './theme';
import { round2 } from './units';

/** The layout a template consists of. lib/layout-validator.js checks the same structure on the server. */

/** Portrait sizes in points; the same list as in lib/layout-validator.js. */
export const PAGE_FORMATS: Record<string, { width: number; height: number; label: string; size: string }> = {
  A3: { width: 842, height: 1191, label: 'A3', size: '297 × 420 mm' },
  A4: { width: 595, height: 842, label: 'A4', size: '210 × 297 mm' },
  A5: { width: 420, height: 595, label: 'A5', size: '148 × 210 mm' },
  A6: { width: 298, height: 420, label: 'A6', size: '105 × 148 mm' },
  B5: { width: 499, height: 709, label: 'B5', size: '176 × 250 mm' },
  LETTER: { width: 612, height: 792, label: 'US Letter', size: '8.5 × 11 in' },
  LEGAL: { width: 612, height: 1008, label: 'US Legal', size: '8.5 × 14 in' },
  TABLOID: { width: 792, height: 1224, label: 'US Tabloid', size: '11 × 17 in' },
  DL: { width: 312, height: 624, label: 'Flyer (DL)', size: '110 × 220 mm' },
  LABEL_100X150: { width: 283, height: 425, label: 'Label', size: '100 × 150 mm' },
  LABEL_A7: { width: 210, height: 298, label: 'Label A7', size: '74 × 105 mm' },
  CARD: { width: 241, height: 156, label: 'Business card', size: '85 × 55 mm' }
};
export const CUSTOM_PAGE = { min: 40, max: 5000 };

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
  'PAGE_NUMBER',
  'ICON'
] as const;
export type ElementType = (typeof ELEMENT_TYPES)[number];

/** Separator choices for the number-format controls. */
export const THOUSANDS_SEPS = [
  { key: 'none', label: 'none (1234.5)' },
  { key: ',', label: 'comma (1,234.5)' },
  { key: '.', label: 'dot (1.234,5)' },
  { key: 'space', label: 'space (1 234.5)' },
  { key: "'", label: "apostrophe (1'234.5)" }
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

/** Properties a render rule may set (the same list as SETTABLE_PROPS in lib/element-rules.js). */
export const SETTABLE_PROPS = [
  'visible',
  'x', 'y', 'width', 'height', 'alignment', 'rotation',
  'fontSize', 'bold', 'italic', 'underline', 'strike', 'color', 'fontFamily',
  'fill', 'opacity', 'borderColor', 'borderWidth', 'cornerRadius', 'background',
  'text', 'label', 'format', 'binding',
  'assetId', 'url', 'fit', 'icon',
  'lineStyle', 'thickness'
] as const;
export interface LayoutElement {
  id: string;
  type: ElementType;
  /** a name of its own in the list of layers */
  name?: string;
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
  underline?: boolean;
  strike?: boolean;
  /** multiple of the font size; default 1.5 */
  lineHeight?: number;
  /** extra space between the letters in pt */
  letterSpacing?: number;
  /** TEXT with a height: where the text stands in it */
  valign?: 'top' | 'middle' | 'bottom';
  /** TEXT that is too long: smaller first, then a second line (default); only wrap; or cut with "…" */
  overflow?: 'shrink' | 'wrap' | 'cut';
  alignment?: 'left' | 'right' | 'center' | 'justify';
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
  /** degrees, clockwise, around the centre of the element */
  rotation?: number;
  // ICON: a name from lib/icons.json
  icon?: string;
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
  qrVariant?: 'qr' | 'giro' | 'micro' | 'gs1' | 'swiss';
  /** GiroCode: texts with {{fields}} */
  giro?: { name?: string; iban?: string; bic?: string; amount?: string; text?: string };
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

export interface TableColumn {
  label: string;
  binding: string;
  width: number;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  /** shown below the last row */
  total?: 'sum' | 'avg' | 'count' | 'min' | 'max';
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

/** How a table looks; everything is optional (see look() in lib/table-layout.js). */
export interface TableStyle {
  fontFamily?: string;
  fontSize?: number;
  color?: string;
  padding?: number;
  valign?: 'top' | 'middle';
  stripe?: string;
  headerFill?: string;
  headerColor?: string;
  headerBold?: boolean;
  headerSize?: number;
  headerHeight?: number;
  headerCase?: 'uppercase';
  headerLineWidth?: number;
  headerLineColor?: string;
  lines?: 'rows' | 'grid' | 'outer' | 'none';
  lineColor?: string;
  lineWidth?: number;
  totalLabel?: string;
  totalFill?: string;
  totalColor?: string;
}
/** Rows that fulfil a condition look different. */
export interface RowRule { when: string; fill?: string; color?: string; bold?: boolean }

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
  /** made by the designer for an element that was dropped on the empty page; disappears with its last element */
  auto?: boolean;
  background?: string;
  borderWidth?: number;
  borderColor?: string;
  padding?: number;
  cornerRadius?: number;
  visibleIf?: string;
  /** conditional placement / decoration / presence rules (evaluated in order) */
  rules?: RenderRule[];
  binding?: string; // TABLE windows
  grow?: boolean; // TABLE/SUBFORM: continues on further pages
  fillPage?: boolean; // with grow: uses all the room of a page before it continues; what stands below keeps its place
  flow?: boolean; // TABLE/SUBFORM: as high as its rows, and what stands below moves along with the last one
  fixed?: boolean | 'auto'; // keeps its place, whatever happens above it; 'auto': only until it is moved again (see settle())
  continueY?: number; // TABLE/SUBFORM with grow: top position on continuation pages (default: same as the first page)
  lastPageOnly?: boolean; // other windows: print only on the last page of their page (totals below a growing table)
  wrap?: boolean; // TABLE: wrap long cell text and grow rows to fit (default true; false = single-line truncate)
  rowHeight?: number; // TABLE: pt per row for pagination (default 16)
  repeatHeader?: boolean; // TABLE: false hides the header (older layouts); `header` says more
  header?: 'every' | 'first' | 'none'; // TABLE: on which pages the titles are printed (default: every)
  tableStyle?: TableStyle;
  rowRules?: RowRule[];
  columns?: TableColumn[]; // TABLE windows
  /** SUBFORM: array binding items repeat over; each child in `template` binds relative to the item */
  template?: LayoutElement[];
  itemHeight?: number; // SUBFORM: pt per repeated instance
  itemGap?: number; // SUBFORM: extra gap added when itemHeight is auto-derived
  itemSeparator?: boolean | string; // SUBFORM: draw a divider under each instance (true = default grey, or a color)
  itemsPerRow?: number; // SUBFORM: entries side by side, e.g. cards and labels (default 1)
  columnGap?: number; // SUBFORM: pt between entries that stand side by side
  elements?: LayoutElement[];
  /**
   * Only while designing, never saved: `y` and `height` of the design. With the current data the section stands at `at` and is `high` high;
   * if no text needed more lines than planned it would stand at `calm`, and a table would be `rows` high.
   */
  own?: { y: number; height: number; at: number; high: number; calm: number; rows: number };
}

/** A frame around every page. */
export type PageBorder = Pick<LayoutElement, 'inset' | 'borderWidth' | 'borderColor' | 'borderStyle' | 'cornerRadius'>;

export interface PageConfig {
  /** a key of PAGE_FORMATS, or CUSTOM with width and height */
  format: string;
  width?: number;
  height?: number;
  orientation?: 'portrait' | 'landscape';
  margin?: { top: number; right: number; bottom: number; left: number };
  background?: string | GradientFill;
  /** asset ID of a picture behind everything, e.g. an existing letterhead */
  picture?: string;
  pictureFirstOnly?: boolean;
  border?: PageBorder;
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

export function pageSize(page?: Partial<PageConfig>): { width: number; height: number } {
  const format = String(page?.format || 'A4').toUpperCase();
  if (format === 'CUSTOM' && page?.width && page.height) return { width: page.width, height: page.height };
  const { width, height } = PAGE_FORMATS[format] ?? PAGE_FORMATS.A4;
  return page?.orientation === 'landscape' ? { width: height, height: width } : { width, height };
}
export const pageDims = (layout: Layout): { width: number; height: number } => pageSize(layout.page);
const DEFAULT_MARGIN = round2(15 * 72 / 25.4);
/** Two margins that face each other leave at least a tenth of the page free. */
export const MARGINS_MAX = 0.9;
export function pageMargin(layout: Layout) {
  const m = { top: DEFAULT_MARGIN, right: DEFAULT_MARGIN, bottom: DEFAULT_MARGIN, left: DEFAULT_MARGIN, ...layout.page?.margin }, d = pageDims(layout);
  const x = Math.min(1, (d.width * MARGINS_MAX) / Math.max(1, m.left + m.right)), y = Math.min(1, (d.height * MARGINS_MAX) / Math.max(1, m.top + m.bottom));
  return x === 1 && y === 1 ? m : { top: m.top * y, right: m.right * x, bottom: m.bottom * y, left: m.left * x };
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

/** Input requirements + a valid example per symbology (shown as a hint in the panel). */
export const BARCODE_HINTS: Record<string, string> = {
  ean13: '12 or 13 digits, e.g. 5901234123457',
  ean8: '7 or 8 digits, e.g. 96385074',
  ean5: '5 digits, e.g. 52495',
  ean2: '2 digits, e.g. 05',
  upca: '11 or 12 digits, e.g. 012345678905',
  upce: '6 to 8 digits, e.g. 01234565',
  isbn: '13 digits that begin with 978 or 979, e.g. 9781234567897',
  ismn: 'Valid ISMN, e.g. 9790260000438',
  issn: 'Valid ISSN, e.g. 9771234567898',
  interleaved2of5: 'Even number of digits, e.g. 12345670',
  itf14: '13 or 14 digits, e.g. 15400141288763',
  code39: 'Uppercase letters, digits, and - . $ / + % space',
  code93: 'Uppercase letters, digits, and - . $ / + % space',
  code32: '8 or 9 digits (Italian pharma), e.g. 000123456',
  pzn: '6 or 7 digits, e.g. 1234562',
  pharmacode: 'A number from 3 to 131070, e.g. 12345',
  pharmacode2: 'A number (two-track), e.g. 12345',
  msi: 'Digits only, e.g. 1234567',
  gs1datamatrix: 'GS1 element string, e.g. (01)09501101020917',
  'gs1-128': 'GS1 element string, e.g. (01)09501101020917',
  sscc18: '18 digits, e.g. 106141412345678908',
  royalmail: 'Uppercase letters and digits',
  auspost: 'Digits (DPID/format), e.g. 5956439111ABA 9',
  japanpost: 'Uppercase letters and digits',
  onecode: '20, 25, 29 or 31 digits (US mail)',
  maxicode: 'A structured message of the shipping company',
  code128: 'Any text and digits. The right choice in most cases.'
};

/** How much of a QR code may be missing. */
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

export type Selection =
  | { kind: 'window'; windowId: string }
  | { kind: 'element'; windowId: string; elementId: string }
  | null;

/** The elements inside a window. A SUBFORM keeps them in `template`, every other window in `elements`. */
export const childrenOf = (w: LayoutWindow): LayoutElement[] => (w.type === 'SUBFORM' ? w.template ?? w.elements : w.elements) ?? [];
export const withChildren = (w: LayoutWindow, list: LayoutElement[]): LayoutWindow =>
  w.type === 'SUBFORM' ? { ...w, template: list, elements: undefined } : { ...w, elements: list };

export const isList = (w: LayoutWindow): boolean => w.type === 'TABLE' || w.type === 'SUBFORM';
/** Only things of the page in it, such as a watermark: no section for the eye. */
export const noBody = (w: LayoutWindow): boolean => !isList(w) && childrenOf(w).length > 0 && childrenOf(w).every((e) => e.type === 'BACKGROUND' || e.type === 'PAGE_BORDER' || (e.type === 'WATERMARK' && !!e.fullPage));
/** Repeated sections, headers and footers, and what the user keeps in its place. */
export const staysPut = (w: LayoutWindow): boolean => !!w.repeatOnEveryPage || !!w.fixed || w.type === 'HEADER' || w.type === 'FOOTER' || noBody(w);
/** Sections that get higher when a text in them needs more lines. */
export const mayGrow = (w: LayoutWindow): boolean => !isList(w) && !w.repeatOnEveryPage && w.type !== 'HEADER' && w.type !== 'FOOTER' && !noBody(w);
export const growsWithText = (w: LayoutWindow): boolean => mayGrow(w) && !!(w.auto || w.flow);

/** Height of one repeated item (same rule as subformItemHeight in lib/pdfkit-renderer.js). */
export function subformItemHeight(w: LayoutWindow): number {
  if (typeof w.itemHeight === 'number' && w.itemHeight > 4) return w.itemHeight;
  const bottom = Math.max(0, ...childrenOf(w).map((e) => (e.y ?? 0) + (e.height || (e.fontSize ? e.fontSize * 1.4 : 16))));
  return Math.max(16, Math.round(bottom) + (w.itemGap ?? 4));
}
/** Entries side by side, and how wide one of them is (same rules as in lib/pdfkit-renderer.js). */
export const perRow = (w: LayoutWindow): number => (w.type === 'SUBFORM' ? Math.max(1, Math.min(12, Math.floor(w.itemsPerRow ?? 1) || 1)) : 1);
export const contentWidth = (w: LayoutWindow): number => { const n = perRow(w); return n === 1 ? w.width : Math.max(1, round2((w.width - (n - 1) * (w.columnGap ?? 0)) / n)); };
/** Where the entry with this number begins inside the section. */
export const entryAt = (w: LayoutWindow, i: number): { x: number; y: number } => { const n = perRow(w); return { x: (i % n) * ((w.width - (n - 1) * (w.columnGap ?? 0)) / n + (w.columnGap ?? 0)), y: Math.floor(i / n) * subformItemHeight(w) }; };
/** The area elements can use, in pt: the whole window, or one item of a subform. */
export const contentHeight = (w: LayoutWindow): number => (w.type === 'SUBFORM' ? Math.min(w.height, subformItemHeight(w)) : w.height);

/** A text that has a box of its own (background, border, fixed height ...). Same rule as boxed() in lib/pdfkit-renderer.js. */
export const isBoxed = (e: LayoutElement): boolean => e.type === 'TEXT' && e.label === undefined
  && (e.fill != null || (e.borderWidth ?? 0) > 0 || (e.padding ?? 0) > 0 || e.valign !== undefined || e.overflow !== undefined);
/** Does the height of this element follow from its text? */
export const autoHeight = (e: LayoutElement): boolean => isTextual(e.type) && !(isBoxed(e) && !!e.height);

/** Size of an element, estimated where the layout leaves it open. */
export function elementSize(e: LayoutElement): { w: number; h: number } {
  const fs = e.fontSize ?? 10;
  const pad = isBoxed(e) ? (e.padding ?? 0) * 2 : 0;
  const lines = e.binding ? 1 : String(e.text ?? '').split('\n').length;
  return {
    w: e.width ?? Math.max(20, String(e.label ?? '').length * fs * 0.55 + String(e.text ?? e.binding ?? '').length * fs * 0.55),
    h: autoHeight(e) ? fs * 1.35 + (lines - 1) * fs * (e.lineHeight ?? 1.506) + pad
      : e.height ?? (e.type === 'LINE' || e.type === 'DIVIDER' ? 1 : e.type === 'SIGNATURE' || e.type === 'CALLOUT' ? 40 : e.width ?? 20)
  };
}
export const isTextual = (t: ElementType): boolean => t === 'TEXT' || t === 'CURRENT_DATE' || t === 'PAGE_NUMBER';

/** VALUE is a palette entry, not a type: a TEXT that shows a field of the data. */
export type PaletteType = ElementType | 'VALUE';

const ELEMENT_NAMES: Record<string, string> = {
  TEXT: 'Text', VALUE: 'Data field', IMAGE: 'Picture', CURRENT_DATE: "Today's date", PAGE_NUMBER: 'Page number', SIGNATURE: 'Signature line',
  QR_CODE: 'QR code', BARCODE: 'Barcode', CALLOUT: 'Note box', DIVIDER: 'Line with title', ELLIPSE: 'Circle', POLYGON: 'Polygon',
  PAGE_BORDER: 'Page border', BACKGROUND: 'Page background', WATERMARK: 'Watermark', ICON: 'Icon', RECTANGLE: 'Rectangle', TRIANGLE: 'Triangle', ARROW: 'Arrow', LINE: 'Line'
};
/** Display name of a section or element type: "PAGE_NUMBER" -> "Page number" */
export const typeName = (t: string): string =>
  t in SECTION_NAMES ? SECTION_NAMES[t as WindowType] : t in ELEMENT_NAMES ? ELEMENT_NAMES[t] : t.toLowerCase().split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

const mm = (v: number) => round2(v * 72 / 25.4);
/** What a new element looks like. Every entry has a size, so it can be resized and aligned at once. */
const ELEMENT_DEFAULTS: Record<PaletteType, Partial<LayoutElement>> = {
  TEXT: { width: mm(60), fontSize: 11, text: 'Text' },
  VALUE: { width: mm(50), fontSize: 11 },
  IMAGE: { width: mm(40), height: mm(25), fit: 'contain' },
  CURRENT_DATE: { width: mm(40), fontSize: 11, format: 'date' },
  PAGE_NUMBER: { width: mm(40), fontSize: 9, text: 'Page {{page}} of {{pages}}' },
  LINE: { width: mm(60), height: 1, color: '@line' },
  RECTANGLE: { width: mm(50), height: mm(25), fill: '@surface', borderWidth: 0 },
  ELLIPSE: { width: mm(25), height: mm(25), fill: '@primary' },
  TRIANGLE: { width: mm(25), height: mm(22), fill: '@primary' },
  POLYGON: { width: mm(25), height: mm(25), sides: 6, fill: '@primary' },
  ARROW: { width: mm(30), height: mm(8), color: '@primary' },
  DIVIDER: { width: mm(100), height: mm(5), color: '@muted', label: 'Title' },
  CALLOUT: { width: mm(90), height: mm(14), text: 'Note', fill: '@surface', accentColor: '@accent' },
  WATERMARK: { width: mm(60), height: mm(20), text: 'DRAFT' },
  SIGNATURE: { width: mm(60), height: mm(15) },
  BACKGROUND: { width: mm(30), height: mm(7), fill: '@surface' },
  PAGE_BORDER: { width: mm(30), height: mm(7), inset: mm(5), borderWidth: 1, borderColor: '@primary' },
  QR_CODE: { width: mm(25), height: mm(25), margin: 0, text: 'https://www.example.com' },
  BARCODE: { width: mm(55), height: mm(16), text: '1234567890' },
  ICON: { width: mm(10), height: mm(10), icon: 'star', color: '@primary' }
};

/** These show data and get a sample entry when they are created. */
export const DATA_BOUND: PaletteType[] = ['VALUE'];

export const elementTypeOf = (t: PaletteType): ElementType => (t === 'VALUE' ? 'TEXT' : t);

/** A new element that fits into the window. */
export function newElement(win: LayoutWindow, t: PaletteType, over: Partial<LayoutElement> = {}, colors?: Record<string, string>): LayoutElement {
  const d = knownColors(ELEMENT_DEFAULTS[t], colors);
  const type = elementTypeOf(t);
  const width = Math.min(d.width ?? 100, contentWidth(win));
  const height = d.height === undefined ? undefined : Math.min(d.height, Math.max(1, contentHeight(win)));
  return { id: nextElementId(win, type), type, x: 0, y: 0, ...d, width, ...(height === undefined ? {} : { height }), ...over };
}
export const paletteSize = (t: PaletteType): { w: number; h: number } => ({ w: ELEMENT_DEFAULTS[t].width ?? 100, h: ELEMENT_DEFAULTS[t].height ?? 14 });

/** Width between the margins. A4 is 595 points wide, a fraction less than 210 mm: 179.9 mm become the 180 that people expect. */
export function roomBetweenMargins(layout: Layout): number {
  const m = pageMargin(layout), w = pageDims(layout).width - m.left - m.right, even = mm(Math.round(w / mm(1)));
  return Math.abs(even - w) < 0.4 ? even : round2(w);
}
/** Size of a new section: as wide as the margins allow. */
export function windowSize(type: WindowType, layout: Layout): { width: number; height: number } {
  const full = roomBetweenMargins(layout);
  switch (type) {
    case 'HEADER': return { width: full, height: mm(25) };
    case 'TABLE': return { width: full, height: mm(80) };
    case 'TOTALS': return { width: Math.min(full, mm(80)), height: mm(30) };
    case 'FOOTER': return { width: full, height: mm(15) };
    case 'SUBFORM': return { width: full, height: mm(70) };
    default: return { width: full, height: mm(35) };
  }
}
/** What people call the section types. */
export const SECTION_NAMES: Record<WindowType, string> = {
  HEADER: 'Header', TABLE: 'Table', TOTALS: 'Totals', FOOTER: 'Footer', SUBFORM: 'Repeating list', FREE_SECTION: 'Free section'
};
export const sectionName = (w: LayoutWindow): string => w.name || SECTION_NAMES[w.type] || w.id;

/** Legacy window types folded into FREE_SECTION (they never had special rendering). */
export const LEGACY_WINDOW_ALIASES: Record<string, WindowType> = {
  ADDRESS: 'FREE_SECTION',
  METADATA: 'FREE_SECTION'
};

export function emptyLayout(page: Partial<PageConfig> = {}): Layout {
  return {
    page: { format: 'A4', orientation: 'portrait', margin: { top: DEFAULT_MARGIN, right: DEFAULT_MARGIN, bottom: DEFAULT_MARGIN, left: DEFAULT_MARGIN }, ...page },
    theme: { colors: { ...DEFAULT_COLORS } },
    windows: []
  };
}

/** IDs A, B, C … then W1, W2 … */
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