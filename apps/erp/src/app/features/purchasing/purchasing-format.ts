import {
  Decimal,
  formatCurrencyTotals,
  type ApiProblem,
  type Currency,
  type PurchaseOrderDetail,
  type PurchaseOrderListItem,
  type PurchaseOrderStatus,
  type PurchaseOrderTimelineKey,
  type PurchaseOrderTimelineState,
  type PurchaseOrderTimelineStep,
  type SupplierListItem,
  type SupplierNitStatus,
  type SupplierOrigin,
  type SupplierStatus,
} from '@rodasoft/domain';
import type { DocTableCell, DocTableRow, DocTableStatus, ReceiptItem, ReceiptRow, SelectOption, StatusTimelineStep } from '@rodasoft/ui';
import { messageFor } from '../../core/api-error';

/** Rows per page of the supplier and order lists. */
export const PURCHASING_PAGE_SIZE = 10;

/** `1.280,00` with the symbol of its own currency: "Bs 1.280,00" or "USD 1.280,00". Amounts of two currencies are never added. */
export const formatMoney = (amount: string, currency: Currency): string => Decimal.of(amount).format(currency);

/** `2026-11-14` → `14/11/2026` */
export function formatDay(day: string): string {
  const [year, month, date] = day.slice(0, 10).split('-');
  return `${date}/${month}/${year}`;
}

const DATE_TIME = new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', day: '2-digit', month: '2-digit', year: 'numeric' });

/** The La Paz day of an instant, `14/11/2026`. */
export const formatInstantDay = (iso: string): string => DATE_TIME.format(new Date(iso));

/** "1,2 MB", "340 KB" */
export function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// ── Suppliers ──

export const ORIGIN_LABELS: Record<SupplierOrigin, string> = { DOMESTIC: 'Nacional', FOREIGN: 'Exterior' };
export const CURRENCY_LABELS: Record<Currency, string> = { BOB: 'Bs', USD: 'USD' };

export const ORIGIN_OPTIONS: SelectOption[] = (Object.keys(ORIGIN_LABELS) as SupplierOrigin[]).map((value) => ({ value, label: ORIGIN_LABELS[value] }));
export const CURRENCY_OPTIONS: SelectOption[] = [
  { value: 'BOB', label: 'Bolivianos (Bs)' },
  { value: 'USD', label: 'Dólares (USD)' },
];
/** The terms ("Condición") the list can be filtered by: the value is what the API takes. */
export const CONDITION_OPTIONS: SelectOption[] = [
  { value: '0', label: 'Contado' },
  { value: '15', label: '15 días' },
  { value: '30', label: '30 días' },
  { value: '45', label: '45 días' },
  { value: '60', label: '60 días' },
  { value: 'ADVANCE', label: 'Con anticipo' },
];
export const SUPPLIER_STATUS_PILLS: Record<SupplierStatus, DocTableStatus> = {
  ACTIVE: { label: 'Activo', status: 'success' },
  INACTIVE: { label: 'Inactivo', status: 'idle' },
};
export const SUPPLIER_STATUS_OPTIONS: SelectOption[] = (Object.keys(SUPPLIER_STATUS_PILLS) as SupplierStatus[]).map((value) => ({ value, label: SUPPLIER_STATUS_PILLS[value].label }));
export const NIT_STATUS_PILLS: Record<SupplierNitStatus, DocTableStatus> = {
  VERIFIED: { label: 'NIT verificado', status: 'success', icon: 'check' },
  OBSERVED: { label: 'NIT observado', status: 'warning', icon: 'alert' },
  NOT_APPLICABLE: { label: 'Sin NIT (exterior)', status: 'idle' },
};

export const parseOrigin = (raw: string | null): SupplierOrigin | null => (raw !== null && Object.hasOwn(ORIGIN_LABELS, raw) ? (raw as SupplierOrigin) : null);
export const parseCurrency = (raw: string | null): Currency | null => (raw === 'BOB' || raw === 'USD' ? raw : null);
export const parseCondition = (raw: string | null): string | null => (raw !== null && CONDITION_OPTIONS.some((option) => option.value === raw) ? raw : null);
export const parseSupplierStatus = (raw: string | null): SupplierStatus | null => (raw === 'ACTIVE' || raw === 'INACTIVE' ? raw : null);

/** The identification shown under a supplier: its NIT, or "Sin NIT (exterior)". */
export const identificationOf = (supplier: { nit: string | null }): string => supplier.nit ?? 'Sin NIT (exterior)';

/** The row of CO-01. "NIT observado" is a pill under the name, not part of the term column (design question 8). */
export function toSupplierRow(item: SupplierListItem): DocTableRow {
  return {
    id: item.id,
    label: item.code,
    cells: {
      code: item.code,
      supplier: item.name,
      origin: `${ORIGIN_LABELS[item.origin]} · ${CURRENCY_LABELS[item.currency]}`,
      purchases: item.purchasesCount,
      balance: formatMoney(item.balance, item.currency),
      term: item.termLabel,
      actions: null,
    },
  };
}

/** The total row of CO-01: the payable balance of the suppliers that match, one total per currency. */
export function toSupplierTotals(count: number, totals: { BOB: string; USD: string }): Record<string, DocTableCell> {
  return { code: 'Total', supplier: `${count} ${count === 1 ? 'proveedor' : 'proveedores'}`, origin: '', purchases: '', balance: formatCurrencyTotals(totals), term: '' };
}

// ── Purchase orders ──

export const ORDER_STATUS_PILLS: Record<PurchaseOrderStatus, DocTableStatus> = {
  DRAFT: { label: 'Borrador', status: 'idle' },
  PENDING_APPROVAL: { label: 'Por aprobar', status: 'warning' },
  APPROVED: { label: 'Aprobada', status: 'info' },
  SENT: { label: 'Enviada al proveedor', status: 'info' },
  PARTIALLY_RECEIVED: { label: 'Parcialmente recibida', status: 'warning' },
  RECEIVED: { label: 'Recibida', status: 'success', icon: 'check' },
  INVOICED: { label: 'Facturada', status: 'success', icon: 'check' },
  IN_IMPORT: { label: 'En importación', status: 'info' },
  REJECTED: { label: 'Rechazada', status: 'danger' },
  CANCELLED: { label: 'Anulada', status: 'idle' },
};
export const ORDER_STATUS_OPTIONS: SelectOption[] = (Object.keys(ORDER_STATUS_PILLS) as PurchaseOrderStatus[]).map((value) => ({ value, label: ORDER_STATUS_PILLS[value].label }));
export const parseOrderStatus = (raw: string | null): PurchaseOrderStatus | null => (raw !== null && Object.hasOwn(ORDER_STATUS_PILLS, raw) ? (raw as PurchaseOrderStatus) : null);

export function toOrderRow(item: PurchaseOrderListItem): DocTableRow {
  return {
    id: item.id,
    label: item.number,
    cells: {
      number: item.number,
      supplier: item.supplierName,
      date: formatInstantDay(item.createdAt),
      items: item.itemsCount,
      total: formatMoney(item.total, item.currency),
      status: ORDER_STATUS_PILLS[item.status],
    },
  };
}

/** The total row of CO-04: the orders of the filter, one total per currency. */
export function toOrderTotals(count: number, totals: { BOB: string; USD: string }): Record<string, DocTableCell> {
  return { number: 'Total', supplier: `${count} ${count === 1 ? 'orden' : 'órdenes'}`, date: '', items: '', total: formatCurrencyTotals(totals), status: '' };
}

export const TIMELINE_LABELS: Record<PurchaseOrderTimelineKey, string> = {
  DRAFT: 'Borrador',
  PENDING_APPROVAL: 'Por aprobar',
  APPROVED: 'Aprobada',
  SENT: 'Enviada al proveedor',
  RECEIVED: 'Recibida',
};
const TIMELINE_STATE_LABELS: Record<PurchaseOrderTimelineState, string> = { done: 'Completado', current: 'En curso', warning: 'Detenido', pending: 'Pendiente' };

/** The timeline as `rs-status-timeline` draws it: the day under each step, a dash while it has not happened. */
export function toTimelineSteps(steps: readonly PurchaseOrderTimelineStep[]): StatusTimelineStep[] {
  return steps.map((step) => ({
    label: TIMELINE_LABELS[step.key],
    caption: step.date ? formatDay(step.date) : '—',
    state: step.state,
    stateLabel: TIMELINE_STATE_LABELS[step.state],
  }));
}

/** The approval of an order as the indicator of CO-06 reads it. */
export function approvalLabel(order: { status: PurchaseOrderStatus; approval: { status: string } | null; autoApproved: boolean }): string {
  if (order.autoApproved) return 'Aprobada automáticamente';
  if (order.approval?.status === 'PENDING') return 'Esperando a Gerencia';
  if (order.approval?.status === 'APPROVED') return 'Aprobada';
  if (order.approval?.status === 'REJECTED') return 'Rechazada';
  if (order.approval?.status === 'WITHDRAWN') return 'Retirada';
  return 'Sin enviar a aprobación';
}

// ── Errors ──

/** Messages that say it better for purchasing than the shared ones of the sales screens (the same code, another document). */
const LOCAL_MESSAGES: Record<string, string> = {
  INVALID_TRANSITION: 'La orden cambió de estado. Actualiza la pantalla.',
  PRODUCT_INACTIVE: 'Un producto de la orden está desactivado. Quítalo para continuar.',
  COUNTRY_NOT_FOUND: 'El país elegido ya no existe.',
  FILE_TOO_LARGE: 'El archivo supera el límite de 10 MB.',
  UNSUPPORTED_FILE_TYPE: 'Solo se aceptan archivos PDF, JPG o PNG.',
  INVALID_FILTER: 'Los filtros no son válidos.',
};

/** The Spanish message of an API problem of the purchasing screens. */
export function purchasingMessage(problem: Pick<ApiProblem, 'code' | 'message'>): string {
  return LOCAL_MESSAGES[problem.code] ?? messageFor(problem.code) ?? problem.message;
}

// ── Printed order ──

/** The order drawn as a document for `rs-receipt` on letter paper: the printed copy the supplier or the warehouse keeps. */
export function orderDocument(order: PurchaseOrderDetail): {
  headerLines: string[];
  metaRows: ReceiptRow[];
  items: ReceiptItem[];
  totalRows: ReceiptRow[];
  footerLines: string[];
} {
  const exchange = order.currency === 'USD' ? `Bs ${order.exchangeRate.replace('.', ',')} por USD` : 'No aplica en bolivianos';
  return {
    headerLines: [`${order.supplier.code} · ${order.supplier.name}`, order.supplier.nit ?? 'Sin NIT (exterior)'],
    metaRows: [
      { label: 'Orden de compra', value: order.number },
      { label: 'Fecha', value: formatInstantDay(order.createdAt) },
      { label: 'Entrega estimada', value: formatDay(order.expectedAt) },
      { label: 'Recibe', value: `${order.branch.name} · ${order.warehouse.name}` },
      { label: 'Condición de pago', value: order.termLabel },
      { label: 'Tipo de cambio', value: exchange },
    ],
    items: order.lines.map((line) => ({
      description: `${line.code} · ${line.name}`,
      detail: `${line.quantity} × ${formatMoney(line.unitCost, order.currency)}`,
      total: formatMoney(line.subtotal, order.currency),
    })),
    totalRows: [{ label: 'Total', value: formatMoney(order.total, order.currency), strong: true }],
    footerLines: [order.notes ?? '', `Importes en ${order.currency === 'USD' ? 'dólares (USD)' : 'bolivianos (Bs)'}.`].filter(Boolean),
  };
}
