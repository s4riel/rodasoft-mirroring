/** Shapes the taxes API returns and accepts (HU-CON-24 to 28); the ERP shares them. Money travels as decimal strings, days as `YYYY-MM-DD`. */
import type { IueAdjustment, PurchaseDocumentKind, TaxDueState, TaxForm, TaxReturnStatus, WithholdingKind } from './taxes';

export interface TaxEntryRef {
  id: string;
  number: string;
}

// ── Calendar (HU-CON-24) ──

export interface TaxCalendarItem {
  form: TaxForm;
  /** `YYYY-MM`, or `YYYY` for the yearly IUE. */
  period: string;
  dueDate: string;
  status: TaxReturnStatus;
  state: TaxDueState;
  /** Days to the due date; negative when it passed. */
  days: number;
  /** What the return says to pay; null while it is a draft. */
  amountToPay: string | null;
  orderNumber: string | null;
}

export interface TaxCalendarResponse {
  year: number;
  today: string;
  /** The last digit of the NIT of the company, which sets the day of the monthly due dates. */
  nitDigit: number;
  items: TaxCalendarItem[];
  /** The next obligations still to file or pay, soonest first. */
  upcoming: TaxCalendarItem[];
}

// ── Returns (HU-CON-25, 26) ──

export type TaxReturnBlocker = 'VAT_PERIOD_NOT_CLOSED' | 'PREVIOUS_RETURN_NOT_FILED' | 'IUE_PROVISION_REQUIRED' | 'NOTHING_TO_PAY';

export type TaxReturnWarning = 'IT_BOOKS_DIFFERENCE' | 'FISCAL_YEAR_OPEN_MONTHS' | 'IUE_BALANCE_EXPIRED';

export interface TaxReturnDetail {
  /** Null while the return was never saved: the figures are computed on the fly. */
  id: string | null;
  form: TaxForm;
  period: string;
  status: TaxReturnStatus;
  dueDate: string | null;
  /** The numbers of the form, by name (decimal strings): `fiscalDebit`, `vatCredit`, `toPay`… A filed return shows the ones frozen at filing. */
  figures: Record<string, string>;
  adjustments: IueAdjustment[];
  amountToPay: string;
  carryForward: string;
  orderNumber: string | null;
  filedAt: string | null;
  paidAt: string | null;
  paidDate: string | null;
  paidAmount: string | null;
  paymentAccount: { id: string; name: string } | null;
  reopenReason: string | null;
  /** The IUE provision already posted (F-500). */
  provisionAmount: string | null;
  entries: { filing: TaxEntryRef | null; payment: TaxEntryRef | null; provision: TaxEntryRef | null };
  blockers: TaxReturnBlocker[];
  warnings: { code: TaxReturnWarning; amount?: string }[];
  canEdit: boolean;
  canProvision: boolean;
  canFile: boolean;
  canPay: boolean;
  canReopen: boolean;
  /** An IUE credit still unused after the next F-500 is due: shown as "no compensado (vencido)". */
  updatedAt: string | null;
}

export interface TaxReturnUpdateRequest {
  /** F-500: the manual adjustments to the accounting result. */
  adjustments?: IueAdjustment[];
  /** F-608: the amount of the form, typed (there is no payroll yet). */
  manualAmount?: string;
}

export interface TaxReturnFileRequest {
  orderNumber: string;
  /** The day it was filed, `YYYY-MM-DD`; defaults to today. */
  date?: string;
  expectedUpdatedAt?: string;
}

export interface TaxReturnPayRequest {
  /** `YYYY-MM-DD`. */
  date: string;
  amount: string;
  paymentAccountId?: string;
  expectedUpdatedAt?: string;
}

export interface TaxReturnReopenRequest {
  reason: string;
  expectedUpdatedAt?: string;
}

export interface TaxReturnPaymentAccount {
  id: string;
  name: string;
  bankName: string;
  currency: string;
}

export interface TaxReturnContext {
  paymentAccounts: TaxReturnPaymentAccount[];
}

// ── Withholdings (HU-CON-27) ──

export interface WithholdingRow {
  id: string;
  number: string;
  date: string;
  paymentNumber: string;
  paymentId: string;
  invoiceNumber: string;
  supplierName: string;
  kind: WithholdingKind;
  base: string;
  iueAmount: string;
  itAmount: string;
  total: string;
  grossedUp: boolean;
  status: 'ACTIVE' | 'CANCELLED';
}

export interface WithholdingsResponse {
  month: string;
  rows: WithholdingRow[];
  totals: { base: string; iue: string; it: string; total: string };
}

/** What a payment would withhold on each allocation (the form previews it before paying). */
export interface WithholdingPreviewRequest {
  supplierId: string;
  assume: boolean;
  allocations: { invoiceId: string; amount: string }[];
}

export interface WithholdingPreviewResponse {
  rows: { invoiceId: string; kind: WithholdingKind; base: string; iueAmount: string; itAmount: string; total: string; netToSupplier: string }[];
  total: string;
}

// ── Banking control (HU-CON-28) ──

export interface BankingRiskRow {
  kind: 'PURCHASE_INVOICE' | 'CASH_EXPENSE';
  id: string;
  date: string;
  /** Supplier of the invoice, or the concept of the cash expense. */
  description: string;
  reference: string;
  total: string;
  bankPaid: string;
  unbanked: string;
  /** The VAT credit that could be lost; zero for a cash expense without an invoice. */
  vatCredit: string;
}

export interface BankingRiskResponse {
  from: string;
  to: string;
  threshold: string;
  rows: BankingRiskRow[];
  totals: { unbanked: string; vatCredit: string };
}

/** What the purchase invoice form needs to say about the kind of document. */
export interface PurchaseTaxFields {
  documentKind: PurchaseDocumentKind;
  withholdingKind: WithholdingKind;
}
