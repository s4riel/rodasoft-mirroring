/**
 * Rules of the financial statements (HU-CON-19, 20, 21): the balance sheet, the income statement, the statement of changes in equity and the cash flow
 * statement. Pure functions over `Decimal`; the API reads the sums from Postgres and the ERP shows what these rules return. Only posted and reversed
 * entries are ever fed into them.
 *
 * The balance sheet computes the result of the fiscal year ("Resultado de la gestión") and the one of the earlier years ("Resultados de gestiones anteriores")
 * for the years that are not closed yet. The year-end close (HU-CON-23) posts closing entries that move those results into equity; the sheet adds every entry,
 * closing entries included, so once a year is closed those two lines net to zero and nothing is counted twice.
 */
import {
  STATEMENT_SECTION_LABELS,
  accountNature,
  compareAccountCodes,
  type AccountType,
  type CashFlowClass,
  type StatementSection,
} from './accounting-chart';
import type { AccountSums, TrialBalanceAccount } from './accounting-ledger';
import type {
  CashFlowLine,
  CashFlowResponse,
  EquityChangesResponse,
  EquityColumn,
  EquityRow,
  EquityRowKey,
  IncomeStatementSectionKey,
  IncomeStatementSectionResult,
  IncomeStatementSubtotals,
  StatementAmount,
  FinancialStatementLine,
} from './financial-statement-contracts';
import { EQUITY_ROW_KEYS, EQUITY_ROW_LABELS } from './financial-statement-contracts';
import { Decimal } from './money';

/** An account as the statements see it. */
export interface StatementAccount extends TrialBalanceAccount {
  cashFlowClass: CashFlowClass | null;
  statementSection: StatementSection | null;
}

/** Debits and credits per account id (the accounts with no entry are absent). */
export type Balances = ReadonlyMap<string, AccountSums>;

/** The level of the equity groups that are the columns of the statement of changes in equity ("Capital", "Reservas y ajustes", ...). */
export const EQUITY_COLUMN_LEVEL = 3;
const RETAINED_EARNINGS_CODE = '3.2.1';
const RESULT_OF_YEAR_CODE = '3.2.2';
const CAPITAL_CODE = '3.1.1';
const RESERVES_CODE = '3.1.2';

const dec = (value: string | undefined): Decimal => Decimal.of(value ?? '0');

/** The net of an account as the books hold it: debit minus credit. */
const netOf = (sums: AccountSums | undefined): Decimal => (sums ? dec(sums.debit).sub(dec(sums.credit)) : Decimal.zero());

/**
 * The figure of an account in its statement: assets and expenses read debit − credit, liabilities, equity and income read credit − debit.
 * A contra account (accumulated depreciation, sales returns) therefore comes out negative inside its section.
 */
export function statementAmountOf(type: AccountType, sums: AccountSums | undefined): Decimal {
  const net = netOf(sums);
  return type === 'ASSET' || type === 'EXPENSE' ? net : net.neg();
}

/** Current against previous: the difference in Bs and in percent of the previous figure (null when that is zero). */
export function variation(current: Decimal, previous: Decimal): { amount: Decimal; pct: string | null } {
  const amount = current.sub(previous);
  if (previous.isZero()) return { amount, pct: null };
  const base = previous.isNegative() ? previous.neg() : previous;
  return { amount, pct: amount.div(base, 6).mul(100, 1).toString() };
}

/** A figure with its comparison; without `previous` the comparative columns are null. */
export function statementAmount(current: Decimal, previous: Decimal | null): StatementAmount {
  if (previous === null) return { current: current.toString(), previous: null, variation: null, variationPct: null };
  const diff = variation(current, previous);
  return { current: current.toString(), previous: previous.toString(), variation: diff.amount.toString(), variationPct: diff.pct };
}

/** A figure as a percentage of a base (net sales), one decimal; null when the base is zero. */
export function percentOf(value: string, base: string): string | null {
  const baseAmount = Decimal.of(base);
  if (baseAmount.isZero()) return null;
  return Decimal.of(value).div(baseAmount, 6).mul(100, 1).toString();
}

/** Adds each account's own figure to the account and to every ancestor. */
function rollUp(accounts: readonly TrialBalanceAccount[], own: ReadonlyMap<string, Decimal>): Map<string, Decimal> {
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const total = new Map<string, Decimal>(accounts.map((account) => [account.id, Decimal.zero()]));
  for (const account of accounts) {
    const mine = own.get(account.id);
    if (!mine || mine.isZero()) continue;
    const seen = new Set<string>();
    let cursor: TrialBalanceAccount | undefined = account;
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      total.set(cursor.id, (total.get(cursor.id) as Decimal).add(mine));
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
  }
  return total;
}

/** The block of the income statement an account belongs to: its own, or the nearest ancestor's. Null when none of them has one. */
export function effectiveStatementSection(account: Pick<StatementAccount, 'id' | 'parentId' | 'statementSection'>, byId: ReadonlyMap<string, Pick<StatementAccount, 'id' | 'parentId' | 'statementSection'>>): StatementSection | null {
  const seen = new Set<string>();
  let cursor: Pick<StatementAccount, 'id' | 'parentId' | 'statementSection'> | undefined = account;
  while (cursor && !seen.has(cursor.id)) {
    if (cursor.statementSection) return cursor.statementSection;
    seen.add(cursor.id);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return null;
}

/** Income minus expense of the accounts over their sums: the result of the period. */
export function netResultOf(accounts: readonly Pick<StatementAccount, 'id' | 'type'>[], sums: Balances): Decimal {
  let result = Decimal.zero();
  for (const account of accounts) {
    if (account.type === 'INCOME') result = result.add(statementAmountOf('INCOME', sums.get(account.id)));
    else if (account.type === 'EXPENSE') result = result.sub(statementAmountOf('EXPENSE', sums.get(account.id)));
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// Balance sheet
// ---------------------------------------------------------------------------------------------------------------------------------------------------

export interface BalanceSheetSide {
  balances: Balances;
  /** Income minus expense of the fiscal year up to the date. */
  resultOfYear: string;
  /** Income minus expense of the earlier fiscal years. */
  resultOfPriorYears: string;
}

export interface BalanceSheetOptions {
  level: number;
  compare?: BalanceSheetSide;
}

export interface BalanceSheetResult {
  rows: FinancialStatementLine[];
  totals: { assets: StatementAmount; liabilities: StatementAmount; equity: StatementAmount; liabilitiesAndEquity: StatementAmount };
  resultOfYear: StatementAmount;
  resultOfPriorYears: StatementAmount;
  balanced: boolean;
}

const COMPUTED_YEAR_ID = 'computed:result-of-year';
const COMPUTED_PRIOR_ID = 'computed:result-of-prior-years';

/**
 * The balance sheet at a date: the tree of assets, liabilities and equity cut at `level`, with the computed result lines under "Resultados de la
 * gestión" and "Resultados acumulados", the totals of each type, and whether Activo = Pasivo + Patrimonio. With `compare` every figure also has its
 * previous value and the variation.
 */
export function buildBalanceSheet(accounts: readonly StatementAccount[], current: BalanceSheetSide, options: BalanceSheetOptions): BalanceSheetResult {
  const real = accounts.filter((account) => account.type === 'ASSET' || account.type === 'LIABILITY' || account.type === 'EQUITY');
  const byCode = new Map(real.map((account) => [account.code, account]));
  const equityRoot = real.find((account) => account.type === 'EQUITY' && account.parentId === null);

  // the two computed lines hang from the equity groups that hold the results; without them from the equity root
  const synthetic = (id: string, name: string, parent: StatementAccount | undefined): StatementAccount => ({
    id,
    code: '',
    name,
    level: (parent?.level ?? 0) + 1,
    parentId: parent?.id ?? null,
    type: 'EQUITY',
    nature: 'CREDIT',
    isPostable: true,
    cashFlowClass: null,
    statementSection: null,
  });
  const priorParent = byCode.get(RETAINED_EARNINGS_CODE) ?? equityRoot;
  const yearParent = byCode.get(RESULT_OF_YEAR_CODE) ?? equityRoot;
  const computedPrior = synthetic(COMPUTED_PRIOR_ID, 'Resultados de gestiones anteriores (calculado)', priorParent);
  const computedYear = synthetic(COMPUTED_YEAR_ID, 'Resultado de la gestión (calculado)', yearParent);
  const tree = [...real, computedPrior, computedYear];

  const side = (data: BalanceSheetSide): Map<string, Decimal> => {
    const own = new Map<string, Decimal>();
    for (const account of real) own.set(account.id, statementAmountOf(account.type, data.balances.get(account.id)));
    own.set(COMPUTED_PRIOR_ID, Decimal.of(data.resultOfPriorYears));
    own.set(COMPUTED_YEAR_ID, Decimal.of(data.resultOfYear));
    return rollUp(tree, own);
  };
  const now = side(current);
  const before = options.compare ? side(options.compare) : null;
  const previousOf = (id: string): Decimal | null => (before ? (before.get(id) as Decimal) : null);

  const sortKey = (account: StatementAccount): string =>
    account.code !== '' ? account.code : `${(account.id === COMPUTED_PRIOR_ID ? priorParent : yearParent)?.code ?? '3'}.99999`;
  const rows: FinancialStatementLine[] = tree
    .filter((account) => account.level <= options.level || account.level === 1)
    .filter((account) => account.level === 1 || !(now.get(account.id) as Decimal).isZero() || !(previousOf(account.id) ?? Decimal.zero()).isZero())
    .sort((a, b) => compareAccountCodes(sortKey(a), sortKey(b)))
    .map((account): FinancialStatementLine => {
      const computed = account.id === COMPUTED_PRIOR_ID || account.id === COMPUTED_YEAR_ID;
      return {
        accountId: computed ? null : account.id,
        code: account.code,
        name: account.name,
        level: account.level,
        parentId: account.parentId,
        type: account.type,
        isPostable: account.isPostable,
        computed,
        ...statementAmount(now.get(account.id) as Decimal, previousOf(account.id)),
      };
    });

  const total = (type: AccountType): StatementAmount => {
    let current = Decimal.zero();
    let previous: Decimal | null = before ? Decimal.zero() : null;
    for (const account of tree) {
      if (account.type !== type || account.parentId !== null) continue;
      current = current.add(now.get(account.id) as Decimal);
      if (previous && before) previous = previous.add(before.get(account.id) as Decimal);
    }
    return statementAmount(current, previous);
  };
  const assets = total('ASSET');
  const liabilities = total('LIABILITY');
  const equity = total('EQUITY');
  const sum = (a: StatementAmount, b: StatementAmount): StatementAmount =>
    statementAmount(Decimal.of(a.current).add(Decimal.of(b.current)), a.previous !== null && b.previous !== null ? Decimal.of(a.previous).add(Decimal.of(b.previous)) : null);
  const liabilitiesAndEquity = sum(liabilities, equity);

  return {
    rows,
    totals: { assets, liabilities, equity, liabilitiesAndEquity },
    resultOfYear: statementAmount(Decimal.of(current.resultOfYear), options.compare ? Decimal.of(options.compare.resultOfYear) : null),
    resultOfPriorYears: statementAmount(Decimal.of(current.resultOfPriorYears), options.compare ? Decimal.of(options.compare.resultOfPriorYears) : null),
    balanced: Decimal.of(assets.current).eq(Decimal.of(liabilitiesAndEquity.current)),
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// Income statement
// ---------------------------------------------------------------------------------------------------------------------------------------------------

export interface IncomeStatementOptions {
  level: number;
  /** The sums of the same range one year earlier. */
  compare?: Balances;
}

export interface IncomeStatementResult {
  sections: IncomeStatementSectionResult[];
  subtotals: IncomeStatementSubtotals;
  unclassified: { code: string; name: string }[];
}

/** The blocks of the statement in order, and whether the figures read as income (+) or expense (−) in the result. */
const SECTION_ORDER: readonly { key: IncomeStatementSectionKey; income: boolean }[] = [
  { key: 'SALES', income: true },
  { key: 'SALES_DEDUCTIONS', income: true },
  { key: 'COST_OF_SALES', income: false },
  { key: 'OPERATING_EXPENSE', income: false },
  { key: 'OTHER_INCOME', income: true },
  { key: 'FINANCIAL_EXPENSE', income: false },
  { key: 'OTHER_EXPENSE', income: false },
  { key: 'UNCLASSIFIED', income: true },
  { key: 'INCOME_TAX', income: false },
];

export const UNCLASSIFIED_SECTION_LABEL = 'Otros (sin clasificar)';

/** The effect of an income or expense account on the result: income credit − debit, expense −(debit − credit). */
const effectOf = (account: Pick<StatementAccount, 'type'>, sums: AccountSums | undefined): Decimal =>
  account.type === 'INCOME' ? statementAmountOf('INCOME', sums) : statementAmountOf('EXPENSE', sums).neg();

/**
 * The income statement of a range: Ventas netas, Costo de ventas, Utilidad bruta, Gastos de operación, Resultado operativo, otros ingresos and
 * expenses, Resultado antes de impuestos, IUE and Resultado neto. Each income or expense account belongs to the block it (or its nearest group) declares;
 * those with none go to "Otros" and are reported.
 */
export function buildIncomeStatement(accounts: readonly StatementAccount[], sums: Balances, options: IncomeStatementOptions): IncomeStatementResult {
  const flows = accounts.filter((account) => account.type === 'INCOME' || account.type === 'EXPENSE');
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const sectionOf = new Map<string, IncomeStatementSectionKey>(flows.map((account) => [account.id, effectiveStatementSection(account, byId) ?? 'UNCLASSIFIED']));

  // per account, the effect on the result in this range and in the comparative
  const effects = (data: Balances): Map<string, Decimal> => new Map(flows.map((account) => [account.id, effectOf(account, data.get(account.id))]));
  const now = effects(sums);
  const before = options.compare ? effects(options.compare) : null;

  const sections: IncomeStatementSectionResult[] = [];
  const effectTotals = new Map<IncomeStatementSectionKey, { current: Decimal; previous: Decimal | null }>();
  for (const { key, income } of SECTION_ORDER) {
    const members = flows.filter((account) => sectionOf.get(account.id) === key);
    // a section shows its figures with the sign of its nature: expenses are positive inside "Gastos de operación"
    const sign = (value: Decimal): Decimal => (income ? value : value.neg());
    const own = new Map<string, Decimal>();
    const ownBefore = new Map<string, Decimal>();
    for (const account of members) {
      own.set(account.id, sign(now.get(account.id) as Decimal));
      if (before) ownBefore.set(account.id, sign(before.get(account.id) as Decimal));
    }
    // a figure rises to its ancestors only while they belong to the same block
    const rollWithin = (figures: Map<string, Decimal>): Map<string, Decimal> => {
      const total = new Map<string, Decimal>(members.map((account) => [account.id, Decimal.zero()]));
      for (const account of members) {
        const mine = figures.get(account.id);
        if (!mine || mine.isZero()) continue;
        const seen = new Set<string>();
        let cursor: StatementAccount | undefined = account;
        while (cursor && sectionOf.get(cursor.id) === key && !seen.has(cursor.id)) {
          seen.add(cursor.id);
          total.set(cursor.id, (total.get(cursor.id) as Decimal).add(mine));
          cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
        }
      }
      return total;
    };
    const rolled = rollWithin(own);
    const rolledBefore = before ? rollWithin(ownBefore) : null;

    const rows = members
      .filter((account) => account.level <= options.level)
      .filter((account) => !(rolled.get(account.id) as Decimal).isZero() || (rolledBefore !== null && !(rolledBefore.get(account.id) as Decimal).isZero()))
      .sort((a, b) => compareAccountCodes(a.code, b.code))
      .map(
        (account): FinancialStatementLine => ({
          accountId: account.id,
          code: account.code,
          name: account.name,
          level: account.level,
          parentId: account.parentId,
          type: account.type,
          isPostable: account.isPostable,
          computed: false,
          ...statementAmount(rolled.get(account.id) as Decimal, rolledBefore ? (rolledBefore.get(account.id) as Decimal) : null),
        }),
      );

    let current = Decimal.zero();
    let previous: Decimal | null = before ? Decimal.zero() : null;
    let currentEffect = Decimal.zero();
    let previousEffect: Decimal | null = before ? Decimal.zero() : null;
    for (const account of members) {
      current = current.add(own.get(account.id) as Decimal);
      currentEffect = currentEffect.add(now.get(account.id) as Decimal);
      if (previous && before) previous = previous.add(ownBefore.get(account.id) as Decimal);
      if (previousEffect && before) previousEffect = previousEffect.add(before.get(account.id) as Decimal);
    }
    effectTotals.set(key, { current: currentEffect, previous: previousEffect });
    sections.push({
      section: key,
      label: key === 'UNCLASSIFIED' ? UNCLASSIFIED_SECTION_LABEL : STATEMENT_SECTION_LABELS[key],
      rows,
      total: statementAmount(current, previous),
    });
  }

  const effect = (key: IncomeStatementSectionKey): { current: Decimal; previous: Decimal | null } =>
    effectTotals.get(key) ?? { current: Decimal.zero(), previous: before ? Decimal.zero() : null };
  const add = (...parts: { current: Decimal; previous: Decimal | null }[]): { current: Decimal; previous: Decimal | null } =>
    parts.reduce((acc, part) => ({ current: acc.current.add(part.current), previous: acc.previous && part.previous ? acc.previous.add(part.previous) : null }), {
      current: Decimal.zero(),
      previous: before ? (Decimal.zero() as Decimal | null) : null,
    });
  const netSales = add(effect('SALES'), effect('SALES_DEDUCTIONS'));
  const grossProfit = add(netSales, effect('COST_OF_SALES'));
  const operatingResult = add(grossProfit, effect('OPERATING_EXPENSE'));
  const resultBeforeTax = add(operatingResult, effect('OTHER_INCOME'), effect('FINANCIAL_EXPENSE'), effect('OTHER_EXPENSE'), effect('UNCLASSIFIED'));
  const netResult = add(resultBeforeTax, effect('INCOME_TAX'));
  const asAmount = (part: { current: Decimal; previous: Decimal | null }): StatementAmount => statementAmount(part.current, part.previous);

  const unclassified = flows
    .filter((account) => sectionOf.get(account.id) === 'UNCLASSIFIED' && account.isPostable)
    .filter((account) => !(now.get(account.id) as Decimal).isZero() || (before !== null && !(before.get(account.id) as Decimal).isZero()))
    .sort((a, b) => compareAccountCodes(a.code, b.code))
    .map((account) => ({ code: account.code, name: account.name }));

  return {
    sections,
    subtotals: {
      netSales: asAmount(netSales),
      grossProfit: asAmount(grossProfit),
      operatingResult: asAmount(operatingResult),
      resultBeforeTax: asAmount(resultBeforeTax),
      netResult: asAmount(netResult),
    },
    unclassified,
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// Statement of changes in equity
// ---------------------------------------------------------------------------------------------------------------------------------------------------

export interface EquityMovement {
  accountId: string;
  /** The type of the entry the lines belong to: `OPENING` and `CLOSING` have their own rows. */
  entryType: string;
  debit: string;
  credit: string;
}

export interface EquityChangesInput {
  /** The accounts of the chart (only the equity ones are read). */
  accounts: readonly StatementAccount[];
  /** Everything posted before the first day of the fiscal year. */
  before: Balances;
  /** Lines of equity accounts inside the fiscal year, summed by account and entry type. */
  movements: readonly EquityMovement[];
  resultOfYear: string;
  resultOfPriorYears: string;
}

export type EquityChangesResult = Pick<EquityChangesResponse, 'columns' | 'rows'>;

const RESULT_COLUMN_KEY = 'computed:result-of-year';

/**
 * The statement of changes in equity of one fiscal year: a column per equity group (Capital, Reservas y ajustes, Resultados acumulados, Resultados de la
 * gestión), and rows for the opening balance (with the opening entry), the contributions, the reserves, the transfer of the results, the distribution, other
 * movements, the computed result of the year and the closing balance, which equals the equity of the balance sheet.
 */
export function buildEquityChanges(input: EquityChangesInput): EquityChangesResult {
  const equity = input.accounts.filter((account) => account.type === 'EQUITY');
  const byId = new Map(equity.map((account) => [account.id, account]));

  /** The column an account's figures go to: its ancestor at the column level, or the account itself when it sits above it. */
  const columnOf = (id: string): StatementAccount | undefined => {
    let cursor = byId.get(id);
    const seen = new Set<string>();
    while (cursor && cursor.level > EQUITY_COLUMN_LEVEL && cursor.parentId && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      cursor = byId.get(cursor.parentId);
    }
    return cursor;
  };

  const columnAccounts = new Map<string, StatementAccount>();
  for (const account of equity) {
    if (account.level === EQUITY_COLUMN_LEVEL) columnAccounts.set(account.id, account);
  }
  for (const movement of input.movements) {
    const column = columnOf(movement.accountId);
    if (column) columnAccounts.set(column.id, column);
  }
  for (const [id, sums] of input.before) {
    const column = columnOf(id);
    if (column && !netOf(sums).isZero()) columnAccounts.set(column.id, column);
  }
  const columns: (EquityColumn & { kind: 'CAPITAL' | 'RESERVES' | 'RETAINED' | 'RESULT' | 'OTHER' })[] = [...columnAccounts.values()]
    .sort((a, b) => compareAccountCodes(a.code, b.code))
    .map((account) => ({
      key: account.id,
      code: account.code,
      name: account.name,
      kind:
        account.code === CAPITAL_CODE ? 'CAPITAL' : account.code === RESERVES_CODE ? 'RESERVES' : account.code === RETAINED_EARNINGS_CODE ? 'RETAINED' : account.code === RESULT_OF_YEAR_CODE ? 'RESULT' : 'OTHER',
    }));
  // the result of the year always has its column, even when the chart has no group for it
  let resultColumn = columns.find((column) => column.kind === 'RESULT');
  if (!resultColumn) {
    resultColumn = { key: RESULT_COLUMN_KEY, code: '', name: 'Resultado de la gestión', kind: 'RESULT' };
    columns.push(resultColumn);
  }
  const retainedColumn = columns.find((column) => column.kind === 'RETAINED') ?? resultColumn;
  const indexOf = new Map(columns.map((column, index) => [column.key, index]));

  const blank = (): Decimal[] => columns.map(() => Decimal.zero());
  const cells: Record<EquityRowKey, Decimal[]> = {
    OPENING: blank(),
    CAPITAL: blank(),
    RESERVES: blank(),
    RESULT_TRANSFER: blank(),
    DISTRIBUTION: blank(),
    OTHER: blank(),
    RESULT: blank(),
    CLOSING: blank(),
  };
  const put = (row: EquityRowKey, columnKey: string, value: Decimal): void => {
    const index = indexOf.get(columnKey);
    if (index === undefined) return;
    cells[row][index] = (cells[row][index] as Decimal).add(value);
  };

  for (const [id, sums] of input.before) {
    const column = columnOf(id);
    if (column) put('OPENING', column.id, statementAmountOf('EQUITY', sums));
  }
  put('OPENING', retainedColumn.key, Decimal.of(input.resultOfPriorYears));

  for (const movement of input.movements) {
    const column = columnOf(movement.accountId);
    if (!column) continue;
    const kind = columns.find((candidate) => candidate.key === column.id)?.kind ?? 'OTHER';
    const debit = dec(movement.debit);
    const credit = dec(movement.credit);
    const net = credit.sub(debit);
    if (movement.entryType === 'OPENING') put('OPENING', column.id, net);
    else if (movement.entryType === 'CLOSING') put('RESULT_TRANSFER', column.id, net);
    else if (kind === 'CAPITAL') put('CAPITAL', column.id, net);
    else if (kind === 'RESERVES') put('RESERVES', column.id, net);
    else if (kind === 'RETAINED') {
      put('DISTRIBUTION', column.id, debit.neg());
      put('OTHER', column.id, credit);
    } else put('OTHER', column.id, net);
  }
  put('RESULT', resultColumn.key, Decimal.of(input.resultOfYear));

  const flowRows = EQUITY_ROW_KEYS.filter((key) => key !== 'CLOSING');
  cells.CLOSING = columns.map((_, index) => flowRows.reduce((acc, key) => acc.add(cells[key][index] as Decimal), Decimal.zero()));

  const rows: EquityRow[] = EQUITY_ROW_KEYS.map((key) => ({
    key,
    label: EQUITY_ROW_LABELS[key],
    cells: cells[key].map((value) => value.toString()),
    total: cells[key].reduce((acc, value) => acc.add(value), Decimal.zero()).toString(),
  }));
  return { columns: columns.map(({ key, code, name }) => ({ key, code, name })), rows };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// Cash flow statement (indirect method)
// ---------------------------------------------------------------------------------------------------------------------------------------------------

export interface CashFlowInput {
  accounts: readonly StatementAccount[];
  /** Balances at the start of the fiscal year, opening entry included. */
  start: Balances;
  /** Balances at the end of the fiscal year. */
  end: Balances;
  /** Income minus expense of the fiscal year. */
  netResult: string;
}

export type CashFlowResult = Omit<CashFlowResponse, 'fiscalYear' | 'from' | 'to' | 'draft'>;

/**
 * The cash flow statement by the indirect method. Starting from the net result, each balance sheet account that moved adds its effect on cash: an asset that
 * grew took cash (minus), a liability or equity account that grew brought it (plus). Accounts classified `OPERATING`, `INVESTING` and `FINANCING` go to
 * their section; accounts with no class are non-cash adjustments (accumulated depreciation) and equity accounts with no class are financing (distribution
 * of profits). The total must equal the change of the `CASH` accounts: the difference is shown and must be zero.
 */
export function buildCashFlow(input: CashFlowInput): CashFlowResult {
  const sheet = input.accounts.filter((account) => account.type === 'ASSET' || account.type === 'LIABILITY' || account.type === 'EQUITY');
  const adjustments: CashFlowLine[] = [];
  const workingCapital: CashFlowLine[] = [];
  const investing: CashFlowLine[] = [];
  const financing: CashFlowLine[] = [];
  const unclassified: { code: string; name: string }[] = [];
  let cashStart = Decimal.zero();
  let cashEnd = Decimal.zero();

  for (const account of [...sheet].sort((a, b) => compareAccountCodes(a.code, b.code))) {
    const first = netOf(input.start.get(account.id));
    const last = netOf(input.end.get(account.id));
    if (account.cashFlowClass === 'CASH') {
      cashStart = cashStart.add(first);
      cashEnd = cashEnd.add(last);
      continue;
    }
    const change = last.sub(first);
    if (change.isZero()) continue;
    // an increase of an account with a debit balance used cash: the effect on cash is the opposite of the change in debit − credit
    const line: CashFlowLine = { accountId: account.id, code: account.code, name: account.name, amount: change.neg().toString() };
    const natural = accountNature(account.type);
    switch (account.cashFlowClass) {
      case 'OPERATING':
        workingCapital.push(line);
        break;
      case 'INVESTING':
        investing.push(line);
        break;
      case 'FINANCING':
        financing.push(line);
        break;
      default:
        if (account.type === 'EQUITY') financing.push(line);
        else {
          adjustments.push(line);
          // a contra account (accumulated depreciation) is the expected non-cash item; anything else has no class by oversight
          if (account.nature === natural) unclassified.push({ code: account.code, name: account.name });
        }
    }
  }

  const sectionOf = (lines: CashFlowLine[]) => ({ lines, total: lines.reduce((acc, line) => acc.add(Decimal.of(line.amount)), Decimal.zero()) });
  const adjustmentsSection = sectionOf(adjustments);
  const workingSection = sectionOf(workingCapital);
  const investingSection = sectionOf(investing);
  const financingSection = sectionOf(financing);
  const netResult = Decimal.of(input.netResult);
  const operatingTotal = netResult.add(adjustmentsSection.total).add(workingSection.total);
  const netChange = operatingTotal.add(investingSection.total).add(financingSection.total);
  const cashChange = cashEnd.sub(cashStart);

  return {
    netResult: netResult.toString(),
    adjustments: { lines: adjustments, total: adjustmentsSection.total.toString() },
    workingCapital: { lines: workingCapital, total: workingSection.total.toString() },
    operatingTotal: operatingTotal.toString(),
    investing: { lines: investing, total: investingSection.total.toString() },
    financing: { lines: financing, total: financingSection.total.toString() },
    netChange: netChange.toString(),
    cashStart: cashStart.toString(),
    cashEnd: cashEnd.toString(),
    cashChange: cashChange.toString(),
    difference: netChange.sub(cashChange).toString(),
    unclassified,
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// Legal book folios
// ---------------------------------------------------------------------------------------------------------------------------------------------------

export interface FolioUse {
  book: string;
  lastFolio: number;
  draft: boolean;
  /** The fiscal year the export belongs to, so the hint can say where the numbering continues from. */
  fiscalYear?: number;
}

/** The export that holds the highest folio used so far by `book` (any fiscal year), ignoring drafts: where the numbering continues from. */
export function lastFolioUse(exports: readonly FolioUse[], book: string): FolioUse | null {
  let last: FolioUse | null = null;
  for (const used of exports) {
    if (used.book === book && !used.draft && (last === null || used.lastFolio > last.lastFolio)) last = used;
  }
  return last;
}

/**
 * The folio a new export of `book` should start at: the last folio used by that book in any earlier fiscal year or in this one, plus one, or 1. The legal
 * sheets are numbered physically and a book continues from one year to the next, so a draft export (a month still open) does not use folios.
 */
export function nextFolio(exports: readonly FolioUse[], book: string): number {
  return (lastFolioUse(exports, book)?.lastFolio ?? 0) + 1;
}

/** The same day one year earlier (29 February becomes 28 February). */
export function sameDayLastYear(day: string): string {
  const year = Number(day.slice(0, 4)) - 1;
  const rest = day.slice(4);
  return `${String(year).padStart(4, '0')}${rest === '-02-29' ? '-02-28' : rest}`;
}
