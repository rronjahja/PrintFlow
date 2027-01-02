import { t } from './i18n';
import { knownColors } from './theme';
import type { Layout, LayoutElement, LayoutWindow, TableStyle, WindowType } from './types';
import { nextWindowId, roomBetweenMargins } from './types';
import { windowInHouse, type House } from '../utils/house';
import { round2 } from './units';

/**
 * Ready-made blocks: complete, good looking sections with sample data. They are drawn for
 * a width of 180 mm (A4 with 15 mm margins) and adapt to other pages.
 */
const mm = (v: number) => round2(v * 72 / 25.4);
type Props = Partial<LayoutElement>;
type Draft = Omit<LayoutWindow, 'id' | 'x' | 'y'> & { at?: [number, number] };

let n = 0;
const el = (type: LayoutElement['type'], x: number, y: number, w: number, h?: number, p: Props = {}): LayoutElement =>
  ({ id: `${type.toLowerCase().replace(/_(\w)/g, (_, c: string) => c.toUpperCase())}${++n}`, type, x: mm(x), y: mm(y), width: mm(w), ...(h === undefined ? {} : { height: mm(h) }), ...p });
const txt = (x: number, y: number, w: number, text: string, p: Props = {}) => el('TEXT', x, y, w, undefined, { text, ...p });
const fld = (x: number, y: number, w: number, binding: string, p: Props = {}) => el('TEXT', x, y, w, undefined, { binding, ...p });
const icon = (x: number, y: number, s: number, name: string, color = '@primary', p: Props = {}) => el('ICON', x, y, s, s, { icon: name, color, ...p });
const rect = (x: number, y: number, w: number, h: number, fill: string, p: Props = {}) => el('RECTANGLE', x, y, w, h, { fill, ...p });
const line = (x: number, y: number, w: number, color = '@line', thickness = 0.75) => el('LINE', x, y, w, undefined, { height: 1, thickness, color });
const pair = (x: number, y: number, w: number, label: string, binding: string, p: Props = {}) => el('TEXT', x, y, w, undefined, { label, binding, fontSize: 9.5, ...p });

const section = (type: WindowType, name: string, h: number, elements: LayoutElement[], p: Partial<Draft> = {}): Draft => ({ type, name, width: mm(180), height: mm(h), elements, flow: true, ...p });
const muted: Props = { fontSize: 8, color: '@muted' };
const money: Props = { format: 'currency' };

const seller = () => ({ seller: { name: t('Your company'), street: t('1 Main Street'), zip: '12345', city: t('Sample town'), phone: '+49 30 123456-0', email: 'info@example.com', web: 'www.example.com', contactName: t('Jane Doe'), vatId: 'DE123456789' } });
const buyer = () => ({ buyer: { name: t('Sample customer Ltd.'), contactName: t('John Smith'), street: t('24 Station Road'), zip: '54321', city: t('Newtown'), number: 'K-10482' } });
const invoice = { invoice: { number: 'RE-2027-0042', date: '2027-01-14', dueDate: '2027-01-28', poNumber: 'BE-77120' } };
const totals = { totals: { net: 1417.2, vat: 269.27, gross: 1686.47 } };
const payment = () => ({ payment: { iban: 'DE02120300000000202051', bic: 'BYLADEM1001', terms: t('Payable within 14 days without deduction.') } });
const items = () => ({ items: [
  { pos: 1, description: t('Product A, including accessories'), quantity: 12, unitPrice: 86.5, amount: 1038 },
  { pos: 2, description: t('Product B'), quantity: 48, unitPrice: 7.9, amount: 379.2 }
] });

const table = (name: string, style: TableStyle, rowHeight = 8): Draft => ({
  type: 'TABLE', name, width: mm(180), height: mm(80), binding: 'items', grow: true, flow: true, rowHeight: mm(rowHeight), tableStyle: style,
  columns: [
    { label: t('Pos.'), binding: 'pos', width: mm(14) }, { label: t('Description'), binding: 'description', width: mm(90) },
    { label: t('Quantity'), binding: 'quantity', width: mm(20), format: 'number', decimals: 0, align: 'right' },
    { label: t('Price'), binding: 'unitPrice', width: mm(28), format: 'currency', align: 'right' }, { label: t('Amount'), binding: 'amount', width: mm(28), format: 'currency', align: 'right' }
  ]
});

export interface ReadyBlock { key: string; group: 'Top of the page' | 'Addresses and data' | 'Tables and totals' | 'Closing'; label: string; icon: string; build: () => { draft: Draft; data: Record<string, unknown> } }

export const READY_BLOCKS: ReadyBlock[] = [
  { key: 'letterhead', group: 'Top of the page', label: 'Letterhead with logo', icon: 'building', build: () => ({
    draft: section('HEADER', t('Header'), 24, [
      el('IMAGE', 0, 0, 45, 16, { fit: 'contain' }), fld(110, 0, 70, 'seller.name', { fontSize: 11, bold: true, alignment: 'right' }),
      txt(110, 5.5, 70, '{{seller.street}} · {{seller.zip}} {{seller.city}}\n{{seller.phone}} · {{seller.email}}', { ...muted, alignment: 'right', lineHeight: 1.45 }), line(0, 20, 180, '@primary', 1.5)
    ], { repeatOnEveryPage: true }), data: seller() }) },
  { key: 'banner', group: 'Top of the page', label: 'Colored banner', icon: 'tag', build: () => ({
    draft: section('HEADER', t('Banner'), 28, [
      rect(0, 0, 180, 26, '@primary', { cornerRadius: mm(2) }), fld(8, 6, 90, 'seller.name', { fontSize: 15, bold: true, color: '#ffffff' }), fld(8, 14.5, 90, 'seller.web', { fontSize: 9, color: '#ffffff', opacity: 0.8 }),
      txt(92, 7.5, 80, t('Invoice'), { fontSize: 20, bold: true, color: '#ffffff', alignment: 'right' })
    ], { repeatOnEveryPage: true }), data: seller() }) },
  { key: 'title', group: 'Top of the page', label: 'Big title with number', icon: 'file-text', build: () => ({
    draft: section('FREE_SECTION', t('Title'), 24, [
      txt(0, 0, 120, t('Invoice'), { fontSize: 28, bold: true, color: '@primary' }), txt(0, 13, 120, t('No. {{invoice.number}} of {{invoice.date | date_long}}'), { fontSize: 10.5, color: '@muted' })
    ]), data: { ...invoice } }) },
  { key: 'address', group: 'Addresses and data', label: 'Address for window envelope', icon: 'mail', build: () => ({
    draft: { ...section('FREE_SECTION', t('Address window'), 45, [
      txt(5, 4, 80, '{{seller.name}} · {{seller.street}} · {{seller.zip}} {{seller.city}}', { fontSize: 6.5, color: '@muted', underline: true }),
      fld(5, 17.7, 78, 'buyer.name', { fontSize: 10.5 }), fld(5, 22.7, 78, 'buyer.contactName', { fontSize: 10.5 }), fld(5, 27.7, 78, 'buyer.street', { fontSize: 10.5 }), txt(5, 32.7, 78, '{{buyer.zip}} {{buyer.city}}', { fontSize: 10.5 })
    ], { width: mm(85) }), at: [20, 45] }, data: { ...seller(), ...buyer() } }) },
  { key: 'info', group: 'Addresses and data', label: 'Information list', icon: 'info', build: () => ({
    draft: { ...section('FREE_SECTION', t('Information'), 24, [
      pair(0, 0, 70, t('Number'), 'invoice.number', { bold: true }), pair(0, 5.5, 70, t('Date'), 'invoice.date', { format: 'date' }), pair(0, 11, 70, t('Customer no.'), 'buyer.number'), pair(0, 16.5, 70, t('Contact'), 'seller.contactName')
    ], { width: mm(70) }), at: [125, 50] }, data: { ...seller(), ...buyer(), ...invoice } }) },
  { key: 'band', group: 'Addresses and data', label: 'Row with four values', icon: 'calendar', build: () => ({
    draft: section('FREE_SECTION', t('Key data'), 17, [
      rect(0, 0, 180, 15, '@surface', { cornerRadius: mm(2) }),
      ...([[5, 'Number', 'invoice.number', {}], [50, 'Date', 'invoice.date', { format: 'date' }], [95, 'Due on', 'invoice.dueDate', { format: 'date' }], [138, 'Your order', 'invoice.poNumber', {}]] as [number, string, string, Props][])
        .flatMap(([x, label, binding, p]) => [txt(x, 3, 40, t(label), muted), fld(x, 7.5, 40, binding, { fontSize: 10, bold: true, ...p })])
    ]), data: { ...invoice } }) },
  { key: 'cards', group: 'Addresses and data', label: 'Two address cards', icon: 'map-pin', build: () => ({
    draft: section('FREE_SECTION', t('Addresses'), 36, ([[0, 'Invoice address', 'file-text'], [93, 'Delivery address', 'truck']] as [number, string, string][]).flatMap(([x, label, name]) => [
      rect(x, 0, 87, 33, '#ffffff', { borderWidth: 1, borderColor: '@line', cornerRadius: mm(2) }), icon(x + 5, 4.5, 5, name), txt(x + 12, 5, 70, t(label), { fontSize: 9, bold: true, color: '@primary' }),
      txt(x + 5, 12.5, 78, '{{buyer.name}}\n{{buyer.street}}\n{{buyer.zip}} {{buyer.city}}', { fontSize: 10, lineHeight: 1.45 })
    ])), data: buyer() }) },
  { key: 'contact', group: 'Addresses and data', label: 'Contact person', icon: 'phone', build: () => ({
    draft: section('FREE_SECTION', t('Contact person'), 26, [
      rect(0, 0, 75, 24, '@surface', { cornerRadius: mm(2) }), fld(5, 4, 65, 'seller.contactName', { fontSize: 10.5, bold: true }), icon(5, 10.5, 4, 'phone'), fld(11, 10.6, 60, 'seller.phone', { fontSize: 9.5 }), icon(5, 16.5, 4, 'mail'), fld(11, 16.6, 60, 'seller.email', { fontSize: 9.5 })
    ], { width: mm(75) }), data: seller() }) },
  { key: 'table-color', group: 'Tables and totals', label: 'Item table, colored', icon: 'receipt', build: () => ({
    draft: table(t('Items'), { headerFill: '@primary', headerColor: '#ffffff', stripe: '@surface', lines: 'none', valign: 'middle', padding: 7 }), data: items() }) },
  { key: 'table-clean', group: 'Tables and totals', label: 'Item table, simple', icon: 'receipt', build: () => ({
    draft: table(t('Items'), { headerLineColor: '@primary', headerLineWidth: 1, lineColor: '@line', valign: 'middle', padding: 4 }), data: items() }) },
  { key: 'table-grid', group: 'Tables and totals', label: 'Item table with grid and total', icon: 'calculator', build: () => {
    const draft = table(t('Items'), { headerFill: '@surface', lines: 'grid', lineColor: '@line', valign: 'middle', padding: 6, totalFill: '@surface', totalLabel: t('Total') });
    draft.columns = draft.columns!.map((c) => (c.binding === 'amount' ? { ...c, total: 'sum' } : c));
    return { draft, data: items() };
  } },
  { key: 'totals', group: 'Tables and totals', label: 'Net, VAT, total', icon: 'euro', build: () => ({
    draft: { ...section('TOTALS', t('Totals'), 27, [
      pair(0, 0, 80, t('Net amount'), 'totals.net', { fontSize: 10, ...money }), pair(0, 6.5, 80, t('VAT 19 %'), 'totals.vat', { fontSize: 10, ...money }), line(0, 13.5, 80, '@primary', 1), pair(0, 16, 80, t('Total'), 'totals.gross', { fontSize: 13, bold: true, labelColor: '@text', ...money })
    ], { width: mm(80), lastPageOnly: true }), at: [115, -1] }, data: { ...totals } }) },
  { key: 'total-box', group: 'Tables and totals', label: 'Total in a colored box', icon: 'banknote', build: () => ({
    draft: { ...section('TOTALS', t('Total'), 15, [
      rect(0, 0, 80, 13, '@primary', { cornerRadius: mm(2) }), txt(5, 4.6, 27, t('Total'), { fontSize: 11, bold: true, color: '#ffffff' }), fld(33, 3.89, 43, 'totals.gross', { ...money, fontSize: 16, bold: true, color: '#ffffff', alignment: 'right' })
    ], { width: mm(80), lastPageOnly: true }), at: [115, -1] }, data: { ...totals } }) },
  { key: 'card-list', group: 'Tables and totals', label: 'Cards side by side', icon: 'tag', build: () => ({
    draft: { type: 'SUBFORM', name: t('Cards'), width: mm(180), height: mm(88), binding: 'cards', grow: true, flow: true, itemsPerRow: 3, columnGap: mm(6), itemHeight: mm(44), template: [
      rect(0, 0, 56, 38, '#ffffff', { borderWidth: 1, borderColor: '@line', cornerRadius: mm(2) }), fld(5, 5, 46, 'title', { fontSize: 11, bold: true }),
      fld(5, 12, 46, 'text', { fontSize: 9, color: '@muted', overflow: 'wrap', lineHeight: 1.4 }), fld(5, 28.5, 46, 'price', { fontSize: 13, bold: true, color: '@primary', ...money })
    ] }, data: { cards: ['A', 'B', 'C', 'D', 'E', 'F'].map((x, i) => ({ title: t('Product {x}', { x }), text: t('What makes it special, in one or two lines.'), price: 19.9 + i * 12.5 })) } }) },
  { key: 'figures', group: 'Tables and totals', label: 'Three key figures', icon: 'chart-bar', build: () => ({
    draft: section('FREE_SECTION', t('Key figures'), 27, ([[0, 'Revenue', 'figures.revenue', { format: 'currency', decimals: 0, currencySymbol: '€', symbolPos: 'after' }], [62, 'Orders', 'figures.orders', { format: 'number', decimals: 0 }], [124, 'Growth', 'figures.growth', { format: 'percent', decimals: 1 }]] as [number, string, string, Props][])
      .flatMap(([x, label, binding, p]) => [rect(x, 0, 56, 25, '@surface', { cornerRadius: mm(2) }), rect(x, 0, 1.5, 25, '@primary'), txt(x + 6, 5, 46, t(label), { fontSize: 9, color: '@muted' }), fld(x + 6, 11, 46, binding, { fontSize: 20, bold: true, color: '@primary', ...p })])),
    data: { figures: { revenue: 128400, orders: 342, growth: 0.084 } } }) },
  { key: 'payment', group: 'Closing', label: 'Payment with GiroCode', icon: 'qr-code', build: () => ({
    draft: section('FREE_SECTION', t('Payment'), 32, [
      el('QR_CODE', 0, 0, 28, 28, { qrVariant: 'giro', margin: 0, giro: { name: '{{seller.name}}', iban: '{{payment.iban}}', bic: '{{payment.bic}}', amount: '{{totals.gross}}', text: '{{invoice.number}}' } }),
      txt(33, 1, 62, t('Scan to pay'), { fontSize: 11, bold: true, color: '@primary' }), fld(33, 7.5, 62, 'payment.terms', { fontSize: 9, overflow: 'wrap' }), txt(33, 18, 62, 'IBAN {{payment.iban}}\nBIC {{payment.bic}}', { fontSize: 9, lineHeight: 1.45 })
    ], { width: mm(95), lastPageOnly: true }), data: { ...seller(), ...payment(), ...totals, ...invoice } }) },
  { key: 'note', group: 'Closing', label: 'Note with icon', icon: 'info', build: () => ({
    draft: section('FREE_SECTION', t('Note'), 18, [
      rect(0, 0, 180, 16, '@surface', { cornerRadius: mm(2) }), icon(5, 4.5, 7, 'info'), txt(16, 3.6, 158, t('Write an important note here. Double-click the text to change it.'), { fontSize: 10, overflow: 'wrap', lineHeight: 1.45 })
    ], { lastPageOnly: true }), data: {} }) },
  { key: 'signatures', group: 'Closing', label: 'Two signature lines', icon: 'signature', build: () => ({
    draft: section('FREE_SECTION', t('Signatures'), 22, [el('SIGNATURE', 0, 2, 80, 18, { label: t('Place, date') }), el('SIGNATURE', 100, 2, 80, 18, { label: t('Signature') })], { lastPageOnly: true }), data: {} }) },
  { key: 'footer', group: 'Closing', label: 'Footer with page number', icon: 'file-text', build: () => ({
    draft: section('FOOTER', t('Footer'), 16, [
      line(0, 0, 180), txt(0, 3, 58, '{{seller.name}}\n{{seller.street}}\n{{seller.zip}} {{seller.city}}', { ...muted, fontSize: 7, lineHeight: 1.45 }), txt(62, 3, 58, '{{seller.phone}}\n{{seller.email}}\n{{seller.web}}', { ...muted, fontSize: 7, lineHeight: 1.45 }),
      txt(122, 3, 58, `${t('VAT ID')} {{seller.vatId}}\n${t('Page {{page}} of {{pages}}')}`, { ...muted, fontSize: 7, lineHeight: 1.45, alignment: 'right' })
    ], { repeatOnEveryPage: true }), data: seller() }) }
];

/** The section of a block for this layout, without a position. */
export function buildBlock(block: ReadyBlock, layout: Layout, house: House): { window: Omit<LayoutWindow, 'x' | 'y'> & { at?: [number, number] }; data: Record<string, unknown> } {
  n = 0;
  const { draft: made, data } = block.build(), draft = knownColors(made, layout.theme?.colors);
  const k = Math.min(1, roomBetweenMargins(layout) / mm(180));
  const fit = (e: LayoutElement): LayoutElement => ({ ...e, ...(k < 1 ? { x: round2((e.x ?? 0) * k), width: round2((e.width ?? 0) * k) } : {}) });
  return {
    window: windowInHouse({
      ...draft, id: nextWindowId(layout), width: round2(draft.width * k), ...(draft.template ? { template: draft.template.map(fit), columnGap: round2((draft.columnGap ?? 0) * k) } : { elements: draft.elements?.map(fit) }),
      ...(draft.columns ? { columns: draft.columns.map((c) => ({ ...c, width: round2(c.width * k) })) } : {})
    }, { font: house.font }),
    data
  };
}
