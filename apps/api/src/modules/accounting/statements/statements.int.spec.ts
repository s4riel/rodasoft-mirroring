/**
 * Integration test of the financial statements (HU-CON-19, 20, 21) against the real Postgres: the balance sheet balances at any date (the result of the
 * year is computed while no year-end close exists), the comparative equals the previous year, the income statement by cost center, the equity matrix, the
 * cash flow, the files and the tenant isolation of the raw SQL.
 */
import { inflateSync } from 'node:zlib';
import { laPazToday, periodsOfFiscalYear } from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { createAccountingFixture } from '../accounting.int-fixture';

const fx = createAccountingFixture('stmts');
const { state } = fx;
const accountant = () => fx.accounting(state.cashier);
const YEAR = Number(laPazToday(new Date()).slice(0, 4));
const PREVIOUS = YEAR - 1;

const codeOf = async (promise: Promise<unknown>): Promise<string | undefined> => {
  try {
    await promise;
  } catch (error) {
    return ((error as { getResponse?: () => { code?: string } }).getResponse?.() ?? {}).code;
  }
  return undefined;
};

/** The text a PDF draws: every Flate stream inflated and the hex strings of its text operators joined. */
function pdfText(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  const parts: string[] = [];
  for (const match of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    try {
      const content = inflateSync(Buffer.from(match[1] as string, 'latin1')).toString('latin1');
      for (const operator of content.matchAll(/\[([^\]]*)\]\s*TJ/g)) {
        parts.push([...(operator[1] as string).matchAll(/<([0-9a-fA-F]*)>/g)].map((hex) => Buffer.from(hex[1] as string, 'hex').toString('latin1')).join(''));
      }
    } catch {
      // not a Flate stream
    }
  }
  return parts.join('\n');
}

type Side = 'D' | 'C';
type LineSpec = [code: string, side: Side, amount: string, extra?: { costCenterId?: string }];

describe('Financial statements (integration, real Postgres)', () => {
  let centerA: string;
  let centerB: string;

  beforeAll(() => fx.setup());
  afterAll(() => fx.teardown());
  beforeEach(async () => {
    fx.useCompany(state.companyId);
    await fx.provision();
    await fiscalYear(PREVIOUS);
    await fiscalYear(YEAR);
    centerA = (await state.base.costCenter.create({ data: { companyId: state.companyId, code: 'CC-A', name: 'Centro A' } })).id;
    centerB = (await state.base.costCenter.create({ data: { companyId: state.companyId, code: 'CC-B', name: 'Centro B' } })).id;
    await story();
  });
  afterEach(() => fx.clean());

  const account = (code: string, companyId: string = state.companyId) => state.base.account.findFirstOrThrow({ where: { companyId, code } });

  async function fiscalYear(year: number, companyId: string = state.companyId) {
    const existing = await state.base.fiscalYear.findFirst({ where: { companyId, year } });
    if (existing) return existing;
    const periods = periodsOfFiscalYear('12-31', year);
    const created = await state.base.fiscalYear.create({ data: { companyId, year, startDate: new Date(`${year}-01-01T00:00:00Z`), endDate: new Date(`${year}-12-31T00:00:00Z`) } });
    await state.base.accountingPeriod.createMany({
      data: periods.map((p) => ({ companyId, fiscalYearId: created.id, period: p.period, startDate: new Date(`${p.startDate}T00:00:00Z`), endDate: new Date(`${p.endDate}T00:00:00Z`) })),
    });
    return created;
  }

  /** A posted entry straight in the tables. */
  async function book(date: string, lines: LineSpec[], options: { type?: 'ADJUSTMENT' | 'OPENING' | 'INCOME' | 'CLOSING'; companyId?: string } = {}) {
    const companyId = options.companyId ?? state.companyId;
    const type = options.type ?? 'ADJUSTMENT';
    const year = await fiscalYear(Number(date.slice(0, 4)), companyId);
    const number = (await state.base.journalEntry.count({ where: { companyId, fiscalYearId: year.id, type } })) + 1;
    const entry = await state.base.journalEntry.create({
      data: { companyId, type, date: new Date(`${date}T00:00:00Z`), period: date.slice(0, 7), gloss: `Asiento ${date}`, status: 'POSTED', number, fiscalYearId: year.id, postedAt: new Date() },
    });
    let lineNo = 1;
    for (const [code, side, amount, extra] of lines) {
      await state.base.journalLine.create({
        data: {
          companyId,
          entryId: entry.id,
          lineNo: lineNo++,
          accountId: (await account(code, companyId)).id,
          debit: side === 'D' ? amount : '0.00',
          credit: side === 'C' ? amount : '0.00',
          costCenterId: extra?.costCenterId ?? null,
        },
      });
    }
    return entry;
  }

  /**
   * Two years: an opening entry and a sale and an expense in the first (which is never closed), and in the second a purchase on credit, sales for two cost
   * centers and for none, cost of sales, a depreciation, a capital contribution and a fixed asset bought.
   */
  async function story() {
    await book(`${PREVIOUS}-01-10`, [['1.1.1.01', 'D', '10000.00'], ['3.1.1.01', 'C', '10000.00']], { type: 'OPENING' });
    await book(`${PREVIOUS}-06-10`, [['1.1.1.01', 'D', '3000.00'], ['4.1.1.01', 'C', '3000.00']]);
    await book(`${PREVIOUS}-07-10`, [['5.2.2.01', 'D', '500.00'], ['1.1.1.01', 'C', '500.00']]);
    await book(`${YEAR}-02-05`, [['1.1.3.01', 'D', '2000.00'], ['2.1.1.01', 'C', '2000.00']]);
    await book(`${YEAR}-03-05`, [['1.1.1.01', 'D', '1000.00'], ['4.1.1.01', 'C', '1000.00', { costCenterId: centerA }]]);
    await book(`${YEAR}-03-06`, [['1.1.1.01', 'D', '600.00'], ['4.1.1.01', 'C', '600.00', { costCenterId: centerB }]]);
    await book(`${YEAR}-03-07`, [['1.1.1.01', 'D', '200.00'], ['4.1.1.01', 'C', '200.00']]);
    await book(`${YEAR}-03-08`, [['5.1.1.01', 'D', '900.00', { costCenterId: centerA }], ['1.1.3.01', 'C', '900.00']]);
    await book(`${YEAR}-06-30`, [['5.2.3.01', 'D', '100.00', { costCenterId: centerA }], ['1.2.2.02', 'C', '100.00']]);
    await book(`${YEAR}-07-01`, [['1.1.1.01', 'D', '5000.00'], ['3.1.1.01', 'C', '5000.00']]);
    await book(`${YEAR}-08-01`, [['1.2.1.02', 'D', '4000.00'], ['1.1.1.01', 'C', '4000.00']]);
  }

  describe('Balance sheet', () => {
    it('balances Activo = Pasivo + Patrimonio at the end of both years and in the middle of the year', async () => {
      for (const date of [`${PREVIOUS}-03-31`, `${PREVIOUS}-12-31`, `${YEAR}-03-31`, `${YEAR}-07-15`, `${YEAR}-12-31`]) {
        const sheet = await accountant().statements.balanceSheet({ date, level: 5 });
        expect(sheet.balanced).toBe(true);
        expect(sheet.totals.assets.current).toBe(sheet.totals.liabilitiesAndEquity.current);
      }
      const end = await accountant().statements.balanceSheet({ date: `${YEAR}-12-31` });
      expect(end.resultOfYear.current).toBe('800.00');
      // the previous year's result (3,000 − 500) is not closed yet: it is added to Resultados acumulados
      expect(end.resultOfPriorYears.current).toBe('2500.00');
      expect(end.totals.assets.current).toBe('20300.00');
      expect(end.totals.equity.current).toBe('18300.00');
      expect(end.rows.find((row) => row.computed && row.name.startsWith('Resultado de la gestión'))?.current).toBe('800.00');
    });

    it('shows the comparative column equal to the previous fiscal year', async () => {
      const current = await accountant().statements.balanceSheet({ date: `${YEAR}-12-31`, compare: true });
      const previous = await accountant().statements.balanceSheet({ date: `${PREVIOUS}-12-31` });
      expect(current.previousDate).toBe(`${PREVIOUS}-12-31`);
      for (const row of previous.rows.filter((candidate) => !candidate.computed)) {
        expect(current.rows.find((candidate) => candidate.code === row.code)?.previous).toBe(row.current);
      }
      expect(current.totals.assets.previous).toBe(previous.totals.assets.current);
    });

    it('cuts by level: a level-3 total equals the sum of its postable accounts', async () => {
      const full = await accountant().statements.balanceSheet({ date: `${YEAR}-12-31`, level: 5 });
      const cut = await accountant().statements.balanceSheet({ date: `${YEAR}-12-31`, level: 3 });
      expect(cut.rows.every((row) => row.level <= 3)).toBe(true);
      const group = cut.rows.find((row) => row.code === '1.1.1');
      const sum = full.rows.filter((row) => row.isPostable && row.code.startsWith('1.1.1.')).reduce((acc, row) => acc + Number(row.current) * 100, 0);
      expect(Number(group?.current) * 100).toBe(sum);
      expect(cut.totals.assets.current).toBe(full.totals.assets.current);
    });

    it('rejects a date before the books and a date that is not a day', async () => {
      expect(await codeOf(accountant().statements.balanceSheet({ date: `${PREVIOUS - 5}-12-31` }))).toBe('STATEMENT_DATE_OUT_OF_BOOKS');
      expect(await codeOf(accountant().statements.balanceSheet({ date: `${YEAR}-02-31` }))).toBe('RANGE_INVALID');
      expect(await codeOf(accountant().statements.balanceSheet({ date: `${YEAR}-12-31`, level: 9 }))).toBe('RANGE_INVALID');
    });

    it('does not read the lines of another company', async () => {
      await fx.provision(state.otherCompanyId);
      await fiscalYear(YEAR, state.otherCompanyId);
      await book(`${YEAR}-04-01`, [['1.1.1.01', 'D', '77.00'], ['4.1.1.01', 'C', '77.00']], { companyId: state.otherCompanyId });
      const sheet = await accountant().statements.balanceSheet({ date: `${YEAR}-12-31` });
      expect(sheet.totals.assets.current).toBe('20300.00');
      const other = await fx.accounting(state.cashier, state.otherCompanyId).statements.balanceSheet({ date: `${YEAR}-12-31` });
      expect(other.totals.assets.current).toBe('77.00');
    });
  });

  describe('Income statement', () => {
    it('builds the subtotals and its net result equals the balance sheet result of the year', async () => {
      const statement = await accountant().statements.incomeStatement({ from: `${YEAR}-01-01`, to: `${YEAR}-12-31` });
      expect(statement.subtotals.netSales.current).toBe('1800.00');
      expect(statement.subtotals.grossProfit.current).toBe('900.00');
      expect(statement.subtotals.operatingResult.current).toBe('800.00');
      expect(statement.subtotals.netResult.current).toBe('800.00');
      const sheet = await accountant().statements.balanceSheet({ date: `${YEAR}-12-31` });
      expect(statement.subtotals.netResult.current).toBe(sheet.resultOfYear.current);
      expect(statement.unclassified).toEqual([]);
    });

    it('sums the cost centers and the untagged lines to the consolidated result', async () => {
      const range = { from: `${YEAR}-01-01`, to: `${YEAR}-12-31` };
      const consolidated = await accountant().statements.incomeStatement(range);
      const a = await accountant().statements.incomeStatement({ ...range, costCenterId: centerA });
      const b = await accountant().statements.incomeStatement({ ...range, costCenterId: centerB });
      expect(a.subtotals.netResult.current).toBe('0.00');
      expect(b.subtotals.netResult.current).toBe('600.00');
      // the untagged lines are reported apart: the same figure from either center's point of view
      expect(a.untaggedResult).toBe('200.00');
      expect(consolidated.untaggedResult).toBeNull();
      const total = Number(a.subtotals.netResult.current) + Number(b.subtotals.netResult.current) + Number(a.untaggedResult);
      expect(total.toFixed(2)).toBe(consolidated.subtotals.netResult.current);
    });

    it('compares with the same range of the previous year', async () => {
      const statement = await accountant().statements.incomeStatement({ from: `${YEAR}-01-01`, to: `${YEAR}-12-31`, compare: true });
      expect(statement.previousFrom).toBe(`${PREVIOUS}-01-01`);
      expect(statement.subtotals.netSales).toMatchObject({ current: '1800.00', previous: '3000.00', variation: '-1200.00', variationPct: '-40.0' });
    });

    it('needs the range inside one fiscal year and an existing cost center', async () => {
      expect(await codeOf(accountant().statements.incomeStatement({ from: `${PREVIOUS}-06-01`, to: `${YEAR}-06-30` }))).toBe('PERIOD_RANGE_CROSSES_FISCAL_YEAR');
      expect(await codeOf(accountant().statements.incomeStatement({ from: `${YEAR}-06-30`, to: `${YEAR}-06-01` }))).toBe('RANGE_INVALID');
      expect(await codeOf(accountant().statements.incomeStatement({ from: `${YEAR}-01-01`, to: `${YEAR}-06-01`, costCenterId: '00000000-0000-4000-8000-000000000000' }))).toBe('COST_CENTER_NOT_FOUND');
    });

    it('does not move when a year-end closing entry zeroes the income and expenses', async () => {
      await book(`${PREVIOUS}-12-31`, [['4.1.1.01', 'D', '3000.00'], ['5.2.2.01', 'C', '500.00'], ['3.2.2.01', 'C', '2500.00']], { type: 'CLOSING' });
      const previous = await accountant().statements.incomeStatement({ from: `${PREVIOUS}-01-01`, to: `${PREVIOUS}-12-31` });
      expect(previous.subtotals.netResult.current).toBe('2500.00');
      // and the balance sheet still balances without counting that result twice
      const sheet = await accountant().statements.balanceSheet({ date: `${YEAR}-12-31` });
      expect(sheet.balanced).toBe(true);
      expect(sheet.totals.equity.current).toBe('18300.00');
    });
  });

  describe('Statement of changes in equity and cash flow', () => {
    it('ends with the equity of the balance sheet', async () => {
      const year = await state.base.fiscalYear.findFirstOrThrow({ where: { companyId: state.companyId, year: YEAR } });
      const matrix = await accountant().statements.equityChanges(year.id);
      const sheet = await accountant().statements.balanceSheet({ date: `${YEAR}-12-31` });
      const row = (key: string) => matrix.rows.find((candidate) => candidate.key === key);
      expect(row('OPENING')?.total).toBe('12500.00');
      expect(row('CAPITAL')?.total).toBe('5000.00');
      expect(row('RESULT')?.total).toBe('800.00');
      expect(row('CLOSING')?.total).toBe(sheet.totals.equity.current);
      expect(matrix.balanced).toBe(true);
    });

    it('reconciles the cash flow to the change of the cash accounts', async () => {
      const year = await state.base.fiscalYear.findFirstOrThrow({ where: { companyId: state.companyId, year: YEAR } });
      const flow = await accountant().statements.cashFlow(year.id);
      expect(flow.difference).toBe('0.00');
      expect(flow.netResult).toBe('800.00');
      expect(flow.investing.total).toBe('-4000.00');
      expect(flow.financing.total).toBe('5000.00');
      expect(flow.adjustments.lines.map((line) => line.code)).toEqual(['1.2.2.02']);
      expect(flow.cashChange).toBe(flow.netChange);
      expect(flow.unclassified).toEqual([]);
    });

    it('asks for a fiscal year that exists', async () => {
      expect(await codeOf(accountant().statements.equityChanges('00000000-0000-4000-8000-000000000000'))).toBe('FISCAL_YEAR_NOT_FOUND');
    });
  });

  describe('Files', () => {
    it('writes the balance sheet as Excel and as a PDF with the signature block, audited', async () => {
      await fx.setSetting('accounting.signatures.legalRepName', 'Rosa Gerente');
      await fx.setSetting('accounting.signatures.accountantName', 'Carlos Contador');
      await fx.setSetting('accounting.signatures.accountantRegistration', 'CAUB 1234');
      const xlsx = await accountant().statementsExporter.exportBalanceSheet({ date: `${YEAR}-12-31`, compare: true }, 'xlsx');
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(xlsx.content as never);
      const cells: string[] = [];
      book.worksheets[0]?.eachRow((row) => cells.push(row.values ? (row.values as unknown[]).join('|') : ''));
      expect(cells.some((line) => line.includes('Total Pasivo + Patrimonio'))).toBe(true);
      expect(cells.some((line) => line.includes('Carlos Contador'))).toBe(true);
      expect(xlsx.draft).toBe(true);

      const pdf = await accountant().statementsExporter.exportBalanceSheet({ date: `${YEAR}-12-31` }, 'pdf');
      const text = pdfText(pdf.content);
      expect(text).toContain('BALANCE GENERAL');
      expect(text).toContain('BORRADOR');
      expect(text).toContain('Rosa Gerente');
      expect(text).toContain('Matr');
      expect(pdf.filename).toContain('BORRADOR');
      const audits = await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'accounting.balance-sheet.export' } });
      expect(audits).toBe(2);
    });

    it('writes the other three statements and refuses an unknown format', async () => {
      const year = await state.base.fiscalYear.findFirstOrThrow({ where: { companyId: state.companyId, year: YEAR } });
      for (const file of [
        await accountant().statementsExporter.exportIncomeStatement({ from: `${YEAR}-01-01`, to: `${YEAR}-12-31`, costCenterId: centerB, compare: true }, 'pdf'),
        await accountant().statementsExporter.exportEquityChanges(year.id, 'pdf'),
        await accountant().statementsExporter.exportCashFlow(year.id, 'xlsx'),
      ]) {
        expect(file.content.length).toBeGreaterThan(500);
      }
      expect(await codeOf(accountant().statementsExporter.exportCashFlow(year.id, 'doc'))).toBe('FORMAT_INVALID');
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: { in: ['accounting.income-statement.export', 'accounting.equity-changes.export', 'accounting.cash-flow.export'] } } })).toBe(3);
    });
  });
});
