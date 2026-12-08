/**
 * Goods receipts (HU-COM-03, 13, 14): what arrived against a sent purchase order. Pure rules (differences per line, the checks that
 * refuse a receipt, the weighted average cost) plus the contracts of the API. Money is `Decimal`; quantities are whole pieces.
 */
import { COST_SCALE, Decimal, MONEY_SCALE, type Currency, type CurrencyTotals } from './money';
import type { PurchaseOrderStatus } from './state-machine';

export const GOODS_RECEIPT_STATUSES = ['PARTIAL', 'CONFIRMED'] as const;
export type GoodsReceiptStatus = (typeof GOODS_RECEIPT_STATUSES)[number];

/** `ref_type` of the kardex movements a receipt writes. */
export const GOODS_RECEIPT_REF_TYPE = 'GOODS_RECEIPT';

/** The reason text of the pending adjustment a shortfall opens. */
export const GOODS_RECEIPT_SHORTAGE_REASON = 'Faltante en recepción de compra';

/** Statuses of an order that can receive goods: sent, partially received or (foreign supplier) in import. */
export const RECEIVABLE_ORDER_STATUSES: readonly PurchaseOrderStatus[] = ['SENT', 'PARTIALLY_RECEIVED', 'IN_IMPORT'];

export function isOrderReceivable(status: PurchaseOrderStatus): boolean {
  return RECEIVABLE_ORDER_STATUSES.includes(status);
}

// ── Differences (CO-10, CO-11) ──

export interface ReceiptLineCount {
  /** Pieces still pending on the order line before this receipt. */
  pending: number;
  /** Pieces that arrived now. */
  received: number;
}

export interface ReceiptLineDifference extends ReceiptLineCount {
  /** `received − pending`: negative when pieces are missing, positive when there are too many. */
  difference: number;
}

export interface ReceiptDifferences {
  lines: ReceiptLineDifference[];
  /** Pieces that did not arrive, in total (a positive number). */
  shortfallPieces: number;
  /** Pieces beyond what was pending, in total. A receipt with excess is refused, so this is only shown while it is typed. */
  excessPieces: number;
  /** Every line arrived as ordered: "Todo coincide con la orden". */
  matches: boolean;
}

/** The difference of each line and their totals; the banner of CO-10/11 reads it live while the user types. */
export function receiptDifferences(lines: readonly ReceiptLineCount[]): ReceiptDifferences {
  const result = lines.map((line) => ({ ...line, difference: line.received - line.pending }));
  const shortfallPieces = result.reduce((sum, line) => sum + (line.difference < 0 ? -line.difference : 0), 0);
  const excessPieces = result.reduce((sum, line) => sum + (line.difference > 0 ? line.difference : 0), 0);
  return { lines: result, shortfallPieces, excessPieces, matches: result.length > 0 && shortfallPieces === 0 && excessPieces === 0 };
}

export type ReceiptValidationError = 'EMPTY' | 'EXCESS' | 'PARTIAL_NOT_ALLOWED';

/**
 * What refuses a receipt: nothing arrived at all, a line received more than was pending (excess is not designed, so it is refused) or
 * the company does not allow partial receipts (decision #57) and some piece is missing. The first error found, in this order.
 */
export function validateReceipt(lines: readonly ReceiptLineCount[], allowPartial: boolean): ReceiptValidationError | null {
  if (lines.every((line) => line.received === 0)) return 'EMPTY';
  if (lines.some((line) => line.received > line.pending)) return 'EXCESS';
  if (!allowPartial && lines.some((line) => line.received < line.pending)) return 'PARTIAL_NOT_ALLOWED';
  return null;
}

/** The status of a receipt: confirmed when every pending piece arrived, partial when some did not. */
export function receiptStatusFor(lines: readonly ReceiptLineCount[]): GoodsReceiptStatus {
  return lines.every((line) => line.received >= line.pending) ? 'CONFIRMED' : 'PARTIAL';
}

// ── Cost ──

/**
 * The weighted average cost after pieces enter: `(stock × current + in × unit) / (stock + in)`, scale 4. With no stock (zero or negative)
 * or no cost yet, the new cost is the cost of the pieces that came in. Only called for a positive quantity.
 */
export function weightedAverageCost(stockQty: number, currentCost: string | null, inQty: number, inUnitCost: string): string {
  const incoming = Decimal.of(inUnitCost, COST_SCALE);
  if (inQty <= 0) throw new Error('weightedAverageCost needs a positive incoming quantity');
  if (stockQty <= 0 || currentCost === null) return incoming.toString();
  const current = Decimal.of(currentCost, COST_SCALE);
  const value = current.mul(stockQty, COST_SCALE).add(incoming.mul(inQty, COST_SCALE));
  return value.div(stockQty + inQty, COST_SCALE).toString();
}

/** The unit cost in Bs of a line: the unit cost of the order times the rate stored in it (scale 4). A Bs order has rate 1. */
export function unitCostInBob(unitCost: string, exchangeRate: string): string {
  return Decimal.of(unitCost, COST_SCALE).mul(Decimal.of(exchangeRate, COST_SCALE), COST_SCALE).toString();
}

/** The value of a line in the currency of the order: pieces times unit cost, cents. */
export function receiptLineValue(received: number, unitCost: string): string {
  return Decimal.of(unitCost, COST_SCALE).mul(received, MONEY_SCALE).toString();
}

// ── Contracts ──

export interface GoodsReceiptListQuery {
  q?: string;
  supplierId?: string;
  branchId?: string;
  status?: GoodsReceiptStatus;
  page?: number;
  pageSize?: number;
}

export interface GoodsReceiptListItem {
  id: string;
  number: string;
  supplierId: string;
  supplierName: string;
  orderId: string;
  orderNumber: string;
  /** Instant it was confirmed. */
  date: string;
  /** Pieces that entered stock. */
  itemsCount: number;
  currency: Currency;
  value: string;
  status: GoodsReceiptStatus;
}

export interface GoodsReceiptListResponse {
  items: GoodsReceiptListItem[];
  total: number;
  page: number;
  pageSize: number;
  /** The value of all the receipts that match the filters, one total per currency, never converted. */
  totals: CurrencyTotals;
  /** True when the company has no receipt at all (not only none that match). */
  empty: boolean;
}

/** An order that can receive goods now (the "Nueva recepción" picker). */
export interface ReceivableOrder {
  id: string;
  number: string;
  supplierName: string;
  branchName: string;
  currency: Currency;
  expectedAt: string;
  status: PurchaseOrderStatus;
  pendingPieces: number;
}

export interface GoodsReceiptFormLine {
  orderItemId: string;
  productId: string;
  sku: string;
  code: string;
  name: string;
  /** Pieces on the order. */
  ordered: number;
  /** Pieces that arrived in earlier receipts. */
  receivedBefore: number;
  /** `ordered − receivedBefore`: what this receipt can bring. */
  pending: number;
  unitCost: string;
}

export interface GoodsReceiptFormContext {
  order: {
    id: string;
    number: string;
    status: PurchaseOrderStatus;
    supplier: { id: string; name: string };
    branch: { id: string; name: string };
    warehouse: { id: string; name: string };
    currency: Currency;
    exchangeRate: string;
    expectedAt: string;
  };
  /** Only the lines that still have pieces pending. */
  lines: GoodsReceiptFormLine[];
}

export interface GoodsReceiptLineRequest {
  orderItemId: string;
  /** Pieces that arrived now; 0 when none of that line did. */
  received: number;
}

export interface GoodsReceiptWriteRequest {
  purchaseOrderId: string;
  notes?: string | null;
  lines: GoodsReceiptLineRequest[];
}

export interface GoodsReceiptLine {
  id: string;
  orderItemId: string;
  productId: string;
  sku: string;
  code: string;
  name: string;
  pending: number;
  received: number;
  difference: number;
  unitCost: string;
  subtotal: string;
}

export interface GoodsReceiptDetail {
  id: string;
  number: string;
  status: GoodsReceiptStatus;
  order: { id: string; number: string; status: PurchaseOrderStatus };
  supplier: { id: string; name: string };
  branch: { id: string; name: string };
  warehouse: { id: string; name: string };
  importFile: { id: string; number: string } | null;
  currency: Currency;
  exchangeRate: string;
  total: string;
  notes: string | null;
  confirmedAt: string;
  confirmedBy: string | null;
  lines: GoodsReceiptLine[];
  /** Pieces that did not arrive in this receipt. */
  shortfallPieces: number;
  /** The pending adjustment of the shortfall (it writes no stock), when there was one. */
  adjustment: { id: string; number: string; status: string; totalValue: string } | null;
}

export const GOODS_RECEIPT_NOTES_MAX = 500;
export const GOODS_RECEIPT_MAX_LINES = 200;
