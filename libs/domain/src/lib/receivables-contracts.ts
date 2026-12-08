/** API contracts of receivables (HU-CON-03, 14, 15), shared by the API and the ERP. Money is a decimal string, days are `YYYY-MM-DD`. */
import type { AgingBucket, AgingTotals, CollectionTenderMethod, OpenItem, Statement, StoreCreditRefundMethod } from './receivables';

export const RECEIVABLES_PAGE_SIZE_DEFAULT = 25;
export const RECEIVABLES_PAGE_SIZE_MAX = 100;

export type ReceivablesStatusFilter = 'open' | 'overdue';

export interface ReceivablesQuery {
  search?: string;
  status?: ReceivablesStatusFilter;
  page?: number;
  pageSize?: number;
}

export interface ReceivableRow {
  customerId: string;
  code: string;
  name: string;
  balance: string;
  overdue: string;
  openItems: number;
  nextDueDate: string | null;
  /** Store credit in favour of the customer. */
  storeCredit: string;
}

export interface ReceivablesResponse {
  rows: ReceivableRow[];
  total: number;
  page: number;
  pageSize: number;
  /** Sums over every customer that matches, not only the page. */
  totals: { balance: string; overdue: string; storeCredit: string };
}

export interface AgingQuery {
  asOf?: string;
}

export interface AgingRow {
  customerId: string;
  code: string;
  name: string;
  buckets: Record<AgingBucket, string>;
  total: string;
}

export interface AgingResponse {
  asOf: string;
  rows: AgingRow[];
  totals: AgingTotals;
}

export interface ReceivableAccountOption {
  id: string;
  name: string;
  bankName: string;
}

/** What the form of "Registrar cobro" needs about a customer. */
export interface CollectionFormContext {
  customer: { id: string; code: string; name: string };
  openItems: OpenItem[];
  /** Store credit the customer can apply. */
  storeCredit: string;
  accounts: ReceivableAccountOption[];
  /** The open cash shift of the person collecting: cash goes into it. Null: cash goes to "Caja general". */
  shift: { id: string; number: string; registerName: string } | null;
  allowPartial: boolean;
}

export interface CollectionTenderInput {
  method: CollectionTenderMethod;
  amount: string;
  paymentAccountId?: string;
  reference?: string;
}

export interface CollectionWriteRequest {
  customerId: string;
  date: string;
  tenders: CollectionTenderInput[];
  allocations: { itemId: string; amount: string }[];
}

export type CollectionStatusValue = 'REGISTERED' | 'CANCELLED';

export interface CollectionListRow {
  id: string;
  number: string;
  customer: { id: string; code: string; name: string };
  date: string;
  total: string;
  status: CollectionStatusValue;
}

export interface CollectionsListResponse {
  rows: CollectionListRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CollectionDetail extends CollectionListRow {
  tenders: { method: CollectionTenderMethod; amount: string; reference: string | null; account: ReceivableAccountOption | null }[];
  allocations: { kind: 'SALE' | 'OPENING'; documentNumber: string; amount: string }[];
  /** Where the cash went: the shift of the collector, or null for "Caja general". */
  shift: { id: string; number: string } | null;
  /** The entry number of the voucher once the worker posted it. */
  entry: { id: string; number: string } | null;
  cancelReason: string | null;
  cancelledAt: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  canCancel: boolean;
}

export interface CancelRequest {
  reason: string;
  expectedUpdatedAt: string;
}

export interface StatementResponse {
  customer: { id: string; code: string; name: string; email: string | null; nit: string | null };
  statement: Statement;
  /** What the customer owes today, not at the end of the range. */
  balance: string;
  overdue: string;
  storeCredit: string;
}

export interface StatementEmailRequest {
  email?: string;
  from?: string;
  to?: string;
}

export interface StoreCreditRefundRequest {
  customerId: string;
  date: string;
  amount: string;
  method: StoreCreditRefundMethod;
  paymentAccountId?: string;
  reference?: string;
}

export interface StoreCreditRefundDetail {
  id: string;
  number: string;
  customer: { id: string; code: string; name: string };
  date: string;
  amount: string;
  method: StoreCreditRefundMethod;
  account: ReceivableAccountOption | null;
  reference: string | null;
  status: 'REFUNDED' | 'CANCELLED';
  cancelReason: string | null;
  updatedAt: string;
}
