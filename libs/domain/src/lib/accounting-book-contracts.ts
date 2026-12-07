/** API contracts of the general ledger and the trial balance (HU-CON-05, HU-CON-18), shared by the API and the ERP. Money is a decimal string, days are `YYYY-MM-DD`. */
import type { AccountNature, AccountType } from './accounting-chart';
import type { PartyType } from './accounting-entries';
import type { TrialBalanceRow, TrialBalanceTotals } from './accounting-ledger';
import type { EntrySource } from './accounting-voucher-contracts';

export const BOOK_EXPORT_FORMATS = ['xlsx', 'pdf'] as const;
export type BookExportFormat = (typeof BOOK_EXPORT_FORMATS)[number];

export const LEDGER_PAGE_SIZE_DEFAULT = 50;
export const LEDGER_PAGE_SIZE_MAX = 200;

export interface LedgerQuery {
  accountId: string;
  from: string;
  to: string;
  partyType?: PartyType;
  partyId?: string;
  costCenterId?: string;
  page?: number;
  pageSize?: number;
}

export interface LedgerAccount {
  id: string;
  code: string;
  name: string;
  type: AccountType;
  nature: AccountNature;
  isPostable: boolean;
}

export interface LedgerRow {
  entryId: string;
  /** `I-2026-0001`. */
  entryNumber: string;
  date: string;
  gloss: string;
  /** The account of the line, which is a descendant when the ledger is of an aggregate account. */
  accountCode: string;
  accountName: string;
  partyName: string | null;
  debit: string;
  credit: string;
  /** Balance of the account right after this movement, signed by its nature. */
  balance: string;
  source: EntrySource | null;
}

export interface LedgerResponse {
  account: LedgerAccount;
  from: string;
  to: string;
  /** Balance before the first day of the range, signed by the nature of the account. */
  openingBalance: string;
  items: LedgerRow[];
  total: number;
  page: number;
  pageSize: number;
  /** Debit and credit of every movement of the range (not only of the page). */
  totals: { debit: string; credit: string };
  closingBalance: string;
}

export interface TrialBalanceQuery {
  /** `YYYY-MM`. Defaults to the first month of the fiscal year of `toPeriod`. */
  fromPeriod?: string;
  /** `YYYY-MM`. Defaults to the current month. */
  toPeriod?: string;
  level?: number;
  /** Also list the accounts that have no movement in the range. */
  withoutMovement?: boolean;
}

export interface TrialBalanceResponse {
  fiscalYear: number;
  fromPeriod: string;
  toPeriod: string;
  from: string;
  to: string;
  level: number;
  rows: TrialBalanceRow[];
  totals: TrialBalanceTotals;
  balanced: boolean;
  /** A month of the range is still open: the legal files are drafts. */
  draft: boolean;
}
