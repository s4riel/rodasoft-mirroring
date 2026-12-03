import { CRM_DOCUMENT_SERIES } from './crm';
import { PURCHASING_DOCUMENT_SERIES } from './purchasing';
import { SALES_DOCUMENT_SERIES } from './sales-numbering';

/** A document series the company can tune in Settings → Numeración (HU-CFG-04): its counter key, default prefix and digits. */
export interface NumberingSeriesDef {
  key: string;
  module: 'SALES' | 'PURCHASING' | 'CRM';
  /** Spanish name of the document. */
  label: string;
  prefix: string;
  digits: number;
}

/** Every series that is a row-locked counter in `document_sequences`, in the order the screen lists them. */
export const NUMBERING_SERIES: readonly NumberingSeriesDef[] = [
  { ...SALES_DOCUMENT_SERIES.sale, module: 'SALES', label: 'Ventas' },
  { ...SALES_DOCUMENT_SERIES.quote, module: 'SALES', label: 'Cotizaciones' },
  { ...SALES_DOCUMENT_SERIES.order, module: 'SALES', label: 'Pedidos' },
  { ...SALES_DOCUMENT_SERIES.dispatch, module: 'SALES', label: 'Órdenes de despacho' },
  { ...SALES_DOCUMENT_SERIES.return, module: 'SALES', label: 'Devoluciones' },
  { ...SALES_DOCUMENT_SERIES.cashShift, module: 'SALES', label: 'Turnos de caja' },
  { ...PURCHASING_DOCUMENT_SERIES.supplier, module: 'PURCHASING', label: 'Proveedores' },
  { ...PURCHASING_DOCUMENT_SERIES.purchaseOrder, module: 'PURCHASING', label: 'Órdenes de compra' },
  { ...PURCHASING_DOCUMENT_SERIES.goodsReceipt, module: 'PURCHASING', label: 'Recepciones' },
  { ...PURCHASING_DOCUMENT_SERIES.importFile, module: 'PURCHASING', label: 'Expedientes de importación' },
  { ...PURCHASING_DOCUMENT_SERIES.supplierPayment, module: 'PURCHASING', label: 'Pagos a proveedores' },
  { ...CRM_DOCUMENT_SERIES.opportunity, module: 'CRM', label: 'Oportunidades' },
  { ...CRM_DOCUMENT_SERIES.segment, module: 'CRM', label: 'Segmentos de clientes' },
];

/** Series that settings only shows: SIAT numbers the invoices and the books number the vouchers. */
export const READ_ONLY_NUMBERING: readonly { module: 'INVOICING' | 'ACCOUNTING'; label: string; link: string; note: string }[] = [
  { module: 'INVOICING', label: 'Facturas', link: '/invoicing', note: 'Las numera el SIAT' },
  { module: 'ACCOUNTING', label: 'Comprobantes contables', link: '/accounting/entries', note: 'Se numeran por tipo y gestión en Contabilidad' },
];

/** A prefix is 1 to 8 capital letters, digits or dashes, starting with a letter or digit. */
export const NUMBERING_PREFIX_RULE = /^[A-Z0-9][A-Z0-9-]{0,7}$/;
export const NUMBERING_PADDING_MAX = 12;

/** `OC-` + 34 with 4 digits → `OC-0034`. */
export function printSeriesNumber(prefix: string, padding: number, sequence: number): string {
  return `${prefix}${String(sequence).padStart(padding, '0')}`;
}
