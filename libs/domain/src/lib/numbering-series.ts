import { BANK_DOCUMENT_SERIES } from './banks';
import { FIXED_ASSET_SERIES } from './fixed-assets';
import { CRM_DOCUMENT_SERIES } from './crm';
import { PURCHASING_DOCUMENT_SERIES } from './purchasing';
import { RECEIVABLES_DOCUMENT_SERIES } from './receivables';
import { SALES_DOCUMENT_SERIES } from './sales-numbering';
import { WITHHOLDING_SERIES } from './taxes';

/** A document series the company can tune in Settings → Numeración (HU-CFG-04): its counter key, default prefix and digits. */
export interface NumberingSeriesDef {
  key: string;
  module: 'SALES' | 'PURCHASING' | 'CRM' | 'ACCOUNTING';
  /** Spanish name of the document. */
  label: string;
  prefix: string;
  digits: number;
  /** True: one series per branch (`NV-HK-000123`); false: one series for the whole company (suppliers, quotes, CRM…). */
  perBranch: boolean;
}

/** Every series that is a row-locked counter in `document_sequences`, in the order the screen lists them. */
export const NUMBERING_SERIES: readonly NumberingSeriesDef[] = [
  { ...SALES_DOCUMENT_SERIES.sale, module: 'SALES', label: 'Ventas', perBranch: true },
  { ...SALES_DOCUMENT_SERIES.quote, module: 'SALES', label: 'Cotizaciones', perBranch: false },
  { ...SALES_DOCUMENT_SERIES.order, module: 'SALES', label: 'Pedidos', perBranch: true },
  { ...SALES_DOCUMENT_SERIES.dispatch, module: 'SALES', label: 'Órdenes de despacho', perBranch: true },
  { ...SALES_DOCUMENT_SERIES.return, module: 'SALES', label: 'Devoluciones', perBranch: true },
  { ...SALES_DOCUMENT_SERIES.cashShift, module: 'SALES', label: 'Turnos de caja', perBranch: true },
  { ...PURCHASING_DOCUMENT_SERIES.supplier, module: 'PURCHASING', label: 'Proveedores', perBranch: false },
  { ...PURCHASING_DOCUMENT_SERIES.purchaseOrder, module: 'PURCHASING', label: 'Órdenes de compra', perBranch: true },
  { ...PURCHASING_DOCUMENT_SERIES.goodsReceipt, module: 'PURCHASING', label: 'Recepciones', perBranch: true },
  { ...PURCHASING_DOCUMENT_SERIES.importFile, module: 'PURCHASING', label: 'Expedientes de importación', perBranch: true },
  { ...PURCHASING_DOCUMENT_SERIES.supplierPayment, module: 'PURCHASING', label: 'Pagos a proveedores', perBranch: false },
  { ...CRM_DOCUMENT_SERIES.opportunity, module: 'CRM', label: 'Oportunidades', perBranch: false },
  { ...CRM_DOCUMENT_SERIES.segment, module: 'CRM', label: 'Segmentos de clientes', perBranch: false },
  { ...RECEIVABLES_DOCUMENT_SERIES.collection, module: 'ACCOUNTING', label: 'Cobros a clientes', perBranch: false },
  { ...RECEIVABLES_DOCUMENT_SERIES.storeCreditRefund, module: 'ACCOUNTING', label: 'Devoluciones de saldo a favor', perBranch: false },
  { ...BANK_DOCUMENT_SERIES.movement, module: 'ACCOUNTING', label: 'Movimientos bancarios', perBranch: false },
  { ...FIXED_ASSET_SERIES, module: 'ACCOUNTING', label: 'Activos fijos', perBranch: false },
  { ...WITHHOLDING_SERIES, module: 'ACCOUNTING', label: 'Comprobantes de retención', perBranch: false },
];

/** Series that settings only shows: SIAT numbers the invoices and the books number the vouchers. */
export const READ_ONLY_NUMBERING: readonly { module: 'INVOICING' | 'ACCOUNTING'; label: string; link: string; note: string }[] = [
  { module: 'INVOICING', label: 'Facturas', link: '/invoicing', note: 'Las numera el SIAT' },
  { module: 'ACCOUNTING', label: 'Comprobantes contables', link: '/accounting/entries', note: 'Se numeran por tipo y gestión en Contabilidad' },
];

/** A prefix is 1 to 8 capital letters, digits or dashes, starting with a letter or digit. */
export const NUMBERING_PREFIX_RULE = /^[A-Z0-9][A-Z0-9-]{0,7}$/;
export const NUMBERING_PADDING_MAX = 12;

/** A branch code is 1 to 4 capital letters or digits (`HK`, `SAC`): it goes inside the printed number of a per-branch series. */
export const BRANCH_SHORT_CODE_RULE = /^[A-Z0-9]{1,4}$/;

/**
 * The short code a branch prints in its numbers when nobody chose one: the initials of its name (`Huayna Kapac` → `HK`), the first
 * letters of a one-word name (`Sacaba` → `SAC`), or `B` + the SIN code. A code already taken gets the SIN code appended.
 */
export function deriveShortCode(name: string, code: number, taken: ReadonlySet<string>): string {
  const ascii = name.normalize('NFD').replace(/[̀-ͯ]/g, '');
  const initials = ascii.split(/\s+/).map((word) => word.replace(/[^A-Za-z0-9]/g, '').charAt(0).toUpperCase()).join('');
  const oneWord = ascii.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase();
  const base = (initials.length >= 2 ? initials.slice(0, 4) : oneWord) || `B${code}`;
  if (!taken.has(base)) return base;
  const suffixed = `${base.slice(0, 2)}${code}`.slice(0, 4);
  if (!taken.has(suffixed)) return suffixed;
  for (let n = 1; n < 1000; n += 1) {
    const candidate = `${base.slice(0, 1)}${n}`.slice(0, 4);
    if (!taken.has(candidate)) return candidate;
  }
  return base;
}

/**
 * `OC-` + 34 with 4 digits → `OC-0034`. A per-branch series also prints the short code of the branch between the prefix and the
 * number: `NV-` + `HK` + 123 → `NV-HK-000123`.
 */
export function printSeriesNumber(prefix: string, padding: number, sequence: number, branchShortCode?: string | null): string {
  return `${prefix}${branchShortCode ? `${branchShortCode}-` : ''}${String(sequence).padStart(padding, '0')}`;
}
