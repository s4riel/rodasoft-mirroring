/**
 * Integration test of the tax returns and the calendar (HU-CON-24, 25, 26) against the real Postgres: the F-200 over a closed VAT period (refused while it is open,
 * filing posts the settlement and files the period, the credit carried over two months, paying, reopening and refusing to reopen a paid one), the F-400 against the
 * IUE credit, the IUE provision and payment, two filings racing and the isolation of tenants. The worker books the entries through its posting service.
 */
import { Decimal } from '@rodasoft/domain';
// eslint-disable-next-line @nx/enforce-module-boundaries -- this integration test drives the worker's posting service to prove the entries
import { AccountingPostingService } from '../../../../../worker/src/accounting/accounting-posting.service';
import { codeOf } from '../../sales/pos/pos.int-fixture';
import { createAccountingFixture } from '../accounting.int-fixture';
import { insertFiscalYear } from '../fiscal-years/fiscal-years.service';

const fx = createAccountingFixture('taxes');
const { state } = fx;

describe('Tax returns (integration, real Postgres)', () => {
  const worker = new AccountingPostingService(state.base as never);
  const accountant = () => fx.accounting(state.cashier);

  beforeAll(() => fx.setup(), 60_000);
  afterAll(() => fx.teardown(), 60_000);
  beforeEach(async () => {
    fx.useCompany(state.companyId);
    await fx.provision();
    await fx.setSetting('accounting.startDate', '2026-03-01');
    await state.base.company.update({ where: { id: state.companyId }, data: { nit: '1020304050' } });
  }, 60_000);
  afterEach(async () => {
    await fx.clean();
    await state.base.outboxEvent.deleteMany({ where: { companyId: state.companyId } });
  }, 60_000);

  const closePeriod = (period: string, salesTotal: string, fiscalDebit: string, purchasesTotal: string, vatCredit: string) =>
    state.base.vatPeriod.upsert({
      where: { companyId_period: { companyId: state.companyId, period } },
      create: { companyId: state.companyId, period, status: 'CLOSED', closedAt: new Date(), salesTotal, fiscalDebit, purchasesTotal, vatCredit },
      update: { status: 'CLOSED', salesTotal, fiscalDebit, purchasesTotal, vatCredit },
    });

  async function book(event: string, payload: Record<string, unknown>) {
    const outcome = await worker.handle(event, state.companyId, null, payload);
    expect({ event, status: outcome.status, why: 'code' in outcome ? `${outcome.code} ${outcome.detail ?? ''}` : '' }).toEqual({ event, status: expect.stringMatching(/^(POSTED|ALREADY_POSTED)$/), why: '' });
    return outcome;
  }

  const entryOf = (sourceId: string, sourceEvent: string) =>
    state.base.journalEntry.findFirstOrThrow({ where: { companyId: state.companyId, sourceType: 'TAX_RETURN', sourceId, sourceEvent }, include: { lines: { include: { account: true }, orderBy: { lineNo: 'asc' } } } });
  const shape = (entry: { lines: { account: { code: string }; debit: { toFixed: (n: number) => string }; credit: { toFixed: (n: number) => string } }[] }) => entry.lines.map((line) => `${line.account.code} D${line.debit.toFixed(2)} C${line.credit.toFixed(2)}`);
  const accountCode = async (role: string) => {
    const mapping = await state.base.accountMapping.findFirstOrThrow({ where: { companyId: state.companyId, role }, include: { account: true } });
    return mapping.account?.code as string;
  };
  const balanceOf = async (code: string) => {
    const lines = await state.base.journalLine.findMany({ where: { companyId: state.companyId, account: { code }, entry: { status: 'POSTED' } } });
    return lines.reduce((total, line) => total.add(Decimal.of(line.debit.toFixed(2))).sub(Decimal.of(line.credit.toFixed(2))), Decimal.zero()).toString();
  };

  describe('F-200 · IVA', () => {
    it('refuses to prepare it while the VAT period is open', async () => {
      const detail = await accountant().taxReturns.detail('F200', '2026-03');
      expect(detail).toMatchObject({ status: 'DRAFT', canFile: false });
      expect(detail.blockers).toContain('VAT_PERIOD_NOT_CLOSED');
      expect(await codeOf(accountant().taxReturns.file('F200', '2026-03', { orderNumber: '900001' }))).toBe('VAT_PERIOD_NOT_CLOSED');
    });

    it('computes the figures of a closed period, files it, posts the settlement and files the VAT period', async () => {
      await closePeriod('2026-03', '1000.00', '130.00', '500.00', '65.00');
      const draft = await accountant().taxReturns.detail('F200', '2026-03');
      expect(draft).toMatchObject({ status: 'DRAFT', canFile: true, amountToPay: '65.00', carryForward: '0.00', dueDate: '2026-04-13' });
      expect(await codeOf(accountant().taxReturns.file('F200', '2026-03', { orderNumber: '   ' }))).toBe('ORDER_NUMBER_REQUIRED');

      const filed = await accountant().taxReturns.file('F200', '2026-03', { orderNumber: '900001', date: '2026-04-10' });
      expect(filed).toMatchObject({ status: 'FILED', orderNumber: '900001', amountToPay: '65.00', canPay: true, canReopen: true });
      expect((await state.base.vatPeriod.findFirstOrThrow({ where: { companyId: state.companyId, period: '2026-03' } })).status).toBe('FILED');
      expect(await codeOf(accountant().taxReturns.file('F200', '2026-03', { orderNumber: '900002' }))).toBe('TAX_RETURN_ALREADY_FILED');

      const event = await state.base.outboxEvent.findFirstOrThrow({ where: { companyId: state.companyId, type: 'tax-return.filed' } });
      await book('tax-return.filed', event.payload as Record<string, unknown>);
      const entry = await entryOf(filed.id as string, 'tax-return.filed:1');
      expect(shape(entry)).toEqual([`${await accountCode('vat.debit')} D130.00 C0.00`, `${await accountCode('vat.credit')} D0.00 C65.00`, `${await accountCode('vat.payable')} D0.00 C65.00`]);
      expect(entry.date.toISOString().slice(0, 10)).toBe('2026-03-31');
    });

    it('carries the unused credit to the next month, which needs the previous return filed', async () => {
      await closePeriod('2026-03', '1000.00', '130.00', '2000.00', '260.00');
      await closePeriod('2026-04', '5000.00', '650.00', '1000.00', '130.00');
      const blocked = await accountant().taxReturns.detail('F200', '2026-04');
      expect(blocked.blockers).toContain('PREVIOUS_RETURN_NOT_FILED');
      expect(await codeOf(accountant().taxReturns.file('F200', '2026-04', { orderNumber: '900010' }))).toBe('PREVIOUS_RETURN_NOT_FILED');

      const march = await accountant().taxReturns.file('F200', '2026-03', { orderNumber: '900003' });
      expect(march).toMatchObject({ amountToPay: '0.00', carryForward: '130.00' });
      const april = await accountant().taxReturns.detail('F200', '2026-04');
      expect(april).toMatchObject({ canFile: true, amountToPay: '390.00', carryForward: '0.00' });
      expect(april.figures).toMatchObject({ carriedIn: '130.00', creditAvailable: '260.00', creditUsed: '260.00' });
    });

    it('pays the return from a bank account and books the payment', async () => {
      await closePeriod('2026-03', '1000.00', '130.00', '500.00', '65.00');
      const bank = await fx.newPaymentAccount('BOB');
      await accountant().taxReturns.file('F200', '2026-03', { orderNumber: '900001' });
      expect(await codeOf(accountant().taxReturns.pay('F200', '2026-03', { date: '2026-04-10', amount: '10.00', paymentAccountId: bank.id }))).toBe('TAX_PAYMENT_AMOUNT_MISMATCH');
      expect(await codeOf(accountant().taxReturns.pay('F200', '2026-03', { date: '2026-04-10', amount: '65.00' }))).toBe('TAX_PAYMENT_ACCOUNT_REQUIRED');
      const paid = await accountant().taxReturns.pay('F200', '2026-03', { date: '2026-04-10', amount: '65.00', paymentAccountId: bank.id });
      expect(paid).toMatchObject({ status: 'PAID', paidAmount: '65.00', canReopen: false, canPay: false });

      const event = await state.base.outboxEvent.findFirstOrThrow({ where: { companyId: state.companyId, type: 'tax-return.paid' } });
      await book('tax-return.paid', event.payload as Record<string, unknown>);
      const entry = await entryOf(paid.id as string, 'tax-return.paid');
      expect(shape(entry)).toEqual([`${await accountCode('vat.payable')} D65.00 C0.00`, expect.stringMatching(/ D0\.00 C65\.00$/)]);
      expect(entry.lines[1]?.bankAccountId).toBe(bank.id);
      expect(entry.date.toISOString().slice(0, 10)).toBe('2026-04-10');
    });

    it('reopens a filed return with a reason, mirrors its entry and gives the VAT period back; a paid one is final', async () => {
      await closePeriod('2026-03', '1000.00', '130.00', '500.00', '65.00');
      const filed = await accountant().taxReturns.file('F200', '2026-03', { orderNumber: '900001' });
      expect(await codeOf(accountant().taxReturns.reopen('F200', '2026-03', { reason: 'corto' }))).toBe('TAX_REASON_REQUIRED');
      // the entry of the filing must be booked before it can be mirrored
      expect(await codeOf(accountant().taxReturns.reopen('F200', '2026-03', { reason: 'Se corrige el débito fiscal' }))).toBe('TAX_ENTRY_NOT_POSTED');
      await book('tax-return.filed', { returnId: filed.id, form: 'F200', period: '2026-03', cycle: 1 });

      const reopened = await accountant().taxReturns.reopen('F200', '2026-03', { reason: 'Se corrige el débito fiscal' });
      expect(reopened).toMatchObject({ status: 'DRAFT', orderNumber: null, reopenReason: 'Se corrige el débito fiscal' });
      expect((await state.base.vatPeriod.findFirstOrThrow({ where: { companyId: state.companyId, period: '2026-03' } })).status).toBe('CLOSED');
      await book('tax-return.reopened', { returnId: filed.id, form: 'F200', period: '2026-03', cycle: 1 });
      expect(await balanceOf(await accountCode('vat.debit'))).toBe('0.00');

      // filed again, it books under a new cycle; once paid it cannot be reopened
      const bank = await fx.newPaymentAccount('BOB');
      await accountant().taxReturns.file('F200', '2026-03', { orderNumber: '900005' });
      await book('tax-return.filed', { returnId: filed.id, form: 'F200', period: '2026-03', cycle: 2 });
      await accountant().taxReturns.pay('F200', '2026-03', { date: '2026-04-10', amount: '65.00', paymentAccountId: bank.id });
      expect(await codeOf(accountant().taxReturns.reopen('F200', '2026-03', { reason: 'Ya estaba pagado' }))).toBe('TAX_RETURN_PAID');
    });

    it('lets only one of two filings at the same time win', async () => {
      await closePeriod('2026-03', '1000.00', '130.00', '500.00', '65.00');
      const results = await Promise.allSettled([accountant().taxReturns.file('F200', '2026-03', { orderNumber: 'A-1' }), accountant().taxReturns.file('F200', '2026-03', { orderNumber: 'B-2' })]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(await state.base.taxReturn.count({ where: { companyId: state.companyId, form: 'F200', period: '2026-03' } })).toBe(1);
      expect(await state.base.outboxEvent.count({ where: { companyId: state.companyId, type: 'tax-return.filed' } })).toBe(1);
    });
  });

  describe('F-400 · IT', () => {
    async function seedIueCredit(amount: string) {
      const receivable = await state.base.account.findFirstOrThrow({ where: { companyId: state.companyId, code: await accountCode('iue.receivable') } });
      const bank = await state.base.account.findFirstOrThrow({ where: { companyId: state.companyId, code: await accountCode('bank.bob') } });
      const year = await state.base.fiscalYear.findFirstOrThrow({ where: { companyId: state.companyId, year: 2026 } });
      const entry = await state.base.journalEntry.create({
        data: { companyId: state.companyId, type: 'ADJUSTMENT', date: new Date('2026-01-15T00:00:00Z'), period: '2026-01', gloss: 'IUE pagado', status: 'POSTED', number: 1, fiscalYearId: year.id, postedAt: new Date() },
      });
      await state.base.journalLine.createMany({
        data: [
          { companyId: state.companyId, entryId: entry.id, lineNo: 1, accountId: receivable.id, debit: amount, credit: '0.00' },
          { companyId: state.companyId, entryId: entry.id, lineNo: 2, accountId: bank.id, debit: '0.00', credit: amount },
        ],
      });
    }

    it('charges the IT on the income of the month and pays it in full when there is no IUE credit', async () => {
      await closePeriod('2026-03', '10000.00', '1300.00', '0.00', '0.00');
      const draft = await accountant().taxReturns.detail('F400', '2026-03');
      expect(draft).toMatchObject({ canFile: true, amountToPay: '300.00' });
      const filed = await accountant().taxReturns.file('F400', '2026-03', { orderNumber: '700001' });
      expect(filed.figures).toMatchObject({ itDue: '300.00', iueCompensated: '0.00' });
      // nothing to settle in the books: the IT was accrued by each sale
      expect(await state.base.outboxEvent.count({ where: { companyId: state.companyId, type: 'tax-return.filed' } })).toBe(0);
    });

    it('offsets the IT with the IUE credit and books the compensation', async () => {
      await seedIueCredit('100.00');
      await closePeriod('2026-03', '10000.00', '1300.00', '0.00', '0.00');
      const draft = await accountant().taxReturns.detail('F400', '2026-03');
      expect(draft.figures).toMatchObject({ itDue: '300.00', iueAvailable: '100.00', iueCompensated: '100.00' });
      expect(draft.amountToPay).toBe('200.00');
      const filed = await accountant().taxReturns.file('F400', '2026-03', { orderNumber: '700002' });
      const event = await state.base.outboxEvent.findFirstOrThrow({ where: { companyId: state.companyId, type: 'tax-return.filed' } });
      await book('tax-return.filed', event.payload as Record<string, unknown>);
      expect(shape(await entryOf(filed.id as string, 'tax-return.filed:1'))).toEqual([`${await accountCode('it.payable')} D100.00 C0.00`, `${await accountCode('iue.receivable')} D0.00 C100.00`]);
      expect(await balanceOf(await accountCode('iue.receivable'))).toBe('0.00');
    });
  });

  describe('F-500 · IUE', () => {
    it('provisions the IUE of the year, files it and pays it, turning the payment into credit', async () => {
      const bank = await fx.newPaymentAccount('BOB');
      // the F-500 of 2026 is paid in 2027
      await insertFiscalYear(state.base as never, state.companyId, '12-31', 2027);
      await accountant().taxReturns.update('F500', '2026', { adjustments: [{ description: 'Gastos no deducibles', amount: '1000.00' }] });
      expect(await codeOf(accountant().taxReturns.file('F500', '2026', { orderNumber: '500001' }))).toBe('IUE_PROVISION_REQUIRED');

      const provisioned = await accountant().taxReturns.provision('2026');
      expect(provisioned).toMatchObject({ provisionAmount: '250.00', amountToPay: '250.00', canEdit: false });
      expect(await codeOf(accountant().taxReturns.provision('2026'))).toBe('IUE_PROVISION_EXISTS');
      const provisionEvent = await state.base.outboxEvent.findFirstOrThrow({ where: { companyId: state.companyId, type: 'iue.provisioned' } });
      await book('iue.provisioned', provisionEvent.payload as Record<string, unknown>);
      const provision = await entryOf(provisioned.id as string, 'iue.provisioned');
      expect(shape(provision)).toEqual([`${await accountCode('iue.expense')} D250.00 C0.00`, `${await accountCode('iue.payable')} D0.00 C250.00`]);
      expect(provision.date.toISOString().slice(0, 10)).toBe('2026-12-31');

      const filed = await accountant().taxReturns.file('F500', '2026', { orderNumber: '500001' });
      expect(filed.status).toBe('FILED');
      const paid = await accountant().taxReturns.pay('F500', '2026', { date: '2027-04-20', amount: '250.00', paymentAccountId: bank.id });
      expect(paid.status).toBe('PAID');
      const paidEvent = await state.base.outboxEvent.findFirstOrThrow({ where: { companyId: state.companyId, type: 'tax-return.paid' } });
      await book('tax-return.paid', paidEvent.payload as Record<string, unknown>);
      const payment = await entryOf(paid.id as string, 'tax-return.paid');
      expect(shape(payment)).toEqual([`${await accountCode('iue.payable')} D250.00 C0.00`, expect.stringMatching(/ D0\.00 C250\.00$/), `${await accountCode('iue.receivable')} D250.00 C0.00`, `${await accountCode('iue.compensation')} D0.00 C250.00`]);
      expect(await balanceOf(await accountCode('iue.payable'))).toBe('0.00');
    });
  });

  describe('calendar and F-608', () => {
    it('lists every obligation of the year with its due date from the NIT and shows a paid one as paid', async () => {
      await closePeriod('2026-03', '1000.00', '130.00', '500.00', '65.00');
      const bank = await fx.newPaymentAccount('BOB');
      await accountant().taxReturns.file('F200', '2026-03', { orderNumber: '900001' });
      await accountant().taxReturns.pay('F200', '2026-03', { date: '2026-04-10', amount: '65.00', paymentAccountId: bank.id });
      const calendar = await accountant().taxCalendar.calendar(2026);
      const march = calendar.items.find((item) => item.form === 'F200' && item.period === '2026-03');
      expect(march).toMatchObject({ dueDate: '2026-04-13', status: 'PAID', state: 'PAID' });
      expect(calendar.items.find((item) => item.form === 'F500' && item.period === '2026')?.dueDate).toBe('2027-04-30');
    });

    it('records the typed amount of the F-608 and files it without any entry', async () => {
      await accountant().taxReturns.update('F608', '2026-03', { manualAmount: '120.00' });
      const filed = await accountant().taxReturns.file('F608', '2026-03', { orderNumber: '608001' });
      expect(filed).toMatchObject({ status: 'FILED', amountToPay: '120.00' });
      expect(await state.base.outboxEvent.count({ where: { companyId: state.companyId, type: 'tax-return.filed' } })).toBe(0);
    });

    it('refuses an unknown form and a period that does not belong to it', async () => {
      expect(await codeOf(accountant().taxReturns.detail('F999', '2026-03'))).toBe('TAX_FORM_UNKNOWN');
      expect(await codeOf(accountant().taxReturns.detail('F500', '2026-03'))).toBe('TAX_FORM_UNKNOWN');
    });
  });

  describe('isolation', () => {
    it('does not show a return of one company to another', async () => {
      await closePeriod('2026-03', '1000.00', '130.00', '500.00', '65.00');
      await accountant().taxReturns.file('F200', '2026-03', { orderNumber: '900001' });
      fx.useCompany(state.otherCompanyId);
      await state.base.company.update({ where: { id: state.otherCompanyId }, data: { nit: '9988776655' } });
      const other = fx.accounting(state.other, state.otherCompanyId);
      expect((await other.taxReturns.detail('F200', '2026-03')).status).toBe('DRAFT');
      expect((await other.taxCalendar.calendar(2026)).items.find((item) => item.form === 'F200' && item.period === '2026-03')?.status).toBe('DRAFT');
    });
  });
});
