/**
 * Integration test of the vouchers (HU-CON-10, 11, 12) against the real Postgres: the manual voucher lifecycle, every validation code, gap-free numbering
 * under concurrency and rollback, reversal, copy, void, attachments, the journal book filters and its Excel / PDF export.
 */
import { laPazToday } from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { createAccountingFixture } from '../accounting.int-fixture';

const fx = createAccountingFixture('entries');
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

describe('Vouchers (integration, real Postgres)', () => {
  beforeAll(() => fx.setup());
  afterAll(() => fx.teardown());
  beforeEach(async () => {
    fx.useCompany(state.companyId);
    await fx.provision();
  });
  afterEach(() => fx.clean());

  const account = async (code: string) => state.base.account.findFirstOrThrow({ where: { companyId: state.companyId, code } });

  /** An Egreso: cash credited, an expense debited. */
  async function draft(amount = '100.00', type: 'EXPENSE' | 'INCOME' | 'TRANSFER' = 'EXPENSE', date = today()) {
    const cash = await account('1.1.1.01');
    const other = await account('1.1.1.02');
    return accountant().entries.create({
      type,
      date,
      gloss: 'Pago de prueba',
      lines: [
        { accountId: other.id, debit: amount, credit: '0.00' },
        { accountId: cash.id, debit: '0.00', credit: amount },
      ],
    });
  }

  it('saves a draft without a number and posts it with I/E/T numbering per type and fiscal year', async () => {
    const created = await draft();
    expect(created).toMatchObject({ status: 'DRAFT', number: null, origin: 'MANUAL' });
    const posted = await accountant().posting.post(created.id);
    const year = new Date().getUTCFullYear();
    expect(posted.status).toBe('POSTED');
    expect(posted.number).toMatch(new RegExp(`^E-${year}-0001$`));
    const second = await accountant().posting.post((await draft('50.00')).id);
    expect(second.number).toMatch(/-0002$/);
    const income = await accountant().posting.post((await draft('50.00', 'INCOME')).id);
    expect(income.number).toMatch(/^I-\d{4}-0001$/);
  });

  it.each([
    ['ENTRY_EMPTY', async () => accountant().entries.create({ type: 'EXPENSE', date: today(), gloss: 'x', lines: [] }).then((e) => accountant().posting.post(e.id))],
    ['ENTRY_TYPE_NOT_MANUAL', async () => accountant().entries.create({ type: 'ADJUSTMENT' as never, date: today(), gloss: 'x', lines: [] })],
    ['ENTRY_DATE_INVALID', async () => accountant().entries.create({ type: 'EXPENSE', date: '2026-02-31', gloss: 'x', lines: [] })],
  ])('rejects with %s', async (code, run) => {
    expect(await codeOf(run())).toBe(code);
  });

  it('refuses to post an unbalanced entry', async () => {
    const cash = await account('1.1.1.01');
    const other = await account('1.1.1.02');
    const created = await accountant().entries.create({
      type: 'EXPENSE',
      date: today(),
      gloss: 'Descuadrado',
      lines: [
        { accountId: other.id, debit: '100.00', credit: '0.00' },
        { accountId: cash.id, debit: '0.00', credit: '90.00' },
      ],
    });
    expect(await codeOf(accountant().posting.post(created.id))).toBe('ENTRY_NOT_BALANCED');
    expect((await state.base.journalEntry.findUniqueOrThrow({ where: { id: created.id } })).status).toBe('DRAFT');
  });

  it('refuses a parent (non-postable) account', async () => {
    const parent = await account('1.1.1');
    const cash = await account('1.1.1.01');
    expect(
      await codeOf(
        accountant().entries.create({
          type: 'EXPENSE',
          date: today(),
          gloss: 'x',
          lines: [
            { accountId: parent.id, debit: '10.00', credit: '0.00' },
            { accountId: cash.id, debit: '0.00', credit: '10.00' },
          ],
        }),
      ),
    ).toBeDefined();
  });

  it('does not let a posted entry be edited, and a stale edit is refused', async () => {
    const created = await draft();
    const cash = await account('1.1.1.01');
    const other = await account('1.1.1.02');
    const body = { type: 'EXPENSE' as const, date: today(), gloss: 'Editado', lines: [{ accountId: other.id, debit: '5.00', credit: '0.00' }, { accountId: cash.id, debit: '0.00', credit: '5.00' }] };
    expect(await codeOf(accountant().entries.update(created.id, { ...body, expectedUpdatedAt: '2020-01-01T00:00:00.000Z' }))).toBe('STALE_UPDATE');
    const updated = await accountant().entries.update(created.id, { ...body, expectedUpdatedAt: created.updatedAt });
    expect(updated.gloss).toBe('Editado');
    await accountant().posting.post(created.id);
    expect(await codeOf(accountant().entries.update(created.id, { ...body, expectedUpdatedAt: updated.updatedAt }))).toBe('ENTRY_NOT_EDITABLE');
  });

  it('numbers 20 concurrent postings without gaps or repeats', async () => {
    const drafts = await Promise.all(Array.from({ length: 20 }, () => draft('10.00')));
    const posted = await Promise.all(drafts.map((entry) => accountant().posting.post(entry.id)));
    const numbers = posted.map((entry) => Number((entry.number ?? '').split('-')[2])).sort((a, b) => a - b);
    expect(numbers).toEqual(Array.from({ length: 20 }, (_, index) => index + 1));
  });

  it('gives the number back when the posting transaction rolls back', async () => {
    const first = await draft();
    // a draft that fails at posting (unbalanced after a direct edit) must not burn a number
    const bad = await draft('10.00');
    await state.base.journalLine.updateMany({ where: { entryId: bad.id, credit: { gt: 0 } }, data: { credit: '1.00' } });
    expect(await codeOf(accountant().posting.post(bad.id))).toBe('ENTRY_NOT_BALANCED');
    const posted = await accountant().posting.post(first.id);
    expect(posted.number).toMatch(/-0001$/);
  });

  it('reverses a posted entry with a mirror, links both, and refuses a second reversal', async () => {
    const posted = await accountant().posting.post((await draft('80.00')).id);
    expect(await codeOf(accountant().posting.reverse(posted.id, { reason: 'corto' }))).toBe('REVERSAL_REASON_REQUIRED');
    const mirror = await accountant().posting.reverse(posted.id, { reason: 'Error en el monto pagado' });
    expect(mirror).toMatchObject({ status: 'POSTED', reversalReason: 'Error en el monto pagado' });
    expect(mirror.reversalOf?.id).toBe(posted.id);
    expect(mirror.lines.map((line) => [line.debit, line.credit])).toEqual([['0.00', '80.00'], ['80.00', '0.00']]);
    const original = await accountant().entries.get(posted.id);
    expect(original.status).toBe('REVERSED');
    expect(original.reversedBy?.id).toBe(mirror.id);
    expect(await codeOf(accountant().posting.reverse(posted.id, { reason: 'Otra vez el mismo' }))).toBe('ENTRY_ALREADY_REVERSED');
  });

  it('copies an entry as a new draft dated today, and voids only drafts', async () => {
    const posted = await accountant().posting.post((await draft('30.00')).id);
    const copy = await accountant().entries.copy(posted.id);
    expect(copy).toMatchObject({ status: 'DRAFT', number: null, date: today(), total: '30.00' });
    const voided = await accountant().entries.void(copy.id, { reason: 'Duplicado por error' });
    expect(voided.status).toBe('VOID');
    expect(await codeOf(accountant().entries.void(posted.id, {}))).toBeDefined();
  });

  it('attaches files only to drafts and validates the type', async () => {
    const created = await draft();
    const pdf = { buffer: Buffer.from('%PDF-1.4 test'), originalname: 'soporte.pdf' };
    const item = await accountant().attachments.upload(created.id, pdf);
    expect(item.name).toBe('soporte.pdf');
    expect((await accountant().attachments.list(created.id)).length).toBe(1);
    expect(await codeOf(accountant().attachments.upload(created.id, { buffer: Buffer.from('MZ not allowed'), originalname: 'virus.exe' }))).toBe('ATTACHMENT_TYPE_NOT_ALLOWED');
    const file = await accountant().attachments.download(created.id, item.id);
    expect(file.content.toString()).toContain('%PDF');
    await accountant().attachments.remove(created.id, item.id);
    expect((await accountant().attachments.list(created.id)).length).toBe(0);
    await accountant().posting.post(created.id);
    expect(await codeOf(accountant().attachments.upload(created.id, pdf))).toBe('ENTRY_NOT_DRAFT');
  });

  it('filters the journal book and sums every match', async () => {
    await accountant().posting.post((await draft('100.00')).id);
    await accountant().posting.post((await draft('40.00', 'INCOME')).id);
    await draft('7.00');
    const all = await accountant().entries.list({});
    expect(all.total).toBe(3);
    // the draft is listed but not summed: only what is booked counts
    expect(all.totals).toEqual({ debit: '140.00', credit: '140.00' });
    const posted = await accountant().entries.list({ status: 'POSTED' });
    expect(posted.total).toBe(2);
    expect(posted.totals).toEqual({ debit: '140.00', credit: '140.00' });
    expect((await accountant().entries.list({ type: 'INCOME' })).total).toBe(1);
    const cash = await account('1.1.1.01');
    expect((await accountant().entries.list({ accountId: cash.id, status: 'POSTED' })).total).toBe(2);
  });

  it('does not post or edit the opening entry through the generic voucher endpoints', async () => {
    const cash = await account('1.1.1.01');
    const capital = await account('3.1.1.01');
    const saved = await accountant().opening.save({
      date: today(),
      lines: [
        { accountId: cash.id, debit: '500.00', credit: '0.00' },
        { accountId: capital.id, debit: '0.00', credit: '500.00' },
      ],
    });
    const id = (saved.entry as { id: string }).id;
    expect(await codeOf(accountant().posting.post(id))).toBe('ENTRY_TYPE_NOT_MANUAL');
    expect(await codeOf(accountant().entries.update(id, { type: 'TRANSFER', date: today(), gloss: 'x', lines: [], expectedUpdatedAt: (saved.entry as { updatedAt: string }).updatedAt }))).toBe('ENTRY_TYPE_NOT_MANUAL');
  });

  it('exports the journal to Excel and to PDF with the folio', async () => {
    await accountant().posting.post((await draft('100.00')).id);
    const xlsx = await accountant().exporter.export({ status: 'POSTED' }, 'xlsx');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(xlsx.content as never);
    expect(workbook.worksheets[0]?.rowCount).toBeGreaterThan(2);
    const pdf = await accountant().exporter.export({ status: 'POSTED' }, 'pdf');
    expect(pdf.content.subarray(0, 4).toString()).toBe('%PDF');
    expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'accounting.journal.export' } })).toBe(2);
  });

  it('keeps one company away from the entries of the other', async () => {
    const created = await draft();
    fx.useCompany(state.otherCompanyId);
    const other = fx.accounting(state.cashier, state.otherCompanyId);
    expect(await codeOf(other.entries.get(created.id))).toBe('ENTRY_NOT_FOUND');
  });
});
