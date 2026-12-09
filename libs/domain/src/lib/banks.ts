/**
 * Banks (HU-CON-16, 17): bank movements (deposits, withdrawals, transfers, charges, ITF, interest) and the bank statement import. Pure rules, money is `Decimal`.
 * A bank account is a `PaymentAccount`. Several of them may share one ledger account, so every journal line that moves a bank account carries it
 * (`bankAccountId`): the reconciliation (HU-CON-04, `bank-reconciliation.ts`) reads the tagged lines.
 */
import type { EntryLineDraft } from './accounting-entries';
import { paymentAccountRole } from './accounting-mappings';
import { type BuildResult, type RoleResolver, cashRolesOf } from './accounting-postings';
import { Decimal } from './money';

// ── Numbering ──

/** The gap-free series of bank movements, per company: `MB-0001`. */
export const BANK_DOCUMENT_SERIES = {
  movement: { key: 'BANK_MOVEMENT', prefix: 'MB-', digits: 4 },
} as const;

export function formatBankMovementNumber(sequence: number): string {
  const { prefix, digits } = BANK_DOCUMENT_SERIES.movement;
  return `${prefix}${String(sequence).padStart(digits, '0')}`;
}

// ── Vocabulary ──

export const BANK_MOVEMENT_TYPES = ['DEPOSIT', 'WITHDRAWAL', 'TRANSFER', 'CHARGE', 'ITF', 'INTEREST'] as const;
export type BankMovementType = (typeof BANK_MOVEMENT_TYPES)[number];

export const BANK_MOVEMENT_TYPE_LABELS: Record<BankMovementType, string> = {
  DEPOSIT: 'Depósito',
  WITHDRAWAL: 'Retiro',
  TRANSFER: 'Transferencia',
  CHARGE: 'Comisión bancaria',
  ITF: 'ITF',
  INTEREST: 'Interés ganado',
};

/** The movement types a reconciliation can create from a statement line ("Crear comprobante"). */
export const BANK_VOUCHER_TYPES = ['CHARGE', 'ITF', 'INTEREST'] as const satisfies readonly BankMovementType[];
export type BankVoucherType = (typeof BANK_VOUCHER_TYPES)[number];

/** The POS payment methods that settle into a bank account. */
export const POS_BANK_METHODS = ['QR', 'CARD', 'TRANSFER'] as const;
export type PosBankMethod = (typeof POS_BANK_METHODS)[number];
export const POS_BANK_METHOD_LABELS: Record<PosBankMethod, string> = { QR: 'QR', CARD: 'Tarjeta', TRANSFER: 'Transferencia' };

export const BANK_PAGE_SIZE_DEFAULT = 25;
export const BANK_PAGE_SIZE_MAX = 100;
export const BANK_CANCEL_REASON_MIN = 10;
export const BANK_CANCEL_REASON_MAX = 500;
export const BANK_STATEMENT_MAX_LINES = 5000;
export const BANK_STATEMENT_FILE_MAX_BYTES = 5 * 1024 * 1024;

export type BankCurrency = 'BOB' | 'USD';

// ── Entries of a bank movement ──

export interface BankAccountRef {
  id: string;
  currency: BankCurrency;
  /** Roles of the account, in order: `bank:<id>`, then `bank.bob` / `bank.usd`. */
  roles: readonly string[];
}

/** The roles a bank account is booked under, in order: its own (`bank:<id>`), then the generic one of its currency. */
export const bankRolesOf = (accountId: string, currency: BankCurrency): string[] => [paymentAccountRole(accountId), currency === 'USD' ? 'bank.usd' : 'bank.bob'];

export interface BankMovementFacts {
  number: string;
  type: BankMovementType;
  /** In the currency of `account`. */
  amount: string;
  /** Bs per USD on the day; needed when any account of the movement is in USD. */
  exchangeRate: string | null;
  account: BankAccountRef;
  /** `TRANSFER`: the destination account and what it receives in its own currency. */
  counter: (BankAccountRef & { amount: string }) | null;
  /** `DEPOSIT` / `WITHDRAWAL`: the register whose cash is used; null = "Caja general". */
  registerId: string | null;
  gloss: string | null;
}

const money = (value: string | Decimal): Decimal => (typeof value === 'string' ? Decimal.of(value) : value);

/** The value in Bs of an amount of a bank account, and the fields its journal line carries. */
function bankLeg(account: BankAccountRef, amount: Decimal, rate: string | null): { value: Decimal; extra: Partial<EntryLineDraft> } | null {
  if (account.currency === 'BOB') return { value: amount, extra: { currency: 'BOB', bankAccountId: account.id } };
  if (!rate || Decimal.of(rate, 4).isZero()) return null;
  const value = amount.mul(Decimal.of(rate, 4), 2);
  return { value, extra: { currency: 'USD', foreignAmount: amount.toString(), exchangeRate: Decimal.of(rate, 4).toString(), bankAccountId: account.id } };
}

/** The line is added with `amount` in Bs; zero or negative amounts add nothing (callers validate before). */
function line(resolve: RoleResolver, missing: Set<string>, out: EntryLineDraft[], side: 'debit' | 'credit', roles: string | readonly string[], amount: Decimal, extra: Partial<EntryLineDraft> = {}): void {
  if (amount.isZero() || amount.isNegative()) return;
  const list = typeof roles === 'string' ? [roles] : roles;
  const accountId = list.map((role) => resolve(role)).find((id): id is string => id !== null);
  if (!accountId) {
    missing.add(list[0] as string);
    return;
  }
  out.push({ accountId, debit: side === 'debit' ? amount.toString() : '0.00', credit: side === 'credit' ? amount.toString() : '0.00', ...extra });
}

/** The entry of a bank movement; `PAYMENTS_MISMATCH` when it cannot be valued (a USD account without a rate). */
export function bankMovementEntry(facts: BankMovementFacts, resolve: RoleResolver): BuildResult {
  const lines: EntryLineDraft[] = [];
  const missing = new Set<string>();
  const add = (side: 'debit' | 'credit', roles: string | readonly string[], amount: Decimal, extra?: Partial<EntryLineDraft>) => line(resolve, missing, lines, side, roles, amount, extra);
  const gloss = `${BANK_MOVEMENT_TYPE_LABELS[facts.type]} ${facts.number}${facts.gloss ? ` · ${facts.gloss}` : ''}`;
  const mismatch: BuildResult = { ok: false, missingRoles: [], problem: 'PAYMENTS_MISMATCH' };

  const own = bankLeg(facts.account, money(facts.amount), facts.exchangeRate);
  if (!own) return mismatch;

  switch (facts.type) {
    case 'DEPOSIT':
      add('debit', facts.account.roles, own.value, own.extra);
      add('credit', cashRolesOf(facts.registerId), own.value);
      break;
    case 'WITHDRAWAL':
      add('debit', cashRolesOf(facts.registerId), own.value);
      add('credit', facts.account.roles, own.value, own.extra);
      break;
    case 'CHARGE':
      add('debit', 'bank.charges', own.value);
      add('credit', facts.account.roles, own.value, own.extra);
      break;
    case 'ITF':
      add('debit', 'itf.expense', own.value);
      add('credit', facts.account.roles, own.value, own.extra);
      break;
    case 'INTEREST':
      add('debit', facts.account.roles, own.value, own.extra);
      add('credit', 'bank.interest', own.value);
      break;
    case 'TRANSFER': {
      if (!facts.counter) return mismatch;
      const target = bankLeg(facts.counter, money(facts.counter.amount), facts.exchangeRate);
      if (!target) return mismatch;
      add('debit', facts.counter.roles, target.value, target.extra);
      add('credit', facts.account.roles, own.value, own.extra);
      // the two legs are valued at the day's rate: what rounding leaves is a difference of exchange
      const difference = target.value.sub(own.value);
      if (difference.isNegative()) add('debit', 'fx.loss', difference.neg());
      else add('credit', 'fx.gain', difference);
      break;
    }
  }
  if (missing.size > 0) return { ok: false, missingRoles: [...missing] };
  if (lines.length === 0) return { ok: false, missingRoles: [], problem: 'NOTHING_TO_POST' };
  return { ok: true, entry: { gloss, lines } };
}

/** What a transfer receives in the destination currency, from what leaves the source; null when the rate is missing. */
export function transferCounterAmount(amount: string, from: BankCurrency, to: BankCurrency, rate: string | null): string | null {
  if (from === to) return Decimal.of(amount).toString();
  if (!rate || Decimal.of(rate, 4).isZero()) return null;
  const factor = Decimal.of(rate, 4);
  return from === 'USD' ? Decimal.of(amount).mul(factor, 2).toString() : Decimal.of(amount).div(factor, 2).toString();
}

/** The ITF suggested over a USD movement (decision: a second movement the user can accept); null for Bs accounts or a zero rate. */
export function suggestedItf(amount: string, currency: BankCurrency, ratePercent: string): string | null {
  if (currency !== 'USD') return null;
  const itf = Decimal.of(amount).percent(ratePercent, 2);
  return itf.isZero() || itf.isNegative() ? null : itf.toString();
}

export type BankMovementError = 'AMOUNT_INVALID' | 'COUNTER_REQUIRED' | 'COUNTER_NOT_ALLOWED' | 'SAME_ACCOUNT' | 'RATE_REQUIRED' | 'REGISTER_NOT_ALLOWED';

/** Why a movement cannot be registered; `null` when it can. Pure shape rules: the service checks the records. */
export function validateBankMovement(input: {
  type: BankMovementType;
  amount: string;
  bankAccountId: string;
  counterBankAccountId?: string | null;
  registerId?: string | null;
  exchangeRate?: string | null;
  accountCurrency: BankCurrency;
  counterCurrency?: BankCurrency | null;
}): BankMovementError | null {
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(input.amount) || Decimal.of(input.amount).isZero()) return 'AMOUNT_INVALID';
  if (input.type === 'TRANSFER') {
    if (!input.counterBankAccountId) return 'COUNTER_REQUIRED';
    if (input.counterBankAccountId === input.bankAccountId) return 'SAME_ACCOUNT';
  } else if (input.counterBankAccountId) return 'COUNTER_NOT_ALLOWED';
  if (input.registerId && input.type !== 'DEPOSIT' && input.type !== 'WITHDRAWAL') return 'REGISTER_NOT_ALLOWED';
  const usd = input.accountCurrency === 'USD' || input.counterCurrency === 'USD';
  if (usd && (!input.exchangeRate || !/^\d{1,6}(\.\d{1,4})?$/.test(input.exchangeRate) || Decimal.of(input.exchangeRate, 4).isZero())) return 'RATE_REQUIRED';
  return null;
}

// ── Statement import (HU-CON-17) ──

export type StatementDateFormat = 'DMY' | 'MDY' | 'YMD';
export type StatementAmountMode = 'SIGNED' | 'DEBIT_CREDIT';

/** Where each field is in the file. Columns are 1-based (A = 1); `headerRows` rows at the top are skipped. */
export interface StatementTemplate {
  headerRows: number;
  dateColumn: number;
  dateFormat: StatementDateFormat;
  descriptionColumn: number;
  referenceColumn: number | null;
  amountMode: StatementAmountMode;
  /** `SIGNED`: one column, negative = money out. */
  amountColumn: number | null;
  /** `DEBIT_CREDIT`: money out (debits of the customer's account) and money in (credits). */
  debitColumn: number | null;
  creditColumn: number | null;
  balanceColumn: number | null;
}

export const STATEMENT_DATE_FORMAT_LABELS: Record<StatementDateFormat, string> = { DMY: 'dd/mm/aaaa', MDY: 'mm/dd/aaaa', YMD: 'aaaa-mm-dd' };

export const DEFAULT_STATEMENT_TEMPLATE: StatementTemplate = {
  headerRows: 1,
  dateColumn: 1,
  dateFormat: 'DMY',
  descriptionColumn: 2,
  referenceColumn: 3,
  amountMode: 'SIGNED',
  amountColumn: 4,
  debitColumn: null,
  creditColumn: null,
  balanceColumn: null,
};

const column = (value: unknown): boolean => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 50;

/** Whether the mapping is usable: the columns it needs are set. Unknown JSON from the database goes through here too. */
export function isValidStatementTemplate(value: unknown): value is StatementTemplate {
  if (!value || typeof value !== 'object') return false;
  const t = value as Record<string, unknown>;
  if (typeof t['headerRows'] !== 'number' || !Number.isInteger(t['headerRows']) || t['headerRows'] < 0 || t['headerRows'] > 50) return false;
  if (!column(t['dateColumn']) || !column(t['descriptionColumn'])) return false;
  if (!['DMY', 'MDY', 'YMD'].includes(t['dateFormat'] as string)) return false;
  for (const optional of ['referenceColumn', 'balanceColumn']) if (t[optional] !== null && !column(t[optional])) return false;
  if (t['amountMode'] === 'SIGNED') return column(t['amountColumn']);
  if (t['amountMode'] === 'DEBIT_CREDIT') return column(t['debitColumn']) && column(t['creditColumn']);
  return false;
}

export type StatementRowErrorCode = 'DATE_INVALID' | 'AMOUNT_INVALID' | 'DESCRIPTION_REQUIRED' | 'BALANCE_INVALID';

export interface ParsedStatementLine {
  /** 1-based row of the file. */
  row: number;
  /** `YYYY-MM-DD` */
  date: string;
  description: string;
  reference: string | null;
  /** Signed: money in the account is positive. */
  amount: string;
  balance: string | null;
}

export interface StatementRowError {
  row: number;
  code: StatementRowErrorCode;
}

const cellText = (cells: readonly string[], column: number | null): string => (column === null ? '' : (cells[column - 1] ?? '').trim());

const isRealDate = (year: number, month: number, day: number): boolean => {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
};

/** `YYYY-MM-DD`, or null. ISO text is always accepted; the other texts follow `format`. Two-digit years are 20xx. */
export function parseStatementDate(text: string, format: StatementDateFormat): string | null {
  const value = text.trim().replace(/[T ]\d{1,2}:\d{2}(:\d{2})?(\.\d+)?Z?$/, '');
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  const part = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})$/.exec(value);
  let y: number;
  let m: number;
  let d: number;
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (part) {
    const [a, b, c] = [Number(part[1]), Number(part[2]), Number(part[3])];
    if (format === 'YMD') [y, m, d] = [a, b, c];
    else if (format === 'MDY') [y, m, d] = [c, a, b];
    else [y, m, d] = [c, b, a];
  } else return null;
  if (y < 100) y += 2000;
  if (!isRealDate(y, m, d)) return null;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * An amount as a bank prints it: `1.234,56` (Bolivian) or `1,234.56`; the last separator is the decimal one when both appear, and a lone comma
 * followed by one or two digits is a decimal comma. `(12.00)`, `12.00-` and `-12.00` are negative. Empty text is `null` (a debit/credit column left blank).
 */
export function parseStatementAmount(text: string): Decimal | null | 'INVALID' {
  let value = text.trim().replace(/\s|Bs\.?|\$us|usd|\$/gi, '');
  if (value === '') return null;
  let negative = false;
  if (/^\(.*\)$/.test(value)) {
    negative = true;
    value = value.slice(1, -1);
  }
  if (value.endsWith('-')) {
    negative = true;
    value = value.slice(0, -1);
  }
  if (value.startsWith('-')) {
    negative = !negative;
    value = value.slice(1);
  } else if (value.startsWith('+')) value = value.slice(1);
  const lastDot = value.lastIndexOf('.');
  const lastComma = value.lastIndexOf(',');
  let normalized: string;
  if (lastDot >= 0 && lastComma >= 0) {
    const decimalIsComma = lastComma > lastDot;
    normalized = decimalIsComma ? value.replace(/\./g, '').replace(',', '.') : value.replace(/,/g, '');
  } else if (lastComma >= 0) {
    normalized = /,\d{1,2}$/.test(value) && value.indexOf(',') === lastComma ? value.replace(',', '.') : value.replace(/,/g, '');
  } else if (lastDot >= 0) {
    normalized = value.split('.').length > 2 ? value.replace(/\./g, '') : value;
  } else normalized = value;
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return 'INVALID';
  const amount = Decimal.of(normalized);
  return negative ? amount.neg() : amount;
}

/** Maps the rows of a file (cells as text) to statement lines, row by row; the bad rows come back apart, with their code. */
export function parseStatement(rows: readonly (readonly string[])[], template: StatementTemplate): { lines: ParsedStatementLine[]; errors: StatementRowError[] } {
  const lines: ParsedStatementLine[] = [];
  const errors: StatementRowError[] = [];
  rows.forEach((cells, index) => {
    if (index < template.headerRows) return;
    if (cells.every((cell) => (cell ?? '').trim() === '')) return;
    const row = index + 1;
    const date = parseStatementDate(cellText(cells, template.dateColumn), template.dateFormat);
    if (!date) return void errors.push({ row, code: 'DATE_INVALID' });
    const description = cellText(cells, template.descriptionColumn);
    let amount: Decimal | null = null;
    if (template.amountMode === 'SIGNED') {
      const parsed = parseStatementAmount(cellText(cells, template.amountColumn));
      if (parsed === 'INVALID' || parsed === null) return void errors.push({ row, code: 'AMOUNT_INVALID' });
      amount = parsed;
    } else {
      const debit = parseStatementAmount(cellText(cells, template.debitColumn));
      const credit = parseStatementAmount(cellText(cells, template.creditColumn));
      if (debit === 'INVALID' || credit === 'INVALID') return void errors.push({ row, code: 'AMOUNT_INVALID' });
      const out = debit === null ? Decimal.zero() : debit.isNegative() ? debit.neg() : debit;
      const into = credit === null ? Decimal.zero() : credit.isNegative() ? credit.neg() : credit;
      amount = into.sub(out);
    }
    if (amount.isZero()) return void errors.push({ row, code: 'AMOUNT_INVALID' });
    if (description === '') return void errors.push({ row, code: 'DESCRIPTION_REQUIRED' });
    let balance: string | null = null;
    if (template.balanceColumn !== null) {
      const parsed = parseStatementAmount(cellText(cells, template.balanceColumn));
      if (parsed === 'INVALID') return void errors.push({ row, code: 'BALANCE_INVALID' });
      balance = parsed === null ? null : parsed.toString();
    }
    lines.push({ row, date, description: description.slice(0, 200), reference: cellText(cells, template.referenceColumn).slice(0, 80) || null, amount: amount.toString(), balance });
  });
  return { lines, errors };
}

const normalize = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

/**
 * What identifies a statement line of an account: date, amount, reference and description, plus its occurrence number (the second identical line of
 * the same day is another movement, but importing the same file again gives the same numbers and so the same fingerprints).
 */
export function statementFingerprint(line: Pick<ParsedStatementLine, 'date' | 'amount' | 'reference' | 'description'>, occurrence: number): string {
  return [line.date, Decimal.of(line.amount).toString(), normalize(line.reference ?? ''), normalize(line.description), String(occurrence)].join('|');
}

/** Fingerprints of the lines of one file, numbering the identical ones in file order. */
export function fingerprintLines(lines: readonly Pick<ParsedStatementLine, 'date' | 'amount' | 'reference' | 'description'>[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((line) => {
    const base = statementFingerprint(line, 0).slice(0, -2);
    const occurrence = (seen.get(base) ?? 0) + 1;
    seen.set(base, occurrence);
    return statementFingerprint(line, occurrence);
  });
}

/** Opening + Σ lines = closing. */
export function checkStatementBalance(opening: string, lines: readonly { amount: string }[], closing: string): { ok: boolean; expectedClosing: string; difference: string } {
  const expected = lines.reduce((acc, line) => acc.add(Decimal.of(line.amount)), Decimal.of(opening));
  const difference = Decimal.of(closing).sub(expected);
  return { ok: difference.isZero(), expectedClosing: expected.toString(), difference: difference.toString() };
}

/** What the balance column suggests for the statement's opening and closing balance; null when the lines have no balance. */
export function suggestStatementBalances(lines: readonly Pick<ParsedStatementLine, 'date' | 'amount' | 'balance'>[]): { opening: string; closing: string } | null {
  if (lines.length === 0 || lines.some((line) => line.balance === null)) return null;
  const descending = lines.length > 1 && (lines[0] as { date: string }).date > (lines[lines.length - 1] as { date: string }).date;
  const ordered = descending ? [...lines].reverse() : lines;
  const first = ordered[0] as { amount: string; balance: string | null };
  const last = ordered[ordered.length - 1] as { balance: string | null };
  return { opening: Decimal.of(first.balance as string).sub(Decimal.of(first.amount)).toString(), closing: Decimal.of(last.balance as string).toString() };
}

/** `YYYY-MM` periods a set of days touches, oldest first. */
export function periodsOfDays(days: readonly string[]): string[] {
  return [...new Set(days.map((day) => day.slice(0, 7)))].sort();
}
