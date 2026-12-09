/** API contracts of the banks module (HU-CON-16, 17, 04). Money values are decimal strings, days are `YYYY-MM-DD`, periods `YYYY-MM`. */
import type { MatchSuggestion, ReconSummary } from './bank-reconciliation';
import type {
  BankCurrency,
  BankMovementType,
  BankVoucherType,
  ParsedStatementLine,
  PosBankMethod,
  StatementRowError,
  StatementTemplate,
} from './banks';
import type { BankMovementMachineStatus } from './state-machine';

export interface LedgerAccountRef {
  id: string;
  code: string;
  name: string;
}

// ── Bank accounts (HU-CON-16) ──

export interface BankAccountRow {
  id: string;
  name: string;
  bankName: string;
  accountNumber: string;
  currency: BankCurrency;
  status: 'ACTIVE' | 'INACTIVE';
  /** The ledger account the role `bank:<id>` points to; null when nothing is mapped (the postings wait). */
  ledgerAccount: LedgerAccountRef | null;
  posMethods: PosBankMethod[];
  /** Balance of the tagged book lines (plus the opening balance of the first reconciliation), in the account's currency. */
  bookBalance: string;
  /** Last month whose reconciliation is closed; null when none. */
  lastReconciledPeriod: string | null;
  hasTemplate: boolean;
  updatedAt: string;
}

export interface BankAccountWriteRequest {
  name: string;
  bankName: string;
  accountNumber: string;
  currency: BankCurrency;
  posMethods: PosBankMethod[];
  /** The ledger account of this bank account; omitted: the default one of the currency. */
  ledgerAccountId?: string | null;
  /** Edits only: the `updatedAt` that was read. */
  expectedUpdatedAt?: string;
}

export interface BankAccountsResponse {
  items: BankAccountRow[];
  /** The ledger accounts a bank account can point to. */
  ledgerOptions: LedgerAccountRef[];
}

export interface BankBookLine {
  lineId: string;
  /** `YYYY-MM-DD` */
  date: string;
  entryId: string;
  entryNumber: string;
  gloss: string;
  /** In the currency of the account. */
  debit: string;
  credit: string;
  /** Running balance after this line, in the currency of the account. */
  balance: string;
  matched: boolean;
}

export interface BankLedgerResponse {
  account: BankAccountRow;
  from: string | null;
  to: string | null;
  /** Balance before `from` (the opening balance of the first reconciliation included). */
  openingBalance: string;
  rows: BankBookLine[];
  closingBalance: string;
  /** Lines of the ledger account(s) of this bank that carry no bank account: they stay out of the reconciliation. */
  untaggedCount: number;
}

// ── Bank movements (HU-CON-16) ──

export interface BankMovementWriteRequest {
  type: BankMovementType;
  bankAccountId: string;
  /** `TRANSFER`: the destination. */
  counterBankAccountId?: string | null;
  /** `DEPOSIT` / `WITHDRAWAL` from a register: omitted, the cash of "Caja general" (or of the user's open shift when there is one). */
  fromCashShift?: boolean;
  date: string;
  /** In the currency of `bankAccountId`. */
  amount: string;
  exchangeRate?: string | null;
  reference?: string | null;
  gloss: string;
  /** A deposit, withdrawal or transfer on a USD account: also register the ITF the settings suggest, as a second `ITF` movement in the same transaction. */
  withItf?: boolean;
}

export interface BankMovementRow {
  id: string;
  number: string;
  type: BankMovementType;
  date: string;
  bankAccount: { id: string; name: string; currency: BankCurrency };
  counterBankAccount: { id: string; name: string; currency: BankCurrency } | null;
  amount: string;
  currency: BankCurrency;
  gloss: string;
  reference: string | null;
  status: BankMovementMachineStatus;
  /** Its entry (and the one of its ITF, if any) is booked; until then it cannot be cancelled. */
  booked: boolean;
}

export interface BankMovementDetail extends BankMovementRow {
  counterAmount: string | null;
  exchangeRate: string | null;
  shift: { id: string; number: string } | null;
  entry: { id: string; number: string } | null;
  cancelReason: string | null;
  cancelledAt: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  /** Booked and not matched in a closed reconciliation. */
  canCancel: boolean;
}

export interface BankMovementsResponse {
  rows: BankMovementRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface BankMovementFormContext {
  accounts: { id: string; name: string; bankName: string; currency: BankCurrency }[];
  /** The open shift of the user: its cash is the one a deposit takes. */
  shift: { id: string; number: string; registerName: string } | null;
  itfRate: string;
}

export interface BankCancelRequest {
  reason: string;
  expectedUpdatedAt: string;
}

// ── Statements (HU-CON-17) ──

export interface StatementTemplateResponse {
  template: StatementTemplate | null;
}

export interface StatementPreviewLine extends ParsedStatementLine {
  fingerprint: string;
  /** Already imported: skipped on commit. */
  duplicate: boolean;
}

export interface StatementPreview {
  fileName: string;
  /** The first rows of the file, to map the columns. */
  sample: string[][];
  template: StatementTemplate | null;
  lines: StatementPreviewLine[];
  errors: StatementRowError[];
  duplicateCount: number;
  newCount: number;
  /** Suggested opening: the closing balance of the previous statement, or the balance column. Null: the user types it. */
  openingBalance: string | null;
  /** True when the opening comes from a previous statement: it is not editable. */
  openingLocked: boolean;
  /** Suggested closing from the balance column. */
  closingBalance: string | null;
  /** `YYYY-MM` the new lines fall in. */
  periods: string[];
  /** Opening + the new lines against the closing, when both are known. */
  balanceCheck: { ok: boolean; expectedClosing: string; difference: string } | null;
}

export interface StatementRow {
  id: string;
  bankAccount: { id: string; name: string };
  period: string;
  fileName: string;
  openingBalance: string;
  closingBalance: string;
  lineCount: number;
  importedAt: string;
  importedBy: string | null;
  matchedCount: number;
}

export interface StatementsResponse {
  rows: StatementRow[];
}

export interface StatementDetail extends StatementRow {
  lines: { id: string; date: string; description: string; reference: string | null; amount: string; balance: string | null; matched: boolean }[];
}

// ── Reconciliation (HU-CON-04) ──

export interface ReconStatementLine {
  id: string;
  statementId: string;
  date: string;
  description: string;
  reference: string | null;
  /** Signed: money in the account is positive. */
  amount: string;
  /** The match group of the line; null when it has none. */
  groupId: string | null;
  /** The bank movement "Crear comprobante" made from this line (not cancelled); the line is being booked until its book line is matched. */
  voucher: { id: string; number: string } | null;
}

export interface ReconBookLine {
  lineId: string;
  date: string;
  entryId: string;
  entryNumber: string;
  gloss: string;
  /** The reference of the bank movement that booked the line, when it was one. */
  reference: string | null;
  /** Signed, in the currency of the account: money in is positive. */
  amount: string;
  groupId: string | null;
}

export interface ReconMatchGroup {
  groupId: string;
  kind: 'SUGGESTED' | 'MANUAL';
  statementLineIds: string[];
  journalLineIds: string[];
  amount: string;
}

export interface BankReconciliationDetail {
  account: { id: string; name: string; currency: BankCurrency };
  period: string;
  status: 'OPEN' | 'CLOSED';
  /** False until the first reconciliation of the account sets its opening balance. */
  started: boolean;
  /** The balance the books had before the month, to start from; null when it cannot be told. */
  suggestedOpening: string | null;
  /** Lines of the statements up to the end of the month that are unmatched or matched in this reconciliation. */
  statementLines: ReconStatementLine[];
  bookLines: ReconBookLine[];
  groups: ReconMatchGroup[];
  suggestions: MatchSuggestion[];
  summary: ReconSummary;
  closedAt: string | null;
  closedByName: string | null;
  reopenedAt: string | null;
  reopenReason: string | null;
  /** The previous month with a reconciliation that is not closed; null when it is. */
  previousOpenPeriod: string | null;
  updatedAt: string;
  actions: ('MATCH' | 'CLOSE' | 'REOPEN' | 'START')[];
}

export interface StartReconciliationRequest {
  /** The balance the books had on the day before the month starts, in the currency of the account. */
  openingBalance: string;
}

export interface MatchRequest {
  statementLineIds: string[];
  journalLineIds: string[];
  expectedUpdatedAt: string;
}

export interface AcceptSuggestionsRequest {
  expectedUpdatedAt: string;
  /** The suggestions to accept; omitted: every one the server computes now. */
  suggestions?: { statementLineIds: string[]; journalLineIds: string[] }[];
}

export interface ReconciliationCloseRequest {
  expectedUpdatedAt: string;
}

export interface ReconciliationReopenRequest {
  reason: string;
  expectedUpdatedAt: string;
}

export interface StatementLineVoucherRequest {
  type: BankVoucherType;
  gloss?: string | null;
  expectedUpdatedAt: string;
}

export interface StatementLineVoucherResponse {
  movement: { id: string; number: string };
}
