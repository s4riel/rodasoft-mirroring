/**
 * Integration test of the year-end close (HU-CON-23) against the real Postgres: the checklist and every blocker, the two closing entries (and the statements
 * that read them), the opening document of the next year, the reopen and a second close under a new cycle, two closes racing, the privileged posting into a
 * closed month that ordinary vouchers do not get, the legal books of the next year and the tenant isolation.
 */
import { PassThrough } from 'node:stream';
import { inflateSync } from 'node:zlib';
import ExcelJS from 'exceljs';
import { createAccountingFixture } from '../accounting.int-fixture';
import { insertFiscalYear } from '../fiscal-years/fiscal-years.service';

const fx = createAccountingFixture('yearclose');
const { state } = fx;
const accountant = () => fx.accounting(state.cashier);
const YEAR = 2020;
const NEXT = 2021;

const codeOf = async (promise: Promise<unknown>): Promise<string | undefined> => {
  try {
    await promise;
  } catch (error) {
    return ((error as { getResponse?: () => { code?: string } }).getResponse?.() ?? {}).code;
  }
  return undefined;
};

/** The code and the blocker keys of a refused close. */
const blockedWith = async (promise: Promise<unknown>): Promise<{ code?: string; blockers?: string[] }> => {
  try {
    await promise;
  } catch (error) {
    const body = (error as { getResponse: () => { code?: string; details?: { blockers?: string[] } } }).getResponse();
    return { code: body.code, blockers: body.details?.blockers };
  }
  return {};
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
type LineSpec = [code: string, side: Side, amount: string];

jest.setTimeout(60_000);

describe('Year-end close (integration, real Postgres)', () => {
  let yearId: string;

  beforeAll(() => fx.setup());
  afterAll(() => fx.teardown());
  beforeEach(async () => {
    fx.useCompany(state.companyId);
    await fx.provision();
    yearId = (await insertFiscalYear(state.base as never, state.companyId, '12-31', YEAR)).id;
    await fx.setSetting('accounting.startDate', `${YEAR}-01-01`);
    fx.grantAccounting(state.cashier, 'accounting.closings.manage', 'accounting.entries.view');
  });
  afterEach(() => fx.clean());

  const account = (code: string, companyId: string = state.companyId) => state.base.account.findFirstOrThrow({ where: { companyId, code } });

  /** A posted entry straight in the tables. */
  async function book(date: string, lines: LineSpec[], options: { type?: 'ADJUSTMENT' | 'OPENING' | 'INCOME'; source?: { sourceType: string; sourceId: string; sourceEvent: string } } = {}) {
    const type = options.type ?? 'ADJUSTMENT';
    const year = await state.base.fiscalYear.findFirstOrThrow({ where: { companyId: state.companyId, year: Number(date.slice(0, 4)) } });
    const number = (await state.base.journalEntry.count({ where: { companyId: state.companyId, fiscalYearId: year.id, type } })) + 1;
    const entry = await state.base.journalEntry.create({
      data: { companyId: state.companyId, type, date: new Date(`${date}T00:00:00Z`), period: date.slice(0, 7), gloss: `Asiento ${date}`, status: 'POSTED', number, fiscalYearId: year.id, postedAt: new Date(), ...options.source },
    });
    let lineNo = 1;
    for (const [code, side, amount] of lines) {
      await state.base.journalLine.create({
        data: { companyId: state.companyId, entryId: entry.id, lineNo: lineNo++, accountId: (await account(code)).id, debit: side === 'D' ? amount : '0.00', credit: side === 'C' ? amount : '0.00' },
      });
    }
    return entry;
  }

  /** Capital, a sale, an expense and the IUE provision (25 % of 2,500): the year ends with a profit of 1,875. */
  async function profitYear() {
    await book(`${YEAR}-01-10`, [['1.1.1.01', 'D', '10000.00'], ['3.1.1.01', 'C', '10000.00']], { type: 'OPENING' });
    await book(`${YEAR}-06-10`, [['1.1.1.01', 'D', '3000.00'], ['4.1.1.01', 'C', '3000.00']]);
    await book(`${YEAR}-07-10`, [['5.2.2.01', 'D', '500.00'], ['1.1.1.01', 'C', '500.00']]);
    await provision('625.00');
  }

  /** The F-500 row of the year with its provision entry posted. */
  async function provision(amount: string) {
    const row = await state.base.taxReturn.create({ data: { companyId: state.companyId, form: 'F500', period: String(YEAR), provisionAmount: amount, amountToPay: amount, figures: { iue: amount } } });
    await book(`${YEAR}-12-31`, [['5.5.1.01', 'D', amount], ['2.1.2.03', 'C', amount]], { source: { sourceType: 'TAX_RETURN', sourceId: row.id, sourceEvent: 'iue.provisioned' } });
  }

  async function lossYear() {
    await book(`${YEAR}-01-10`, [['1.1.1.01', 'D', '10000.00'], ['3.1.1.01', 'C', '10000.00']], { type: 'OPENING' });
    await book(`${YEAR}-06-10`, [['1.1.1.01', 'D', '100.00'], ['4.1.1.01', 'C', '100.00']]);
    await book(`${YEAR}-07-10`, [['5.2.2.01', 'D', '400.00'], ['1.1.1.01', 'C', '400.00']]);
  }

  const closeMonths = (id: string = yearId) => state.base.accountingPeriod.updateMany({ where: { companyId: state.companyId, fiscalYearId: id }, data: { status: 'CLOSED' } });
  const version = async (id: string = yearId) => (await accountant().yearClose.detail(id)).updatedAt;
  const closeYear = async (confirm = false) => accountant().yearClose.close(yearId, await version(), confirm);

  /** Debits − credits of an account, over everything the books hold up to a day. */
  async function balanceOf(code: string, upTo: string): Promise<string> {
    const accountRow = await account(code);
    const sums = await state.base.journalLine.aggregate({
      _sum: { debit: true, credit: true },
      where: { accountId: accountRow.id, entry: { status: { in: ['POSTED', 'REVERSED'] }, date: { lte: new Date(`${upTo}T00:00:00Z`) } } },
    });
    return (Number(sums._sum.debit ?? 0) - Number(sums._sum.credit ?? 0)).toFixed(2);
  }

  describe('Checklist', () => {
    it('lists every item with its state and previews both entries of a profit year', async () => {
      await profitYear();
      await closeMonths();
      const detail = await accountant().yearClose.detail(yearId);
      const item = (key: string) => detail.checklist.items.find((row) => row.key === key);
      expect(detail).toMatchObject({ status: 'OPEN', year: YEAR, nextYear: NEXT, closeCycle: 0, actions: ['CLOSE'], resultKind: 'PROFIT', netResult: '1875.00' });
      expect(detail.checklist.canClose).toBe(true);
      expect(item('MONTHS_CLOSED')?.state).toBe('OK');
      expect(item('IUE_PROVISION')?.state).toBe('OK');
      expect(item('INFLATION_ADJUSTMENT')?.state).toBe('NOT_APPLICABLE');
      expect(detail.preview.map((entry) => [entry.key, entry.date])).toEqual([['RESULTS', `${YEAR}-12-31`], ['TRANSFER', `${NEXT}-01-01`]]);
      const results = detail.preview[0];
      expect(results?.debit).toBe(results?.credit);
      expect(results?.lines.at(-1)).toMatchObject({ code: '3.2.2.01', credit: '1875.00' });
      // nothing was written by looking
      expect(await state.base.journalEntry.count({ where: { companyId: state.companyId, type: 'CLOSING' } })).toBe(0);
    });

    it('blocks while a month is open and lists which', async () => {
      await profitYear();
      await closeMonths();
      await state.base.accountingPeriod.updateMany({ where: { companyId: state.companyId, period: { in: [`${YEAR}-11`, `${YEAR}-12`] } }, data: { status: 'OPEN' } });
      const detail = await accountant().yearClose.detail(yearId);
      expect(detail.checklist.items.find((row) => row.key === 'MONTHS_CLOSED')).toMatchObject({ state: 'BLOCKER', count: 2 });
      expect(await blockedWith(accountant().yearClose.close(yearId, detail.updatedAt))).toEqual({ code: 'YEAR_CLOSE_BLOCKED', blockers: ['MONTHS_CLOSED'] });
    });

    it('blocks a profit year without the IUE provision', async () => {
      await book(`${YEAR}-06-10`, [['1.1.1.01', 'D', '3000.00'], ['4.1.1.01', 'C', '3000.00']]);
      await closeMonths();
      expect((await blockedWith(accountant().yearClose.close(yearId, await version()))).blockers).toEqual(['IUE_PROVISION']);
    });

    it('needs the provision entry posted, not only requested', async () => {
      await book(`${YEAR}-06-10`, [['1.1.1.01', 'D', '3000.00'], ['4.1.1.01', 'C', '3000.00']]);
      await state.base.taxReturn.create({ data: { companyId: state.companyId, form: 'F500', period: String(YEAR), provisionAmount: '750.00', amountToPay: '750.00', figures: { iue: '750.00' } } });
      await closeMonths();
      expect((await blockedWith(accountant().yearClose.close(yearId, await version()))).blockers).toEqual(['IUE_PROVISION']);
    });

    it('does not ask for the provision of a loss year', async () => {
      await lossYear();
      await closeMonths();
      const detail = await accountant().yearClose.detail(yearId);
      expect(detail.checklist.items.find((row) => row.key === 'IUE_PROVISION')?.state).toBe('NOT_APPLICABLE');
      expect(detail.checklist.canClose).toBe(true);
      expect(detail).toMatchObject({ resultKind: 'LOSS', netResult: '300.00' });
    });

    it('blocks while an earlier year of the books is open', async () => {
      await insertFiscalYear(state.base as never, state.companyId, '12-31', YEAR - 1);
      await fx.setSetting('accounting.startDate', `${YEAR - 1}-01-01`);
      await lossYear();
      await closeMonths();
      expect((await blockedWith(accountant().yearClose.close(yearId, await version()))).blockers).toEqual(['PREVIOUS_YEAR_CLOSED']);
    });

    it('blocks when the first month of the next year is closed', async () => {
      await lossYear();
      await closeMonths();
      const next = await insertFiscalYear(state.base as never, state.companyId, '12-31', NEXT);
      await state.base.accountingPeriod.updateMany({ where: { fiscalYearId: next.id, period: `${NEXT}-01` }, data: { status: 'CLOSED' } });
      expect((await blockedWith(accountant().yearClose.close(yearId, await version()))).blockers).toEqual(['NEXT_YEAR_FIRST_MONTH_OPEN']);
    });

    it('treats the UFV adjustment as a control that needs a confirmation unless the AITB entry exists', async () => {
      await lossYear();
      await closeMonths();
      await fx.setSetting('accounting.inflationAdjustment', true);
      const detail = await accountant().yearClose.detail(yearId);
      expect(detail.checklist.items.find((row) => row.key === 'INFLATION_ADJUSTMENT')?.state).toBe('WARNING');
      expect(await codeOf(accountant().yearClose.close(yearId, detail.updatedAt))).toBe('INFLATION_ADJUSTMENT_UNCONFIRMED');
      expect((await accountant().yearClose.close(yearId, detail.updatedAt, true)).status).toBe('CLOSED');
      const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'accounting.fiscal-year.close' } });
      expect(audit.after).toMatchObject({ inflationConfirmed: true });
    });

    it('accepts a posted adjustment on the AITB account as the UFV evidence', async () => {
      await lossYear();
      await closeMonths();
      await fx.setSetting('accounting.inflationAdjustment', true);
      await book(`${YEAR}-12-20`, [['1.2.1.02', 'D', '50.00'], ['4.3.3.01', 'C', '50.00']]);
      const detail = await accountant().yearClose.detail(yearId);
      expect(detail.checklist.items.find((row) => row.key === 'INFLATION_ADJUSTMENT')?.state).toBe('OK');
      expect(detail.checklist.needsInflationConfirmation).toBe(false);
    });

    it('warns about drafts dated in the year without blocking', async () => {
      await lossYear();
      await closeMonths();
      const cash = await account('1.1.1.01');
      const other = await account('1.1.1.02');
      await accountant().entries.create({ type: 'EXPENSE', date: `${YEAR}-12-15`, gloss: 'Borrador', lines: [{ accountId: other.id, debit: '10.00', credit: '0.00' }, { accountId: cash.id, debit: '0.00', credit: '10.00' }] });
      const detail = await accountant().yearClose.detail(yearId);
      expect(detail.checklist.items.find((row) => row.key === 'DRAFTS')).toMatchObject({ state: 'WARNING', count: 1 });
      expect(detail.checklist.canClose).toBe(true);
    });
  });

  describe('Close', () => {
    it('posts both entries, zeroes the income and expense accounts and moves the result to the accumulated results from January 1', async () => {
      await profitYear();
      await closeMonths();
      const closed = await closeYear();
      expect(closed).toMatchObject({ status: 'CLOSED', closeCycle: 1, actions: ['REOPEN'], preview: [] });
      expect(closed.closedAt).not.toBeNull();
      expect(closed.entries.map((entry) => [entry.key, entry.date, entry.total])).toEqual([['RESULTS', `${YEAR}-12-31`, '3000.00'], ['TRANSFER', `${NEXT}-01-01`, '1875.00']]);
      expect(closed.entries[0]?.number).toBe(`C-${YEAR}-0001`);

      // the next fiscal year was created with its twelve open months
      const next = await state.base.fiscalYear.findFirstOrThrow({ where: { companyId: state.companyId, year: NEXT }, include: { periods: true } });
      expect(next.status).toBe('OPEN');
      expect(next.periods).toHaveLength(12);

      for (const code of ['4.1.1.01', '5.2.2.01', '5.5.1.01']) expect(await balanceOf(code, `${YEAR}-12-31`)).toBe('0.00');
      // "Resultados de la gestión" holds the result at December 31 and the accumulated results from January 1
      expect(await balanceOf('3.2.2.01', `${YEAR}-12-31`)).toBe('-1875.00');
      expect(await balanceOf('3.2.1.01', `${YEAR}-12-31`)).toBe('0.00');
      expect(await balanceOf('3.2.2.01', `${NEXT}-01-01`)).toBe('0.00');
      expect(await balanceOf('3.2.1.01', `${NEXT}-01-01`)).toBe('-1875.00');

      const entries = await state.base.journalEntry.findMany({ where: { companyId: state.companyId, type: 'CLOSING' }, orderBy: { date: 'asc' } });
      expect(entries.map((entry) => [entry.status, entry.sourceType, entry.sourceEvent, entry.origin])).toEqual([
        ['POSTED', 'YEAR_CLOSE', 'year-close:1:results', 'AUTOMATIC'],
        ['POSTED', 'YEAR_CLOSE', 'year-close:1:transfer', 'AUTOMATIC'],
      ]);
      const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'accounting.fiscal-year.close' } });
      expect(audit.after).toMatchObject({ status: 'CLOSED', cycle: 1, result: { kind: 'PROFIT', net: '1875.00' } });
    });

    it('keeps the statements right: balance sheet balanced with the computed lines at zero, income statement with the real figures', async () => {
      await profitYear();
      await closeMonths();
      const before = {
        cash: (await accountant().statements.cashFlow(yearId)).difference,
        income: (await accountant().statements.incomeStatement({ from: `${YEAR}-01-01`, to: `${YEAR}-12-31` })).subtotals.netResult.current,
      };
      await closeYear();

      const endOfYear = await accountant().statements.balanceSheet({ date: `${YEAR}-12-31`, level: 5 });
      expect(endOfYear.balanced).toBe(true);
      expect(endOfYear.resultOfYear.current).toBe('0.00');
      expect(endOfYear.resultOfPriorYears.current).toBe('0.00');
      // the result of the year is still its own line of equity at December 31
      expect(endOfYear.rows.find((row) => row.code === '3.2.2.01')?.current).toBe('1875.00');
      expect(endOfYear.totals.equity.current).toBe('11875.00');

      const firstDay = await accountant().statements.balanceSheet({ date: `${NEXT}-01-01`, level: 5 });
      expect(firstDay.balanced).toBe(true);
      expect(firstDay.rows.find((row) => row.code === '3.2.1.01')?.current).toBe('1875.00');
      expect(firstDay.rows.find((row) => row.code === '3.2.2.01')?.current ?? '0.00').toBe('0.00');

      const income = await accountant().statements.incomeStatement({ from: `${YEAR}-01-01`, to: `${YEAR}-12-31` });
      expect(income.subtotals.netResult.current).toBe(before.income);
      expect(income.subtotals.netResult.current).toBe('1875.00');

      // the equity statement of the closed year and of the next one still close on the balance sheet, and the cash flow did not change
      expect((await accountant().statements.equityChanges(yearId)).balanced).toBe(true);
      const nextId = (await state.base.fiscalYear.findFirstOrThrow({ where: { companyId: state.companyId, year: NEXT } })).id;
      expect((await accountant().statements.equityChanges(nextId)).balanced).toBe(true);
      expect((await accountant().statements.cashFlow(yearId)).difference).toBe(before.cash);
    });

    it('closes a loss against the accumulated results', async () => {
      await lossYear();
      await closeMonths();
      const closed = await closeYear();
      expect(closed.entries).toHaveLength(2);
      expect(await balanceOf('3.2.1.01', `${NEXT}-01-01`)).toBe('300.00');
      expect((await accountant().statements.balanceSheet({ date: `${NEXT}-01-01` })).balanced).toBe(true);
    });

    it('closes a year without movements and posts nothing', async () => {
      await closeMonths();
      const closed = await closeYear();
      expect(closed).toMatchObject({ status: 'CLOSED', entries: [] });
      expect(await state.base.journalEntry.count({ where: { companyId: state.companyId, type: 'CLOSING' } })).toBe(0);
    });

    it('refuses a second close and a stale version', async () => {
      await lossYear();
      await closeMonths();
      const stale = await version();
      const closed = await closeYear();
      expect(await codeOf(accountant().yearClose.close(yearId, closed.updatedAt))).toBe('FISCAL_YEAR_ALREADY_CLOSED');
      await accountant().yearClose.reopen(yearId, 'Corregir un asiento del año', closed.updatedAt);
      expect(await codeOf(accountant().yearClose.close(yearId, stale))).toBe('FISCAL_YEAR_MODIFIED');
    });

    it('leaves one closed year and one refusal when two closes race', async () => {
      await profitYear();
      await closeMonths();
      const expected = await version();
      const results = await Promise.allSettled([accountant().yearClose.close(yearId, expected), accountant().yearClose.close(yearId, expected)]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      const refusal = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
      expect(['FISCAL_YEAR_MODIFIED', 'FISCAL_YEAR_ALREADY_CLOSED']).toContain((refusal?.reason as { getResponse: () => { code: string } }).getResponse().code);
      expect(await state.base.journalEntry.count({ where: { companyId: state.companyId, type: 'CLOSING', status: 'POSTED' } })).toBe(2);
    });

    it('waits for a tax-return change in flight and refuses the close when the provision is gone by then', async () => {
      await profitYear();
      await closeMonths();
      const expected = await version();
      const provisionEntry = await state.base.journalEntry.findFirstOrThrow({ where: { companyId: state.companyId, sourceType: 'TAX_RETURN', sourceEvent: 'iue.provisioned', status: 'POSTED' } });

      let release!: () => void;
      const hold = new Promise<void>((resolve) => (release = resolve));
      let locked!: () => void;
      const ready = new Promise<void>((resolve) => (locked = resolve));
      // a tax-returns operation in flight: it holds the company-wide tax lock and takes the provision back before it commits
      const operation = state.base.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('tax-returns'), hashtext(${state.companyId}))`;
          locked();
          await hold;
          await tx.journalEntry.update({ where: { id: provisionEntry.id }, data: { status: 'REVERSED' } });
        },
        { timeout: 20_000 },
      );
      await ready;

      let settled = false;
      const closing = blockedWith(accountant().yearClose.close(yearId, expected));
      void closing.then(() => (settled = true));
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect(settled).toBe(false); // the close waits for the tax lock
      release();
      await operation;

      expect(await closing).toMatchObject({ code: 'YEAR_CLOSE_BLOCKED', blockers: ['IUE_PROVISION'] });
      expect(await state.base.journalEntry.count({ where: { companyId: state.companyId, type: 'CLOSING' } })).toBe(0);
    });

    it('dates the transfer on the first day of the existing next fiscal year, whatever the year-end setting says now', async () => {
      await lossYear();
      await closeMonths();
      await insertFiscalYear(state.base as never, state.companyId, '12-31', NEXT);
      await fx.setSetting('accounting.fiscalYearEnd', '06-30');
      const detail = await accountant().yearClose.detail(yearId);
      expect(detail.preview.map((entry) => [entry.key, entry.date])).toEqual([['RESULTS', `${YEAR}-12-31`], ['TRANSFER', `${NEXT}-01-01`]]);
      const closed = await accountant().yearClose.close(yearId, detail.updatedAt);
      expect(closed.entries.map((entry) => [entry.key, entry.date])).toEqual([['RESULTS', `${YEAR}-12-31`], ['TRANSFER', `${NEXT}-01-01`]]);
      await accountant().yearClose.reopen(yearId, 'Corregir un asiento del año', closed.updatedAt);
      expect(await state.base.journalEntry.count({ where: { companyId: state.companyId, type: 'CLOSING', status: 'REVERSED' } })).toBe(2);
    });

    it('still refuses ordinary vouchers in the closed December and in a closed year', async () => {
      await lossYear();
      await closeMonths();
      const cash = await account('1.1.1.01');
      const other = await account('1.1.1.02');
      const draft = await accountant().entries.create({ type: 'EXPENSE', date: `${YEAR}-12-15`, gloss: 'Tarde', lines: [{ accountId: other.id, debit: '10.00', credit: '0.00' }, { accountId: cash.id, debit: '0.00', credit: '10.00' }] });
      await closeYear();
      expect(await codeOf(accountant().posting.post(draft.id))).toBe('ACCOUNTING_PERIOD_CLOSED');
    });

    it('refuses to reverse a closing entry by hand', async () => {
      await lossYear();
      await closeMonths();
      const closed = await closeYear();
      expect(await codeOf(accountant().posting.reverse(closed.entries[0]?.id as string, { reason: 'Quiero deshacerlo a mano' }))).toBe('CLOSING_ENTRY_LOCKED');
    });

    it('does not let a reopened month be reopened while the year is closed, and does once the year is open', async () => {
      await lossYear();
      await closeMonths();
      const closed = await closeYear();
      const december = await accountant().closings.detail(`${YEAR}-12`);
      expect(await codeOf(accountant().closings.reopen(`${YEAR}-12`, 'Corregir diciembre', december.updatedAt))).toBe('FISCAL_YEAR_CLOSED');
      await accountant().yearClose.reopen(yearId, 'Corregir diciembre de la gestión', closed.updatedAt);
      const reopened = await accountant().closings.reopen(`${YEAR}-12`, 'Corregir diciembre', (await accountant().closings.detail(`${YEAR}-12`)).updatedAt);
      expect(reopened.status).toBe('OPEN');
    });
  });

  describe('Reopen', () => {
    it('needs a reason of 10 to 500 characters', async () => {
      await lossYear();
      await closeMonths();
      const closed = await closeYear();
      expect(await codeOf(accountant().yearClose.reopen(yearId, 'corto', closed.updatedAt))).toBe('REASON_TOO_SHORT');
      expect(await codeOf(accountant().yearClose.reopen(yearId, '', closed.updatedAt))).toBe('REASON_REQUIRED');
      expect(await codeOf(accountant().yearClose.reopen(yearId, 'x'.repeat(501), closed.updatedAt))).toBe('REASON_TOO_LONG');
    });

    it('reverses both entries, restores the accounts and records who and why; a second close is cycle 2', async () => {
      await profitYear();
      await closeMonths();
      const closed = await closeYear();
      const reopened = await accountant().yearClose.reopen(yearId, 'Falta registrar una factura de diciembre', closed.updatedAt);
      expect(reopened).toMatchObject({ status: 'OPEN', closeCycle: 1, reopenReason: 'Falta registrar una factura de diciembre', entries: [] });
      expect(reopened.reopenedAt).not.toBeNull();

      const cycleOne = await state.base.journalEntry.findMany({ where: { companyId: state.companyId, sourceType: 'YEAR_CLOSE' } });
      expect(cycleOne.map((entry) => entry.status)).toEqual(['REVERSED', 'REVERSED']);
      // the mirrors are dated like their originals, so the books look as if the close never happened
      expect(await balanceOf('4.1.1.01', `${YEAR}-12-31`)).toBe('-3000.00');
      expect(await balanceOf('3.2.2.01', `${NEXT}-01-01`)).toBe('0.00');
      expect(await balanceOf('3.2.1.01', `${NEXT}-01-01`)).toBe('0.00');
      const balanced = await accountant().statements.balanceSheet({ date: `${YEAR}-12-31` });
      expect(balanced.balanced).toBe(true);
      expect(balanced.resultOfYear.current).toBe('1875.00');

      // the preview ignores the earlier cycle's entries and still shows the real result
      expect(await accountant().yearClose.detail(yearId)).toMatchObject({ resultKind: 'PROFIT', netResult: '1875.00' });
      const second = await accountant().yearClose.close(yearId, reopened.updatedAt);
      expect(second).toMatchObject({ status: 'CLOSED', closeCycle: 2 });
      expect(second.entries.map((entry) => entry.number)).toEqual([`C-${YEAR}-0003`, `C-${NEXT}-0003`]);
      expect(await balanceOf('3.2.1.01', `${NEXT}-01-01`)).toBe('-1875.00');
      const audit = await state.base.auditLog.findMany({ where: { companyId: state.companyId, action: { in: ['accounting.fiscal-year.close', 'accounting.fiscal-year.reopen'] } }, orderBy: { createdAt: 'asc' } });
      expect(audit.map((row) => row.action)).toEqual(['accounting.fiscal-year.close', 'accounting.fiscal-year.reopen', 'accounting.fiscal-year.close']);
    });

    it('refuses when the next fiscal year is closed or its first month is', async () => {
      await profitYear();
      await closeMonths();
      const closed = await closeYear();
      const next = await state.base.fiscalYear.findFirstOrThrow({ where: { companyId: state.companyId, year: NEXT } });
      await state.base.accountingPeriod.updateMany({ where: { fiscalYearId: next.id, period: `${NEXT}-01` }, data: { status: 'CLOSED' } });
      expect(await codeOf(accountant().yearClose.reopen(yearId, 'Corregir la gestión anterior', closed.updatedAt))).toBe('NEXT_YEAR_FIRST_MONTH_CLOSED');
      await state.base.fiscalYear.update({ where: { id: next.id }, data: { status: 'CLOSED' } });
      expect(await codeOf(accountant().yearClose.reopen(yearId, 'Corregir la gestión anterior', closed.updatedAt))).toBe('NEXT_FISCAL_YEAR_CLOSED');
    });

    it('refuses to reopen an open year and a stale version', async () => {
      await lossYear();
      await closeMonths();
      expect(await codeOf(accountant().yearClose.reopen(yearId, 'Corregir la gestión anterior', await version()))).toBe('FISCAL_YEAR_NOT_CLOSED');
      const closed = await closeYear();
      expect(await codeOf(accountant().yearClose.reopen(yearId, 'Corregir la gestión anterior', new Date(0).toISOString()))).toBe('FISCAL_YEAR_MODIFIED');
      expect(closed.status).toBe('CLOSED');
    });
  });

  describe('Opening of the next year', () => {
    it('is refused while the year is open', async () => {
      expect(await codeOf(accountant().yearOpening.forClosedYear(yearId))).toBe('FISCAL_YEAR_NOT_CLOSED');
    });

    it('lists the balance sheet accounts after the closing entries and balances', async () => {
      await profitYear();
      await closeMonths();
      await closeYear();
      const opening = await accountant().yearOpening.forClosedYear(yearId);
      expect(opening).toMatchObject({ fiscalYear: YEAR, nextYear: NEXT, date: `${NEXT}-01-01`, balanced: true, debit: '12500.00', credit: '12500.00' });
      const line = (code: string) => opening.lines.find((row) => row.code === code);
      expect(line('1.1.1.01')?.debit).toBe('12500.00');
      expect(line('3.1.1.01')?.credit).toBe('10000.00');
      expect(line('3.2.1.01')?.credit).toBe('1875.00');
      expect(line('2.1.2.03')?.credit).toBe('625.00');
      expect(opening.lines.some((row) => row.code.startsWith('4.') || row.code.startsWith('5.'))).toBe(false);
    });

    it('exports a PDF and an Excel file with the signature block and audits each export', async () => {
      await profitYear();
      await closeMonths();
      await closeYear();
      const pdf = await accountant().yearOpeningExporter.export(yearId, 'pdf');
      expect(pdf.contentType).toBe('application/pdf');
      expect(pdf.filename).toBe(`apertura-gestion-${NEXT}.pdf`);
      const text = pdfText(pdf.content);
      expect(text).toContain(`ASIENTO DE APERTURA DE LA GESTI`);
      expect(text).toContain('12500.00');
      const xlsx = await accountant().yearOpeningExporter.export(yearId, 'xlsx');
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(xlsx.content as never);
      expect(workbook.worksheets[0]?.name).toBe('Asiento de apertura');
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'accounting.year-opening.export' } })).toBe(2);
      expect(await codeOf(accountant().yearOpeningExporter.export(yearId, 'csv'))).toBe('FORMAT_INVALID');
    });
  });

  describe('Legal books of the next year', () => {
    async function generate(book: string, fiscalYearId: string) {
      const sink = new PassThrough();
      const chunks: Buffer[] = [];
      sink.on('data', (chunk: Buffer) => chunks.push(chunk));
      await accountant().legalBooks.stream(book, { fiscalYearId }, sink, () => undefined);
      return pdfText(Buffer.concat(chunks));
    }

    it('start from the opening document: the initial inventory and an opening page of the journal', async () => {
      await profitYear();
      await closeMonths();
      await closeYear();
      const nextId = (await state.base.fiscalYear.findFirstOrThrow({ where: { companyId: state.companyId, year: NEXT } })).id;
      const inventory = await generate('INVENTORY_BALANCES', nextId);
      expect(inventory).toContain('INVENTARIO INICIAL');
      expect(inventory).toContain('1.1.1.01');
      expect(inventory).toContain('12500.00');
      const journal = await generate('JOURNAL', nextId);
      expect(journal).toContain(`Asiento de apertura (saldos al cierre de la gesti`);
      expect(journal).toContain('Total del asiento de apertura');
      // the transfer is a numbered voucher of the new year
      expect(journal).toContain(`C-${NEXT}-0001`);
    });
  });

  describe('Tenant isolation', () => {
    it('does not find the fiscal year of another company', async () => {
      await lossYear();
      await closeMonths();
      fx.useCompany(state.otherCompanyId);
      expect(await codeOf(fx.accounting(state.cashier, state.otherCompanyId).yearClose.detail(yearId))).toBe('FISCAL_YEAR_NOT_FOUND');
      expect(await codeOf(fx.accounting(state.cashier, state.otherCompanyId).yearClose.close(yearId, new Date().toISOString()))).toBe('FISCAL_YEAR_NOT_FOUND');
    });
  });
});
