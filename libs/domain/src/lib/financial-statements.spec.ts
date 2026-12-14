import { parentCodeOf } from './accounting-chart';
import { BOLIVIAN_CHART_OF_ACCOUNTS } from './accounting-seed';
import {
  buildBalanceSheet,
  buildCashFlow,
  buildEquityChanges,
  buildIncomeStatement,
  effectiveStatementSection,
  netResultOf,
  lastFolioUse,
  nextFolio,
  percentOf,
  sameDayLastYear,
  variation,
  type Balances,
  type EquityMovement,
  type StatementAccount,
} from './financial-statements';
import { Decimal } from './money';

/** The standard chart with the code as the id. */
const accounts: StatementAccount[] = BOLIVIAN_CHART_OF_ACCOUNTS.map((seed) => ({
  id: seed.code,
  code: seed.code,
  name: seed.name,
  level: seed.code.split('.').length,
  parentId: parentCodeOf(seed.code),
  type: seed.type,
  nature: seed.nature,
  isPostable: seed.postable,
  cashFlowClass: seed.cashFlowClass,
  statementSection: seed.statementSection,
}));

type Line = [string, string, string];

/** `[code, debit, credit]` lines summed per account. */
const balances = (...lines: Line[]): Map<string, { debit: string; credit: string }> => {
  const map = new Map<string, { debit: string; credit: string }>();
  for (const [code, debit, credit] of lines) {
    const current = map.get(code) ?? { debit: '0.00', credit: '0.00' };
    map.set(code, { debit: Decimal.of(current.debit).add(Decimal.of(debit)).toString(), credit: Decimal.of(current.credit).add(Decimal.of(credit)).toString() });
  }
  return map;
};

// the books of a year: capital 10,000 in cash, a building bought for 4,000 in cash, sales of 3,000 in cash, inventory bought on credit for 2,000,
// cost of sales 1,200, operating expense 500 in cash and depreciation 100
const yearOne = balances(
  ['1.1.1.01', '10000', '0'],
  ['3.1.1.01', '0', '10000'],
  ['1.2.1.02', '4000', '0'],
  ['1.1.1.01', '0', '4000'],
  ['1.1.1.01', '3000', '0'],
  ['4.1.1.01', '0', '3000'],
  ['1.1.3.01', '2000', '0'],
  ['2.1.1.01', '0', '2000'],
  ['5.1.1.01', '1200', '0'],
  ['1.1.3.01', '0', '1200'],
  ['5.2.2.01', '500', '0'],
  ['1.1.1.01', '0', '500'],
  ['5.2.3.01', '100', '0'],
  ['1.2.2.02', '0', '100'],
);

const side = (data: Balances, resultOfYear: string, resultOfPriorYears = '0.00') => ({ balances: data, resultOfYear, resultOfPriorYears });

describe('financial statements', () => {
  describe('variation', () => {
    it('gives the amount and the percentage of the previous figure', () => {
      expect(variation(Decimal.of('150'), Decimal.of('100'))).toMatchObject({ pct: '50.0' });
      expect(variation(Decimal.of('50'), Decimal.of('-100')).pct).toBe('150.0');
    });
    it('has no percentage against zero', () => {
      expect(variation(Decimal.of('10'), Decimal.zero()).pct).toBeNull();
      expect(percentOf('10', '0')).toBeNull();
      expect(percentOf('25', '200')).toBe('12.5');
    });
    it('goes back one year, 29 February included', () => {
      expect(sameDayLastYear('2026-12-31')).toBe('2025-12-31');
      expect(sameDayLastYear('2028-02-29')).toBe('2027-02-28');
    });
  });

  describe('effectiveStatementSection', () => {
    const byId = new Map(accounts.map((account) => [account.id, account]));
    it('inherits the section of the group', () => {
      expect(effectiveStatementSection(byId.get('5.2.2.01') as StatementAccount, byId)).toBe('OPERATING_EXPENSE');
      expect(effectiveStatementSection(byId.get('4.2.1.01') as StatementAccount, byId)).toBe('SALES_DEDUCTIONS');
    });
    it('is null for an account with no section up its branch', () => {
      expect(effectiveStatementSection(byId.get('1.1.1.01') as StatementAccount, byId)).toBeNull();
    });
  });

  describe('balance sheet', () => {
    const result = netResultOf(accounts, yearOne).toString();
    const sheet = buildBalanceSheet(accounts, side(yearOne, result), { level: 5 });

    it('computes the result of the year and balances Activo = Pasivo + Patrimonio', () => {
      expect(result).toBe('1200.00');
      expect(sheet.totals.assets.current).toBe('13200.00');
      expect(sheet.totals.liabilities.current).toBe('2000.00');
      expect(sheet.totals.equity.current).toBe('11200.00');
      expect(sheet.balanced).toBe(true);
      expect(sheet.rows.find((row) => row.computed && row.name.startsWith('Resultado de la gestión'))?.current).toBe('1200.00');
    });

    it('shows the contra accounts negative inside the assets', () => {
      expect(sheet.rows.find((row) => row.code === '1.2.2.02')?.current).toBe('-100.00');
      expect(sheet.rows.find((row) => row.code === '1.2.2')?.current).toBe('-100.00');
    });

    it('cuts the tree by level, a group equal to the sum of its accounts', () => {
      const level3 = buildBalanceSheet(accounts, side(yearOne, result), { level: 3 });
      expect(level3.rows.every((row) => row.level <= 3)).toBe(true);
      const group = level3.rows.find((row) => row.code === '1.1.1')?.current;
      const leaves = sheet.rows.filter((row) => row.code.startsWith('1.1.1.')).reduce((acc, row) => acc.add(Decimal.of(row.current)), Decimal.zero());
      expect(group).toBe(leaves.toString());
      expect(level3.totals.assets.current).toBe(sheet.totals.assets.current);
    });

    it('adds the results of earlier years to Resultados acumulados', () => {
      const withPrior = buildBalanceSheet(accounts, side(yearOne, '0.00', result), { level: 5 });
      expect(withPrior.balanced).toBe(true);
      expect(withPrior.rows.find((row) => row.code === '3.2.1')?.current).toBe('1200.00');
      expect(withPrior.rows.find((row) => row.code === '3.2.2')).toBeUndefined();
    });

    it('does not count a result twice once a closing entry moved it into equity', () => {
      // closing: income and expenses to 3.2.2.01, then to 3.2.1
      const closed = balances(
        ['1.1.1.01', '10000', '0'],
        ['3.1.1.01', '0', '10000'],
        ['1.2.1.02', '4000', '0'],
        ['1.1.1.01', '0', '4000'],
        ['1.1.1.01', '3000', '0'],
        ['4.1.1.01', '0', '3000'],
        ['1.1.3.01', '2000', '0'],
        ['2.1.1.01', '0', '2000'],
        ['5.1.1.01', '1200', '0'],
        ['1.1.3.01', '0', '1200'],
        ['5.2.2.01', '500', '0'],
        ['1.1.1.01', '0', '500'],
        ['5.2.3.01', '100', '0'],
        ['1.2.2.02', '0', '100'],
        ['4.1.1.01', '3000', '0'],
        ['5.1.1.01', '0', '1200'],
        ['5.2.2.01', '0', '500'],
        ['5.2.3.01', '0', '100'],
        ['3.2.2.01', '0', '1200'],
      );
      const resultAfter = netResultOf(accounts, closed).toString();
      expect(resultAfter).toBe('0.00');
      const after = buildBalanceSheet(accounts, side(closed, resultAfter), { level: 5 });
      expect(after.balanced).toBe(true);
      expect(after.totals.equity.current).toBe('11200.00');
    });

    it('compares against the previous date with variation and percentage', () => {
      const previous = balances(['1.1.1.01', '5000', '0'], ['3.1.1.01', '0', '5000']);
      const compared = buildBalanceSheet(accounts, side(yearOne, result), { level: 5, compare: side(previous, '0.00') });
      expect(compared.rows.find((row) => row.code === '3.1.1.01')).toMatchObject({ current: '10000.00', previous: '5000.00', variation: '5000.00', variationPct: '100.0' });
      expect(compared.totals.assets.previous).toBe('5000.00');
      // a row that is new has no percentage
      expect(compared.rows.find((row) => row.code === '1.2.1.02')).toMatchObject({ previous: '0.00', variationPct: null });
    });

    it('leaves the comparative columns empty when it is off', () => {
      expect(sheet.rows[0]).toMatchObject({ previous: null, variation: null, variationPct: null });
    });
  });

  describe('income statement', () => {
    const statement = buildIncomeStatement(accounts, yearOne, { level: 5 });

    it('builds the subtotals', () => {
      expect(statement.subtotals.netSales.current).toBe('3000.00');
      expect(statement.subtotals.grossProfit.current).toBe('1800.00');
      expect(statement.subtotals.operatingResult.current).toBe('1200.00');
      expect(statement.subtotals.resultBeforeTax.current).toBe('1200.00');
      expect(statement.subtotals.netResult.current).toBe('1200.00');
    });
    it('equals the net result the balance sheet computes', () => {
      expect(statement.subtotals.netResult.current).toBe(netResultOf(accounts, yearOne).toString());
    });
    it('shows expenses as positive figures in their section and deductions as negative sales', () => {
      const data = balances(['4.1.1.01', '0', '1000'], ['4.2.1.01', '100', '0'], ['5.2.2.01', '300', '0']);
      const withDeduction = buildIncomeStatement(accounts, data, { level: 5 });
      expect(withDeduction.sections.find((section) => section.section === 'SALES_DEDUCTIONS')?.total.current).toBe('-100.00');
      expect(withDeduction.sections.find((section) => section.section === 'OPERATING_EXPENSE')?.total.current).toBe('300.00');
      expect(withDeduction.subtotals.netSales.current).toBe('900.00');
      expect(withDeduction.subtotals.netResult.current).toBe('600.00');
    });
    it('takes the IUE out after the result before tax', () => {
      const taxed = buildIncomeStatement(accounts, balances(['4.1.1.01', '0', '1000'], ['5.5.1.01', '250', '0']), { level: 5 });
      expect(taxed.subtotals.resultBeforeTax.current).toBe('1000.00');
      expect(taxed.subtotals.netResult.current).toBe('750.00');
    });
    it('puts an account with no section into Otros and reports it', () => {
      const custom = accounts.map((account) => (account.code === '5.2' ? { ...account, statementSection: null } : account));
      const unclassified = buildIncomeStatement(custom, balances(['4.1.1.01', '0', '1000'], ['5.2.2.01', '300', '0']), { level: 5 });
      expect(unclassified.unclassified).toEqual([{ code: '5.2.2.01', name: 'Alquileres' }]);
      expect(unclassified.sections.find((section) => section.section === 'UNCLASSIFIED')?.total.current).toBe('-300.00');
      expect(unclassified.subtotals.netResult.current).toBe('700.00');
    });
    it('compares with the same range of the previous year', () => {
      const compared = buildIncomeStatement(accounts, yearOne, { level: 5, compare: balances(['4.1.1.01', '0', '1500']) });
      expect(compared.subtotals.netSales).toMatchObject({ current: '3000.00', previous: '1500.00', variation: '1500.00', variationPct: '100.0' });
    });
    it('cuts the rows by level but keeps the totals', () => {
      const cut = buildIncomeStatement(accounts, yearOne, { level: 2 });
      expect(cut.sections.find((section) => section.section === 'SALES')?.rows.map((row) => row.code)).toEqual(['4.1']);
      expect(cut.subtotals.netResult.current).toBe('1200.00');
    });
  });

  describe('statement of changes in equity', () => {
    const matrixOf = (movements: EquityMovement[], before: Balances = new Map(), result = '0.00', prior = '0.00', chart: StatementAccount[] = accounts) =>
      buildEquityChanges({ accounts: chart, before, movements, resultOfYear: result, resultOfPriorYears: prior });
    const total = (matrix: ReturnType<typeof matrixOf>, key: string) => matrix.rows.find((row) => row.key === key)?.total;

    it('builds the matrix whose final balance is the equity of the balance sheet', () => {
      const before = balances(['1.1.1.01', '10000', '0'], ['3.1.1.01', '0', '10000']);
      const matrix = matrixOf(
        [
          { accountId: '3.1.1.01', entryType: 'INCOME', debit: '0', credit: '2000' },
          { accountId: '3.1.2.01', entryType: 'ADJUSTMENT', debit: '0', credit: '300' },
        ],
        before,
        '1200.00',
        '500.00',
      );
      expect(total(matrix, 'OPENING')).toBe('10500.00');
      expect(total(matrix, 'CAPITAL')).toBe('2000.00');
      expect(total(matrix, 'RESERVES')).toBe('300.00');
      expect(total(matrix, 'RESULT')).toBe('1200.00');
      expect(total(matrix, 'CLOSING')).toBe('14000.00');
      // the same books in the balance sheet
      const all = balances(['3.1.1.01', '0', '12000'], ['3.1.2.01', '0', '300']);
      const sheet = buildBalanceSheet(accounts, side(all, '1200.00', '500.00'), { level: 5 });
      expect(total(matrix, 'CLOSING')).toBe(sheet.totals.equity.current);
    });

    it('puts the opening entry in the opening balance and the closing entries in the transfer row', () => {
      const matrix = matrixOf([
        { accountId: '3.1.1.01', entryType: 'OPENING', debit: '0', credit: '5000' },
        { accountId: '3.2.2.01', entryType: 'CLOSING', debit: '800', credit: '800' },
        { accountId: '3.2.1.01', entryType: 'CLOSING', debit: '0', credit: '800' },
      ]);
      expect(total(matrix, 'OPENING')).toBe('5000.00');
      expect(total(matrix, 'RESULT_TRANSFER')).toBe('800.00');
    });

    it('counts a debit on the retained earnings as a distribution', () => {
      const matrix = matrixOf([{ accountId: '3.2.1.01', entryType: 'TRANSFER', debit: '400', credit: '0' }]);
      expect(total(matrix, 'DISTRIBUTION')).toBe('-400.00');
    });

    it('keeps a column for the result of the year even if the chart has no group for it', () => {
      const small = accounts.filter((account) => !account.code.startsWith('3.2.2'));
      const matrix = matrixOf([], new Map(), '10.00', '0.00', small);
      expect(matrix.columns.at(-1)?.name).toBe('Resultado de la gestión');
      expect(total(matrix, 'CLOSING')).toBe('10.00');
    });
  });

  describe('cash flow', () => {
    const netResult = netResultOf(accounts, yearOne).toString();

    it('reconciles to the change of the cash accounts', () => {
      const flow = buildCashFlow({ accounts, start: new Map(), end: yearOne, netResult });
      expect(flow.difference).toBe('0.00');
      expect(flow.netResult).toBe('1200.00');
      // depreciation is a non-cash adjustment
      expect(flow.adjustments.lines.map((line) => [line.code, line.amount])).toEqual([['1.2.2.02', '100.00']]);
      // inventory (-800) and suppliers (+2000) are working capital
      expect(flow.workingCapital.total).toBe('1200.00');
      expect(flow.operatingTotal).toBe('2500.00');
      expect(flow.investing.total).toBe('-4000.00');
      expect(flow.financing.total).toBe('10000.00');
      expect(flow.netChange).toBe('8500.00');
      expect(flow.cashChange).toBe('8500.00');
      expect(flow.unclassified).toEqual([]);
    });

    it('starts from the opening balances: only the movements of the year are flows', () => {
      const start = balances(['1.1.1.01', '10000', '0'], ['3.1.1.01', '0', '10000']);
      const end = balances(['1.1.1.01', '13000', '0'], ['3.1.1.01', '0', '10000'], ['4.1.1.01', '0', '3000']);
      const flow = buildCashFlow({ accounts, start, end, netResult: '3000.00' });
      expect(flow.cashChange).toBe('3000.00');
      expect(flow.financing.total).toBe('0.00');
      expect(flow.difference).toBe('0.00');
    });

    it('reports a balance sheet account with no class instead of hiding it', () => {
      const custom = accounts.map((account) => (account.code === '1.1.3.01' ? { ...account, cashFlowClass: null } : account));
      const flow = buildCashFlow({ accounts: custom, start: new Map(), end: yearOne, netResult });
      expect(flow.unclassified).toEqual([{ code: '1.1.3.01', name: 'Inventario de mercaderías' }]);
      expect(flow.difference).toBe('0.00');
    });

    it('sends an equity account with no class (distribution of profits) to financing', () => {
      const distribution = balances(['1.1.1.01', '0', '300'], ['3.2.1.01', '300', '0']);
      const flow = buildCashFlow({ accounts, start: new Map(), end: distribution, netResult: '0.00' });
      expect(flow.financing.lines.map((line) => [line.code, line.amount])).toEqual([['3.2.1.01', '-300.00']]);
      expect(flow.difference).toBe('0.00');
    });
  });

  describe('nextFolio', () => {
    const exports = [
      { book: 'JOURNAL', lastFolio: 30, draft: false },
      { book: 'JOURNAL', lastFolio: 80, draft: true },
      { book: 'LEDGER', lastFolio: 12, draft: false },
    ];
    it('continues after the last real export of the book, ignoring drafts', () => {
      expect(nextFolio(exports, 'JOURNAL')).toBe(31);
      expect(nextFolio(exports, 'LEDGER')).toBe(13);
    });
    it('continues across fiscal years: the highest folio of any year counts, and the hint says which year it comes from', () => {
      const years = [
        { book: 'JOURNAL', lastFolio: 30, draft: false, fiscalYear: 2025 },
        { book: 'JOURNAL', lastFolio: 52, draft: false, fiscalYear: 2026 },
        { book: 'JOURNAL', lastFolio: 90, draft: true, fiscalYear: 2026 },
      ];
      expect(nextFolio(years, 'JOURNAL')).toBe(53);
      expect(lastFolioUse(years, 'JOURNAL')).toMatchObject({ lastFolio: 52, fiscalYear: 2026 });
      expect(lastFolioUse(years.slice(0, 1), 'JOURNAL')).toMatchObject({ fiscalYear: 2025 });
      expect(lastFolioUse(years, 'LEDGER')).toBeNull();
    });
    it('starts at 1 for a book never exported', () => {
      expect(nextFolio(exports, 'INVENTORY_BALANCES')).toBe(1);
      expect(nextFolio([], 'JOURNAL')).toBe(1);
    });
  });
});
