/**
 * Receivables (HU-CON-03, 14, 15): what each customer owes, collections, aging and the customer statement. Pure rules, money is `Decimal`.
 *
 * An open item is a document, not a journal line (lines have no due date): the `CREDIT` payment of a credit sale, or a receivable line of the
 * opening entry. It owes its amount, less what its returns reduced (`creditReduction`, the part of a return that was never collected), less what
 * the active collections allocated to it. The ledger agrees: the entry of the sale debits `ar.customers` for the credit, the entry of a return
 * credits it for `creditReduction`, and the entry of a collection credits it for what it allocates.
 */
import { Decimal, MONEY_SCALE } from './money';
import { splitReturnRefund } from './sale-return';
import type { SaleStatus } from './state-machine';

const zero = (): Decimal => Decimal.zero(MONEY_SCALE);

// ── Numbering ──

/** The gap-free series of receivables, per company: collections `CB-0001` and store credit refunds `DS-0001`. */
export const RECEIVABLES_DOCUMENT_SERIES = {
  collection: { key: 'COLLECTION', prefix: 'CB-', digits: 4 },
  storeCreditRefund: { key: 'STORE_CREDIT_REFUND', prefix: 'DS-', digits: 4 },
} as const;
export type ReceivablesDocumentSeries = keyof typeof RECEIVABLES_DOCUMENT_SERIES;

export function formatReceivablesNumber(series: ReceivablesDocumentSeries, sequence: number): string {
  const { prefix, digits } = RECEIVABLES_DOCUMENT_SERIES[series];
  return `${prefix}${String(sequence).padStart(digits, '0')}`;
}

// ── Open items ──

export type OpenItemKind = 'SALE' | 'OPENING';

/** One open item as the balance reads it. Money values are decimal strings, days `YYYY-MM-DD`. */
export interface OpenItemFigures {
  /** The id of the credit `SalePayment` (kind SALE) or of the opening journal line (kind OPENING): what a collection allocates to. */
  id: string;
  kind: OpenItemKind;
  /** The sale number, or the number of the opening entry. */
  documentNumber: string;
  /** The day the debt was born. */
  date: string;
  dueDate: string;
  /** The sale status; null for an opening line. A cancelled sale owes nothing. */
  status: SaleStatus | null;
  /** What the customer was to pay. */
  amount: string;
  /** The part of the sale's approved returns that reduced this credit instead of paying money out. */
  creditReduction: string;
  /** What the active collections already applied to the item. */
  allocated: string;
  /** The sale a SALE item belongs to (its credit payments share one conversion, see `creditConversion`). */
  saleId?: string;
}

export interface OpenItem extends OpenItemFigures {
  /** What the item still owes. */
  owed: string;
}

/** What the approved returns of a sale reduce of its credit: the refunds beyond the money the sale collected (`splitReturnRefund`, summed). */
export function creditReductionOf(returned: Decimal, collected: Decimal): Decimal {
  const over = returned.sub(collected);
  return over.isNegative() ? zero() : over;
}

/** Splits each approved return of a sale, oldest first, between money paid out and credit reduction: the same sequence the return service followed. */
export function splitSaleReturns(
  returns: readonly { id: string; total: string; at: string }[],
  collected: string,
): { id: string; paidOut: string; onCredit: string }[] {
  const ordered = [...returns].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1));
  let before = zero();
  return ordered.map((ret) => {
    const split = splitReturnRefund(Decimal.of(ret.total), Decimal.of(collected), before);
    before = before.add(Decimal.of(ret.total));
    return { id: ret.id, paidOut: split.paidOut.toString(), onCredit: split.onCredit.toString() };
  });
}

/** What one open item still owes: never below zero, and zero once its sale is cancelled. */
export function openItemOwed(item: Pick<OpenItemFigures, 'status' | 'amount' | 'creditReduction' | 'allocated'>): Decimal {
  if (item.status === 'CANCELLED') return zero();
  const owed = Decimal.of(item.amount).sub(Decimal.of(item.creditReduction)).sub(Decimal.of(item.allocated));
  return owed.isNegative() ? zero() : owed;
}

/**
 * The part of what was collected on a sale's credit that the sale no longer owes, because it was cancelled or returned after being collected (HU-CON-03):
 * it becomes store credit of the customer, not a negative receivable. A cancelled sale gives back everything collected; otherwise it is what the
 * collections and the credit reduction of the returns together exceed the credit.
 */
export function creditConversion(input: { amount: string; allocated: string; creditReduction: string; cancelled: boolean }): Decimal {
  if (input.cancelled) return Decimal.of(input.allocated);
  const over = Decimal.of(input.allocated).add(Decimal.of(input.creditReduction)).sub(Decimal.of(input.amount));
  return over.isNegative() ? zero() : over;
}

/** The conversion of each sale of a customer's items (only the sales with something converted): the credit payments of one sale are added up first, so the figure is the one the entries booked. */
export function conversionsBySale(items: readonly OpenItemFigures[]): Map<string, Decimal> {
  const sales = new Map<string, { amount: Decimal; allocated: Decimal; creditReduction: Decimal; cancelled: boolean }>();
  for (const item of items) {
    if (item.kind !== 'SALE') continue;
    const key = item.saleId ?? item.id;
    const sale = sales.get(key) ?? { amount: zero(), allocated: zero(), creditReduction: zero(), cancelled: item.status === 'CANCELLED' };
    sale.amount = sale.amount.add(Decimal.of(item.amount));
    sale.allocated = sale.allocated.add(Decimal.of(item.allocated));
    sale.creditReduction = sale.creditReduction.add(Decimal.of(item.creditReduction));
    sales.set(key, sale);
  }
  const result = new Map<string, Decimal>();
  for (const [key, sale] of sales) {
    const converted = creditConversion({ amount: sale.amount.toString(), allocated: sale.allocated.toString(), creditReduction: sale.creditReduction.toString(), cancelled: sale.cancelled });
    if (!converted.isZero()) result.set(key, converted);
  }
  return result;
}

/** The total converted to store credit over a customer's items. */
export function convertedToStoreCredit(items: readonly OpenItemFigures[]): Decimal {
  return [...conversionsBySale(items).values()].reduce((acc, value) => acc.add(value), zero());
}

/** The items that still owe something, oldest due date first, with what each owes. */
export function openItemsOf(items: readonly OpenItemFigures[]): OpenItem[] {
  return items
    .map((item) => ({ ...item, owed: openItemOwed(item).toString() }))
    .filter((item) => !Decimal.of(item.owed).isZero())
    .sort(compareItems);
}

function compareItems(a: { id: string; date: string; dueDate: string }, b: { id: string; date: string; dueDate: string }): number {
  if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Same shape the POS, the CRM and the credit endpoint have always read. */
export interface CustomerReceivable {
  customerId: string;
  /** What the customer owes now, across every open item. */
  balance: string;
  /** The part of the balance whose due date is before today (La Paz). */
  overdue: string;
  /** Open items that still owe something. */
  openSales: number;
  /** The earliest due date among the open items; `null` when nothing is owed. */
  nextDueDate: string | null;
}

/** The balance, the overdue part and the next due date of a customer's open items. `today` is the La Paz day. */
export function customerReceivable(customerId: string, items: readonly OpenItemFigures[], today: string): CustomerReceivable {
  let balance = zero();
  let overdue = zero();
  let openSales = 0;
  let nextDueDate: string | null = null;
  for (const item of items) {
    const owed = openItemOwed(item);
    if (owed.isZero()) continue;
    balance = balance.add(owed);
    openSales += 1;
    if (item.dueDate < today) overdue = overdue.add(owed);
    if (nextDueDate === null || item.dueDate < nextDueDate) nextDueDate = item.dueDate;
  }
  return { customerId, balance: balance.toString(), overdue: overdue.toString(), openSales, nextDueDate };
}

// ── Aging ──

export const AGING_BUCKETS = ['CURRENT', 'DAYS_1_30', 'DAYS_31_60', 'DAYS_61_90', 'OVER_90'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

/** Whole days between two `YYYY-MM-DD` days (`to` − `from`). */
export function dayDifference(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The bucket of an item by how many days it is past due on `asOf`: "Por vencer" up to and including its due day. */
export function agingBucketOf(dueDate: string, asOf: string): AgingBucket {
  const late = dayDifference(dueDate, asOf);
  if (late <= 0) return 'CURRENT';
  if (late <= 30) return 'DAYS_1_30';
  if (late <= 60) return 'DAYS_31_60';
  if (late <= 90) return 'DAYS_61_90';
  return 'OVER_90';
}

export type AgingTotals = Record<AgingBucket, string> & { total: string };

/** Adds the owed amounts of the items into their buckets. */
export function agingBuckets(items: readonly OpenItemFigures[], asOf: string): AgingTotals {
  const sums = new Map<AgingBucket, Decimal>(AGING_BUCKETS.map((bucket) => [bucket, zero()]));
  let total = zero();
  for (const item of items) {
    const owed = openItemOwed(item);
    if (owed.isZero()) continue;
    const bucket = agingBucketOf(item.dueDate, asOf);
    sums.set(bucket, (sums.get(bucket) as Decimal).add(owed));
    total = total.add(owed);
  }
  return {
    CURRENT: (sums.get('CURRENT') as Decimal).toString(),
    DAYS_1_30: (sums.get('DAYS_1_30') as Decimal).toString(),
    DAYS_31_60: (sums.get('DAYS_31_60') as Decimal).toString(),
    DAYS_61_90: (sums.get('DAYS_61_90') as Decimal).toString(),
    OVER_90: (sums.get('OVER_90') as Decimal).toString(),
    total: total.toString(),
  };
}

// ── Collections ──

export const COLLECTION_TENDER_METHODS = ['CASH', 'TRANSFER', 'DEPOSIT', 'CHEQUE', 'QR', 'STORE_CREDIT'] as const;
export type CollectionTenderMethod = (typeof COLLECTION_TENDER_METHODS)[number];
/** Methods whose money lands in a bank account of the company: they must name it. */
export const BANK_TENDER_METHODS: readonly CollectionTenderMethod[] = ['TRANSFER', 'DEPOSIT', 'CHEQUE', 'QR'];
export const isBankTender = (method: CollectionTenderMethod): boolean => BANK_TENDER_METHODS.includes(method);

export const STORE_CREDIT_REFUND_METHODS = ['CASH', 'TRANSFER', 'QR'] as const;
export type StoreCreditRefundMethod = (typeof STORE_CREDIT_REFUND_METHODS)[number];

export type CollectionErrorCode =
  | 'NO_ALLOCATIONS'
  | 'NO_TENDERS'
  | 'AMOUNT_INVALID'
  | 'DUPLICATE_ITEM'
  | 'ITEM_NOT_OPEN'
  | 'TOTALS_MISMATCH'
  | 'EXCEEDS_BALANCE'
  | 'STORE_CREDIT_INSUFFICIENT'
  | 'PARTIAL_NOT_ALLOWED';

export interface CollectionDraft {
  tenders: readonly { method: CollectionTenderMethod; amount: string }[];
  allocations: readonly { itemId: string; amount: string }[];
}

const isPositive = (value: string): boolean => /^\d+(\.\d{1,2})?$/.test(value) && !Decimal.of(value).isZero();

/**
 * Checks a collection against what the customer owes. `items` are the open items read under lock, `storeCredit` the balance in favour available.
 * The sum of the tenders must equal the sum of the allocations; no allocation may exceed what its item owes; store credit cannot be applied beyond the
 * balance; and a partial payment of an item needs `allowPartial`.
 */
export function validateCollection(draft: CollectionDraft, items: readonly Pick<OpenItem, 'id' | 'owed'>[], storeCredit: string, allowPartial: boolean): CollectionErrorCode | null {
  if (draft.allocations.length === 0) return 'NO_ALLOCATIONS';
  if (draft.tenders.length === 0) return 'NO_TENDERS';
  if (draft.allocations.some((a) => !isPositive(a.amount)) || draft.tenders.some((t) => !isPositive(t.amount))) return 'AMOUNT_INVALID';
  const ids = draft.allocations.map((a) => a.itemId);
  if (new Set(ids).size !== ids.length) return 'DUPLICATE_ITEM';
  const owedOf = new Map(items.map((item) => [item.id, Decimal.of(item.owed)]));
  if (ids.some((id) => !owedOf.has(id))) return 'ITEM_NOT_OPEN';
  const allocated = draft.allocations.reduce((acc, a) => acc.add(Decimal.of(a.amount)), zero());
  const tendered = draft.tenders.reduce((acc, t) => acc.add(Decimal.of(t.amount)), zero());
  if (!allocated.eq(tendered)) return 'TOTALS_MISMATCH';
  for (const a of draft.allocations) if (Decimal.of(a.amount).cmp(owedOf.get(a.itemId) as Decimal) > 0) return 'EXCEEDS_BALANCE';
  const applied = draft.tenders.filter((t) => t.method === 'STORE_CREDIT').reduce((acc, t) => acc.add(Decimal.of(t.amount)), zero());
  if (applied.cmp(Decimal.of(storeCredit)) > 0) return 'STORE_CREDIT_INSUFFICIENT';
  if (!allowPartial && draft.allocations.some((a) => Decimal.of(a.amount).cmp(owedOf.get(a.itemId) as Decimal) < 0)) return 'PARTIAL_NOT_ALLOWED';
  return null;
}

/** Spreads an amount over the items, oldest due date first ("Aplicar a los más antiguos"). What does not fit is left over. */
export function autoAllocate(amount: string, items: readonly Pick<OpenItem, 'id' | 'owed' | 'dueDate' | 'date'>[]): { allocations: { itemId: string; amount: string }[]; unapplied: string } {
  let left = Decimal.of(amount);
  const allocations: { itemId: string; amount: string }[] = [];
  for (const item of [...items].sort(compareItems)) {
    if (left.isZero() || left.isNegative()) break;
    const owed = Decimal.of(item.owed);
    if (owed.isZero()) continue;
    const take = left.cmp(owed) < 0 ? left : owed;
    allocations.push({ itemId: item.id, amount: take.toString() });
    left = left.sub(take);
  }
  return { allocations, unapplied: left.toString() };
}

// ── Store credit ──

/** The store credit available: what the returns paid into it, less what collections applied and refunds gave back. */
export function storeCreditBalance(input: { credited: string; applied: string; refunded: string }): Decimal {
  const balance = Decimal.of(input.credited).sub(Decimal.of(input.applied)).sub(Decimal.of(input.refunded));
  return balance.isNegative() ? zero() : balance;
}

// ── Statement ──

export type StatementEventKind = 'OPENING' | 'SALE' | 'RETURN' | 'COLLECTION' | 'CONVERSION' | 'REFUND';

/** One thing that moved the customer's accounts, already without the cancelled documents. */
export interface StatementEvent {
  kind: StatementEventKind;
  /** The day it counts, `YYYY-MM-DD`. */
  date: string;
  /** The instant it happened (ISO): orders the events of one day. */
  at: string;
  id: string;
  number: string;
  /** Extra words: the sale a return belongs to, the methods of a collection. */
  detail: string | null;
  /** Receivable change: positive makes the customer owe more (SALE, OPENING), negative less (RETURN credit part, COLLECTION). */
  receivable: string;
  /** Store credit change: positive when a return credits the customer, negative when a collection applies it or a refund pays it back. */
  storeCredit: string;
}

export interface StatementLine {
  kind: StatementEventKind;
  id: string;
  number: string;
  date: string;
  detail: string | null;
  /** Increase of what the customer owes. */
  charge: string;
  /** Decrease of what the customer owes. */
  payment: string;
  /** Store credit in favour of the customer, signed (positive credits it). */
  storeCredit: string;
  /** What the customer owes after this line. */
  balance: string;
  /** The store credit after this line. */
  storeCreditBalance: string;
}

export interface Statement {
  from: string | null;
  to: string;
  openingBalance: string;
  openingStoreCredit: string;
  lines: StatementLine[];
  closingBalance: string;
  closingStoreCredit: string;
  totalCharges: string;
  totalPayments: string;
}

const KIND_ORDER: Record<StatementEventKind, number> = { OPENING: 0, SALE: 1, RETURN: 2, COLLECTION: 3, CONVERSION: 4, REFUND: 5 };

/**
 * The running balance of the customer over its documents in date order. Events before `from` only build the opening balances; the lines are the
 * ones inside the range. Both balances (what is owed, store credit) run together.
 */
export function statementLines(events: readonly StatementEvent[], range: { from: string | null; to: string }): Statement {
  const ordered = [...events]
    .filter((event) => event.date <= range.to)
    .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : KIND_ORDER[a.kind] !== KIND_ORDER[b.kind] ? KIND_ORDER[a.kind] - KIND_ORDER[b.kind] : a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  let balance = zero();
  let credit = zero();
  let openingBalance = zero();
  let openingCredit = zero();
  let charges = zero();
  let payments = zero();
  const lines: StatementLine[] = [];
  for (const event of ordered) {
    const receivable = Decimal.of(event.receivable);
    balance = balance.add(receivable);
    credit = credit.add(Decimal.of(event.storeCredit));
    if (range.from !== null && event.date < range.from) {
      openingBalance = balance;
      openingCredit = credit;
      continue;
    }
    const charge = receivable.isNegative() ? zero() : receivable;
    const payment = receivable.isNegative() ? receivable.neg() : zero();
    charges = charges.add(charge);
    payments = payments.add(payment);
    lines.push({
      kind: event.kind,
      id: event.id,
      number: event.number,
      date: event.date,
      detail: event.detail,
      charge: charge.toString(),
      payment: payment.toString(),
      storeCredit: event.storeCredit,
      balance: balance.toString(),
      storeCreditBalance: credit.toString(),
    });
  }
  return {
    from: range.from,
    to: range.to,
    openingBalance: openingBalance.toString(),
    openingStoreCredit: openingCredit.toString(),
    lines,
    closingBalance: balance.toString(),
    closingStoreCredit: credit.toString(),
    totalCharges: charges.toString(),
    totalPayments: payments.toString(),
  };
}
