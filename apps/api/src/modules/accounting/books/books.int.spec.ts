/**
 * Integration test of the general ledger and the trial balance (HU-CON-05, HU-CON-18) against the real Postgres: balances by nature, the opening balance
 * across fiscal years, the income / expense reset, a running balance that stays correct across pages, aggregate accounts, the party and cost-center filters,
 * what counts (posted and reversed only), tenant isolation of the raw SQL, and the Excel / PDF files.
 */
import { inflateSync } from 'node:zlib';
import { randomUUID } from 'node:crypto';
import { laPazToday, periodsOfFiscalYear, runningBalance } from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { createAccountingFixture } from '../accounting.int-fixture';

const fx = createAccountingFixture('books');
const { state } = fx;
const accountant = () => fx.accounting(state.cashier);
const today = () => laPazToday(new Date());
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
type LineSpec = [code: string, side: Side, amount: string, extra?: { partyId?: string; costCenterId?: string; accountId?: string; gloss?: string }];

describe('Ledger and trial balance (integration, real Postgres)', () => {
  beforeAll(() => fx.setup());
  afterAll(() => fx.teardown());
  beforeEach(async () => {
    fx.useCompany(state.companyId);
    await fx.provision();
    await fiscalYear(PREVIOUS);
  });
  afterEach(() => fx.clean());

  const account = (code: string, companyId: string = state.companyId) => state.base.account.findFirstOrThrow({ where: { companyId, code } });

  /** A fiscal year straight in the tables (the services only create consecutive years from the current one). */
  async function fiscalYear(year: number, companyId: string = state.companyId) {
    const existing = await state.base.fiscalYear.findFirst({ where: { companyId, year } });
    if (existing) return existing;
    const periods = periodsOfFiscalYear('12-31', year);
    const created = await state.base.fiscalYear.create({
      data: { companyId, year, startDate: new Date(`${year}-01-01T00:00:00Z`), endDate: new Date(`${year}-12-31T00:00:00Z`) },
    });
    await state.base.accountingPeriod.createMany({
      data: periods.map((p) => ({ companyId, fiscalYearId: created.id, period: p.period, startDate: new Date(`${p.startDate}T00:00:00Z`), endDate: new Date(`${p.endDate}T00:00:00Z`) })),
    });
    return created;
  }

  /** An entry straight in the tables, numbered when it is booked. */
  async function book(
    date: string,
    lines: LineSpec[],
    options: { status?: 'POSTED' | 'REVERSED' | 'DRAFT' | 'VOID'; type?: 'ADJUSTMENT' | 'OPENING' | 'INCOME'; origin?: 'MANUAL' | 'AUTOMATIC'; companyId?: string; sourceType?: string } = {},
  ) {
    const companyId = options.companyId ?? state.companyId;
    const status = options.status ?? 'POSTED';
    const type = options.type ?? 'ADJUSTMENT';
    const year = await fiscalYear(Number(date.slice(0, 4)), companyId);
    const booked = status === 'POSTED' || status === 'REVERSED';
    const number = booked ? (await state.base.journalEntry.count({ where: { companyId, fiscalYearId: year.id, type } })) + 1 : null;
    const entry = await state.base.journalEntry.create({
      data: {
        companyId,
        type,
        date: new Date(`${date}T00:00:00Z`),
        period: date.slice(0, 7),
        gloss: `Asiento ${date}`,
        status,
        number,
        fiscalYearId: booked ? year.id : null,
        origin: options.origin ?? 'MANUAL',
        sourceType: options.sourceType ?? null,
        sourceId: options.sourceType ? randomUUID() : null,
        postedAt: booked ? new Date() : null,
      },
    });
    let lineNo = 1;
    for (const [code, side, amount, extra] of lines) {
      await state.base.journalLine.create({
        data: {
          companyId,
          entryId: entry.id,
          lineNo: lineNo++,
          accountId: extra?.accountId ?? (await account(code, companyId)).id,
          debit: side === 'D' ? amount : '0.00',
          credit: side === 'C' ? amount : '0.00',
          partyType: extra?.partyId ? 'CUSTOMER' : null,
          partyId: extra?.partyId ?? null,
          costCenterId: extra?.costCenterId ?? null,
          gloss: extra?.gloss ?? null,
        },
      });
    }
    return entry;
  }

  const ledgerOf = async (code: string, from: string, to: string, extra: Record<string, unknown> = {}) =>
    accountant().ledger.get({ accountId: (await account(code)).id, from, to, ...extra });

  describe('Ledger', () => {
    it('carries a balance-sheet account across fiscal years: opening, movements, running balance and closing', async () => {
      await book(`${PREVIOUS}-01-10`, [['1.1.1.01', 'D', '1000.00'], ['3.1.1.01', 'C', '1000.00']], { type: 'OPENING' });
      await book(`${YEAR}-02-05`, [['1.1.1.01', 'D', '200.00'], ['4.1.1.01', 'C', '200.00']]);
      await book(`${YEAR}-03-05`, [['5.2.1.01', 'D', '50.00'], ['1.1.1.01', 'C', '50.00']]);

      const full = await ledgerOf('1.1.1.01', `${YEAR}-01-01`, `${YEAR}-12-31`);
      expect(full.openingBalance).toBe('1000.00');
      expect(full.items.map((row) => [row.debit, row.credit, row.balance])).toEqual([['200.00', '0.00', '1200.00'], ['0.00', '50.00', '1150.00']]);
      expect(full.totals).toEqual({ debit: '200.00', credit: '50.00' });
      expect(full.closingBalance).toBe('1150.00');
      expect(full.items[0]?.entryNumber).toMatch(new RegExp(`^J-${YEAR}-000\\d$`));

      const later = await ledgerOf('1.1.1.01', `${YEAR}-03-01`, `${YEAR}-12-31`);
      expect(later.openingBalance).toBe('1200.00');
      expect(later.items).toHaveLength(1);
    });

    it('signs a credit-nature account by credit − debit', async () => {
      await book(`${YEAR}-02-05`, [['1.1.1.01', 'D', '300.00'], ['2.1.1.01', 'C', '300.00']]);
      await book(`${YEAR}-02-06`, [['2.1.1.01', 'D', '100.00'], ['1.1.1.01', 'C', '100.00']]);
      const ledger = await ledgerOf('2.1.1.01', `${YEAR}-01-01`, `${YEAR}-12-31`);
      expect(ledger.items.map((row) => row.balance)).toEqual(['300.00', '200.00']);
      expect(ledger.closingBalance).toBe('200.00');
    });

    it('restarts an income account at the start of the fiscal year, but not an asset', async () => {
      await book(`${PREVIOUS}-06-10`, [['1.1.1.01', 'D', '500.00'], ['4.1.1.01', 'C', '500.00']]);
      await book(`${YEAR}-02-05`, [['1.1.1.01', 'D', '200.00'], ['4.1.1.01', 'C', '200.00']]);
      await book(`${YEAR}-04-05`, [['1.1.1.01', 'D', '30.00'], ['4.1.1.01', 'C', '30.00']]);
      const income = await ledgerOf('4.1.1.01', `${YEAR}-04-01`, `${YEAR}-12-31`);
      expect(income.openingBalance).toBe('200.00');
      expect(income.closingBalance).toBe('230.00');
      const cash = await ledgerOf('1.1.1.01', `${YEAR}-04-01`, `${YEAR}-12-31`);
      expect(cash.openingBalance).toBe('700.00');
      // asked from the previous year, the income account shows that year's own movements
      expect((await ledgerOf('4.1.1.01', `${PREVIOUS}-01-01`, `${PREVIOUS}-12-31`)).closingBalance).toBe('500.00');
    });

    it('keeps the running balance continuous across pages (it equals the domain rule over the whole range)', async () => {
      const amounts = ['10.00', '25.50', '7.25', '100.00', '3.10', '60.00', '1.15'];
      for (const [index, amount] of amounts.entries()) {
        const side: Side = index % 3 === 2 ? 'C' : 'D';
        const other = side === 'D' ? 'C' : 'D';
        await book(`${YEAR}-02-${String(index + 1).padStart(2, '0')}`, [['1.1.1.01', side, amount], ['4.1.1.01', other, amount]]);
      }
      const accountId = (await account('1.1.1.01')).id;
      const query = { accountId, from: `${YEAR}-01-01`, to: `${YEAR}-12-31`, pageSize: 3 };
      const pages = [await accountant().ledger.get({ ...query, page: 1 }), await accountant().ledger.get({ ...query, page: 2 }), await accountant().ledger.get({ ...query, page: 3 })];
      expect(pages.map((p) => p.items.length)).toEqual([3, 3, 1]);
      expect(pages[0]?.total).toBe(7);
      const fromPages = pages.flatMap((p) => p.items);
      const expected = runningBalance('0.00', fromPages.map((row) => ({ debit: row.debit, credit: row.credit })), 'DEBIT').map((row) => row.balance);
      expect(fromPages.map((row) => row.balance)).toEqual(expected);
      expect(pages[2]?.closingBalance).toBe(expected[expected.length - 1]);
    });

    it('includes the accounts below an aggregate account and says which one each movement is on', async () => {
      await book(`${YEAR}-02-05`, [['1.1.1.01', 'D', '100.00'], ['4.1.1.01', 'C', '100.00']]);
      await book(`${YEAR}-02-06`, [['1.1.1.02', 'D', '40.00'], ['4.1.1.01', 'C', '40.00']]);
      const aggregate = await ledgerOf('1.1.1', `${YEAR}-01-01`, `${YEAR}-12-31`);
      expect(aggregate.account.isPostable).toBe(false);
      expect(aggregate.items.map((row) => row.accountCode)).toEqual(['1.1.1.01', '1.1.1.02']);
      expect(aggregate.closingBalance).toBe('140.00');
      // the account above it carries the same movements
      expect((await ledgerOf('1', `${YEAR}-01-01`, `${YEAR}-12-31`)).closingBalance).toBe('140.00');
    });

    it('filters by third party and by cost center, opening balance included', async () => {
      const customer = await state.base.customer.create({ data: { companyId: state.companyId, name: 'Cliente Mayor', documentType: 1, documentNumber: `M${randomUUID().slice(0, 6)}` } });
      const center = await state.base.costCenter.findFirstOrThrow({ where: { companyId: state.companyId } });
      await book(`${PREVIOUS}-12-20`, [['1.1.2.01', 'D', '70.00', { partyId: customer.id }], ['4.1.1.01', 'C', '70.00']]);
      await book(`${PREVIOUS}-12-21`, [['1.1.2.01', 'D', '30.00'], ['4.1.1.01', 'C', '30.00']]);
      await book(`${YEAR}-02-05`, [['1.1.2.01', 'D', '10.00', { partyId: customer.id, costCenterId: center.id }], ['4.1.1.01', 'C', '10.00']]);
      await book(`${YEAR}-02-06`, [['1.1.2.01', 'D', '5.00'], ['4.1.1.01', 'C', '5.00']]);
      const all = await ledgerOf('1.1.2.01', `${YEAR}-01-01`, `${YEAR}-12-31`);
      expect(all.openingBalance).toBe('100.00');
      expect(all.items).toHaveLength(2);
      const byParty = await ledgerOf('1.1.2.01', `${YEAR}-01-01`, `${YEAR}-12-31`, { partyType: 'CUSTOMER', partyId: customer.id });
      expect(byParty.openingBalance).toBe('70.00');
      expect(byParty.items.map((row) => [row.debit, row.balance, row.partyName])).toEqual([['10.00', '80.00', 'Cliente Mayor']]);
      const byCenter = await ledgerOf('1.1.2.01', `${YEAR}-01-01`, `${YEAR}-12-31`, { costCenterId: center.id });
      expect(byCenter.items).toHaveLength(1);
      expect(byCenter.openingBalance).toBe('0.00');
      await state.base.customer.delete({ where: { id: customer.id } });
    });

    it('counts only posted and reversed entries: a draft and a void never count, a reversal nets to zero', async () => {
      await book(`${YEAR}-02-05`, [['1.1.1.01', 'D', '100.00'], ['4.1.1.01', 'C', '100.00']]);
      await book(`${YEAR}-02-06`, [['1.1.1.01', 'D', '999.00'], ['4.1.1.01', 'C', '999.00']], { status: 'DRAFT' });
      await book(`${YEAR}-02-07`, [['1.1.1.01', 'D', '888.00'], ['4.1.1.01', 'C', '888.00']], { status: 'VOID' });
      const cash = await account('1.1.1.01');
      const other = await account('1.1.1.02');
      const created = await accountant().entries.create({
        type: 'EXPENSE',
        date: today(),
        gloss: 'Para revertir',
        lines: [{ accountId: other.id, debit: '60.00', credit: '0.00' }, { accountId: cash.id, debit: '0.00', credit: '60.00' }],
      });
      const posted = await accountant().posting.post(created.id);
      const afterPost = await accountant().ledger.get({ accountId: cash.id, from: `${YEAR}-01-01`, to: `${YEAR}-12-31` });
      expect(afterPost.closingBalance).toBe('40.00');
      await accountant().posting.reverse(posted.id, { reason: 'Registrado por error en la caja' });
      const afterReverse = await accountant().ledger.get({ accountId: cash.id, from: `${YEAR}-01-01`, to: `${YEAR}-12-31` });
      expect(afterReverse.closingBalance).toBe('100.00');
      expect(afterReverse.items).toHaveLength(3);
    });

    it('rejects a range that is not valid and an account that does not exist', async () => {
      const accountId = (await account('1.1.1.01')).id;
      expect(await codeOf(accountant().ledger.get({ accountId, from: `${YEAR}-03-01`, to: `${YEAR}-02-01` }))).toBe('RANGE_INVALID');
      expect(await codeOf(accountant().ledger.get({ accountId, from: `${YEAR}-02-31`, to: `${YEAR}-03-01` }))).toBe('RANGE_INVALID');
      expect(await codeOf(accountant().ledger.get({ accountId: randomUUID(), from: `${YEAR}-01-01`, to: `${YEAR}-12-31` }))).toBe('ACCOUNT_NOT_FOUND');
    });

    it("never includes another company's lines, even one that points at this company's account", async () => {
      await fx.provision(state.otherCompanyId);
      const cash = await account('1.1.1.01');
      await book(`${YEAR}-02-05`, [['1.1.1.01', 'D', '100.00'], ['4.1.1.01', 'C', '100.00']]);
      // a line of the other company on this company's account: the application never writes it, the SQL must still not read it
      await book(`${YEAR}-02-06`, [['4.1.1.01', 'D', '77.00'], ['4.1.1.01', 'C', '77.00', { accountId: cash.id }]], { companyId: state.otherCompanyId });
      const ledger = await accountant().ledger.get({ accountId: cash.id, from: `${YEAR}-01-01`, to: `${YEAR}-12-31` });
      expect(ledger.items).toHaveLength(1);
      expect(ledger.closingBalance).toBe('100.00');
      const trial = await accountant().trialBalance.get({ toPeriod: `${YEAR}-12`, withoutMovement: true });
      expect(trial.totals.debit).toBe('100.00');
      // the other company asking for this company's account does not find it
      expect(await codeOf(fx.accounting(state.cashier, state.otherCompanyId).ledger.get({ accountId: cash.id, from: `${YEAR}-01-01`, to: `${YEAR}-12-31` }))).toBe('ACCOUNT_NOT_FOUND');
    });
  });

  describe('Trial balance', () => {
    async function story() {
      await book(`${YEAR}-01-02`, [['1.1.1.01', 'D', '1000.00'], ['3.1.1.01', 'C', '1000.00']], { type: 'OPENING' });
      await book(`${YEAR}-02-05`, [['5.2.1.01', 'D', '120.00'], ['1.1.1.01', 'C', '120.00']]);
      await book(`${YEAR}-03-10`, [['1.1.1.03', 'D', '400.00'], ['4.1.1.01', 'C', '400.00']], { origin: 'AUTOMATIC', type: 'INCOME', sourceType: 'SALE' });
    }

    it('adds the sums and balances of every level, rolled up, and balances', async () => {
      await story();
      const level5 = await accountant().trialBalance.get({ toPeriod: `${YEAR}-12`, level: 5 });
      expect(level5).toMatchObject({ fiscalYear: YEAR, fromPeriod: `${YEAR}-01`, toPeriod: `${YEAR}-12`, level: 5, balanced: true });
      expect(level5.totals).toEqual({ debit: '1520.00', credit: '1520.00', debtor: '1400.00', creditor: '1400.00' });
      const byCode = Object.fromEntries(level5.rows.map((row) => [row.code, row]));
      expect(byCode['1.1.1.01']).toMatchObject({ debit: '1000.00', credit: '120.00', debtor: '880.00', creditor: '0.00' });
      expect(byCode['1.1.1']).toMatchObject({ debit: '1400.00', credit: '120.00', debtor: '1280.00' });
      expect(byCode['3']).toMatchObject({ credit: '1000.00', creditor: '1000.00' });
      expect(level5.rows.map((row) => row.code)).not.toContain('1.1.1.02');

      for (const level of [1, 2, 3, 4]) {
        const cut = await accountant().trialBalance.get({ toPeriod: `${YEAR}-12`, level });
        expect(cut.rows.every((row) => row.level <= level)).toBe(true);
        expect(cut.totals.debit).toBe('1520.00');
        expect(cut.balanced).toBe(true);
      }
      const roots = await accountant().trialBalance.get({ toPeriod: `${YEAR}-12`, level: 1 });
      expect(roots.rows.map((row) => row.code)).toEqual(['1', '3', '4', '5']);
    });

    it('limits the sums to the months asked and lists the accounts without movement only when asked', async () => {
      await story();
      const feb = await accountant().trialBalance.get({ fromPeriod: `${YEAR}-02`, toPeriod: `${YEAR}-02`, level: 5 });
      expect(feb.totals.debit).toBe('120.00');
      expect(feb.from).toBe(`${YEAR}-02-01`);
      const withAll = await accountant().trialBalance.get({ toPeriod: `${YEAR}-12`, level: 5, withoutMovement: true });
      expect(withAll.rows.length).toBeGreaterThan(feb.rows.length);
      expect(withAll.rows.map((row) => row.code)).toContain('1.1.1.02');
    });

    it('excludes drafts and voids, and a reversed entry cancels its mirror', async () => {
      await story();
      await book(`${YEAR}-04-01`, [['1.1.1.01', 'D', '5000.00'], ['4.1.1.01', 'C', '5000.00']], { status: 'DRAFT' });
      await book(`${YEAR}-04-02`, [['1.1.1.01', 'D', '6000.00'], ['4.1.1.01', 'C', '6000.00']], { status: 'VOID' });
      // an original and its mirror: both count and cancel out
      await book(`${YEAR}-05-01`, [['1.1.1.02', 'D', '25.00'], ['4.1.1.01', 'C', '25.00']], { status: 'REVERSED' });
      await book(`${YEAR}-05-02`, [['4.1.1.01', 'D', '25.00'], ['1.1.1.02', 'C', '25.00']]);
      const report = await accountant().trialBalance.get({ toPeriod: `${YEAR}-12`, level: 5 });
      expect(report.totals.debit).toBe('1570.00');
      const petty = report.rows.find((row) => row.code === '1.1.1.02');
      expect(petty).toMatchObject({ debtor: '0.00', creditor: '0.00' });
      expect(report.balanced).toBe(true);
    });

    it('says it does not balance when the books do not', async () => {
      // the database does not check the balance of an entry that was written straight into the tables
      await book(`${YEAR}-02-05`, [['1.1.1.01', 'D', '100.00'], ['4.1.1.01', 'C', '90.00']]);
      const report = await accountant().trialBalance.get({ toPeriod: `${YEAR}-12` });
      expect(report.balanced).toBe(false);
    });

    it('refuses a range that crosses fiscal years, a backwards range and an unknown month', async () => {
      expect(await codeOf(accountant().trialBalance.get({ fromPeriod: `${PREVIOUS}-12`, toPeriod: `${YEAR}-02` }))).toBe('PERIOD_RANGE_CROSSES_FISCAL_YEAR');
      expect(await codeOf(accountant().trialBalance.get({ fromPeriod: `${YEAR}-05`, toPeriod: `${YEAR}-02` }))).toBe('RANGE_INVALID');
      expect(await codeOf(accountant().trialBalance.get({ toPeriod: `${YEAR}-13` }))).toBe('RANGE_INVALID');
      expect(await codeOf(accountant().trialBalance.get({ toPeriod: '1999-01' }))).toBe('FISCAL_YEAR_NOT_FOUND');
    });
  });

  describe('Files', () => {
    const sheetRows = async (content: Buffer, name: string): Promise<string[][]> => {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(content as never);
      const rows: string[][] = [];
      workbook.getWorksheet(name)?.eachRow((row) => rows.push((row.values as unknown[]).slice(1).map((value) => String(value ?? ''))));
      return rows;
    };

    it('writes the ledger as Excel with money as decimal text, and audits the export', async () => {
      await book(`${YEAR}-02-05`, [['1.1.1.01', 'D', '1234.50'], ['4.1.1.01', 'C', '1234.50']]);
      const accountId = (await account('1.1.1.01')).id;
      const file = await accountant().bookExporter.exportLedger({ accountId, from: `${YEAR}-01-01`, to: `${YEAR}-12-31` }, 'xlsx');
      expect(file.filename).toMatch(/^libro-mayor-1\.1\.1\.01-/);
      const rows = await sheetRows(file.content, 'Libro mayor');
      const movement = rows.find((row) => row[1] === `J-${YEAR}-0001`);
      expect(movement).toBeDefined();
      expect(movement?.slice(5)).toEqual(['1234.50', '0.00', '1234.50']);
      expect(rows.some((row) => row[2] === 'Saldo inicial')).toBe(true);
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'accounting.ledger.export' } })).toBe(1);
    });

    it('numbers the PDF pages and marks it BORRADOR while a month of the range is open, and not once they are closed', async () => {
      await book(`${YEAR}-02-05`, [['1.1.1.01', 'D', '100.00'], ['4.1.1.01', 'C', '100.00']]);
      const accountId = (await account('1.1.1.01')).id;
      const range = { accountId, from: `${YEAR}-02-01`, to: `${YEAR}-02-28` };
      const draft = await accountant().bookExporter.exportLedger(range, 'pdf');
      expect(draft.content.subarray(0, 4).toString()).toBe('%PDF');
      expect(draft.draft).toBe(true);
      expect(draft.filename).toContain('BORRADOR');
      const text = pdfText(draft.content);
      expect(text).toContain('Folio 1');
      expect(text).toContain('BORRADOR');
      expect(text).toContain('LIBRO MAYOR');

      await state.base.accountingPeriod.updateMany({ where: { companyId: state.companyId, period: `${YEAR}-02` }, data: { status: 'CLOSED' } });
      const closed = await accountant().bookExporter.exportLedger(range, 'pdf');
      expect(closed.draft).toBe(false);
      expect(pdfText(closed.content)).not.toContain('BORRADOR');
    });

    it('writes the trial balance as Excel and as PDF and audits both', async () => {
      await book(`${YEAR}-02-05`, [['1.1.1.01', 'D', '100.00'], ['4.1.1.01', 'C', '100.00']]);
      const xlsx = await accountant().bookExporter.exportTrialBalance({ toPeriod: `${YEAR}-12`, level: 3 }, 'xlsx');
      const rows = await sheetRows(xlsx.content, 'Sumas y saldos');
      expect(rows.find((row) => row[1] === 'TOTAL')?.slice(2)).toEqual(['100.00', '100.00', '100.00', '100.00']);
      expect(rows.some((row) => row[1] === 'Cuadrado')).toBe(true);
      const pdf = await accountant().bookExporter.exportTrialBalance({ toPeriod: `${YEAR}-12`, level: 3 }, 'pdf');
      expect(pdfText(pdf.content)).toContain('Folio 1');
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'accounting.trial-balance.export' } })).toBe(2);
    });

    it('refuses a format that is not xlsx or pdf', async () => {
      const accountId = (await account('1.1.1.01')).id;
      expect(await codeOf(accountant().bookExporter.exportLedger({ accountId, from: `${YEAR}-01-01`, to: `${YEAR}-12-31` }, 'csv'))).toBe('FORMAT_INVALID');
      expect(await codeOf(accountant().bookExporter.exportTrialBalance({}, 'doc'))).toBe('FORMAT_INVALID');
    });
  });
});
