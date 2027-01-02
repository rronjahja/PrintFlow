/** Kinds of documents. They sort the start page and can be used in business rules. */
export const DOC_TYPES: [string, string][] = [
  ['INVOICE', 'Invoice'], ['QUOTATION', 'Quotation'], ['ORDER_CONFIRMATION', 'Order confirmation'], ['PURCHASE_ORDER', 'Purchase order'], ['DELIVERY_NOTE', 'Delivery note'], ['REMINDER', 'Payment reminder'],
  ['LETTER', 'Letter'], ['REPORT', 'Report'], ['CERTIFICATE', 'Certificate'], ['LABEL', 'Label'], ['RECEIPT', 'Receipt'], ['OTHER', 'Other']
];
/** "PURCHASE_ORDER" -> "Purchase order"; own kinds from the API are made readable. */
export const docTypeName = (type?: string | null): string => DOC_TYPES.find(([k]) => k === type)?.[1] ?? (type ? type.charAt(0).toUpperCase() + type.slice(1).toLowerCase().replace(/_/g, ' ') : 'Other');
