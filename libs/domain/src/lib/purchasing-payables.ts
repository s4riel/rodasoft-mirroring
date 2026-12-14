/**
 * Supplier payments and payables (HU-COM-06, 20): what is still owed on each purchase invoice, how old it is, and the payment that
 * lowers it. Pure rules (balance, status, aging, the checks of a payment) plus the contracts of the API. Money is `Decimal`; the
 * two currencies are never added together, except in the aging card, which converts every document to Bs with its own rate.
 */
import { Decimal, MONEY_SCALE, type Currency, type CurrencyTotals } from './money';
import { amountInBob } from './purchasing-invoices';
import type { PurchaseDocumentKind, WithholdingKind } from './taxes';

export const SUPPLIER_PAYMENT_STATUSES = ['SCHEDULED', 'PAID', 'CANCELLED'] as const;
export type SupplierPaymentStatus = (typeof SUPPLIER_PAYMENT_STATUSES)[number];

export const SUPPLIER_PAYMENT_METHODS = ['TRANSFER', 'CHEQUE'] as const;
export type SupplierPaymentMethod = (typeof SUPPLIER_PAYMENT_METHODS)[number];

export const SUPPLIER_PAYMENT_REFERENCE_MAX = 80;
export const SUPPLIER_PAYMENT_MAX_ALLOCATIONS = 100;

/** "Vigente", "Por vencer", "Vencida" and, once nothing is owed, "Pagada". */
export const PAYABLE_STATUSES = ['CURRENT', 'DUE_SOON', 'OVERDUE', 'PAID'] as const;
export type PayableStatus = (typeof PAYABLE_STATUSES)[number];

/** Whole days from one La Paz day (`YYYY-MM-DD`) to another; negative when `to` is before `from`. */
export function daysBetween(from: string, to: string): number {
  return Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86_400_000);
}

/**
 * The status of a document by its due date: paid when nothing is owed, overdue after the due date, "por vencer" when it falls due
 * within `dueSoonDays` (decision #60), current otherwise. A document due today is "por vencer", not overdue.
 */
export function payableStatus(dueDate: string, balance: string, today: string, dueSoonDays: number): PayableStatus {
  if (Decimal.of(balance).isZero()) return 'PAID';
  const days = daysBetween(today, dueDate);
  if (days < 0) return 'OVERDUE';
  return days <= dueSoonDays ? 'DUE_SOON' : 'CURRENT';
}

export interface AgingDocument {
  /** The invoice date: the aging counts from it. */
  date: string;
  balance: string;
  exchangeRate: string;
}

export interface PayablesAging {
  /** Bs, each document converted with its own rate. */
  bucket0to30: string;
  bucket31to60: string;
  bucket61to90: string;
  over90: string;
  total: string;
}

/** The buckets of CO-21: the age of a document is today minus its date, and what is owed counts in Bs with the rate of the document. */
export function payablesAging(documents: readonly AgingDocument[], today: string): PayablesAging {
  const sums = { b0: Decimal.zero(MONEY_SCALE), b1: Decimal.zero(MONEY_SCALE), b2: Decimal.zero(MONEY_SCALE), b3: Decimal.zero(MONEY_SCALE) };
  for (const document of documents) {
    const bob = Decimal.of(amountInBob(document.balance, document.exchangeRate));
    const age = daysBetween(document.date, today);
    if (age <= 30) sums.b0 = sums.b0.add(bob);
    else if (age <= 60) sums.b1 = sums.b1.add(bob);
    else if (age <= 90) sums.b2 = sums.b2.add(bob);
    else sums.b3 = sums.b3.add(bob);
  }
  return {
    bucket0to30: sums.b0.toString(),
    bucket31to60: sums.b1.toString(),
    bucket61to90: sums.b2.toString(),
    over90: sums.b3.toString(),
    total: sums.b0.add(sums.b1).add(sums.b2).add(sums.b3).toString(),
  };
}

/** What is still owed on an invoice: its total less what the paid payments applied to it. A scheduled payment lowers nothing. */
export function payableBalance(total: string, paid: string): string {
  return Decimal.of(total).sub(Decimal.of(paid)).toString();
}

export interface PaymentAllocationInput {
  invoiceId: string;
  amount: string;
  /** What is owed on the invoice, read under its lock. */
  balance: string;
}

export type PaymentAllocationError = 'EMPTY' | 'AMOUNT_INVALID' | 'DUPLICATE_INVOICE' | 'EXCEEDS_BALANCE' | 'PARTIAL_NOT_ALLOWED';

/**
 * What refuses the allocations of a payment: none, an amount that is not above zero with up to two decimals, an invoice twice, an amount
 * above what is owed, or (when the company does not allow partial payments, decision #59) an amount that is not the whole balance.
 */
export function validateAllocations(allocations: readonly PaymentAllocationInput[], allowPartial: boolean): PaymentAllocationError | null {
  if (allocations.length === 0) return 'EMPTY';
  const seen = new Set<string>();
  for (const allocation of allocations) {
    if (!/^\d{1,12}(\.\d{1,2})?$/.test(allocation.amount) || Decimal.of(allocation.amount).isZero()) return 'AMOUNT_INVALID';
    if (seen.has(allocation.invoiceId)) return 'DUPLICATE_INVOICE';
    seen.add(allocation.invoiceId);
  }
  for (const allocation of allocations) {
    const amount = Decimal.of(allocation.amount);
    const balance = Decimal.of(allocation.balance);
    if (amount.cmp(balance) > 0) return 'EXCEEDS_BALANCE';
    if (!allowPartial && amount.cmp(balance) < 0) return 'PARTIAL_NOT_ALLOWED';
  }
  return null;
}

/** The total of a payment: the sum of its allocations. */
export function paymentTotal(allocations: readonly { amount: string }[]): string {
  return allocations.reduce((sum, allocation) => sum.add(Decimal.of(allocation.amount)), Decimal.zero(MONEY_SCALE)).toString();
}

// ── Contracts ──

export interface PaymentAccountOption {
  id: string;
  name: string;
  bankName: string;
  /** Last digits only: the full number is never sent to the screen. */
  accountLabel: string;
  currency: Currency;
}

export interface PayablesQuery {
  q?: string;
  supplierId?: string;
  currency?: Currency;
  status?: PayableStatus;
  page?: number;
  pageSize?: number;
}

export interface PayableRow {
  invoiceId: string;
  invoiceNumber: string;
  supplierId: string;
  supplierName: string;
  date: string;
  dueDate: string;
  /** Days to the due date; negative once it is overdue. */
  daysToDue: number;
  currency: Currency;
  total: string;
  balance: string;
  status: PayableStatus;
  /** `NO_INVOICE`: paying it withholds IUE and IT (HU-CON-27). */
  documentKind: PurchaseDocumentKind;
  withholdingKind: WithholdingKind;
}

export interface PayablesResponse {
  items: PayableRow[];
  total: number;
  page: number;
  pageSize: number;
  /** What is owed in the documents that match the filters, one total per currency. */
  totals: CurrencyTotals;
  /** The aging of what is owed in the documents that match the filters, in Bs. */
  aging: PayablesAging;
  /** True when the company owes nothing and has no document at all. */
  empty: boolean;
}

export interface SupplierPaymentAllocationRequest {
  invoiceId: string;
  amount: string;
}

export interface SupplierPaymentWriteRequest {
  supplierId: string;
  /** `YYYY-MM-DD` */
  date: string;
  paymentAccountId: string;
  method: SupplierPaymentMethod;
  reference?: string | null;
  allocations: SupplierPaymentAllocationRequest[];
  /** "Programar": a scheduled payment lowers no balance until it is paid. */
  schedule: boolean;
  /** "Asumir retención": the company pays the withholding of the purchases without invoice on top, so the supplier gets the whole amount (HU-CON-27). */
  assumeWithholding?: boolean;
}

export interface SupplierPaymentLine {
  invoiceId: string;
  invoiceNumber: string;
  amount: string;
}

export interface SupplierPaymentDetail {
  id: string;
  number: string;
  status: SupplierPaymentStatus;
  supplier: { id: string; code: string; name: string };
  date: string;
  currency: Currency;
  exchangeRate: string;
  method: SupplierPaymentMethod;
  reference: string | null;
  account: { id: string; name: string; bankName: string; accountLabel: string };
  total: string;
  lines: SupplierPaymentLine[];
  /** The withholdings of the allocations to purchases without invoice (HU-CON-27). */
  withholdings: { id: string; number: string; invoiceNumber: string; kind: WithholdingKind; base: string; iueAmount: string; itAmount: string; total: string; grossedUp: boolean }[];
  /** What goes out of the bank: the total less the withholdings the company keeps, or the whole total when it assumes them. */
  bankTotal: string;
  paidAt: string | null;
  paidBy: string | null;
  cancelledAt: string | null;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
  canPay: boolean;
  canCancel: boolean;
}

/** The invoices of a supplier that can still be paid, for the form of CO-22. */
export interface PayableInvoiceOption {
  invoiceId: string;
  invoiceNumber: string;
  date: string;
  dueDate: string;
  currency: Currency;
  total: string;
  balance: string;
  status: PayableStatus;
  documentKind: PurchaseDocumentKind;
  withholdingKind: WithholdingKind;
}

export interface PaymentFormContext {
  accounts: PaymentAccountOption[];
  allowPartialPayments: boolean;
  /** Present when the form was opened for a supplier. */
  invoices: PayableInvoiceOption[];
}

export interface StatementInvoiceRow {
  id: string;
  invoiceNumber: string;
  date: string;
  dueDate: string;
  currency: Currency;
  total: string;
  balance: string;
  status: PayableStatus;
}

export interface StatementPaymentRow {
  id: string;
  number: string;
  date: string;
  currency: Currency;
  total: string;
  method: SupplierPaymentMethod;
  /** "Aplicado" once paid, "Programado" while it waits. */
  status: SupplierPaymentStatus;
}

export interface SupplierStatement {
  supplier: { id: string; code: string; name: string; currency: Currency };
  invoices: StatementInvoiceRow[];
  payments: StatementPaymentRow[];
  /** What is owed now, in the currency of the supplier. */
  balance: string;
  nextDueDate: string | null;
}
