/**
 * The year-end close (HU-CON-23). The checklist says what keeps the fiscal year open, `yearClosingEntries` builds the two closing entries (the income and
 * expense accounts into "Resultados de la gestión", then the result into "Resultados acumulados") and `yearOpeningInventory` the balances the next year
 * starts from. Everything is pure over `Decimal`: the service reads the sums, this file judges and builds.
 */
import { compareAccountCodes, type AccountNature, type AccountType } from './accounting-chart';
import type { AccountSums } from './accounting-ledger';
import { Decimal } from './money';
import type { Permission } from './permissions';
import { fiscalYearMachine, type FiscalYearStatus } from './state-machine';

export type YearCloseItemKey = 'MONTHS_CLOSED' | 'PREVIOUS_YEAR_CLOSED' | 'IUE_PROVISION' | 'INFLATION_ADJUSTMENT' | 'NEXT_YEAR_FIRST_MONTH_OPEN' | 'DRAFTS';

export type YearCloseItemState = 'OK' | 'BLOCKER' | 'WARNING' | 'NOT_APPLICABLE';

/** Where the item's link leads; the ERP turns it into a route. */
export type YearCloseLinkTarget = 'MONTH_CLOSINGS' | 'IUE_PROVISION' | 'JOURNAL_DRAFTS' | 'JOURNAL_ADJUSTMENTS' | 'FISCAL_YEARS';

interface YearCloseItemMeta {
  key: YearCloseItemKey;
  label: string;
  help: string;
  linkTarget: YearCloseLinkTarget | null;
}

/** The items in screen order, with their Spanish texts. */
export const YEAR_CLOSE_ITEMS: readonly YearCloseItemMeta[] = [
  { key: 'MONTHS_CLOSED', label: 'Los 12 meses cerrados', help: 'Cada mes de la gestión debe estar cerrado antes de cerrar la gestión.', linkTarget: 'MONTH_CLOSINGS' },
  { key: 'PREVIOUS_YEAR_CLOSED', label: 'Gestión anterior cerrada', help: 'Las gestiones se cierran en orden.', linkTarget: 'FISCAL_YEARS' },
  { key: 'IUE_PROVISION', label: 'Provisión del IUE', help: 'Con utilidad imponible, la provisión del IUE (F-500) debe estar contabilizada antes del cierre.', linkTarget: 'IUE_PROVISION' },
  { key: 'INFLATION_ADJUSTMENT', label: 'Ajuste por inflación (UFV)', help: 'Con el ajuste por inflación activado, el asiento AITB se registra como comprobante manual antes del cierre.', linkTarget: 'JOURNAL_ADJUSTMENTS' },
  { key: 'NEXT_YEAR_FIRST_MONTH_OPEN', label: 'Primer mes de la gestión siguiente abierto', help: 'El traspaso a Resultados acumulados se fecha el primer día de la gestión siguiente.', linkTarget: 'FISCAL_YEARS' },
  { key: 'DRAFTS', label: 'Sin borradores', help: 'Un borrador de la gestión no está en los libros y no podrá contabilizarse una vez cerrada.', linkTarget: 'JOURNAL_DRAFTS' },
];

export type IueProvisionFact = 'DONE' | 'PENDING' | 'NOT_APPLICABLE';

/** What the service reads about a fiscal year. */
export interface YearCloseFacts {
  status: FiscalYearStatus;
  /** The `YYYY-MM` periods of the year that are still open. */
  openMonths: string[];
  /** Earlier fiscal years of the books (on or after `accounting.startDate`) that are still open. */
  previousOpenYears: number[];
  iueProvision: IueProvisionFact;
  inflationEnabled: boolean;
  /** A posted adjustment of the year moves the AITB account. */
  inflationPosted: boolean;
  /** The next fiscal year exists and its first month is closed. */
  nextFirstMonthClosed: boolean;
  draftCount: number;
}

export interface YearCloseItem {
  key: YearCloseItemKey;
  label: string;
  help: string;
  state: YearCloseItemState;
  detail: string | null;
  count: number;
  linkTarget: YearCloseLinkTarget | null;
}

export interface YearCloseChecklist {
  items: YearCloseItem[];
  blockers: YearCloseItemKey[];
  warnings: YearCloseItemKey[];
  /** The UFV item is a warning: closing needs `confirmInflationAdjustment`. */
  needsInflationConfirmation: boolean;
  canClose: boolean;
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** The checklist of a fiscal year. */
export function yearCloseChecklist(facts: YearCloseFacts): YearCloseChecklist {
  const judge = (key: YearCloseItemKey): Pick<YearCloseItem, 'state' | 'detail' | 'count'> => {
    switch (key) {
      case 'MONTHS_CLOSED':
        return facts.openMonths.length === 0
          ? { state: 'OK', detail: null, count: 0 }
          : { state: 'BLOCKER', detail: `Abiertos: ${facts.openMonths.join(', ')}`, count: facts.openMonths.length };
      case 'PREVIOUS_YEAR_CLOSED':
        return facts.previousOpenYears.length === 0
          ? { state: 'OK', detail: null, count: 0 }
          : { state: 'BLOCKER', detail: `Sigue abierta la gestión ${facts.previousOpenYears.join(', ')}`, count: facts.previousOpenYears.length };
      case 'IUE_PROVISION':
        if (facts.iueProvision === 'NOT_APPLICABLE') return { state: 'NOT_APPLICABLE', detail: 'Sin utilidad imponible: no hay IUE', count: 0 };
        return facts.iueProvision === 'DONE' ? { state: 'OK', detail: null, count: 0 } : { state: 'BLOCKER', detail: 'La provisión del IUE no está contabilizada', count: 1 };
      case 'INFLATION_ADJUSTMENT':
        if (!facts.inflationEnabled) return { state: 'NOT_APPLICABLE', detail: 'El ajuste por inflación está desactivado', count: 0 };
        return facts.inflationPosted ? { state: 'OK', detail: null, count: 0 } : { state: 'WARNING', detail: 'No hay un asiento de ajuste que mueva la cuenta AITB', count: 1 };
      case 'NEXT_YEAR_FIRST_MONTH_OPEN':
        return facts.nextFirstMonthClosed ? { state: 'BLOCKER', detail: 'El primer mes de la gestión siguiente está cerrado', count: 1 } : { state: 'OK', detail: null, count: 0 };
      case 'DRAFTS':
        return facts.draftCount === 0 ? { state: 'OK', detail: null, count: 0 } : { state: 'WARNING', detail: plural(facts.draftCount, 'borrador', 'borradores'), count: facts.draftCount };
    }
  };
  const items = YEAR_CLOSE_ITEMS.map((meta): YearCloseItem => ({ ...meta, ...judge(meta.key) }));
  const blockers = items.filter((item) => item.state === 'BLOCKER').map((item) => item.key);
  const warnings = items.filter((item) => item.state === 'WARNING').map((item) => item.key);
  return {
    items,
    blockers,
    warnings,
    needsInflationConfirmation: warnings.includes('INFLATION_ADJUSTMENT'),
    canClose: fiscalYearMachine.can(facts.status, 'close') && blockers.length === 0,
  };
}

// ── Closing entries ──

export interface YearCloseAccount {
  id: string;
  code: string;
  name: string;
  type: AccountType;
  nature: AccountNature;
  isPostable: boolean;
}

export interface YearCloseLine {
  accountId: string;
  code: string;
  name: string;
  debit: string;
  credit: string;
}

export interface YearCloseEntryDraft {
  key: 'RESULTS' | 'TRANSFER';
  gloss: string;
  lines: YearCloseLine[];
  debit: string;
  credit: string;
}

export type YearResultKind = 'PROFIT' | 'LOSS' | 'ZERO';

export interface YearCloseBuild {
  /** "Cierre de cuentas de resultado"; null when the year has no income or expense movements. */
  results: YearCloseEntryDraft | null;
  /** "Traspaso a Resultados acumulados"; null when the result account ends at zero. */
  transfer: YearCloseEntryDraft | null;
  kind: YearResultKind;
  /** Absolute net result of the year (income − expense). */
  net: string;
}

export interface YearCloseRoleAccounts {
  /** `results.year` */
  year: YearCloseAccount;
  /** `results.accumulated` */
  accumulated: YearCloseAccount;
}

const dec = (value: string): Decimal => Decimal.of(value);

const draftOf = (key: YearCloseEntryDraft['key'], gloss: string, lines: YearCloseLine[]): YearCloseEntryDraft => ({
  key,
  gloss,
  lines,
  debit: lines.reduce((sum, line) => sum.add(dec(line.debit)), Decimal.zero()).toString(),
  credit: lines.reduce((sum, line) => sum.add(dec(line.credit)), Decimal.zero()).toString(),
});

/**
 * The two closing entries of a fiscal year.
 * @param incomeExpenseSums debits and credits of the year per account, closing entries left out (so a re-close after a reopen starts from the real figures)
 * @param resultYearSums everything posted on the `results.year` account up to the end of the year
 */
export function yearClosingEntries(
  accounts: readonly YearCloseAccount[],
  incomeExpenseSums: ReadonlyMap<string, AccountSums>,
  resultYearSums: AccountSums | undefined,
  roles: YearCloseRoleAccounts,
  year: number,
): YearCloseBuild {
  const lines: YearCloseLine[] = [];
  let debits = Decimal.zero();
  let credits = Decimal.zero();
  const ordered = accounts.filter((account) => account.isPostable && (account.type === 'INCOME' || account.type === 'EXPENSE')).sort((a, b) => compareAccountCodes(a.code, b.code));
  for (const account of ordered) {
    const sums = incomeExpenseSums.get(account.id);
    if (!sums) continue;
    const net = dec(sums.debit).sub(dec(sums.credit));
    if (net.isZero()) continue;
    // a debit balance closes with a credit and the other way round
    if (net.isNegative()) {
      const amount = net.neg();
      lines.push({ accountId: account.id, code: account.code, name: account.name, debit: amount.toString(), credit: '0.00' });
      debits = debits.add(amount);
    } else {
      lines.push({ accountId: account.id, code: account.code, name: account.name, debit: '0.00', credit: net.toString() });
      credits = credits.add(net);
    }
  }
  // debits closed income, credits closed expenses: what is left over is the result
  const result = debits.sub(credits);
  let results: YearCloseEntryDraft | null = null;
  if (lines.length > 0) {
    if (!result.isZero()) {
      lines.push(
        result.isNegative()
          ? { accountId: roles.year.id, code: roles.year.code, name: roles.year.name, debit: result.neg().toString(), credit: '0.00' }
          : { accountId: roles.year.id, code: roles.year.code, name: roles.year.name, debit: '0.00', credit: result.toString() },
      );
    }
    results = draftOf('RESULTS', `Cierre de cuentas de resultado de la gestión ${year}`, lines);
  }

  // the whole balance of the result account (credit − debit) after the first entry goes to the accumulated results
  const previous = resultYearSums ? dec(resultYearSums.credit).sub(dec(resultYearSums.debit)) : Decimal.zero();
  const balance = previous.add(result);
  let transfer: YearCloseEntryDraft | null = null;
  if (!balance.isZero()) {
    const amount = balance.isNegative() ? balance.neg() : balance;
    const source: YearCloseLine = balance.isNegative()
      ? { accountId: roles.year.id, code: roles.year.code, name: roles.year.name, debit: '0.00', credit: amount.toString() }
      : { accountId: roles.year.id, code: roles.year.code, name: roles.year.name, debit: amount.toString(), credit: '0.00' };
    const target: YearCloseLine = balance.isNegative()
      ? { accountId: roles.accumulated.id, code: roles.accumulated.code, name: roles.accumulated.name, debit: amount.toString(), credit: '0.00' }
      : { accountId: roles.accumulated.id, code: roles.accumulated.code, name: roles.accumulated.name, debit: '0.00', credit: amount.toString() };
    transfer = draftOf('TRANSFER', `Traspaso del resultado de la gestión ${year} a Resultados acumulados`, [source, target]);
  }
  return { results, transfer, kind: result.isZero() ? 'ZERO' : result.isNegative() ? 'LOSS' : 'PROFIT', net: (result.isNegative() ? result.neg() : result).toString() };
}

/** The debit and credit sums of the transfer entry's accounts, to fold the entries into the opening inventory without posting anything. */
export function addDraftSums(sums: ReadonlyMap<string, AccountSums>, drafts: readonly (YearCloseEntryDraft | null)[]): Map<string, AccountSums> {
  const result = new Map(sums);
  for (const draft of drafts) {
    for (const line of draft?.lines ?? []) {
      const current = result.get(line.accountId) ?? { debit: '0.00', credit: '0.00' };
      result.set(line.accountId, { debit: dec(current.debit).add(dec(line.debit)).toString(), credit: dec(current.credit).add(dec(line.credit)).toString() });
    }
  }
  return result;
}

// ── Opening of the next year ──

export interface YearOpeningLine {
  accountId: string;
  code: string;
  name: string;
  debit: string;
  credit: string;
}

export interface YearOpeningInventory {
  lines: YearOpeningLine[];
  debit: string;
  credit: string;
  balanced: boolean;
}

/** The balances of the asset, liability and equity accounts at the end of the year, after the closing entries: the content of the opening of the next year. */
export function yearOpeningInventory(accounts: readonly YearCloseAccount[], sums: ReadonlyMap<string, AccountSums>): YearOpeningInventory {
  const lines: YearOpeningLine[] = [];
  let debit = Decimal.zero();
  let credit = Decimal.zero();
  const ordered = accounts.filter((account) => account.isPostable && (account.type === 'ASSET' || account.type === 'LIABILITY' || account.type === 'EQUITY')).sort((a, b) => compareAccountCodes(a.code, b.code));
  for (const account of ordered) {
    const row = sums.get(account.id);
    if (!row) continue;
    const net = dec(row.debit).sub(dec(row.credit));
    if (net.isZero()) continue;
    if (net.isNegative()) {
      lines.push({ accountId: account.id, code: account.code, name: account.name, debit: '0.00', credit: net.neg().toString() });
      credit = credit.add(net.neg());
    } else {
      lines.push({ accountId: account.id, code: account.code, name: account.name, debit: net.toString(), credit: '0.00' });
      debit = debit.add(net);
    }
  }
  return { lines, debit: debit.toString(), credit: credit.toString(), balanced: debit.eq(credit) };
}

// ── Actions and contracts ──

export type YearCloseAction = 'CLOSE' | 'REOPEN';

/** The actions a fiscal year in `status` offers to a user holding `permissions`. Whether it can close now is the checklist's call. */
export function yearCloseActions(status: FiscalYearStatus, permissions: Iterable<string>): YearCloseAction[] {
  const granted = new Set<string>(permissions);
  if (!granted.has('accounting.closings.manage' satisfies Permission)) return [];
  const actions: YearCloseAction[] = [];
  if (fiscalYearMachine.can(status, 'close')) actions.push('CLOSE');
  if (fiscalYearMachine.can(status, 'reopen')) actions.push('REOPEN');
  return actions;
}

export interface YearCloseEntryRef {
  id: string;
  /** The voucher number, such as `C-2026-0001`. */
  number: string;
  key: 'RESULTS' | 'TRANSFER';
  date: string;
  gloss: string;
  total: string;
}

export interface YearClosePreviewEntry extends YearCloseEntryDraft {
  date: string;
}

export interface YearCloseDetail {
  fiscalYearId: string;
  year: number;
  startDate: string;
  endDate: string;
  nextYear: number;
  status: FiscalYearStatus;
  closeCycle: number;
  closedAt: string | null;
  closedByName: string | null;
  reopenedAt: string | null;
  reopenedByName: string | null;
  reopenReason: string | null;
  updatedAt: string;
  checklist: YearCloseChecklist;
  /** The entries a close would post (an open year). */
  preview: YearClosePreviewEntry[];
  resultKind: YearResultKind;
  netResult: string;
  /** The entries the close posted (a closed year). */
  entries: YearCloseEntryRef[];
  actions: YearCloseAction[];
}

export interface YearCloseRequest {
  expectedUpdatedAt: string;
  /** Confirms that the UFV adjustment is registered when the checklist only warns about it. */
  confirmInflationAdjustment?: boolean;
}

export interface YearReopenRequest {
  reason: string;
  expectedUpdatedAt: string;
}

export interface YearOpeningDocument extends YearOpeningInventory {
  fiscalYear: number;
  nextYear: number;
  /** First day of the next year. */
  date: string;
}

/** The source type and events that tag the closing entries. */
export const YEAR_CLOSE_SOURCE_TYPE = 'YEAR_CLOSE';
export const yearCloseEvent = (cycle: number, key: 'results' | 'transfer'): string => `year-close:${cycle}:${key}`;
