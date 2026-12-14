/** API contracts of the vouchers (HU-CON-02, 10, 11, 12, 13), shared by the API and the ERP. Money is a decimal string, days are `YYYY-MM-DD`, instants are ISO 8601. */
import type { EntryOrigin, EntryStatus, EntryType, PartyType } from './accounting-entries';
import type { PendingReasonCode } from './accounting-postings';

/** The document an automatic entry came from. `route` is the ERP path that opens it. */
export interface EntrySource {
  type: string;
  id: string;
  number: string | null;
  route: string | null;
}

/** Where each kind of source document is opened in the ERP (`:id` is replaced). */
export const ENTRY_SOURCE_ROUTES: Record<string, string> = {
  SALE: '/sales/history/:id',
  SALE_RETURN: '/sales/returns/:id',
  CASH_SHIFT: '/sales/cash-register/shifts/:id/review',
  CASH_MOVEMENT: '/sales/cash-register/movements/:id',
  GOODS_RECEIPT: '/purchasing/receipts/:id',
  PURCHASE_INVOICE: '/purchasing/invoices/:id',
  SUPPLIER_PAYMENT: '/purchasing/payables/payments/:id',
  IMPORT_FILE: '/purchasing/imports/:id',
  COLLECTION: '/accounting/receivables/collections/:id',
  STORE_CREDIT_REFUND: '/accounting/receivables/customers/:id',
  BANK_MOVEMENT: '/accounting/banks/movements/:id',
  FIXED_ASSET: '/accounting/assets/:id',
  DEPRECIATION_RUN: '/accounting/assets/depreciation',
  TAX_RETURN: '/accounting/taxes',
};

/** Spanish display names (UI content). */
export const ENTRY_SOURCE_LABELS: Record<string, string> = {
  SALE: 'Venta',
  SALE_RETURN: 'Devolución',
  CASH_SHIFT: 'Turno de caja',
  CASH_MOVEMENT: 'Movimiento de caja',
  GOODS_RECEIPT: 'Recepción',
  PURCHASE_INVOICE: 'Factura de compra',
  SUPPLIER_PAYMENT: 'Pago a proveedor',
  IMPORT_FILE: 'Importación',
  COLLECTION: 'Cobro',
  STORE_CREDIT_REFUND: 'Devolución de saldo a favor',
  BANK_MOVEMENT: 'Movimiento bancario',
  FIXED_ASSET: 'Activo fijo',
  DEPRECIATION_RUN: 'Depreciación mensual',
  TAX_RETURN: 'Declaración de impuestos',
};

export interface EntryListQuery {
  from?: string;
  to?: string;
  type?: EntryType;
  status?: EntryStatus;
  origin?: EntryOrigin;
  accountId?: string;
  partyType?: PartyType;
  partyId?: string;
  page?: number;
  pageSize?: number;
}

export interface EntryListItem {
  id: string;
  /** `I-2026-0001`; null while it is a draft. */
  number: string | null;
  type: EntryType;
  date: string;
  gloss: string;
  origin: EntryOrigin;
  status: EntryStatus;
  total: string;
  source: EntrySource | null;
}

export interface EntryListResponse {
  items: EntryListItem[];
  total: number;
  page: number;
  pageSize: number;
  /** Debit and credit of every entry that matches the filters (not only the page). */
  totals: { debit: string; credit: string };
}

export interface EntryLineItem {
  lineNo: number;
  accountId: string;
  accountCode: string;
  accountName: string;
  debit: string;
  credit: string;
  currency: 'BOB' | 'USD';
  foreignAmount: string | null;
  exchangeRate: string | null;
  partyType: PartyType | null;
  partyId: string | null;
  partyName: string | null;
  costCenterId: string | null;
  costCenterName: string | null;
  /** The bank account the line moves, when its account is a bank one (HU-CON-04). */
  bankAccountId: string | null;
  bankAccountName: string | null;
  gloss: string | null;
}

export interface EntryAttachmentItem {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
}

export interface EntryLink {
  id: string;
  number: string | null;
}

export interface EntryDetail extends EntryListItem {
  period: string;
  fiscalYear: number | null;
  lines: EntryLineItem[];
  totals: { debit: string; credit: string; difference: string };
  attachments: EntryAttachmentItem[];
  /** The entry this one mirrors, and the entry that mirrors this one. */
  reversalOf: EntryLink | null;
  reversedBy: EntryLink | null;
  reversalReason: string | null;
  voidReason: string | null;
  createdByName: string | null;
  postedByName: string | null;
  postedAt: string | null;
  updatedAt: string;
}

export interface EntryLineInput {
  accountId: string;
  debit: string;
  credit: string;
  currency?: 'BOB' | 'USD';
  foreignAmount?: string | null;
  exchangeRate?: string | null;
  partyType?: PartyType | null;
  partyId?: string | null;
  costCenterId?: string | null;
  /** Optional "Cuenta bancaria" of a line whose account is mapped to a bank role; untagged lines stay out of the reconciliation. */
  bankAccountId?: string | null;
  gloss?: string | null;
}

export interface SaveEntryInput {
  type: EntryType;
  date: string;
  gloss: string;
  lines: EntryLineInput[];
  /** Required when updating: the `updatedAt` of the entry that was read. */
  expectedUpdatedAt?: string;
}

export interface ReverseEntryInput {
  date?: string;
  reason: string;
}

export interface VoidEntryInput {
  reason?: string;
}

export interface PendingPostingItem {
  id: string;
  event: string;
  source: EntrySource;
  sourceDate: string | null;
  reasonCode: PendingReasonCode | string;
  /** The role or account the reason talks about (`vat.debit`, a period `2026-11`...). */
  reasonDetail: string | null;
  status: 'WAITING' | 'RESOLVED' | 'DISMISSED';
  attempts: number;
  lastAttemptAt: string;
  resolvedEntryId: string | null;
  dismissReason: string | null;
}

export interface PendingPostingListResponse {
  items: PendingPostingItem[];
  /** How many are waiting, whatever the filter says (the badge of the tab). */
  waiting: number;
}

export interface DismissPendingInput {
  reason: string;
}

// ── Opening entry (HU-CON-13) ──

export interface OpeningLineInput {
  accountId: string;
  debit: string;
  credit: string;
  partyType?: PartyType | null;
  partyId?: string | null;
}

export interface SaveOpeningEntryInput {
  date: string;
  lines: OpeningLineInput[];
}

export interface OpeningEntryResponse {
  /** The draft or the posted opening entry; null while nothing was loaded. */
  entry: EntryDetail | null;
  /** The day the books start (set when the opening entry is posted). */
  startDate: string | null;
}

export interface OpeningImportRowError {
  row: number;
  code: 'ACCOUNT_NOT_FOUND' | 'ACCOUNT_NOT_POSTABLE' | 'ACCOUNT_INACTIVE' | 'PARTY_NOT_FOUND' | 'PARTY_REQUIRED' | 'LINE_AMOUNT_INVALID';
  value: string | null;
}

export interface OpeningImportSummary {
  dryRun: boolean;
  total: number;
  valid: number;
  errors: OpeningImportRowError[];
  lines: (OpeningLineInput & { accountCode: string; accountName: string; partyName: string | null })[];
  /** Only when `dryRun` is false and there were no errors. */
  entry: EntryDetail | null;
}

/** A customer or a supplier a voucher line can point to. */
export interface PartyOption {
  type: 'CUSTOMER' | 'SUPPLIER';
  id: string;
  name: string;
  /** NIT or document number. */
  document: string | null;
}
