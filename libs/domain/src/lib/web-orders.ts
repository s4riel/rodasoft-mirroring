import { Decimal, MONEY_SCALE } from './money';
import type { LineGathering } from './order-allocation';
import { lineTotal } from './pos-cart';
import { roundSaleTotal, type RoundingMode } from './sales-pricing';
import type { SalesOrderStatus, TransferStatus, WebPaymentStatus } from './state-machine';

/**
 * Online store orders (block S5a; HU-TIE-01, HU-TIE-05, HU-WEB-10, 11, 20): the contracts of the public `/store/*` checkout
 * endpoints and of the ERP `/store/admin/*` ones, and the rules both sides share. Money values are decimal strings.
 */

export type WebPaymentMethod = 'QR' | 'TRANSFER';
export type WebFulfillmentType = 'PICKUP' | 'DELIVERY';

/** No commercial limit per product or order: the stock and the payment deadline are the limits. These two only keep an absurd request out. */
export const WEB_ORDER_MAX_LINES = 500;
export const WEB_ORDER_MAX_QUANTITY = 1_000_000;
/** Unpaid orders one buyer may hold at once, so nobody can reserve the whole stock. */
export const WEB_ORDER_MAX_UNPAID = 3;
export const WEB_ORDER_EXPIRY_HOURS_DEFAULT = 24;
export const WEB_ORDER_EXPIRY_HOURS_MAX = 168;
export const WEB_REJECTION_REASON_MAX = 500;
export const WEB_NOTES_MAX = 500;
/** `Idempotency-Key` length the order endpoint accepts (a UUID is 36). */
export const IDEMPOTENCY_KEY_MIN = 16;
export const IDEMPOTENCY_KEY_MAX = 100;
/** A buyer's phone as the order endpoint accepts it: digits, spaces and dashes, with an optional `+`. */
export const WEB_PHONE_PATTERN = /^\+?[0-9][0-9 -]{6,19}$/;
/** Header that carries the token of an order; a header so it never lands in an access log. */
export const ORDER_TOKEN_HEADER = 'x-order-token';

/** Where the money of a new order stands, as the ERP inbox filters it. */
export const WEB_PAYMENT_STATUSES: readonly WebPaymentStatus[] = ['IN_REVIEW', 'AWAITING_PROOF', 'REJECTED', 'CONFIRMED', 'EXPIRED', 'CANCELLED'];

/** An order still holds its stock while the payment is not rejected, expired or cancelled. */
export function webPaymentHoldsStock(status: WebPaymentStatus): boolean {
  return status === 'AWAITING_PROOF' || status === 'IN_REVIEW' || status === 'CONFIRMED';
}

export function canUploadProof(status: WebPaymentStatus): boolean {
  return status === 'AWAITING_PROOF' || status === 'IN_REVIEW' || status === 'REJECTED';
}

export interface CartLine {
  productId: string;
  quantity: number;
}

/** Repeated products are added up, keeping the order of their first appearance. */
export function mergeCartLines(lines: readonly CartLine[]): CartLine[] {
  const merged = new Map<string, number>();
  for (const line of lines) merged.set(line.productId, (merged.get(line.productId) ?? 0) + line.quantity);
  return [...merged].map(([productId, quantity]) => ({ productId, quantity }));
}

export interface WebTotals {
  subtotal: Decimal;
  roundingAmount: Decimal;
  /** goods total: what the sales order carries */
  total: Decimal;
  shippingCost: Decimal;
  /** goods plus shipping: what the buyer pays */
  payable: Decimal;
}

/** The totals of a web order from database prices. No customer discount applies: anyone could type someone else's NIT. */
export function webOrderTotals(
  lines: readonly { unitPrice: string; quantity: number }[],
  shippingCost: string | null,
  roundingMode: RoundingMode,
): WebTotals {
  const subtotal = lines.reduce((acc, line) => acc.add(lineTotal(line.unitPrice, line.quantity)), Decimal.zero(MONEY_SCALE));
  const rounded = roundSaleTotal(subtotal, roundingMode);
  const shipping = Decimal.of(shippingCost ?? '0');
  return {
    subtotal,
    roundingAmount: rounded.roundingAmount,
    total: rounded.total,
    shippingCost: shipping,
    payable: rounded.total.add(shipping),
  };
}

// ── Public contracts ──

export interface StoreCheckoutQuoteInput {
  items: CartLine[];
  /** branch the buyer would pick the order up at: it decides `gatheredFromBranches` */
  pickupBranchId?: string;
}

export type StoreUnavailableReason = 'NOT_FOR_SALE' | 'INSUFFICIENT_STOCK';

export interface StoreQuoteLine {
  productId: string;
  /** null when the product is not for sale: nothing else about it is revealed */
  name: string | null;
  code: string | null;
  quantity: number;
  unitPrice: string | null;
  lineTotal: string | null;
  available: boolean;
  reason: StoreUnavailableReason | null;
  /** units the store can sell of a line that asks for more; null otherwise */
  availableQuantity: number | null;
}

export interface StorePickupOption {
  branchId: string;
  name: string;
  address: string | null;
  city: string;
  openingHours: string | null;
  instructions: string | null;
}

export interface StoreShippingOption {
  zoneId: string;
  name: string;
  city: string;
  /** null = "a coordinar": not charged with the order */
  cost: string | null;
  description: string | null;
}

export interface StoreCheckoutQuote {
  lines: StoreQuoteLine[];
  /** the totals cover the available lines only; shipping is added by the zone the buyer picks */
  subtotal: string;
  roundingAmount: string;
  total: string;
  pickupPoints: StorePickupOption[];
  shippingZones: StoreShippingOption[];
  /** empty when the company has not set up how to be paid: the store cannot take orders */
  paymentMethods: WebPaymentMethod[];
  expiryHours: number;
  /** the goods would be gathered from several branches before the delivery */
  gatheredFromBranches: boolean;
}

export interface CreateStoreOrderInput {
  items: CartLine[];
  fulfillment: { type: WebFulfillmentType; branchId?: string; zoneId?: string; address?: string; reference?: string };
  contact: { name: string; phone: string; email?: string };
  billing: { documentType: number; documentNumber: string; complement?: string; name: string };
  paymentMethod: WebPaymentMethod;
  notes?: string;
  /** the total the buyer saw; when the server total differs the order is refused (`PRICE_CHANGED`), never adjusted to it */
  expectedTotal?: string;
}

export interface StorePaymentInstructions {
  method: WebPaymentMethod;
  bankName: string | null;
  accountHolder: string | null;
  accountNumber: string | null;
  accountType: string | null;
  holderDocument: string | null;
  instructions: string | null;
  /** true: the QR image is at `GET /store/payment-qr` */
  hasQr: boolean;
}

export interface StoreOrderView {
  /** the order number, e.g. `PED-000012` */
  code: string;
  createdAt: string;
  paymentStatus: WebPaymentStatus;
  /** what happened to the goods */
  orderStatus: SalesOrderStatus;
  /** the goods are gathered from several branches */
  gatheredFromBranches: boolean;
  items: { name: string; code: string; quantity: number; unitPrice: string; lineTotal: string }[];
  subtotal: string;
  roundingAmount: string;
  /** null = to be coordinated (or a pickup) */
  shippingCost: string | null;
  total: string;
  fulfillment:
    | { type: 'PICKUP'; pickup: StorePickupOption }
    | { type: 'DELIVERY'; zoneName: string; address: string; reference: string | null };
  contact: { name: string; phone: string; email: string | null };
  /** how to pay, while the payment is not final; null otherwise */
  payment: StorePaymentInstructions | null;
  /** when an unpaid order releases its stock */
  expiresAt: string | null;
  canUploadProof: boolean;
  proofUploadedAt: string | null;
  rejectionReason: string | null;
}

export interface StoreOrderCreated {
  token: string;
  order: StoreOrderView;
}

// ── ERP contracts ──

export interface WebOrderListQuery {
  status?: WebPaymentStatus;
  q?: string;
  page?: number;
  pageSize?: number;
}

export interface WebOrderListItem {
  id: string;
  number: string;
  createdAt: string;
  customerName: string;
  contactPhone: string;
  fulfillment: WebFulfillmentType;
  paymentMethod: WebPaymentMethod;
  paymentStatus: WebPaymentStatus;
  orderStatus: SalesOrderStatus;
  total: string;
  expiresAt: string | null;
}

export interface WebOrderListResponse {
  items: WebOrderListItem[];
  total: number;
  page: number;
  pageSize: number;
  /** orders per payment status, whatever the filter */
  counts: Record<WebPaymentStatus, number>;
}

export interface WebOrderDetail extends WebOrderListItem {
  /** the sales order, where it is dispatched, invoiced or cancelled */
  salesOrderId: string;
  customerId: string;
  branchName: string;
  warehouseName: string;
  lines: { productId: string; sku: string; code: string; name: string; quantity: number; unitPrice: string; lineTotal: string }[];
  subtotal: string;
  roundingAmount: string;
  goodsTotal: string;
  shippingCost: string | null;
  shippingZoneName: string | null;
  deliveryAddress: string | null;
  deliveryReference: string | null;
  pickupBranchName: string | null;
  /** the stock is in another branch than the pickup one: it has to be moved there first */
  needsTransfer: boolean;
  /** null when everything was reserved in the order's warehouse from the start */
  gathering: WebOrderGathering | null;
  contact: { name: string; phone: string; email: string | null };
  billing: { documentType: number; documentNumber: string; complement: string | null; name: string };
  notes: string | null;
  proof: { uploadedAt: string; contentType: string } | null;
  rejectionReason: string | null;
  reviewedAt: string | null;
  reviewedByName: string | null;
  paymentReference: string | null;
}

/** The goods of an order that come from other warehouses (`POST .../transfers` creates the drafts for the pending ones). */
export interface WebOrderGathering {
  /** every unit is in the order's warehouse or already dispatched */
  complete: boolean;
  lines: ({ productId: string; code: string; name: string } & LineGathering)[];
  /** what other warehouses hold for the order and has no transfer yet or only a draft */
  sources: {
    warehouseId: string;
    warehouseName: string;
    branchName: string;
    /** false when the user may not create transfers from that branch */
    canTransfer: boolean;
    lines: { productId: string; code: string; name: string; quantity: number; drafted: number }[];
  }[];
  transfers: { id: string; number: string; status: TransferStatus; originName: string; pieces: number; received: number }[];
}

export interface ShippingZoneRow {
  id: string;
  name: string;
  city: string;
  cost: string | null;
  description: string | null;
  isActive: boolean;
  sortOrder: number;
}

export interface ShippingZoneInput {
  name: string;
  city: string;
  /** null = "a coordinar" */
  cost: string | null;
  description?: string | null;
  isActive?: boolean;
  sortOrder?: number;
}

/** Every branch of the company with its store setup. */
export interface PickupPointRow {
  branchId: string;
  branchName: string;
  address: string | null;
  city: string;
  enabled: boolean;
  openingHours: string | null;
  instructions: string | null;
}

export interface PickupPointInput {
  enabled: boolean;
  openingHours?: string | null;
  instructions?: string | null;
}

export interface StorePaymentSettingsView {
  bankName: string | null;
  accountHolder: string | null;
  accountNumber: string | null;
  accountType: string | null;
  holderDocument: string | null;
  instructions: string | null;
  qrEnabled: boolean;
  transferEnabled: boolean;
  expiryHours: number;
  hasQr: boolean;
}

export type StorePaymentSettingsInput = Omit<StorePaymentSettingsView, 'hasQr'>;

/** What a payment method still needs before the store can offer it; empty when it can. */
export function missingPaymentData(
  method: WebPaymentMethod,
  settings: Pick<StorePaymentSettingsView, 'bankName' | 'accountHolder' | 'accountNumber' | 'hasQr'>,
): ('bankName' | 'accountHolder' | 'accountNumber' | 'qr')[] {
  if (method === 'QR') return settings.hasQr ? [] : ['qr'];
  return (['bankName', 'accountHolder', 'accountNumber'] as const).filter((field) => !settings[field]?.trim());
}
