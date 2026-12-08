/**
 * Purchasing (HU-COM-01, 02, 07, 08, 09, 10): suppliers and purchase orders up to "Por aprobar". Pure rules (numbering, terms,
 * order totals, approval threshold, timeline, supplier validation) plus the contracts of the API. Money is always `Decimal`
 * and every document keeps its own currency: the two currencies are never added together.
 */
import { Decimal, COST_SCALE, MONEY_SCALE, type Currency, type CurrencyTotals } from './money';
import { isNitFormatValid, normalizeNit } from './nit';
import type { SupplierPaymentMethod, SupplierPaymentStatus } from './purchasing-payables';
import type { PurchaseOrderStatus } from './state-machine';

// ── Numbering ──

/** Series of the purchasing documents: a row-locked counter per company (`document_sequences`), a printed prefix and the digits. */
export const PURCHASING_DOCUMENT_SERIES = {
  /** `PR-001` */
  supplier: { key: 'SUPPLIER', prefix: 'PR-', digits: 3 },
  /** `OC-0034` */
  purchaseOrder: { key: 'PURCHASE_ORDER', prefix: 'OC-', digits: 4 },
  /** `RC-0012` */
  goodsReceipt: { key: 'GOODS_RECEIPT', prefix: 'RC-', digits: 4 },
  /** `IMP-007` */
  importFile: { key: 'IMPORT_FILE', prefix: 'IMP-', digits: 3 },
  /** `PG-0009` */
  supplierPayment: { key: 'SUPPLIER_PAYMENT', prefix: 'PG-', digits: 4 },
} as const;

export type PurchasingDocumentSeries = keyof typeof PURCHASING_DOCUMENT_SERIES;

export function formatPurchasingNumber(series: PurchasingDocumentSeries, sequence: number): string {
  const { prefix, digits } = PURCHASING_DOCUMENT_SERIES[series];
  return `${prefix}${String(sequence).padStart(digits, '0')}`;
}

// ── Vocabulary ──

export const SUPPLIER_ORIGINS = ['DOMESTIC', 'FOREIGN'] as const;
export type SupplierOrigin = (typeof SUPPLIER_ORIGINS)[number];

export const SUPPLIER_NIT_STATUSES = ['VERIFIED', 'OBSERVED', 'NOT_APPLICABLE'] as const;
export type SupplierNitStatus = (typeof SUPPLIER_NIT_STATUSES)[number];

export const SUPPLIER_DOCUMENT_KINDS = ['CONTRACT', 'OTHER'] as const;
export type SupplierDocumentKind = (typeof SUPPLIER_DOCUMENT_KINDS)[number];

export const SUPPLIER_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type SupplierStatus = (typeof SUPPLIER_STATUSES)[number];

export const PURCHASE_ORDER_STATUSES: readonly PurchaseOrderStatus[] = [
  'DRAFT',
  'PENDING_APPROVAL',
  'APPROVED',
  'SENT',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'INVOICED',
  'IN_IMPORT',
  'REJECTED',
  'CANCELLED',
];

export const PURCHASING_PAGE_SIZE_DEFAULT = 25;
export const PURCHASING_PAGE_SIZE_MAX = 100;
export const SUPPLIER_NAME_MAX = 120;
export const SUPPLIER_TERM_DAYS_MAX = 365;
export const PURCHASE_ORDER_MAX_LINES = 200;
export const PURCHASE_ORDER_MAX_QUANTITY = 1_000_000;
export const PURCHASE_ORDER_NOTES_MAX = 500;
/** Most a document name may have. */
export const SUPPLIER_DOCUMENT_NAME_MAX = 120;

// ── Supplier rules ──

/** A domestic supplier is paid in Bs and a foreign one in USD ("Sin NIT (exterior)"). */
export function supplierCurrencyFor(origin: SupplierOrigin): Currency {
  return origin === 'DOMESTIC' ? 'BOB' : 'USD';
}

export interface SupplierTerm {
  days: number;
  /** Percent paid in advance ("50 % anticipo"), as a decimal string; null or zero for none. */
  advancePercent: string | null;
}

const trimPercent = (value: string): string => value.replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');

/** "Contado", "30 días", "50 % anticipo", "50 % anticipo, saldo a 30 días". */
export function supplierTermLabel(term: SupplierTerm): string {
  const advance = term.advancePercent !== null && !Decimal.of(term.advancePercent).isZero() ? trimPercent(term.advancePercent) : null;
  const days = term.days === 0 ? 'Contado' : term.days === 1 ? '1 día' : `${term.days} días`;
  if (advance === null) return days;
  return term.days === 0 ? `${advance} % anticipo` : `${advance} % anticipo, saldo a ${term.days} días`;
}

export interface SupplierInput {
  name: string;
  origin: SupplierOrigin;
  nit?: string | null;
  countryId?: string | null;
  paymentTermDays: number;
  advancePercent?: string | null;
  address?: string | null;
}

export type SupplierFieldError =
  | { field: 'name'; error: 'REQUIRED' | 'TOO_LONG' }
  | { field: 'nit'; error: 'REQUIRED' | 'FORMAT' }
  | { field: 'countryId'; error: 'REQUIRED' }
  | { field: 'paymentTermDays'; error: 'INVALID' }
  | { field: 'advancePercent'; error: 'INVALID' | 'NOT_FOREIGN' };

/**
 * The format rules of a supplier: a name; a domestic supplier needs a NIT of a valid format (whether the SIN knows it is a separate,
 * online check); a foreign one needs its country and has no NIT; the term is whole days and the advance a percent between 0 and 100
 * that only a foreign supplier has.
 */
export function validateSupplierInput(input: SupplierInput): SupplierFieldError[] {
  const errors: SupplierFieldError[] = [];
  const name = input.name?.trim() ?? '';
  if (!name) errors.push({ field: 'name', error: 'REQUIRED' });
  else if (name.length > SUPPLIER_NAME_MAX) errors.push({ field: 'name', error: 'TOO_LONG' });

  if (input.origin === 'DOMESTIC') {
    const nit = input.nit?.trim() ?? '';
    if (!nit) errors.push({ field: 'nit', error: 'REQUIRED' });
    else if (!isNitFormatValid(nit)) errors.push({ field: 'nit', error: 'FORMAT' });
  } else if (!input.countryId) {
    errors.push({ field: 'countryId', error: 'REQUIRED' });
  }

  if (!Number.isInteger(input.paymentTermDays) || input.paymentTermDays < 0 || input.paymentTermDays > SUPPLIER_TERM_DAYS_MAX) {
    errors.push({ field: 'paymentTermDays', error: 'INVALID' });
  }
  if (input.advancePercent !== undefined && input.advancePercent !== null) {
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(input.advancePercent) || Decimal.of(input.advancePercent).cmp(Decimal.of('100')) > 0) {
      errors.push({ field: 'advancePercent', error: 'INVALID' });
    } else if (input.origin === 'DOMESTIC' && !Decimal.of(input.advancePercent).isZero()) {
      errors.push({ field: 'advancePercent', error: 'NOT_FOREIGN' });
    }
  }
  return errors;
}

/** The NIT as it is stored: normalized for a domestic supplier, always `null` for a foreign one (it never generates a VAT credit). */
export function supplierStoredNit(origin: SupplierOrigin, nit: string | null | undefined): string | null {
  return origin === 'DOMESTIC' && nit ? normalizeNit(nit) : null;
}

// ── Order rules ──

export interface PurchaseOrderLineInput {
  quantity: number;
  /** Cost of one unit in the order's currency, up to four decimals. */
  unitCost: string;
}

export interface PurchaseOrderTotals {
  /** The subtotal of each line, in the order of the input. */
  subtotals: string[];
  total: string;
}

/** `quantity × unitCost` rounded to cents for each line, and their sum. The server computes it again whatever the client sent. */
export function purchaseOrderTotals(lines: readonly PurchaseOrderLineInput[]): PurchaseOrderTotals {
  const subtotals = lines.map((line) => Decimal.of(line.unitCost, COST_SCALE).mul(line.quantity, MONEY_SCALE));
  const total = subtotals.reduce((acc, value) => acc.add(value), Decimal.zero());
  return { subtotals: subtotals.map((value) => value.toString()), total: total.toString() };
}

/** The total of an order in bolivianos: the amount of a USD order times the rate stored in it; a Bs order has rate 1. */
export function orderTotalInBob(total: string, exchangeRate: string): string {
  return Decimal.of(total).mul(Decimal.of(exchangeRate, COST_SCALE), MONEY_SCALE).toString();
}

/** An order needs approval unless the company set a threshold and the order is below it (decision #56). */
export function requiresApproval(totalInBob: string, threshold: string | null): boolean {
  if (threshold === null) return true;
  return Decimal.of(totalInBob).cmp(Decimal.of(threshold)) >= 0;
}

/** "Normal" or "Bajo mínimo" of an order line (CO-06): at or under the minimum of the receiving warehouse, when it has one. */
export type PurchaseStockFlag = 'NORMAL' | 'BELOW_MINIMUM';

export function purchaseStockFlag(stock: number, minStock: number | null): PurchaseStockFlag {
  return minStock !== null && stock <= minStock ? 'BELOW_MINIMUM' : 'NORMAL';
}

// ── Deciding and sending an order (HU-COM-11, 12) ──

/** What Management does with an order waiting for approval (CO-07): "Aprobar", "Observar" (back to the draft) or "Rechazar". */
export const ORDER_DECISIONS = ['APPROVE', 'QUERY', 'REJECT'] as const;
export type OrderDecision = (typeof ORDER_DECISIONS)[number];

export const ORDER_DECISION_COMMENT_MAX = 500;

export type OrderDecisionFieldError = { field: 'decision'; error: 'INVALID' } | { field: 'comment'; error: 'REQUIRED' | 'TOO_LONG' };

/** The comment is required to query or reject an order and optional to approve it. */
export function validateOrderDecision(input: { decision: string; comment?: string | null }): OrderDecisionFieldError[] {
  if (!(ORDER_DECISIONS as readonly string[]).includes(input.decision)) return [{ field: 'decision', error: 'INVALID' }];
  const comment = input.comment?.trim() ?? '';
  if (comment.length > ORDER_DECISION_COMMENT_MAX) return [{ field: 'comment', error: 'TOO_LONG' }];
  if (input.decision !== 'APPROVE' && comment === '') return [{ field: 'comment', error: 'REQUIRED' }];
  return [];
}

/** How the order reaches the supplier (CO-08): by e-mail, printed, or both. */
export const PURCHASE_ORDER_SEND_VIAS = ['EMAIL', 'PRINT', 'BOTH'] as const;
export type PurchaseOrderSendVia = (typeof PURCHASE_ORDER_SEND_VIAS)[number];

/** A send that includes the e-mail needs an address. */
export function sendNeedsEmail(via: PurchaseOrderSendVia): boolean {
  return via === 'EMAIL' || via === 'BOTH';
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PURCHASE_ORDER_EMAIL_MAX = 254;

export function isEmailValid(value: string): boolean {
  return value.length <= PURCHASE_ORDER_EMAIL_MAX && EMAIL_PATTERN.test(value);
}

// ── Timeline (CO-06) ──

export type PurchaseOrderTimelineKey = 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'SENT' | 'RECEIVED';
export type PurchaseOrderTimelineState = 'done' | 'current' | 'warning' | 'pending';

export interface PurchaseOrderTimelineStep {
  key: PurchaseOrderTimelineKey;
  state: PurchaseOrderTimelineState;
  /** `YYYY-MM-DD` of the step, when it happened; `null` when it has not. */
  date: string | null;
}

export interface PurchaseOrderTimelineInput {
  status: PurchaseOrderStatus;
  createdDay: string;
  submittedDay: string | null;
  approvedDay: string | null;
  sentDay: string | null;
  receivedDay: string | null;
}

const TIMELINE_KEYS: readonly PurchaseOrderTimelineKey[] = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'RECEIVED'];

/**
 * Borrador → Por aprobar → Aprobada → Enviada al proveedor → Recibida. Steps before the current one are done, the ones after are
 * pending. A rejected order stops at "Por aprobar" and a cancelled one at the step it was cancelled from; both show it as a warning.
 */
export function purchaseOrderTimeline(input: PurchaseOrderTimelineInput): PurchaseOrderTimelineStep[] {
  const dates: Record<PurchaseOrderTimelineKey, string | null> = {
    DRAFT: input.createdDay,
    PENDING_APPROVAL: input.submittedDay,
    APPROVED: input.approvedDay,
    SENT: input.sentDay,
    RECEIVED: input.receivedDay,
  };
  let index: number;
  let stop: PurchaseOrderTimelineState = 'current';
  switch (input.status) {
    case 'DRAFT':
      index = 0;
      break;
    case 'PENDING_APPROVAL':
      index = 1;
      break;
    case 'APPROVED':
      index = 2;
      break;
    case 'SENT':
      index = 3;
      break;
    case 'PARTIALLY_RECEIVED':
    case 'IN_IMPORT':
      index = 4;
      break;
    case 'RECEIVED':
    case 'INVOICED':
      index = 4;
      stop = 'done';
      break;
    case 'REJECTED':
      index = 1;
      stop = 'warning';
      break;
    case 'CANCELLED':
      index = input.approvedDay ? 2 : 0;
      stop = 'warning';
      break;
  }
  return TIMELINE_KEYS.map((key, position) => ({
    key,
    state: position < index ? 'done' : position === index ? stop : 'pending',
    date: position <= index ? dates[key] : null,
  }));
}

// ── Contracts: suppliers ──

export interface SupplierListQuery {
  q?: string;
  origin?: SupplierOrigin;
  currency?: Currency;
  /** `ADVANCE` or the days of the term ("0" = cash). */
  condition?: string;
  status?: SupplierStatus;
  page?: number;
  pageSize?: number;
}

export interface SupplierListItem {
  id: string;
  code: string;
  name: string;
  origin: SupplierOrigin;
  currency: Currency;
  nit: string | null;
  nitStatus: SupplierNitStatus;
  status: SupplierStatus;
  /** Orders that are not cancelled or rejected (invoices count too once HU-COM-05 exists). */
  purchasesCount: number;
  /** What is owed to the supplier, in its currency: its registered invoices less what the paid payments applied. */
  /** What is also owed in the other currency (Bs or USD), when the supplier has invoices in it; never added to `balance`. */
  otherBalance?: string;
  balance: string;
  termLabel: string;
}

export interface SupplierListResponse {
  items: SupplierListItem[];
  total: number;
  page: number;
  pageSize: number;
  /** The balance of all the suppliers that match the filters (not only this page), one total per currency. */
  totals: CurrencyTotals;
}

export interface SupplierDocumentItem {
  id: string;
  kind: SupplierDocumentKind;
  name: string;
  sizeBytes: number;
  uploadedAt: string;
}

export interface SupplierOrderRow {
  id: string;
  number: string;
  createdAt: string;
  currency: Currency;
  total: string;
  status: PurchaseOrderStatus;
}

/** A payment of the supplier, for the "Pagos" tab of its file (CO-02). */
export interface SupplierPaymentRow {
  id: string;
  number: string;
  date: string;
  currency: Currency;
  total: string;
  method: SupplierPaymentMethod;
  status: SupplierPaymentStatus;
}

export interface SupplierDetail {
  id: string;
  code: string;
  name: string;
  origin: SupplierOrigin;
  currency: Currency;
  nit: string | null;
  nitStatus: SupplierNitStatus;
  nitVerifiedAt: string | null;
  nitVerifiedBy: string | null;
  country: { id: string; code: string; name: string } | null;
  paymentTermDays: number;
  advancePercent: string | null;
  termLabel: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  contactName: string | null;
  categories: string[];
  notes: string | null;
  status: SupplierStatus;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  /** A supplier with orders is never deleted, only deactivated. */
  hasPurchases: boolean;
  kpis: {
    /** The La Paz year the purchases are counted in. */
    year: number;
    /** Orders of the year that are not cancelled or rejected, one total per currency. */
    purchasesYear: CurrencyTotals;
    balance: string;
    /** Owed in the other currency, when there is something. */
    otherBalance?: string;
    nextDueDate: string | null;
    lastPurchase: { number: string; date: string; currency: Currency; total: string } | null;
  };
  /** The payable balance split (CO-02); all zero until HU-COM-05 and HU-COM-06 exist. */
  balanceSplit: { invoices: string; creditNotes: string; advances: string };
  recentOrders: SupplierOrderRow[];
  /** The last payments made or scheduled to the supplier. */
  recentPayments: SupplierPaymentRow[];
  documents: SupplierDocumentItem[];
}

export interface SupplierWriteRequest {
  name: string;
  origin: SupplierOrigin;
  nit?: string | null;
  countryId?: string | null;
  paymentTermDays: number;
  advancePercent?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  contactName?: string | null;
  categories?: string[];
  notes?: string | null;
}

/** A country of origin the supplier form offers (the company's own list, the same the brands and products use). */
export interface SupplierCountryOption {
  id: string;
  code: string;
  name: string;
}

export interface SupplierNitCheck {
  nitStatus: SupplierNitStatus;
  /** What the SIN answered, when it did. */
  messages: string[];
}

// ── Contracts: purchase orders ──

export interface PurchaseOrderListQuery {
  q?: string;
  supplierId?: string;
  currency?: Currency;
  status?: PurchaseOrderStatus;
  page?: number;
  pageSize?: number;
}

export interface PurchaseOrderListItem {
  id: string;
  number: string;
  supplierId: string;
  supplierName: string;
  currency: Currency;
  createdAt: string;
  itemsCount: number;
  total: string;
  status: PurchaseOrderStatus;
}

export interface PurchaseOrderListResponse {
  items: PurchaseOrderListItem[];
  total: number;
  page: number;
  pageSize: number;
  /** The total of all the orders that match the filters, one per currency, never converted. */
  totals: CurrencyTotals;
  /** True when the company has no order at all (not only none that match): the list shows the empty state. */
  empty: boolean;
}

export interface PurchaseOrderLine {
  id: string;
  productId: string;
  sku: string;
  code: string;
  name: string;
  quantity: number;
  unitCost: string;
  subtotal: string;
  /** Stock of the product in the receiving warehouse now. */
  stock: number;
  stockFlag: PurchaseStockFlag;
}

export interface PurchaseOrderDetail {
  id: string;
  number: string;
  status: PurchaseOrderStatus;
  supplier: { id: string; code: string; name: string; origin: SupplierOrigin; nit: string | null };
  branch: { id: string; name: string };
  warehouse: { id: string; name: string };
  currency: Currency;
  /** `1.0000` for Bs. */
  exchangeRate: string;
  paymentTermDays: number;
  advancePercent: string | null;
  termLabel: string;
  expectedAt: string;
  notes: string | null;
  total: string;
  /** The total in Bs, for the approval threshold; equals `total` for a Bs order. */
  totalInBob: string;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
  lines: PurchaseOrderLine[];
  timeline: PurchaseOrderTimelineStep[];
  /** The approval request of the order; null before it is submitted or when it was approved without one. */
  approval: { status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN'; requestedAt: string; decidedAt: string | null; comment: string | null } | null;
  /** True when the order was approved by itself because it was under the threshold. */
  autoApproved: boolean;
  /** How it was sent and to which e-mail, once it is `SENT` (CO-08). */
  sendVia: PurchaseOrderSendVia | null;
  sentToEmail: string | null;
  /** The e-mail the send dialog offers: the supplier's. */
  supplierEmail: string | null;
  canEdit: boolean;
  canSubmit: boolean;
  canCancel: boolean;
  /** Management can approve, query or reject it: it waits for a decision and the caller has `purchasing.orders.approve`. */
  canDecide: boolean;
  /** Approved and the caller has `purchasing.orders.create`. */
  canSend: boolean;
}

export interface PurchaseOrderDecideRequest {
  decision: OrderDecision;
  comment?: string | null;
  expectedUpdatedAt: string;
}

export interface PurchaseOrderSendRequest {
  via: PurchaseOrderSendVia;
  email?: string | null;
  expectedUpdatedAt: string;
}

/** What the printed order (CO-08 "Impresión") shows. */
export interface PurchaseOrderPrintData {
  number: string;
  company: string;
  supplier: { name: string; nit: string | null };
  branch: string;
  currency: Currency;
  expectedAt: string;
  termLabel: string;
  notes: string | null;
  lines: { code: string; name: string; quantity: number; unitCost: string; subtotal: string }[];
  total: string;
}

export interface PurchaseOrderLineRequest {
  productId: string;
  quantity: number;
  /** Decimal string with up to four decimals, in the order's currency. */
  unitCost: string;
}

export interface PurchaseOrderWriteRequest {
  supplierId: string;
  /** Bs or USD; the editor starts with the currency of the supplier. */
  currency: Currency;
  branchId: string;
  /** `YYYY-MM-DD` */
  expectedAt: string;
  notes?: string | null;
  lines: PurchaseOrderLineRequest[];
  /** Sent back by the editor when it edits a draft: refused when someone saved the order meanwhile. */
  expectedUpdatedAt?: string;
}

export interface PurchaseOrderEditorContext {
  usdExchangeRate: string;
  approvalThreshold: string | null;
  /** Branches the user operates, each with the warehouse that receives (its main warehouse). */
  branches: { id: string; name: string; warehouseId: string; warehouseName: string }[];
}

export interface PurchaseOrderProductResult {
  id: string;
  sku: string;
  code: string;
  name: string;
  brandName: string;
  /** Stock in the receiving warehouse. */
  stock: number;
}
