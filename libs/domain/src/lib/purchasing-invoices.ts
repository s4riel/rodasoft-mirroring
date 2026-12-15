/**
 * Purchase invoices (HU-COM-05, 18, 19): the invoice a supplier issued for what was bought. Pure rules (the VAT credit, the due date,
 * the status and the book entry an invoice writes) plus the contracts of the API. Money is `Decimal`; the dates are La Paz calendar days.
 */
import { COST_SCALE, Decimal, MONEY_SCALE, type Currency, type CurrencyTotals } from './money';
import { VAT_RATE_PERCENT } from './invoicing';
import type { SupplierNitStatus, SupplierOrigin } from './purchasing';
import type { PurchaseDocumentKind, WithholdingKind } from './taxes';

export const PURCHASE_INVOICE_STATUSES = ['DRAFT', 'REGISTERED', 'OBSERVED', 'VOIDED'] as const;
export type PurchaseInvoiceStatus = (typeof PURCHASE_INVOICE_STATUSES)[number];

/** `source` of the purchases book entries that a purchase invoice writes. */
export const PURCHASE_INVOICE_BOOK_SOURCE = 'PURCHASE_INVOICE';

export const PURCHASE_INVOICE_NUMBER_MAX = 40;
export const PURCHASE_INVOICE_AUTHORIZATION_MAX = 80;
export const PURCHASE_INVOICE_NOTES_MAX = 500;

/** The VAT credit of an invoice total: 13 % of it, because the total already includes the VAT (Bs 4.800 → Bs 624). */
export function purchaseVatCredit(total: string): string {
  return Decimal.of(total, MONEY_SCALE).percent(VAT_RATE_PERCENT).toString();
}

/** The day an invoice must be paid: its date plus the payment term in days, both La Paz calendar days (`2026-10-13` + 30 → `2026-11-12`). */
export function payableDueDate(date: string, termDays: number): string {
  const moment = new Date(`${date}T00:00:00Z`);
  moment.setUTCDate(moment.getUTCDate() + termDays);
  return moment.toISOString().slice(0, 10);
}

/** The amount in Bs of an amount of the invoice: the amount times the rate stored in the invoice (a Bs invoice has rate 1). */
export function amountInBob(amount: string, exchangeRate: string): string {
  return Decimal.of(amount, MONEY_SCALE).mul(Decimal.of(exchangeRate, COST_SCALE), MONEY_SCALE).toString();
}

export interface PurchaseInvoiceFigures {
  /** `REGISTERED`, or `OBSERVED` when the NIT of the supplier is observed (the credit is not taken until it is verified). */
  status: 'REGISTERED' | 'OBSERVED';
  /** The tax credit in the currency of the invoice; zero without credit, with an observed NIT and for a foreign supplier. */
  vatCredit: string;
  /** Whether the purchases VAT book gets an entry: a foreign supplier issues no VAT invoice, so it gets none. */
  writesBook: boolean;
  bookStatus: 'VALID' | 'OBSERVED';
  /** What the book entry holds, in Bs. */
  bookTotal: string;
  bookVatCredit: string;
}

/**
 * What registering an invoice means for the VAT: a domestic supplier with a verified NIT gives the 13 % credit when the invoice is "con
 * crédito fiscal"; with an observed NIT the invoice is `OBSERVED` and the credit is 0 until the NIT is fixed (CO-20); a foreign
 * supplier has no credit and writes no entry. The book holds Bs: the total and the credit are converted with the rate of the invoice.
 */
export function purchaseInvoiceFigures(input: {
  origin: SupplierOrigin;
  nitStatus: SupplierNitStatus;
  withVatCredit: boolean;
  total: string;
  exchangeRate: string;
  /** A purchase without invoice (a receipt) gives no VAT credit and writes no book entry (HU-CON-27). */
  documentKind?: PurchaseDocumentKind;
}): PurchaseInvoiceFigures {
  const bookTotal = amountInBob(input.total, input.exchangeRate);
  if (input.documentKind === 'NO_INVOICE') {
    return { status: 'REGISTERED', vatCredit: '0.00', writesBook: false, bookStatus: 'VALID', bookTotal, bookVatCredit: '0.00' };
  }
  if (input.origin === 'FOREIGN') {
    return { status: 'REGISTERED', vatCredit: '0.00', writesBook: false, bookStatus: 'VALID', bookTotal, bookVatCredit: '0.00' };
  }
  const observed = input.nitStatus !== 'VERIFIED';
  const takesCredit = input.withVatCredit && !observed;
  return {
    status: observed ? 'OBSERVED' : 'REGISTERED',
    vatCredit: takesCredit ? purchaseVatCredit(input.total) : '0.00',
    writesBook: true,
    bookStatus: observed ? 'OBSERVED' : 'VALID',
    bookTotal,
    bookVatCredit: takesCredit ? purchaseVatCredit(bookTotal) : '0.00',
  };
}

export type PurchaseInvoiceFieldError =
  | { field: 'invoiceNumber'; error: 'REQUIRED' | 'TOO_LONG' }
  | { field: 'authorizationCode'; error: 'REQUIRED' | 'TOO_LONG' }
  | { field: 'date'; error: 'REQUIRED' | 'INVALID' }
  | { field: 'total'; error: 'REQUIRED' | 'INVALID' };

/** The required data of an invoice: supplier (checked by the API), number, date and a total above zero. A domestic supplier also needs the authorization code. */
export function validatePurchaseInvoice(input: { origin: SupplierOrigin; invoiceNumber: string; authorizationCode: string; date: string; total: string; documentKind?: PurchaseDocumentKind }): PurchaseInvoiceFieldError[] {
  const errors: PurchaseInvoiceFieldError[] = [];
  const number = input.invoiceNumber?.trim() ?? '';
  if (!number) errors.push({ field: 'invoiceNumber', error: 'REQUIRED' });
  else if (number.length > PURCHASE_INVOICE_NUMBER_MAX) errors.push({ field: 'invoiceNumber', error: 'TOO_LONG' });
  const authorization = input.authorizationCode?.trim() ?? '';
  if (input.origin === 'DOMESTIC' && input.documentKind !== 'NO_INVOICE' && !authorization) errors.push({ field: 'authorizationCode', error: 'REQUIRED' });
  else if (authorization.length > PURCHASE_INVOICE_AUTHORIZATION_MAX) errors.push({ field: 'authorizationCode', error: 'TOO_LONG' });
  const date = input.date?.trim() ?? '';
  if (!date) errors.push({ field: 'date', error: 'REQUIRED' });
  else if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) errors.push({ field: 'date', error: 'INVALID' });
  const total = input.total?.trim() ?? '';
  if (!total) errors.push({ field: 'total', error: 'REQUIRED' });
  else if (!/^\d{1,12}(\.\d{1,2})?$/.test(total) || Decimal.of(total).isZero()) errors.push({ field: 'total', error: 'INVALID' });
  return errors;
}

// ── Contracts ──

export interface PurchaseInvoiceListQuery {
  q?: string;
  supplierId?: string;
  /** `YYYY-MM`, the La Paz month of the invoice date. */
  period?: string;
  status?: PurchaseInvoiceStatus;
  page?: number;
  pageSize?: number;
}

export interface PurchaseInvoiceListItem {
  id: string;
  invoiceNumber: string;
  supplierId: string;
  supplierName: string;
  date: string;
  currency: Currency;
  total: string;
  vatCredit: string;
  withVatCredit: boolean;
  documentKind: PurchaseDocumentKind;
  status: PurchaseInvoiceStatus;
}

export interface PurchaseInvoiceListResponse {
  items: PurchaseInvoiceListItem[];
  total: number;
  page: number;
  pageSize: number;
  /** The total of all the invoices that match the filters, one per currency, never converted. */
  totals: CurrencyTotals;
  /** How many of them have an observed NIT ("N observadas"). */
  observedCount: number;
  /** True when the company has no invoice at all (not only none that match). */
  empty: boolean;
}

export interface PurchaseInvoiceDetail {
  id: string;
  invoiceNumber: string;
  authorizationCode: string;
  status: PurchaseInvoiceStatus;
  supplier: { id: string; code: string; name: string; origin: SupplierOrigin; nit: string | null; nitStatus: SupplierNitStatus };
  date: string;
  dueDate: string;
  paymentTermDays: number;
  order: { id: string; number: string } | null;
  receipt: { id: string; number: string } | null;
  currency: Currency;
  exchangeRate: string;
  total: string;
  withVatCredit: boolean;
  vatCredit: string;
  /** `NO_INVOICE`: a receipt whose payments withhold IUE and IT (HU-CON-27). */
  documentKind: PurchaseDocumentKind;
  withholdingKind: WithholdingKind;
  /** What the purchases VAT book holds for it, in Bs; null for a draft and for a foreign supplier. */
  book: { period: string; status: 'VALID' | 'OBSERVED'; total: string; vatCredit: string } | null;
  notes: string | null;
  registeredAt: string | null;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
  /** Still to pay; the payments of HU-COM-06 lower it. */
  balance: string;
  canEdit: boolean;
  canRegister: boolean;
  /** "Corregir NIT": an observed invoice whose period is still open. */
  canFixNit: boolean;
}

export interface PurchaseInvoiceWriteRequest {
  supplierId: string;
  invoiceNumber: string;
  /** Empty for a foreign supplier. */
  authorizationCode?: string | null;
  /** `YYYY-MM-DD` */
  date: string;
  purchaseOrderId?: string | null;
  goodsReceiptId?: string | null;
  currency: Currency;
  total: string;
  withVatCredit: boolean;
  /** Default `INVOICE`. A `NO_INVOICE` purchase is in Bs, has no authorization code or VAT credit and needs `withholdingKind`. */
  documentKind?: PurchaseDocumentKind;
  withholdingKind?: WithholdingKind;
  notes?: string | null;
  /** "Guardar borrador": nothing reaches the VAT book or the balance. Otherwise the invoice is registered. */
  draft: boolean;
  /** The `updatedAt` the editor read when it edits a draft. */
  expectedUpdatedAt?: string;
}

/** What the form of an invoice starts from when it is opened from a receipt or an order (`?receiptId=`). */
export interface PurchaseInvoiceFormContext {
  usdExchangeRate: string;
  supplier: { id: string; name: string; origin: SupplierOrigin; currency: Currency } | null;
  order: { id: string; number: string } | null;
  receipt: { id: string; number: string } | null;
  currency: Currency | null;
  /** The value received (or ordered), to prefill the total. */
  suggestedTotal: string | null;
}

export interface PurchaseInvoiceNitCheck {
  /** The SIN now knows the NIT: the invoice is `REGISTERED` and its credit counts. */
  verified: boolean;
  messages: string[];
  invoice: PurchaseInvoiceDetail;
}
