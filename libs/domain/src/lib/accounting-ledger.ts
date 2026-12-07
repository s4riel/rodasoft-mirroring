/**
 * Rules of the general ledger and the trial balance (HU-CON-05, HU-CON-18). Pure functions over `Decimal`; the API reads the sums from Postgres and the
 * ERP shows what these rules return. Only posted (and reversed) entries are ever fed into them.
 */
import { compareAccountCodes, type AccountNature, type AccountType } from './accounting-chart';
import { Decimal } from './money';

const asDecimal = (value: Decimal | string): Decimal => (typeof value === 'string' ? Decimal.of(value) : value);

/** The balance an account shows: debit − credit for a debit-nature account, credit − debit for a credit-nature one. */
export function balanceOf(nature: AccountNature, debit: Decimal | string, credit: Decimal | string): Decimal {
  const net = asDecimal(debit).sub(asDecimal(credit));
  return nature === 'DEBIT' ? net : net.neg();
}

export interface LedgerMovement {
  debit: string;
  credit: string;
}

/** Every movement with the balance of the account right after it, starting from `opening` (already signed by nature). */
export function runningBalance<T extends LedgerMovement>(opening: string, movements: readonly T[], nature: AccountNature): (T & { balance: string })[] {
  let balance = Decimal.of(opening);
  return movements.map((movement) => {
    balance = balance.add(balanceOf(nature, movement.debit, movement.credit));
    return { ...movement, balance: balance.toString() };
  });
}

/**
 * The day from which the opening balance of a ledger is accumulated, or `null` for "since the beginning".
 * Asset, liability and equity accounts carry their balance from the start of the books. Income, cost and expense accounts start again at zero with each
 * fiscal year, because the year-end closing entry that would zero them does not exist yet (HU-CON-23): they accumulate from the first day of the fiscal year
 * that contains `from`. When that year is unknown the calendar year of `from` is used.
 */
export function openingFrom(accountType: AccountType, from: string, fiscalYearStart: string | null): string | null {
  if (accountType !== 'INCOME' && accountType !== 'EXPENSE') return null;
  return fiscalYearStart ?? `${from.slice(0, 4)}-01-01`;
}

/** The fiscal year that contains a day: the last one that starts on or before it. */
export function fiscalYearStartOf(day: string, starts: readonly string[]): string | null {
  const candidates = starts.filter((start) => start <= day).sort();
  return candidates.length ? (candidates[candidates.length - 1] as string) : null;
}

export const TRIAL_BALANCE_MAX_LEVEL = 5;

export interface TrialBalanceAccount {
  id: string;
  code: string;
  name: string;
  level: number;
  parentId: string | null;
  type: AccountType;
  nature: AccountNature;
  isPostable: boolean;
}

export interface AccountSums {
  debit: string;
  credit: string;
}

export interface TrialBalanceRow {
  accountId: string;
  code: string;
  name: string;
  level: number;
  parentId: string | null;
  isPostable: boolean;
  /** Sumas: the debits and credits of the account and of everything below it. */
  debit: string;
  credit: string;
  /** Saldos: the net of the sums on the side it falls on, the other side is zero. */
  debtor: string;
  creditor: string;
  hasMovement: boolean;
}

export interface TrialBalanceTotals {
  debit: string;
  credit: string;
  debtor: string;
  creditor: string;
}

export interface TrialBalanceResult {
  rows: TrialBalanceRow[];
  totals: TrialBalanceTotals;
}

/**
 * Rolls the sums of the accounts that have movements up to their parents and cuts the tree at `level`.
 * The sums map holds what each account wrote itself (postable leaves); a parent is the total of its descendants. The totals add up only the rows that end
 * a branch in the cut (the accounts at `level`, or the shorter branches that stop earlier), so nothing is counted twice.
 */
export function rollupTrialBalance(accounts: readonly TrialBalanceAccount[], sums: ReadonlyMap<string, AccountSums>, level: number): TrialBalanceResult {
  const own = new Map<string, { debit: Decimal; credit: Decimal }>();
  for (const account of accounts) {
    const sum = sums.get(account.id);
    own.set(account.id, { debit: Decimal.of(sum?.debit ?? '0'), credit: Decimal.of(sum?.credit ?? '0') });
  }
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const total = new Map<string, { debit: Decimal; credit: Decimal }>();
  for (const account of accounts) total.set(account.id, { debit: Decimal.zero(), credit: Decimal.zero() });
  for (const account of accounts) {
    const mine = own.get(account.id) as { debit: Decimal; credit: Decimal };
    // add what the account wrote itself to it and to each of its ancestors
    let cursor: TrialBalanceAccount | undefined = account;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      const acc = total.get(cursor.id) as { debit: Decimal; credit: Decimal };
      acc.debit = acc.debit.add(mine.debit);
      acc.credit = acc.credit.add(mine.credit);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
  }

  const shown = accounts.filter((account) => account.level <= level).sort((a, b) => compareAccountCodes(a.code, b.code));
  const shownIds = new Set(shown.map((account) => account.id));
  const hasShownChild = new Set(shown.filter((account) => account.parentId && shownIds.has(account.parentId)).map((account) => account.parentId as string));

  const totals = { debit: Decimal.zero(), credit: Decimal.zero(), debtor: Decimal.zero(), creditor: Decimal.zero() };
  const rows = shown.map((account): TrialBalanceRow => {
    const sum = total.get(account.id) as { debit: Decimal; credit: Decimal };
    const net = sum.debit.sub(sum.credit);
    const debtor = net.isNegative() || net.isZero() ? Decimal.zero() : net;
    const creditor = net.isNegative() ? net.neg() : Decimal.zero();
    if (!hasShownChild.has(account.id)) {
      totals.debit = totals.debit.add(sum.debit);
      totals.credit = totals.credit.add(sum.credit);
      totals.debtor = totals.debtor.add(debtor);
      totals.creditor = totals.creditor.add(creditor);
    }
    return {
      accountId: account.id,
      code: account.code,
      name: account.name,
      level: account.level,
      parentId: account.parentId,
      isPostable: account.isPostable,
      debit: sum.debit.toString(),
      credit: sum.credit.toString(),
      debtor: debtor.toString(),
      creditor: creditor.toString(),
      hasMovement: !sum.debit.isZero() || !sum.credit.isZero(),
    };
  });
  return { rows, totals: { debit: totals.debit.toString(), credit: totals.credit.toString(), debtor: totals.debtor.toString(), creditor: totals.creditor.toString() } };
}

/** The trial balance is correct when the sums agree and so do the balances. */
export function isTrialBalanced(totals: TrialBalanceTotals): boolean {
  return Decimal.of(totals.debit).eq(Decimal.of(totals.credit)) && Decimal.of(totals.debtor).eq(Decimal.of(totals.creditor));
}
