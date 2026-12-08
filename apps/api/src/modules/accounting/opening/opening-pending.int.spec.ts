/**
 * Integration test of the opening entry (HU-CON-13) and the "En espera" inbox (HU-CON-02) against the real Postgres.
 */
import { laPazToday } from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { createAccountingFixture } from '../accounting.int-fixture';

const fx = createAccountingFixture('opening');
const { state } = fx;
const accountant = () => fx.accounting(state.cashier);
const today = () => laPazToday(new Date());

const codeOf = async (promise: Promise<unknown>): Promise<string | undefined> => {
  try {
    await promise;
  } catch (error) {
    return ((error as { getResponse?: () => { code?: string } }).getResponse?.() ?? {}).code;
  }
  return undefined;
};

const sheet = async (rows: string[][]) => {
  const workbook = new ExcelJS.Workbook();
  const ws = workbook.addWorksheet('Apertura');
  ws.addRow(['Código de cuenta', 'Debe', 'Haber', 'NIT / código']);
  for (const row of rows) ws.addRow(row);
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  return { buffer, size: buffer.length, originalname: 'apertura.xlsx' };
};

describe('Opening entry and pending postings (integration, real Postgres)', () => {
  beforeAll(() => fx.setup());
  afterAll(() => fx.teardown());
  beforeEach(async () => {
    fx.useCompany(state.companyId);
    await fx.provision();
  });
  afterEach(() => fx.clean());

  const account = async (code: string) => state.base.account.findFirstOrThrow({ where: { companyId: state.companyId, code } });
  const startDate = async () => (await state.base.companySetting.findFirst({ where: { companyId: state.companyId, key: 'accounting.startDate' } }))?.value;

  it('posts the balanced opening entry as A-YYYY-0001 and sets the accounting start date', async () => {
    const cash = await account('1.1.1.01');
    const capital = await account('3.1.1.01');
    await accountant().opening.save({
      date: today(),
      lines: [
        { accountId: cash.id, debit: '1000.00', credit: '0.00' },
        { accountId: capital.id, debit: '0.00', credit: '1000.00' },
      ],
    });
    const result = await accountant().opening.post();
    expect(result.entry).toMatchObject({ type: 'OPENING', status: 'POSTED' });
    expect(result.entry?.number).toMatch(/^A-\d{4}-0001$/);
    expect(result.startDate).toBe(today());
    expect(await startDate()).toBe(today());
    expect(await codeOf(accountant().opening.post())).toBe('OPENING_ENTRY_EXISTS');
    expect(await codeOf(accountant().opening.save({ date: today(), lines: [] }))).toBe('OPENING_ENTRY_EXISTS');
  });

  it('retries the documents that waited for the opening entry when it is posted', async () => {
    const cash = await account('1.1.1.01');
    const capital = await account('3.1.1.01');
    const row = (reasonCode: string) =>
      state.base.pendingPosting.create({
        data: { companyId: state.companyId, outboxId: `${Date.now()}${Math.floor(Math.random() * 100000)}`, event: 'sale.completed', payload: {}, sourceType: 'SALE', sourceId: '00000000-0000-4000-8000-000000000002', reasonCode, lastAttemptAt: new Date() },
      });
    const parked = await row('OPENING_NOT_POSTED');
    const other = await row('MAPPING_MISSING');
    await accountant().opening.save({
      date: today(),
      lines: [
        { accountId: cash.id, debit: '1000.00', credit: '0.00' },
        { accountId: capital.id, debit: '0.00', credit: '1000.00' },
      ],
    });
    await accountant().opening.post();
    const events = await state.base.outboxEvent.findMany({ where: { type: 'entry.generate', companyId: state.companyId } });
    expect(events.map((event) => (event.payload as { pendingPostingId: string }).pendingPostingId)).toEqual([parked.id]);
    expect(other.id).not.toBe(parked.id);
    await state.base.outboxEvent.deleteMany({ where: { type: 'entry.generate', companyId: state.companyId } });
  });

  it('refuses to post an unbalanced opening entry', async () => {
    const cash = await account('1.1.1.01');
    const capital = await account('3.1.1.01');
    await accountant().opening.save({
      date: today(),
      lines: [
        { accountId: cash.id, debit: '1000.00', credit: '0.00' },
        { accountId: capital.id, debit: '0.00', credit: '900.00' },
      ],
    });
    expect(await codeOf(accountant().opening.post())).toBe('ENTRY_NOT_BALANCED');
    expect(await startDate()).toBeUndefined();
  });

  it('refuses it when another voucher was already posted in the fiscal year', async () => {
    const cash = await account('1.1.1.01');
    const capital = await account('3.1.1.01');
    const other = await account('1.1.1.02');
    const entry = await accountant().entries.create({
      type: 'EXPENSE',
      date: today(),
      gloss: 'Previo',
      lines: [
        { accountId: other.id, debit: '5.00', credit: '0.00' },
        { accountId: cash.id, debit: '0.00', credit: '5.00' },
      ],
    });
    await accountant().posting.post(entry.id);
    await accountant().opening.save({
      date: today(),
      lines: [
        { accountId: cash.id, debit: '10.00', credit: '0.00' },
        { accountId: capital.id, debit: '0.00', credit: '10.00' },
      ],
    });
    expect(await codeOf(accountant().opening.post())).toBe('OPENING_ENTRY_NOT_FIRST');
  });

  it('imports from Excel: a dry run reports row errors and writes nothing', async () => {
    const dry = await accountant().opening.importFile(await sheet([['1.1.1.01', '500', '0'], ['9.9.9.99', '0', '500']]), { dryRun: true });
    expect(dry.errors).toEqual([{ row: 2, code: 'ACCOUNT_NOT_FOUND', value: '9.9.9.99' }]);
    expect((await accountant().opening.get()).entry).toBeNull();
    const real = await accountant().opening.importFile(await sheet([['1.1.1.01', '500', '0'], ['3.1.1.01', '0', '500']]), { dryRun: false, date: today() });
    expect(real.errors).toEqual([]);
    expect(real.entry?.status).toBe('DRAFT');
    expect(real.entry?.lines.length).toBe(2);
  });

  describe('pending postings', () => {
    const waiting = () =>
      state.base.pendingPosting.create({
        data: {
          companyId: state.companyId,
          outboxId: `${Date.now()}${Math.floor(Math.random() * 1000)}`,
          event: 'sale.completed',
          payload: {},
          sourceType: 'SALE',
          sourceId: '00000000-0000-4000-8000-000000000001',
          sourceNumber: 'V-1',
          sourceDate: new Date(),
          reasonCode: 'MAPPING_MISSING',
          reasonDetail: 'sales.revenue',
          attempts: 1,
          lastAttemptAt: new Date(),
        },
      });

    it('lists the waiting events with their count', async () => {
      await waiting();
      const list = await accountant().pending.list();
      expect(list.waiting).toBe(1);
      expect(list.items[0]).toMatchObject({ reasonCode: 'MAPPING_MISSING', status: 'WAITING' });
    });

    it('retry publishes entry.generate once per attempt', async () => {
      const row = await waiting();
      await accountant().pending.retry(row.id);
      await accountant().pending.retry(row.id);
      const events = await state.base.outboxEvent.findMany({ where: { type: 'entry.generate', companyId: state.companyId } });
      expect(events.length).toBe(1);
      await state.base.outboxEvent.deleteMany({ where: { type: 'entry.generate', companyId: state.companyId } });
    });

    it('dismiss needs a reason and closes the item; a dismissed item cannot be retried', async () => {
      const row = await waiting();
      expect(await codeOf(accountant().pending.dismiss(row.id, 'corto'))).toBe('DISMISS_REASON_REQUIRED');
      await accountant().pending.dismiss(row.id, 'Documento de prueba sin efecto contable');
      expect((await accountant().pending.list()).waiting).toBe(0);
      expect(await codeOf(accountant().pending.retry(row.id))).toBe('PENDING_POSTING_NOT_WAITING');
    });
  });
});
