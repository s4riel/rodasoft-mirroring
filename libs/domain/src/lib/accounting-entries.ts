/**
 * Journal entry rules (HU-CON-10, 11, 12, 13): validation of a draft, balance, totals, reversal and the gap-free number format.
 * Pure: the API and the ERP share it. Amounts are decimal strings (scale 2), never `number`.
 */
import { Decimal } from './money';

export const ENTRY_TYPES = ['INCOME', 'EXPENSE', 'TRANSFER', 'OPENING', 'ADJUSTMENT', 'CLOSING'] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];

/** The types a person can pick in the voucher editor; the others are made by the system (opening, adjustments, closes). */
export const MANUAL_ENTRY_TYPES = ['INCOME', 'EXPENSE', 'TRANSFER'] as const satisfies readonly EntryType[];

/** Spanish display names (UI content). */
export const ENTRY_TYPE_LABELS: Record<EntryType, string> = {
  INCOME: 'Ingreso',
  EXPENSE: 'Egreso',
  TRANSFER: 'Traspaso',
  OPENING: 'Apertura',
  ADJUSTMENT: 'Ajuste',
  CLOSING: 'Cierre',
};

/** Letter that starts the number of each type: `I-2026-0001`. */
export const ENTRY_TYPE_PREFIX: Record<EntryType, string> = { INCOME: 'I', EXPENSE: 'E', TRANSFER: 'T', OPENING: 'A', ADJUSTMENT: 'J', CLOSING: 'C' };

export const ENTRY_STATUSES = ['DRAFT', 'POSTED', 'REVERSED', 'VOID'] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];
/** Spanish display names (UI content). */
export const ENTRY_STATUS_LABELS: Record<EntryStatus, string> = { DRAFT: 'Borrador', POSTED: 'Contabilizado', REVERSED: 'Revertido', VOID: 'Anulado' };

export const ENTRY_ORIGINS = ['MANUAL', 'AUTOMATIC'] as const;
export type EntryOrigin = (typeof ENTRY_ORIGINS)[number];
/** Spanish display names (UI content). */
export const ENTRY_ORIGIN_LABELS: Record<EntryOrigin, string> = { MANUAL: 'Manual', AUTOMATIC: 'Automático' };

export const PARTY_TYPES = ['CUSTOMER', 'SUPPLIER', 'EMPLOYEE'] as const;
export type PartyType = (typeof PARTY_TYPES)[number];

export const ENTRY_GLOSS_MAX = 200;
export const LINE_GLOSS_MAX = 200;
export const REVERSAL_REASON_MIN = 10;
export const REVERSAL_REASON_MAX = 500;
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;

/** `formatEntryNumber('INCOME', 2026, 1)` → `I-2026-0001`. */
export function formatEntryNumber(type: EntryType, year: number, number: number): string {
  return `${ENTRY_TYPE_PREFIX[type]}-${year}-${String(number).padStart(4, '0')}`;
}

/** One line as the editor sends it and the builders produce it. */
export interface EntryLineDraft {
  accountId: string;
  /** Decimal strings. Exactly one of the two is greater than zero. */
  debit: string;
  credit: string;
  currency?: 'BOB' | 'USD';
  /** Amount in USD when the line is in USD; `debit`/`credit` hold its value in Bs at `exchangeRate`. */
  foreignAmount?: string | null;
  exchangeRate?: string | null;
  partyType?: PartyType | null;
  partyId?: string | null;
  costCenterId?: string | null;
  /** The bank account (`PaymentAccount`) whose money the line moves: what the bank reconciliation reads (HU-CON-04). */
  bankAccountId?: string | null;
  gloss?: string | null;
}

/** What validation needs to know about an account. */
export interface AccountFacts {
  isPostable: boolean;
  active: boolean;
  requiresParty: boolean;
  requiresCostCenter: boolean;
  currency: 'BOB' | 'USD';
}

export type EntryLineErrorCode =
  | 'ACCOUNT_NOT_FOUND'
  | 'ACCOUNT_NOT_POSTABLE'
  | 'ACCOUNT_INACTIVE'
  | 'PARTY_REQUIRED'
  | 'COST_CENTER_REQUIRED'
  | 'BANK_ACCOUNT_INVALID'
  | 'BANK_ACCOUNT_FOREIGN_REQUIRED'
  | 'LINE_AMOUNT_INVALID'
  | 'EXCHANGE_RATE_REQUIRED'
  | 'FOREIGN_AMOUNT_MISMATCH';

export interface EntryLineError {
  /** 1-based line number. */
  line: number;
  code: EntryLineErrorCode;
}

function parseAmount(text: string | null | undefined): Decimal | null {
  if (text === null || text === undefined || !/^\d+(\.\d{1,2})?$/.test(text.trim())) return null;
  return Decimal.of(text.trim());
}

const amountOf = (text: string): Decimal => parseAmount(text) ?? Decimal.zero();

/**
 * The per-line rules of a voucher (HU-CON-10): a postable and active account, one side only with an amount, the party and cost center
 * the account asks for, and the USD amount with its rate. A draft is saved when this returns no errors; posting also needs a balance.
 */
export function validateDraftEntry(lines: readonly EntryLineDraft[], accounts: ReadonlyMap<string, AccountFacts>): EntryLineError[] {
  const errors: EntryLineError[] = [];
  lines.forEach((line, index) => {
    const at = index + 1;
    const fail = (code: EntryLineErrorCode) => errors.push({ line: at, code });
    const debit = parseAmount(line.debit);
    const credit = parseAmount(line.credit);
    if (debit === null || credit === null || debit.isZero() === credit.isZero()) fail('LINE_AMOUNT_INVALID');
    const account = accounts.get(line.accountId);
    if (!account) {
      fail('ACCOUNT_NOT_FOUND');
      return;
    }
    if (!account.isPostable) fail('ACCOUNT_NOT_POSTABLE');
    else if (!account.active) fail('ACCOUNT_INACTIVE');
    if (account.requiresParty && (!line.partyType || !line.partyId)) fail('PARTY_REQUIRED');
    if (account.requiresCostCenter && !line.costCenterId) fail('COST_CENTER_REQUIRED');
    if ((line.currency ?? account.currency) === 'USD' || line.foreignAmount) {
      const foreign = parseAmount(line.foreignAmount);
      const rate = line.exchangeRate && /^\d+(\.\d{1,4})?$/.test(line.exchangeRate) ? Decimal.of(line.exchangeRate, 4) : null;
      if (!foreign || foreign.isZero() || !rate || rate.isZero()) fail('EXCHANGE_RATE_REQUIRED');
      else if (debit !== null && credit !== null && !foreign.mul(rate, 2).eq(debit.isZero() ? credit : debit)) fail('FOREIGN_AMOUNT_MISMATCH');
    }
  });
  return errors;
}

export interface EntryTotals {
  debit: string;
  credit: string;
  /** Debit minus credit; zero when the entry balances. */
  difference: string;
}

export function entryTotals(lines: readonly Pick<EntryLineDraft, 'debit' | 'credit'>[]): EntryTotals {
  let debit = Decimal.zero();
  let credit = Decimal.zero();
  for (const line of lines) {
    debit = debit.add(amountOf(line.debit));
    credit = credit.add(amountOf(line.credit));
  }
  return { debit: debit.toString(), credit: credit.toString(), difference: debit.sub(credit).toString() };
}

export function isBalanced(lines: readonly Pick<EntryLineDraft, 'debit' | 'credit'>[]): boolean {
  const totals = entryTotals(lines);
  return Decimal.of(totals.difference).isZero() && !Decimal.of(totals.debit).isZero();
}

/** The mirror of a posted entry: every line with its sides swapped. */
export function reverseLines<T extends EntryLineDraft>(lines: readonly T[]): T[] {
  return lines.map((line) => ({ ...line, debit: line.credit, credit: line.debit }));
}

/**
 * The type of an automatic entry: more cash/bank debited than credited is an "Ingreso", the opposite an "Egreso", anything else
 * (no cash/bank movement, or it nets to zero) a "Traspaso".
 */
export function entryTypeOf(lines: readonly Pick<EntryLineDraft, 'accountId' | 'debit' | 'credit'>[], cashAccountIds: ReadonlySet<string>): EntryType {
  let net = Decimal.zero();
  for (const line of lines) {
    if (cashAccountIds.has(line.accountId)) net = net.add(amountOf(line.debit)).sub(amountOf(line.credit));
  }
  return net.isZero() ? 'TRANSFER' : net.isNegative() ? 'EXPENSE' : 'INCOME';
}

/** The reason of a reversal is required, 10 to 500 characters (HU-CON-11). */
export function validateReversalReason(reason: string | null | undefined): 'REVERSAL_REASON_REQUIRED' | null {
  const length = (reason ?? '').trim().length;
  return length < REVERSAL_REASON_MIN || length > REVERSAL_REASON_MAX ? 'REVERSAL_REASON_REQUIRED' : null;
}

/** Total of an entry for lists: the sum of its debits. */
export const entryTotal = (lines: readonly Pick<EntryLineDraft, 'debit' | 'credit'>[]): string => entryTotals(lines).debit;
