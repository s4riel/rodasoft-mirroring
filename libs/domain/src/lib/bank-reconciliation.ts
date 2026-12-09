/**
 * The bank reconciliation of one account and month (HU-CON-04). The books side is the journal lines tagged with the bank account; the bank side is the
 * imported statement lines. Everything here is pure: the service reads the lines, this file suggests matches and says whether the month balances.
 *
 * Amounts are signed from the account's point of view: money in is positive. A book line is `debit − credit` (in the account's currency); a statement line
 * already carries its sign.
 */
import { Decimal } from './money';

/** Days a statement line and a book line may be apart to be suggested together (the default of `accounting.banks.matchDays`). */
export const BANK_MATCH_DAYS_DEFAULT = 3;
/** Book lines a suggestion may group against one statement line. */
export const BANK_SUGGEST_MAX_GROUP = 4;
/** Candidates the grouped search looks at for one statement line (it is exponential in this). */
export const BANK_SUGGEST_MAX_CANDIDATES = 12;
export const BANK_REOPEN_REASON_MIN = 10;
export const BANK_REOPEN_REASON_MAX = 500;

export interface ReconLine {
  id: string;
  /** `YYYY-MM-DD` */
  date: string;
  /** Signed decimal text. */
  amount: string;
  /** What the bank or the voucher quotes (a deposit slip or transfer number); free text, compared only to raise the confidence of a suggestion. */
  reference?: string | null;
}

export type MatchConfidence = 'HIGH' | 'MEDIUM';

/** Shortest reference (letters and digits only) that can match by being contained in a longer one; shorter ones are noise (`123` inside any long number). Equal references match at any length from 3. */
export const BANK_REFERENCE_MIN = 3;
export const BANK_REFERENCE_CONTAINED_MIN = 6;

const normalizeReference = (value: string | null | undefined): string => (value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Both lines quote the same reference: equal, or the shorter (6+ characters) inside the longer, once spaces, dashes and case are ignored. */
export function referencesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = normalizeReference(a);
  const right = normalizeReference(b);
  if (left.length < BANK_REFERENCE_MIN || right.length < BANK_REFERENCE_MIN) return false;
  if (left === right) return true;
  const [short, long] = left.length <= right.length ? [left, right] : [right, left];
  return short.length >= BANK_REFERENCE_CONTAINED_MIN && long.includes(short);
}

export interface MatchSuggestion {
  statementLineIds: string[];
  journalLineIds: string[];
  /** `EXACT`: one against one with the same amount; `GROUPED`: one statement line against several book lines that add up to it. */
  basis: 'EXACT' | 'GROUPED';
  /** `HIGH` when the references match, `MEDIUM` when only the amount and the date do. Shown as "Alta" / "Media". */
  confidence: MatchConfidence;
}

const MS_PER_DAY = 86_400_000;

/** Whole days between two `YYYY-MM-DD` days (absolute). */
export function daysApart(a: string, b: string): number {
  return Math.round(Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / MS_PER_DAY);
}

/** `YYYY-MM` is a month. */
export const isPeriod = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

/** First day of a month. */
export const periodStart = (period: string): string => `${period}-01`;

/** Last day of a month. */
export function periodEnd(period: string): string {
  const [year, month] = period.split('-').map(Number) as [number, number];
  return `${period}-${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, '0')}`;
}

/** The month before `YYYY-MM`. */
export function previousPeriod(period: string): string {
  const [year, month] = period.split('-').map(Number) as [number, number];
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
}

const units = (amount: string): bigint => Decimal.of(amount).units;

/**
 * What the app proposes: first every statement line with a book line of the same amount at most `matchDays` apart (the closest date wins), then the
 * statement lines left with two to four book lines of the same sign that add up to them. Deterministic: lines are taken by date and then id, and a
 * line is never suggested twice.
 */
export function suggestMatches(statementLines: readonly ReconLine[], bookLines: readonly ReconLine[], matchDays: number = BANK_MATCH_DAYS_DEFAULT): MatchSuggestion[] {
  const byDateThenId = (a: ReconLine, b: ReconLine): number => (a.date === b.date ? (a.id < b.id ? -1 : 1) : a.date < b.date ? -1 : 1);
  const statement = [...statementLines].filter((line) => units(line.amount) !== 0n).sort(byDateThenId);
  const taken = new Set<string>();
  const result: MatchSuggestion[] = [];
  const usedStatement = new Set<string>();
  const book = [...bookLines].sort(byDateThenId);

  for (const line of statement) {
    const wanted = units(line.amount);
    let best: ReconLine | null = null;
    let bestGap = Number.POSITIVE_INFINITY;
    let bestReference = false;
    for (const candidate of book) {
      if (taken.has(candidate.id) || units(candidate.amount) !== wanted) continue;
      const gap = daysApart(line.date, candidate.date);
      if (gap > matchDays) continue;
      const sameReference = referencesMatch(line.reference, candidate.reference);
      // a candidate quoting the same reference beats a closer date
      if ((sameReference && !bestReference) || (sameReference === bestReference && gap < bestGap)) {
        best = candidate;
        bestGap = gap;
        bestReference = sameReference;
      }
    }
    if (best) {
      taken.add(best.id);
      usedStatement.add(line.id);
      result.push({ statementLineIds: [line.id], journalLineIds: [best.id], basis: 'EXACT', confidence: bestReference ? 'HIGH' : 'MEDIUM' });
    }
  }

  for (const line of statement) {
    if (usedStatement.has(line.id)) continue;
    const wanted = units(line.amount);
    const candidates = book.filter((candidate) => !taken.has(candidate.id) && daysApart(line.date, candidate.date) <= matchDays && (units(candidate.amount) > 0n) === (wanted > 0n) && units(candidate.amount) !== 0n).slice(0, BANK_SUGGEST_MAX_CANDIDATES);
    const found = subsetSum(candidates.map((candidate) => units(candidate.amount)), wanted, BANK_SUGGEST_MAX_GROUP);
    if (found) {
      for (const index of found) taken.add((candidates[index] as ReconLine).id);
      usedStatement.add(line.id);
      const chosen = found.map((index) => candidates[index] as ReconLine);
      result.push({ statementLineIds: [line.id], journalLineIds: chosen.map((candidate) => candidate.id), basis: 'GROUPED', confidence: chosen.every((candidate) => referencesMatch(line.reference, candidate.reference)) ? 'HIGH' : 'MEDIUM' });
    }
  }
  return result;
}

/** The first combination (by size, then by position) of two to `maxSize` values that adds up to `target`; indexes, or null. */
function subsetSum(values: readonly bigint[], target: bigint, maxSize: number): number[] | null {
  const pick = (start: number, size: number, sum: bigint, chosen: number[]): number[] | null => {
    if (size === 0) return sum === target ? chosen : null;
    for (let index = start; index <= values.length - size; index++) {
      const found = pick(index + 1, size - 1, sum + (values[index] as bigint), [...chosen, index]);
      if (found) return found;
    }
    return null;
  };
  for (let size = 2; size <= Math.min(maxSize, values.length); size++) {
    const found = pick(0, size, 0n, []);
    if (found) return found;
  }
  return null;
}

export type MatchError = 'EMPTY' | 'AMOUNT_MISMATCH';

/** A manual match needs at least one line on each side and the same total on both. */
export function validateMatch(statementAmounts: readonly string[], bookAmounts: readonly string[]): MatchError | null {
  if (statementAmounts.length === 0 || bookAmounts.length === 0) return 'EMPTY';
  const total = (amounts: readonly string[]): bigint => amounts.reduce((sum, amount) => sum + units(amount), 0n);
  return total(statementAmounts) === total(bookAmounts) ? null : 'AMOUNT_MISMATCH';
}

export type ReconcileBlocker = 'NOT_STARTED' | 'STATEMENT_MISSING' | 'DIFFERENCE' | 'PREVIOUS_OPEN';

export interface ReconSummaryInput {
  /** The balance the statements say at the end of the month; null when no statement reaches that month. */
  statementBalance: string | null;
  /** The balance the books say at the end of the month. */
  bookBalance: string;
  /** Signed amounts of the book lines (up to the end of the month) with no match. */
  unmatchedBook: readonly string[];
  /** Signed amounts of the statement lines (up to the end of the month) with no match. */
  unmatchedStatement: readonly string[];
  started: boolean;
  previousOpen: boolean;
}

export interface ReconSummary {
  statementBalance: string | null;
  bookBalance: string;
  /** Book lines the bank has not seen yet: deposits in transit (positive) and payments outstanding (negative). */
  unmatchedBookNet: string;
  /** Statement lines the books do not have: charges and interest. */
  unmatchedStatementNet: string;
  /** Statement balance plus what the bank has not yet seen. */
  adjustedStatement: string | null;
  /** Book balance plus what the books do not have yet. */
  adjustedBook: string;
  difference: string | null;
  balanced: boolean;
  blockers: ReconcileBlocker[];
  canClose: boolean;
}

const sum = (amounts: readonly string[]): Decimal => amounts.reduce((total, amount) => total.add(Decimal.of(amount)), Decimal.zero());

/** The balances of a month and why it cannot close yet: the adjusted statement balance must equal the adjusted book balance. */
export function reconciliationSummary(input: ReconSummaryInput): ReconSummary {
  const unmatchedBook = sum(input.unmatchedBook);
  const unmatchedStatement = sum(input.unmatchedStatement);
  const book = Decimal.of(input.bookBalance);
  const adjustedBook = book.add(unmatchedStatement);
  const adjustedStatement = input.statementBalance === null ? null : Decimal.of(input.statementBalance).add(unmatchedBook);
  const difference = adjustedStatement === null ? null : adjustedStatement.sub(adjustedBook);
  const blockers: ReconcileBlocker[] = [];
  if (!input.started) blockers.push('NOT_STARTED');
  if (input.statementBalance === null) blockers.push('STATEMENT_MISSING');
  else if (difference && !difference.isZero()) blockers.push('DIFFERENCE');
  if (input.previousOpen) blockers.push('PREVIOUS_OPEN');
  return {
    statementBalance: input.statementBalance,
    bookBalance: book.toString(),
    unmatchedBookNet: unmatchedBook.toString(),
    unmatchedStatementNet: unmatchedStatement.toString(),
    adjustedStatement: adjustedStatement?.toString() ?? null,
    adjustedBook: adjustedBook.toString(),
    difference: difference?.toString() ?? null,
    balanced: difference !== null && difference.isZero(),
    blockers,
    canClose: blockers.length === 0,
  };
}

/** The reason to reopen: 10 to 500 characters once trimmed. */
export function validateBankReopenReason(reason: unknown): 'REASON_REQUIRED' | 'REASON_TOO_SHORT' | 'REASON_TOO_LONG' | null {
  if (typeof reason !== 'string' || reason.trim() === '') return 'REASON_REQUIRED';
  const length = reason.trim().length;
  if (length < BANK_REOPEN_REASON_MIN) return 'REASON_TOO_SHORT';
  if (length > BANK_REOPEN_REASON_MAX) return 'REASON_TOO_LONG';
  return null;
}

/**
 * The statement balance at the end of a month, rebuilt from the lines: the opening balance of the oldest statement plus every statement line up to that day.
 * Null when no statement reaches the month (so the month cannot be judged). `lastStatementPeriod` is the newest `period` among the statements.
 */
export function statementBalanceAt(firstOpening: string | null, lastStatementPeriod: string | null, period: string, lineAmountsUpToEnd: readonly string[]): string | null {
  if (firstOpening === null || lastStatementPeriod === null || lastStatementPeriod < period) return null;
  return Decimal.of(firstOpening).add(sum(lineAmountsUpToEnd)).toString();
}

// ── The check in the month close (F1) ──

export interface BanksReconciledFacts {
  /** Active bank accounts whose reconciliation has started on or before the month. */
  started: number;
  /** Of those, how many have the month reconciled (closed). */
  reconciled: number;
}
