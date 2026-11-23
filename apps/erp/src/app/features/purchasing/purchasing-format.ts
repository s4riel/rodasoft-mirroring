import {
  Decimal,
  formatCurrencyTotals,
  type ApiProblem,
  type Currency,
  type GoodsReceiptListItem,
  type GoodsReceiptStatus,
  type ApportionmentBasis,
  type ApportionmentScope,
  type CostDecision,
  type ImportCostStatus,
  type ImportCostType,
  type ImportFileDetail,
  type ImportFileListItem,
  type ImportFileStatus,
  type ImportTimelineKey,
  type ImportTimelineStep,
  type PayableRow,
  type PayableStatus,
  type PurchaseInvoiceListItem,
  type StatementInvoiceRow,
  type StatementPaymentRow,
  type SupplierPaymentMethod,
  type SupplierPaymentStatus,
  type PurchaseInvoiceStatus,
  type PurchaseOrderDetail,
  type PurchaseOrderListItem,
  type PurchaseOrderSendVia,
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
      balance: formatSupplierBalance(item.balance, item.currency, item.otherBalance),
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

// ── Goods receipts ──

export const RECEIPT_STATUS_PILLS: Record<GoodsReceiptStatus, DocTableStatus> = {
  PARTIAL: { label: 'Parcial', status: 'warning' },
  CONFIRMED: { label: 'Confirmada', status: 'success', icon: 'check' },
};
export const RECEIPT_STATUS_OPTIONS: SelectOption[] = (Object.keys(RECEIPT_STATUS_PILLS) as GoodsReceiptStatus[]).map((value) => ({ value, label: RECEIPT_STATUS_PILLS[value].label }));
export const parseReceiptStatus = (raw: string | null): GoodsReceiptStatus | null => (raw !== null && Object.hasOwn(RECEIPT_STATUS_PILLS, raw) ? (raw as GoodsReceiptStatus) : null);

/** The row of CO-09: the number, the supplier with its order, the day, the pieces, the value and the status. */
export function toReceiptRow(item: GoodsReceiptListItem): DocTableRow {
  return {
    id: item.id,
    label: item.number,
    cells: {
      number: item.number,
      supplier: item.supplierName + ' · ' + item.orderNumber,
      date: formatInstantDay(item.date),
      items: item.itemsCount,
      value: formatMoney(item.value, item.currency),
      status: RECEIPT_STATUS_PILLS[item.status],
      actions: null,
    },
  };
}

/** The total row of CO-09: the value of the receipts of the filter, one total per currency. */
export function toReceiptTotals(count: number, totals: { BOB: string; USD: string }): Record<string, DocTableCell> {
  return { number: 'Total', supplier: count + ' ' + (count === 1 ? 'recepción' : 'recepciones'), date: '', items: '', value: formatCurrencyTotals(totals), status: '' };
}

// ── Purchase invoices ──

export const INVOICE_STATUS_PILLS: Record<PurchaseInvoiceStatus, DocTableStatus> = {
  DRAFT: { label: 'Borrador', status: 'idle' },
  REGISTERED: { label: 'Registrada', status: 'success', icon: 'check' },
  OBSERVED: { label: 'Observada', status: 'warning', icon: 'alert' },
  VOIDED: { label: 'Anulada', status: 'idle' },
};
export const INVOICE_STATUS_OPTIONS: SelectOption[] = (Object.keys(INVOICE_STATUS_PILLS) as PurchaseInvoiceStatus[]).map((value) => ({ value, label: INVOICE_STATUS_PILLS[value].label }));
export const parseInvoiceStatus = (raw: string | null): PurchaseInvoiceStatus | null => (raw !== null && Object.hasOwn(INVOICE_STATUS_PILLS, raw) ? (raw as PurchaseInvoiceStatus) : null);
/** `2026-11` only; any other text is not a period filter. */
export const parsePeriod = (raw: string | null): string | null => (raw !== null && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : null);

/** `2026-11` → `Noviembre 2026` */
export function periodLabel(period: string): string {
  const [year, month] = period.split('-').map(Number);
  const names = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  return `${names[month - 1]} ${year}`;
}

/** The row of CO-18: number, supplier, date, total, tax credit and status. */
export function toInvoiceRow(item: PurchaseInvoiceListItem): DocTableRow {
  return {
    id: item.id,
    label: item.invoiceNumber,
    cells: {
      number: item.invoiceNumber,
      supplier: item.supplierName,
      date: formatDay(item.date),
      total: formatMoney(item.total, item.currency),
      credit: item.withVatCredit ? formatMoney(item.vatCredit, item.currency) : 'Sin crédito',
      status: INVOICE_STATUS_PILLS[item.status],
      actions: null,
    },
  };
}

/** The total row of CO-18: the invoices of the filter, one total per currency, and how many are observed. */
export function toInvoiceTotals(count: number, totals: { BOB: string; USD: string }, observed: number): Record<string, DocTableCell> {
  const noun = count + ' ' + (count === 1 ? 'factura' : 'facturas');
  return { number: 'Total', supplier: observed > 0 ? noun + ' · ' + observed + (observed === 1 ? ' observada' : ' observadas') : noun, date: '', total: formatCurrencyTotals(totals), credit: '', status: '' };
}

// ── Payables and payments ──

export const PAYABLE_STATUS_PILLS: Record<PayableStatus, DocTableStatus> = {
  CURRENT: { label: 'Vigente', status: 'info' },
  DUE_SOON: { label: 'Por vencer', status: 'warning' },
  OVERDUE: { label: 'Vencida', status: 'danger', icon: 'alert' },
  PAID: { label: 'Pagada', status: 'success', icon: 'check' },
};
export const PAYABLE_STATUS_OPTIONS: SelectOption[] = (Object.keys(PAYABLE_STATUS_PILLS) as PayableStatus[]).map((value) => ({ value, label: PAYABLE_STATUS_PILLS[value].label }));
export const parsePayableStatus = (raw: string | null): PayableStatus | null => (raw !== null && Object.hasOwn(PAYABLE_STATUS_PILLS, raw) ? (raw as PayableStatus) : null);

export const PAYMENT_STATUS_PILLS: Record<SupplierPaymentStatus, DocTableStatus> = {
  SCHEDULED: { label: 'Programado', status: 'info' },
  PAID: { label: 'Pagado', status: 'success', icon: 'check' },
  CANCELLED: { label: 'Anulado', status: 'idle' },
};
/** In the statement a payment that was made is "Aplicado" to the invoices. */
export const STATEMENT_PAYMENT_PILLS: Record<SupplierPaymentStatus, DocTableStatus> = {
  SCHEDULED: { label: 'Programado', status: 'info' },
  PAID: { label: 'Aplicado', status: 'success', icon: 'check' },
  CANCELLED: { label: 'Anulado', status: 'idle' },
};
export const PAYMENT_METHOD_LABELS: Record<SupplierPaymentMethod, string> = { TRANSFER: 'Transferencia', CHEQUE: 'Cheque' };
export const PAYMENT_METHOD_OPTIONS: SelectOption[] = (Object.keys(PAYMENT_METHOD_LABELS) as SupplierPaymentMethod[]).map((value) => ({ value, label: PAYMENT_METHOD_LABELS[value] }));

/** "en 5 días", "hoy", "hace 10 días": the days to the due date as the payables show them. */
export function dueText(daysToDue: number): string {
  if (daysToDue === 0) return 'Hoy';
  const days = Math.abs(daysToDue);
  const noun = days === 1 ? 'día' : 'días';
  return daysToDue > 0 ? `En ${days} ${noun}` : `Hace ${days} ${noun}`;
}

/** The row of CO-21. */
export function toPayableRow(item: PayableRow): DocTableRow {
  return {
    id: item.invoiceId,
    label: item.invoiceNumber,
    cells: {
      document: item.invoiceNumber,
      supplier: item.supplierName,
      due: formatDay(item.dueDate),
      days: item.status === 'PAID' ? '—' : dueText(item.daysToDue),
      balance: formatMoney(item.balance, item.currency),
      status: PAYABLE_STATUS_PILLS[item.status],
      actions: null,
    },
  };
}

/** The total row of CO-21: what is owed in the filter, one total per currency. */
export function toPayableTotals(count: number, totals: { BOB: string; USD: string }): Record<string, DocTableCell> {
  return { document: 'Total', supplier: count + ' ' + (count === 1 ? 'documento' : 'documentos'), due: '', days: '', balance: formatCurrencyTotals(totals), status: '' };
}

export function toStatementInvoiceRow(item: StatementInvoiceRow): DocTableRow {
  return {
    id: item.id,
    label: item.invoiceNumber,
    cells: { number: item.invoiceNumber, date: formatDay(item.date), due: formatDay(item.dueDate), total: formatMoney(item.total, item.currency), balance: formatMoney(item.balance, item.currency), status: PAYABLE_STATUS_PILLS[item.status] },
  };
}

export function toStatementPaymentRow(item: StatementPaymentRow): DocTableRow {
  return {
    id: item.id,
    label: item.number,
    cells: { number: item.number, date: formatDay(item.date), method: PAYMENT_METHOD_LABELS[item.method], total: formatMoney(item.total, item.currency), status: STATEMENT_PAYMENT_PILLS[item.status] },
  };
}

// ── Import files ──

export const IMPORT_STATUS_PILLS: Record<ImportFileStatus, DocTableStatus> = {
  ORDERED: { label: 'Orden enviada', status: 'info' },
  SHIPPED: { label: 'Embarcado', status: 'info' },
  IN_CUSTOMS: { label: 'En aduana', status: 'warning' },
  RECEIVED: { label: 'Recibido', status: 'success', icon: 'check' },
  CLOSED: { label: 'Cerrado', status: 'idle' },
  CANCELLED: { label: 'Cancelado', status: 'danger' },
};
export const IMPORT_STATUS_OPTIONS: SelectOption[] = (Object.keys(IMPORT_STATUS_PILLS) as ImportFileStatus[]).map((value) => ({ value, label: IMPORT_STATUS_PILLS[value].label }));
export const parseImportStatus = (raw: string | null): ImportFileStatus | null => (raw !== null && Object.hasOwn(IMPORT_STATUS_PILLS, raw) ? (raw as ImportFileStatus) : null);

export const IMPORT_COST_STATUS_LABELS: Record<ImportCostStatus, string> = { PENDING: 'Pendientes', SAVED: 'Guardados', CONFIRMED: 'Confirmados' };
export const IMPORT_COST_TYPE_LABELS: Record<ImportCostType, string> = { FOB: 'FOB', FREIGHT: 'Flete', INSURANCE: 'Seguro', DUTY: 'Aranceles', CUSTOMS_AGENT: 'Agente aduanero', LOCAL: 'Gastos locales' };
export const IMPORT_EXPENSE_OPTIONS: SelectOption[] = (['FREIGHT', 'INSURANCE', 'DUTY', 'CUSTOMS_AGENT', 'LOCAL'] as ImportCostType[]).map((value) => ({ value, label: IMPORT_COST_TYPE_LABELS[value] }));
export const BASIS_LABELS: Record<ApportionmentBasis, string> = { FOB_VALUE: 'Valor FOB', WEIGHT: 'Peso', QUANTITY: 'Cantidad' };
export const SCOPE_LABELS: Record<ApportionmentScope, string> = { ALL_PRODUCTS: 'Todos los productos', RECEIVED_ONLY: 'Solo los recibidos' };
export const DECISION_LABELS: Record<CostDecision, string> = { UPDATE: 'Actualizar costo promedio', KEEP: 'Mantener costo actual' };
export const parseBasis = (raw: string | null): ApportionmentBasis | null => (raw === 'FOB_VALUE' || raw === 'WEIGHT' || raw === 'QUANTITY' ? raw : null);
export const parseScope = (raw: string | null): ApportionmentScope | null => (raw === 'ALL_PRODUCTS' || raw === 'RECEIVED_ONLY' ? raw : null);

/** "23,98 %" for `0.239788`. */
export function percentText(fraction: string): string {
  const percent = Decimal.of(fraction, 6).mul(100, 2);
  return `${percent.toString().replace('.', ',')} %`;
}

/** The row of CO-13. */
export function toImportRow(item: ImportFileListItem): DocTableRow {
  return {
    id: item.id,
    label: item.number,
    cells: {
      number: item.number,
      order: `${item.supplierName} · ${item.orderNumber}`,
      date: formatInstantDay(item.createdAt),
      fob: formatMoney(item.fobTotal, item.currency),
      status: IMPORT_STATUS_PILLS[item.status],
      actions: null,
    },
  };
}

/** The total row of CO-13: the FOB of the files that match, one total per currency. */
export function toImportTotals(count: number, totals: { BOB: string; USD: string }): Record<string, DocTableCell> {
  return { number: 'Total', order: count + ' ' + (count === 1 ? 'expediente' : 'expedientes'), date: '', fob: formatCurrencyTotals(totals), status: '' };
}

export const IMPORT_TIMELINE_LABELS: Record<ImportTimelineKey, string> = { ORDERED: 'Orden enviada', SHIPPED: 'Embarcado', IN_CUSTOMS: 'En aduana', RECEIVED: 'Recibido', CLOSED: 'Cerrado' };

/** The timeline of CO-14 as `rs-status-timeline` draws it: "En aduana (DUI pendiente)" while the DUI is missing. */
export function toImportTimelineSteps(steps: readonly ImportTimelineStep[]): StatusTimelineStep[] {
  return steps.map((step) => ({
    label: step.note ? `${IMPORT_TIMELINE_LABELS[step.key]} (${step.note})` : IMPORT_TIMELINE_LABELS[step.key],
    caption: step.date ? formatDay(step.date) : '—',
    state: step.state,
    stateLabel: TIMELINE_STATE_LABELS[step.state],
  }));
}

/** The printed copy of a file: the products, the costs and the totals, as `rs-receipt` draws them on letter paper. */
export function importDocument(file: ImportFileDetail): {
  headerLines: string[];
  metaRows: ReceiptRow[];
  items: ReceiptItem[];
  totalRows: ReceiptRow[];
  footerLines: string[];
} {
  const fobBob = file.summary.fobBob;
  return {
    headerLines: [file.supplier.name, `Orden ${file.order.number}`],
    metaRows: [
      { label: 'Expediente', value: file.number },
      { label: 'Estado', value: IMPORT_STATUS_PILLS[file.status].label },
      { label: 'DUI', value: file.dui ?? 'Pendiente' },
      { label: 'Agente aduanero', value: file.customsAgent ?? 'Pendiente' },
      { label: 'Tipo de cambio', value: `Bs ${file.exchangeRate.replace('.', ',')} por USD` },
    ],
    items: [
      ...file.items.map((item) => ({
        description: `${item.code} · ${item.name}`,
        detail: `${item.quantity} × ${formatMoney(item.fobUnit, file.currency)}${item.finalUnitCost ? ` · costo final ${formatMoney(item.finalUnitCost, 'BOB')}` : ''}`,
        total: formatMoney(item.fobTotal, file.currency),
      })),
      ...file.costs.map((cost) => ({ description: `${IMPORT_COST_TYPE_LABELS[cost.type]} · ${cost.concept}`, detail: formatMoney(cost.amount, cost.currency), total: formatMoney(cost.amountBob, 'BOB') })),
    ],
    totalRows: [
      { label: 'FOB', value: formatMoney(fobBob, 'BOB') },
      { label: 'Gastos', value: formatMoney(file.summary.expensesBob, 'BOB') },
      { label: 'Gastos sobre FOB', value: percentText(file.summary.expensesOverFob) },
      { label: 'Total', value: formatMoney(file.summary.totalBob, 'BOB'), strong: true },
    ],
    footerLines: ['Los importes de los gastos están en bolivianos, con el tipo de cambio de cada uno.'],
  };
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

/** What the note of a sent order says: how it was sent and to which e-mail. */
export function sendSummary(via: PurchaseOrderSendVia, email: string | null): string {
  switch (via) {
    case 'EMAIL':
      return `Se envió por correo a ${email ?? 'el proveedor'}.`;
    case 'PRINT':
      return 'Se envió impresa.';
    case 'BOTH':
      return `Se envió por correo a ${email ?? 'el proveedor'} y se imprimió.`;
  }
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
  PURCHASE_ORDER_COMMENT_REQUIRED: 'Escribe el comentario para observar o rechazar la orden.',
  PURCHASE_ORDER_EMAIL_REQUIRED: 'Escribe el correo del proveedor para enviar la orden.',
  PURCHASE_ORDER_EMAIL_INVALID: 'El correo del proveedor no es válido.',
  GOODS_RECEIPT_NOT_FOUND: 'No encontramos la recepción.',
  GOODS_RECEIPT_ORDER_NOT_RECEIVABLE: 'La orden todavía no se envió al proveedor o ya no puede recibir mercadería.',
  GOODS_RECEIPT_EMPTY: 'Registra al menos una pieza recibida.',
  GOODS_RECEIPT_EXCESS: 'Una línea recibió más piezas de las que quedaban pendientes en la orden. Actualiza la pantalla.',
  GOODS_RECEIPT_PARTIAL_NOT_ALLOWED: 'La empresa no permite recibir menos piezas de las ordenadas.',
  GOODS_RECEIPT_LINE_INVALID: 'Una línea no pertenece a la orden. Actualiza la pantalla.',
  INSUFFICIENT_STOCK: 'No hay stock suficiente en el almacén.',
  PURCHASE_INVOICE_NOT_FOUND: 'No encontramos la factura de compra.',
  PURCHASE_INVOICE_DUPLICATE: 'Ese proveedor ya tiene una factura con el mismo número y autorización.',
  PURCHASE_INVOICE_LINK_MISMATCH: 'La recepción no es de la orden, o la orden no es de este proveedor.',
  PURCHASE_INVOICE_NOT_EDITABLE: 'Solo se puede editar una factura en borrador.',
  PURCHASE_INVOICE_MODIFIED: 'Alguien cambió la factura. Actualiza la pantalla.',
  PURCHASE_INVOICE_NOT_OBSERVED: 'La factura ya no está observada.',
  SUPPLIER_PAYMENT_NOT_FOUND: 'No encontramos el pago.',
  PAYMENT_ACCOUNT_NOT_FOUND: 'No encontramos la cuenta de pago.',
  PAYMENT_ACCOUNT_INACTIVE: 'La cuenta de pago está inactiva. Elige otra.',
  SUPPLIER_PAYMENT_CURRENCY_MISMATCH: 'Un pago cubre documentos de una sola moneda y sale de una cuenta de esa moneda.',
  SUPPLIER_PAYMENT_EXCEEDS_BALANCE: 'Un monto supera lo que todavía se debe de la factura. Actualiza la pantalla.',
  SUPPLIER_PAYMENT_PARTIAL_NOT_ALLOWED: 'La empresa no permite pagar menos que el saldo completo de una factura.',
  SUPPLIER_PAYMENT_INVOICE_NOT_PAYABLE: 'Una factura no es de este proveedor o no está registrada.',
  SUPPLIER_PAYMENT_MODIFIED: 'Alguien cambió el pago. Actualiza la pantalla.',
  SUPPLIER_PAYMENT_DATE_INVALID: 'La fecha del pago no es válida.',
  IMPORT_FILE_NOT_FOUND: 'No encontramos el expediente.',
  IMPORT_FILE_MODIFIED: 'Alguien cambió el expediente. Actualiza la pantalla.',
  IMPORT_FILE_HAS_RECEIPTS: 'Un expediente con recepciones no se puede cancelar.',
  IMPORT_FILE_NOT_RECEIVED: 'El expediente todavía no llegó completo. Elige "Solo los recibidos" o espera la recepción.',
  IMPORT_FILE_NOT_EDITABLE: 'Un expediente cerrado o cancelado ya no cambia.',
  IMPORT_FILE_DUI_REQUIRED: 'Escribe el DUI.',
  IMPORT_FILE_CUSTOMS_AGENT_REQUIRED: 'Escribe el agente aduanero.',
  IMPORT_FILE_RATE_REQUIRED: 'Escribe el tipo de cambio.',
  IMPORT_COST_INVALID: 'Revisa los costos: tipo, concepto, monto mayor que cero y tipo de cambio (1,00 en bolivianos).',
  IMPORT_FILE_WEIGHT_MISSING: 'Para prorratear por peso, todos los productos necesitan su peso.',
  IMPORT_FILE_NOTHING_TO_APPORTION: 'No hay productos a los que prorratear los gastos.',
  PERIOD_CLOSED: 'El período del IVA de esa fecha está cerrado. Elige otra fecha o pide reabrir el período.',
  SIAT_UNAVAILABLE: 'El SIAT no responde ahora. Intenta de nuevo en unos minutos.',
  VALIDATION_FAILED: 'Revisa los datos de la factura: número, autorización, fecha y total.',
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

/** What is owed in the currency of the supplier, plus what is owed in the other currency when there is something (never added together). */
export function formatSupplierBalance(balance: string, currency: Currency, other?: string): string {
  const main = formatMoney(balance, currency);
  if (!other || Number(other) === 0) return main;
  return main + ' · ' + formatMoney(other, currency === 'BOB' ? 'USD' : 'BOB');
}
