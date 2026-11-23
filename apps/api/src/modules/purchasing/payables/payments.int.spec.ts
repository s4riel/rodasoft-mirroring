/**
 * Integration test of the supplier payments and the payables (HU-COM-06, 20) against the real Postgres: paying and scheduling, the
 * balance that only a paid payment lowers, what refuses a payment (currency, account, excess, partial amounts), the outbox event,
 * the concurrency of two payments of the same invoice, the payables list with its aging, the supplier statement and balances, the
 * export, and tenant isolation.
 */
import { addDays } from './payments.int-helpers';
import { codeOf } from '../../sales/pos/pos.int-fixture';
import { createPurchasingFixture, KNOWN_NIT } from '../purchasing.int-fixture';

const fx = createPurchasingFixture('payments');
const { state } = fx;

const todayIso = () => new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);
const knownNit = (n: number) => `${KNOWN_NIT.slice(0, 6)}${String(5000 + n)}`;

describe('Supplier payments and payables (integration, real Postgres)', () => {
  beforeAll(() => fx.setup(), 60_000);
  afterAll(() => fx.teardown());
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(() => fx.clean());

  const accountant = () => fx.as(state.cashier, { permissions: ['purchasing.invoices.record', 'purchasing.invoices.view', 'purchasing.payments.manage', 'purchasing.payables.view'] });
  let seq = 0;

  const supplier = async (overrides: Record<string, unknown> = {}) => {
    seq += 1;
    return state.base.supplier.create({
      data: {
        companyId: state.companyId,
        code: `PR-P${seq}`,
        name: `Proveedor ${seq}`,
        origin: 'DOMESTIC',
        nit: knownNit(seq),
        nitStatus: 'VERIFIED',
        currency: 'BOB',
        paymentTermDays: 30,
        createdById: state.cashier.userId,
        ...overrides,
      },
    });
  };

  const account = (overrides: Record<string, unknown> = {}) =>
    state.base.paymentAccount.create({ data: { companyId: state.companyId, name: 'Cuenta principal', bankName: 'Banco Unión', accountNumber: '10000045211234', currency: 'BOB', ...overrides } });

  /** A registered invoice of a supplier, dated `daysAgo` days ago. */
  const invoice = async (supplierId: string, opts: { total?: string; currency?: 'BOB' | 'USD'; daysAgo?: number; number?: string } = {}) => {
    seq += 1;
    const created = await accountant().invoiceRegistration.create({
      supplierId,
      invoiceNumber: opts.number ?? `F-${seq}`,
      authorizationCode: '3004005001',
      date: addDays(todayIso(), -(opts.daysAgo ?? 0)),
      currency: opts.currency ?? 'BOB',
      total: opts.total ?? '1000.00',
      withVatCredit: false,
      draft: false,
    });
    return created;
  };

  const payBody = async (invoices: { id: string; amount: string }[], overrides: Record<string, unknown> = {}) => ({
    supplierId: (await state.base.purchaseInvoice.findFirstOrThrow({ where: { id: invoices[0].id } })).supplierId,
    date: todayIso(),
    paymentAccountId: (await account()).id,
    method: 'TRANSFER' as const,
    reference: 'TRF-001',
    allocations: invoices.map((entry) => ({ invoiceId: entry.id, amount: entry.amount })),
    schedule: false,
    ...overrides,
  });

  describe('paying (HU-COM-06)', () => {
    it('registers PG-0001 as PAID, lowers the balance and publishes the event', async () => {
      const sup = await supplier();
      const a = await invoice(sup.id, { total: '1000.00' });
      const b = await invoice(sup.id, { total: '500.00' });
      const payment = await accountant().payments.create(await payBody([{ id: a.id, amount: '1000.00' }, { id: b.id, amount: '200.00' }]));
      expect(payment).toMatchObject({ number: 'PG-0001', status: 'PAID', currency: 'BOB', exchangeRate: '1.0000', method: 'TRANSFER', reference: 'TRF-001', total: '1200.00', canPay: false, canCancel: false });
      expect(payment.account).toMatchObject({ name: 'Cuenta principal', bankName: 'Banco Unión', accountLabel: '···1234' });
      expect(payment.lines).toEqual([
        expect.objectContaining({ invoiceNumber: a.invoiceNumber, amount: '1000.00' }),
        expect.objectContaining({ invoiceNumber: b.invoiceNumber, amount: '200.00' }),
      ].sort(() => 0));
      expect(payment.paidAt).not.toBeNull();

      const rows = (await accountant().payables.list({})).items;
      expect(rows.map((row) => [row.invoiceNumber, row.balance, row.status])).toEqual([[b.invoiceNumber, '300.00', 'CURRENT']]);
      const event = await state.base.outboxEvent.findFirstOrThrow({ where: { companyId: state.companyId, type: 'supplier-payment.paid' } });
      expect(event.payload).toMatchObject({ paymentId: payment.id, number: 'PG-0001', total: '1200.00', currency: 'BOB' });
      const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'purchasing.payment.pay', entityId: payment.id } });
      expect(audit.after).toMatchObject({ number: 'PG-0001', status: 'PAID', total: '1200.00', invoices: 2 });
    });

    it('lets an observed invoice be paid', async () => {
      const observed = await supplier({ nit: '9991234567', nitStatus: 'OBSERVED' });
      const inv = await invoice(observed.id, { total: '300.00' });
      expect(inv.status).toBe('OBSERVED');
      await expect(accountant().payments.create(await payBody([{ id: inv.id, amount: '300.00' }]))).resolves.toMatchObject({ status: 'PAID' });
      expect((await accountant().payables.list({ status: 'PAID' })).items.map((row) => row.invoiceNumber)).toEqual([inv.invoiceNumber]);
    });

    it('a scheduled payment lowers nothing until it is paid, and can be cancelled', async () => {
      const sup = await supplier();
      const a = await invoice(sup.id);
      const scheduled = await accountant().payments.create(await payBody([{ id: a.id, amount: '1000.00' }], { schedule: true }));
      expect(scheduled).toMatchObject({ status: 'SCHEDULED', paidAt: null, canPay: true, canCancel: true });
      expect((await accountant().payables.list({})).items[0].balance).toBe('1000.00');
      expect(await state.base.outboxEvent.count({ where: { companyId: state.companyId, type: 'supplier-payment.paid' } })).toBe(0);

      const paid = await accountant().payments.pay(scheduled.id, scheduled.updatedAt);
      expect(paid).toMatchObject({ status: 'PAID', canPay: false });
      expect((await accountant().payables.list({})).items).toEqual([]);
      expect(await state.base.outboxEvent.count({ where: { companyId: state.companyId, type: 'supplier-payment.paid' } })).toBe(1);

      const other = await invoice(sup.id, { number: 'F-X' });
      const second = await accountant().payments.create(await payBody([{ id: other.id, amount: '1000.00' }], { schedule: true }));
      const cancelled = await accountant().payments.cancel(second.id, second.updatedAt);
      expect(cancelled).toMatchObject({ status: 'CANCELLED', cancelledAt: expect.any(String) });
      expect((await accountant().payables.list({})).items[0].balance).toBe('1000.00');
      await expect(codeOf(accountant().payments.pay(second.id, cancelled.updatedAt))).resolves.toBe('INVALID_TRANSITION');
      await expect(codeOf(accountant().payments.cancel(paid.id, paid.updatedAt))).resolves.toBe('INVALID_TRANSITION');
      await expect(codeOf(accountant().payments.pay(second.id, '2020-01-01T00:00:00.000Z'))).resolves.toBe('SUPPLIER_PAYMENT_MODIFIED');
    });

    it('checks the balance again when a scheduled payment is paid', async () => {
      const sup = await supplier();
      const a = await invoice(sup.id);
      const first = await accountant().payments.create(await payBody([{ id: a.id, amount: '700.00' }], { schedule: true }));
      const second = await accountant().payments.create(await payBody([{ id: a.id, amount: '700.00' }], { schedule: true }));
      await accountant().payments.pay(first.id, first.updatedAt);
      // 300 is left: the second one no longer fits
      await expect(codeOf(accountant().payments.pay(second.id, second.updatedAt))).resolves.toBe('SUPPLIER_PAYMENT_EXCEEDS_BALANCE');
    });

    it('refuses more than is owed, and partial amounts when the company does not allow them', async () => {
      const sup = await supplier();
      const a = await invoice(sup.id);
      await expect(codeOf(accountant().payments.create(await payBody([{ id: a.id, amount: '1000.01' }])))).resolves.toBe('SUPPLIER_PAYMENT_EXCEEDS_BALANCE');
      await fx.setSetting('purchasing.allowPartialPayments', false);
      await expect(codeOf(accountant().payments.create(await payBody([{ id: a.id, amount: '400.00' }])))).resolves.toBe('SUPPLIER_PAYMENT_PARTIAL_NOT_ALLOWED');
      await expect(accountant().payments.create(await payBody([{ id: a.id, amount: '1000.00' }]))).resolves.toMatchObject({ status: 'PAID' });
      expect(await state.base.supplierPayment.count({ where: { companyId: state.companyId } })).toBe(1);
    });

    it('refuses an inactive account, an account of another currency and documents of two currencies', async () => {
      const sup = await supplier();
      const bob = await invoice(sup.id);
      const usd = await invoice(sup.id, { currency: 'USD', total: '100.00' });
      const inactive = await account({ status: 'INACTIVE' });
      await expect(codeOf(accountant().payments.create(await payBody([{ id: bob.id, amount: '10.00' }], { paymentAccountId: inactive.id })))).resolves.toBe('PAYMENT_ACCOUNT_INACTIVE');
      const dollars = await account({ name: 'Cuenta USD', currency: 'USD' });
      await expect(codeOf(accountant().payments.create(await payBody([{ id: bob.id, amount: '10.00' }], { paymentAccountId: dollars.id })))).resolves.toBe('SUPPLIER_PAYMENT_CURRENCY_MISMATCH');
      await expect(codeOf(accountant().payments.create(await payBody([{ id: bob.id, amount: '10.00' }, { id: usd.id, amount: '10.00' }])))).resolves.toBe('SUPPLIER_PAYMENT_CURRENCY_MISMATCH');
      await expect(codeOf(accountant().payments.create(await payBody([{ id: bob.id, amount: '10.00' }], { paymentAccountId: '00000000-0000-7000-8000-000000000000' })))).resolves.toBe('PAYMENT_ACCOUNT_NOT_FOUND');
      // a USD payment from a USD account takes the rate of the day
      await fx.setSetting('purchasing.usdExchangeRate', '6.9600');
      await expect(accountant().payments.create(await payBody([{ id: usd.id, amount: '100.00' }], { paymentAccountId: dollars.id }))).resolves.toMatchObject({ currency: 'USD', exchangeRate: '6.9600', total: '100.00' });
    });

    it('refuses invoices that are not the supplier\'s, drafts, no allocations, repeated invoices and bad dates', async () => {
      const sup = await supplier();
      const other = await supplier();
      const mine = await invoice(sup.id);
      const theirs = await invoice(other.id);
      const draft = await accountant().invoiceRegistration.create({ supplierId: sup.id, invoiceNumber: 'D-1', authorizationCode: '1', date: todayIso(), currency: 'BOB', total: '10.00', withVatCredit: false, draft: true });
      const body = await payBody([{ id: mine.id, amount: '10.00' }]);
      await expect(codeOf(accountant().payments.create({ ...body, allocations: [{ invoiceId: theirs.id, amount: '10.00' }] }))).resolves.toBe('SUPPLIER_PAYMENT_INVOICE_NOT_PAYABLE');
      await expect(codeOf(accountant().payments.create({ ...body, allocations: [{ invoiceId: draft.id, amount: '10.00' }] }))).resolves.toBe('SUPPLIER_PAYMENT_INVOICE_NOT_PAYABLE');
      await expect(codeOf(accountant().payments.create({ ...body, allocations: [] }))).resolves.toBe('VALIDATION_FAILED');
      await expect(codeOf(accountant().payments.create({ ...body, allocations: [{ invoiceId: mine.id, amount: '5.00' }, { invoiceId: mine.id, amount: '5.00' }] }))).resolves.toBe('VALIDATION_FAILED');
      await expect(codeOf(accountant().payments.create({ ...body, date: '2026-02-30' }))).resolves.toBe('SUPPLIER_PAYMENT_DATE_INVALID');
      await expect(codeOf(accountant().payments.create({ ...body, supplierId: '00000000-0000-7000-8000-000000000000' }))).resolves.toBe('SUPPLIER_NOT_FOUND');
    });

    it('gives one winner when two payments of the whole balance arrive at once', async () => {
      const sup = await supplier();
      const a = await invoice(sup.id);
      const body = await payBody([{ id: a.id, amount: '1000.00' }]);
      const results = await Promise.allSettled([accountant().payments.create(body), accountant().payments.create(body)]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
      expect((failed?.reason as { getResponse: () => { code: string } }).getResponse().code).toBe('SUPPLIER_PAYMENT_EXCEEDS_BALANCE');
      expect(await state.base.supplierPayment.count({ where: { companyId: state.companyId, status: 'PAID' } })).toBe(1);
      expect(await state.base.supplierPaymentAllocation.count({ where: { companyId: state.companyId } })).toBe(1);
      expect((await accountant().payables.list({})).items).toEqual([]);
    });

    it('numbers consecutively and keeps companies apart', async () => {
      const sup = await supplier();
      const a = await invoice(sup.id, { total: '30.00' });
      const first = await accountant().payments.create(await payBody([{ id: a.id, amount: '10.00' }]));
      const second = await accountant().payments.create(await payBody([{ id: a.id, amount: '10.00' }]));
      expect([first.number, second.number]).toEqual(['PG-0001', 'PG-0002']);
      const theirs = fx.as(state.other, { companyId: state.otherCompanyId, permissions: ['purchasing.payables.view'] });
      await expect(codeOf(theirs.payments.detail(first.id))).resolves.toBe('SUPPLIER_PAYMENT_NOT_FOUND');
      expect((await theirs.payables.list({})).items).toEqual([]);
      fx.useCompany(state.companyId);
    });
  });

  describe('payables, statement and balances (HU-COM-20)', () => {
    it('lists what is owed with days and status, and ages it in Bs with the rate of each document', async () => {
      await fx.setSetting('purchasing.usdExchangeRate', '6.9600');
      const sup = await supplier();
      const usdSup = await supplier({ origin: 'FOREIGN', nit: null, nitStatus: 'NOT_APPLICABLE', currency: 'USD', paymentTermDays: 0 });
      // due in 30 days (current), due in 5 days (soon), overdue by 10 days
      const current = await invoice(sup.id, { daysAgo: 0, total: '100.00', number: 'CUR' });
      const soon = await invoice(sup.id, { daysAgo: 25, total: '200.00', number: 'SOON' });
      const overdue = await invoice(sup.id, { daysAgo: 40, total: '400.00', number: 'OLD' });
      const dollars = await accountant().invoiceRegistration.create({ supplierId: usdSup.id, invoiceNumber: 'US-1', authorizationCode: null, date: addDays(todayIso(), -95), currency: 'USD', total: '10.00', withVatCredit: false, draft: false });
      expect([current.status, soon.status, overdue.status, dollars.status]).toEqual(['REGISTERED', 'REGISTERED', 'REGISTERED', 'REGISTERED']);

      const result = await accountant().payables.list({});
      expect(result.items.map((row) => [row.invoiceNumber, row.status, row.daysToDue])).toEqual([
        ['US-1', 'OVERDUE', -95],
        ['OLD', 'OVERDUE', -10],
        ['SOON', 'DUE_SOON', 5],
        ['CUR', 'CURRENT', 30],
      ]);
      expect(result.totals).toEqual({ BOB: '700.00', USD: '10.00' });
      // the aging counts the age of the document (0, 25, 40 and 95 days): 0-30: 100 + 200; 31-60: 400; 61-90: none; >90: 10 USD × 6.96
      expect(result.aging).toEqual({ bucket0to30: '300.00', bucket31to60: '400.00', bucket61to90: '0.00', over90: '69.60', total: '769.60' });
    });

    it('filters by supplier, currency and status, searches, and includes the settled ones only when asked', async () => {
      const a = await supplier({ name: 'Andina' });
      const b = await supplier({ name: 'Boliviana' });
      const one = await invoice(a.id, { number: 'A-1', total: '100.00' });
      await invoice(b.id, { number: 'B-1', total: '50.00', daysAgo: 40 });
      await accountant().payments.create(await payBody([{ id: one.id, amount: '100.00' }]));
      expect((await accountant().payables.list({})).items.map((row) => row.invoiceNumber)).toEqual(['B-1']);
      expect((await accountant().payables.list({ status: 'PAID' })).items.map((row) => row.invoiceNumber)).toEqual(['A-1']);
      expect((await accountant().payables.list({ status: 'OVERDUE' })).items.map((row) => row.invoiceNumber)).toEqual(['B-1']);
      expect((await accountant().payables.list({ q: 'bolivi' })).items.map((row) => row.invoiceNumber)).toEqual(['B-1']);
      expect((await accountant().payables.list({ q: 'A-1' })).total).toBe(0);
      expect((await accountant().payables.list({ supplierId: a.id })).total).toBe(0);
      expect((await accountant().payables.list({ currency: 'USD' })).total).toBe(0);
      expect((await accountant().payables.list({ currency: 'BOB' })).total).toBe(1);
    });

    it('gives the statement of a supplier and makes its file show the real balance and next due date', async () => {
      const sup = await supplier();
      const a = await invoice(sup.id, { number: 'S-1', total: '1000.00', daysAgo: 10 });
      const b = await invoice(sup.id, { number: 'S-2', total: '500.00', daysAgo: 0 });
      await accountant().payments.create(await payBody([{ id: a.id, amount: '400.00' }]));
      const scheduled = await accountant().payments.create(await payBody([{ id: b.id, amount: '500.00' }], { schedule: true }));
      expect(scheduled.status).toBe('SCHEDULED');

      const statement = await accountant().payables.statement(sup.id);
      expect(statement.balance).toBe('1100.00');
      expect(statement.nextDueDate).toBe(addDays(todayIso(), -10 + 30));
      expect(statement.invoices.map((row) => [row.invoiceNumber, row.total, row.balance, row.status])).toEqual([
        ['S-1', '1000.00', '600.00', 'CURRENT'],
        ['S-2', '500.00', '500.00', 'CURRENT'],
      ]);
      expect(statement.payments.map((row) => [row.number, row.status, row.total])).toEqual([
        ['PG-0002', 'SCHEDULED', '500.00'],
        ['PG-0001', 'PAID', '400.00'],
      ]);

      const file = await accountant().suppliers.detail(sup.id);
      expect(file.kpis.balance).toBe('1100.00');
      expect(file.kpis.nextDueDate).toBe(addDays(todayIso(), -10 + 30));
      expect(file.balanceSplit.invoices).toBe('1100.00');
      expect(file.recentPayments.map((row) => [row.number, row.status])).toEqual([['PG-0002', 'SCHEDULED'], ['PG-0001', 'PAID']]);
      const list = await accountant().suppliers.list({});
      expect(list.items.find((row) => row.id === sup.id)?.balance).toBe('1100.00');
      expect(list.totals).toEqual({ BOB: '1100.00', USD: '0.00' });
      await expect(codeOf(accountant().payables.statement('00000000-0000-7000-8000-000000000000'))).resolves.toBe('SUPPLIER_NOT_FOUND');
    });

    it('counts what is owed in the other currency too, apart and never added', async () => {
      const sup = await supplier();
      await invoice(sup.id, { number: 'M-1', total: '1000.00' });
      await invoice(sup.id, { number: 'M-2', total: '250.00', currency: 'USD' });
      const file = await accountant().suppliers.detail(sup.id);
      expect(file.kpis).toMatchObject({ balance: '1000.00', otherBalance: '250.00' });
      const list = await accountant().suppliers.list({});
      expect(list.items.find((row) => row.id === sup.id)).toMatchObject({ balance: '1000.00', otherBalance: '250.00' });
      expect(list.totals).toEqual({ BOB: '1000.00', USD: '250.00' });
    });

    it('lists the accounts without their number and gives the form with the invoices that can be paid', async () => {
      const sup = await supplier();
      const a = await invoice(sup.id, { number: 'F-1' });
      await account();
      await account({ name: 'Inactiva', status: 'INACTIVE' });
      const accounts = await accountant().payables.accounts();
      expect(accounts).toHaveLength(1);
      expect(accounts[0]).toMatchObject({ name: 'Cuenta principal', bankName: 'Banco Unión', accountLabel: '···1234', currency: 'BOB' });
      expect(JSON.stringify(accounts)).not.toContain('10000045211234');
      const form = await accountant().payables.formContext(sup.id);
      expect(form.allowPartialPayments).toBe(true);
      expect(form.invoices.map((row) => [row.invoiceId, row.balance])).toEqual([[a.id, '1000.00']]);
      expect((await accountant().payables.formContext()).invoices).toEqual([]);
    });

    it('exports the payables as an XLSX and audits it', async () => {
      const sup = await supplier();
      await invoice(sup.id, { number: '=CMD()' });
      const file = await accountant().payablesExport.export({});
      expect(file.filename).toBe('cuentas-por-pagar.xlsx');
      expect(file.content.subarray(0, 2).toString()).toBe('PK');
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'purchasing.payables.export' } })).toBe(1);
    });

    it('is empty only when the company has no registered invoice at all', async () => {
      expect((await accountant().payables.list({})).empty).toBe(true);
      const sup = await supplier();
      const a = await invoice(sup.id, { total: '10.00' });
      await accountant().payments.create(await payBody([{ id: a.id, amount: '10.00' }]));
      expect(await accountant().payables.list({})).toMatchObject({ total: 0, empty: false });
    });
  });
});
