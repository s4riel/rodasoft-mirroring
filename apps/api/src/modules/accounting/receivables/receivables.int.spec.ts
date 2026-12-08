/**
 * Integration test of receivables (HU-CON-03, 14, 15) against the real Postgres: collections over one or several open items, partial and over-collection,
 * two collections of the same item at once, where the cash goes (the collector's shift or "Caja general"), store credit applied and refunded, cancelling,
 * the opening items, the shared balance of the POS and the CRM, tenant isolation, and the invariant that the open items equal the ledger balance of
 * `ar.customers` per customer once the worker posted every document.
 */
import { addDaysToDay, creditConversion, Decimal, laPazToday, splitSaleReturns } from '@rodasoft/domain';
import { randomUUID } from 'node:crypto';
// eslint-disable-next-line @nx/enforce-module-boundaries -- this integration test drives the worker's posting service to prove the ledger matches the open items
import { AccountingPostingService } from '../../../../../worker/src/accounting/accounting-posting.service';
import { loadOpenItems, loadStoreCredit } from '../../sales/customers/customer-credit-balance';
import { loadShiftCash } from '../../sales/cash/cash-ledger';
import { createAccountingFixture } from '../accounting.int-fixture';
import type { Caller } from '../../sales/pos/pos.int-fixture';

const fx = createAccountingFixture('recv');
const { state } = fx;
const today = () => laPazToday(new Date());
const inDays = (days: number) => addDaysToDay(today(), days);
const day = (value: string) => new Date(`${value}T00:00:00Z`);

const codeOf = async (promise: Promise<unknown>): Promise<string | undefined> => {
  try {
    await promise;
  } catch (error) {
    return ((error as { getResponse?: () => { code?: string } }).getResponse?.() ?? {}).code;
  }
  return undefined;
};

describe('Receivables (integration, real Postgres)', () => {
  let seller: { caller: Caller; shiftId: string; registerId: string };
  let collector: { caller: Caller; shiftId: string; registerId: string };
  const worker = new AccountingPostingService(state.base as never);
  let seq = 0;

  beforeAll(async () => {
    await fx.setup();
    fx.useCompany(state.companyId);
    seller = await fx.newShift('seller');
    collector = await fx.newShift('collector');
  }, 60_000);
  afterAll(() => fx.teardown(), 60_000);
  beforeEach(async () => {
    fx.useCompany(state.companyId);
    await fx.provision();
  }, 60_000);
  afterEach(async () => {
    await fx.clean();
    fx.useCompany(state.companyId);
    await state.base.saleReturn.deleteMany({ where: { companyId: state.companyId } });
    await state.base.sale.deleteMany({ where: { companyId: state.companyId } });
    await state.base.cashMovement.deleteMany({ where: { companyId: state.companyId } });
    await state.base.posCheckout.deleteMany({ where: { companyId: state.companyId } });
    await state.base.customer.deleteMany({ where: { companyId: state.companyId } });
    await state.base.outboxEvent.deleteMany({ where: { companyId: state.companyId } });
    await state.base.auditLog.deleteMany({ where: { companyId: state.companyId } });
    // a closed shift of a test is opened again for the next one
    await state.base.cashShift.updateMany({ where: { id: { in: [collector.shiftId, seller.shiftId] } }, data: { status: 'OPEN', closedAt: null } });
  }, 60_000);

  const as = (caller: Caller) => fx.accounting(caller);
  const accountant = () => as(state.cashier);
  const collecting = () => as(collector.caller);

  async function customer(label = 'Taller') {
    seq += 1;
    return state.base.customer.create({
      data: { companyId: state.companyId, name: `${label} ${seq}`, email: `c${seq}@example.com`, documentType: 1, documentNumber: `9${seq}${randomUUID().slice(0, 6).replace(/\D/g, '1')}`, creditEnabled: true, creditTermDays: 30 },
    });
  }

  /** A completed sale with a CREDIT payment (and optionally cash beside it), made now. */
  async function creditSale(customerId: string, credit: string, due: string, cash = '0.00') {
    seq += 1;
    const total = Decimal.of(credit).add(Decimal.of(cash)).toString();
    const checkout = await state.base.posCheckout.create({ data: { companyId: state.companyId, cashierId: seller.caller.userId, shiftId: seller.shiftId, status: 'COMPLETED' } });
    return state.base.sale.create({
      data: {
        companyId: state.companyId,
        number: `V-T${String(seq).padStart(5, '0')}${randomUUID().slice(0, 4)}`,
        checkoutId: checkout.id,
        shiftId: seller.shiftId,
        branchId: state.branchId,
        warehouseId: state.centralId,
        customerId,
        subtotal: total,
        total,
        createdById: seller.caller.userId,
        payments: {
          create: [
            { companyId: state.companyId, method: 'CREDIT', amount: credit, dueDate: day(due) },
            ...(Decimal.of(cash).isZero() ? [] : [{ companyId: state.companyId, method: 'CASH' as const, amount: cash }]),
          ],
        },
      },
      include: { payments: true },
    });
  }

  const creditPaymentOf = (sale: Awaited<ReturnType<typeof creditSale>>) => sale.payments.find((payment) => payment.method === 'CREDIT')!.id;

  async function saleReturn(saleId: string, total: string, refundMethod: 'CASH' | 'STORE_CREDIT') {
    seq += 1;
    return state.base.saleReturn.create({
      data: { companyId: state.companyId, saleId, number: `DEV-T${seq}${randomUUID().slice(0, 4)}`, reason: 'DEFECTIVE', refundMethod, total, createdById: seller.caller.userId, approvedAt: new Date() },
    });
  }

  const balanceOf = async (customerId: string) => (await fx.as(state.cashier).customers.balancesFor([customerId])).get(customerId)?.balance ?? '0.00';

  const cash = (amount: string) => ({ method: 'CASH' as const, amount });

  describe('collecting', () => {
    it('collects one credit sale in cash: the balance goes to zero, the cash goes into the collector shift and the entry event is queued', async () => {
      const client = await customer();
      const sale = await creditSale(client.id, '200.00', inDays(10));
      const before = await loadShiftCash(state.base.tenant as never, collector.shiftId, '100.00');
      const detail = await collecting().collections.create({ customerId: client.id, date: today(), tenders: [cash('200.00')], allocations: [{ itemId: creditPaymentOf(sale), amount: '200.00' }] });
      expect(detail).toMatchObject({ status: 'REGISTERED', total: '200.00', shift: { id: collector.shiftId } });
      expect(detail.number).toMatch(/^CB-\d{4}$/);
      expect(await balanceOf(client.id)).toBe('0.00');
      // the cash counts in the expected cash of the shift, as an INCOME movement that the entry builder excludes
      const after = await loadShiftCash(state.base.tenant as never, collector.shiftId, '100.00');
      expect(Decimal.of(after.expected).sub(Decimal.of(before.expected)).toString()).toBe('200.00');
      const movement = await state.base.cashMovement.findFirstOrThrow({ where: { companyId: state.companyId, refType: 'COLLECTION', refId: detail.id } });
      expect(movement).toMatchObject({ type: 'INCOME', shiftId: collector.shiftId });
      const event = await state.base.outboxEvent.findFirst({ where: { companyId: state.companyId, type: 'collection.registered' } });
      expect((event?.payload as { collectionId: string }).collectionId).toBe(detail.id);
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'accounting.collection.register', entityId: detail.id } })).toBe(1);
    });

    it('numbers the collections gap-free and CB-0001 first', async () => {
      const client = await customer();
      const sale = await creditSale(client.id, '100.00', inDays(10));
      const first = await collecting().collections.create({ customerId: client.id, date: today(), tenders: [cash('40.00')], allocations: [{ itemId: creditPaymentOf(sale), amount: '40.00' }] });
      const second = await collecting().collections.create({ customerId: client.id, date: today(), tenders: [cash('10.00')], allocations: [{ itemId: creditPaymentOf(sale), amount: '10.00' }] });
      const n = (text: string) => Number(text.slice(3));
      expect(n(second.number)).toBe(n(first.number) + 1);
    });

    it('applies several items at once and allows a partial payment of one of them', async () => {
      const client = await customer();
      const a = await creditSale(client.id, '100.00', inDays(5));
      const b = await creditSale(client.id, '60.00', inDays(15));
      await collecting().collections.create({
        customerId: client.id,
        date: today(),
        tenders: [cash('100.00'), { method: 'TRANSFER', amount: '40.00', paymentAccountId: (await fx.newPaymentAccount()).id, reference: 'T-1' }],
        allocations: [
          { itemId: creditPaymentOf(a), amount: '100.00' },
          { itemId: creditPaymentOf(b), amount: '40.00' },
        ],
      });
      expect(await balanceOf(client.id)).toBe('20.00');
      const context = await collecting().collections.formContext(client.id);
      expect(context.openItems.map((item) => [item.documentNumber, item.owed])).toEqual([[b.number, '20.00']]);
    });

    it('refuses more than an item owes, an empty collection and tenders that do not match', async () => {
      const client = await customer();
      const sale = await creditSale(client.id, '100.00', inDays(5));
      const item = creditPaymentOf(sale);
      expect(await codeOf(collecting().collections.create({ customerId: client.id, date: today(), tenders: [cash('100.01')], allocations: [{ itemId: item, amount: '100.01' }] }))).toBe('EXCEEDS_BALANCE');
      expect(await codeOf(collecting().collections.create({ customerId: client.id, date: today(), tenders: [cash('50.00')], allocations: [{ itemId: item, amount: '60.00' }] }))).toBe('TOTALS_MISMATCH');
      expect(await codeOf(collecting().collections.create({ customerId: client.id, date: today(), tenders: [cash('10.00')], allocations: [{ itemId: randomUUID(), amount: '10.00' }] }))).toBe('ITEM_NOT_OPEN');
      expect(await codeOf(collecting().collections.create({ customerId: client.id, date: '2026-02-30', tenders: [cash('10.00')], allocations: [{ itemId: item, amount: '10.00' }] }))).toBe('DATE_INVALID');
      expect(await codeOf(collecting().collections.create({ customerId: client.id, date: today(), tenders: [{ method: 'QR', amount: '10.00' }], allocations: [{ itemId: item, amount: '10.00' }] }))).toBe('PAYMENT_ACCOUNT_REQUIRED');
      expect(await balanceOf(client.id)).toBe('100.00');
    });

    it('a partial payment needs accounting.receivables.allowPartial', async () => {
      const client = await customer();
      const sale = await creditSale(client.id, '100.00', inDays(5));
      await fx.setSetting('accounting.receivables.allowPartial', false);
      expect(await codeOf(collecting().collections.create({ customerId: client.id, date: today(), tenders: [cash('30.00')], allocations: [{ itemId: creditPaymentOf(sale), amount: '30.00' }] }))).toBe('PARTIAL_NOT_ALLOWED');
      await collecting().collections.create({ customerId: client.id, date: today(), tenders: [cash('100.00')], allocations: [{ itemId: creditPaymentOf(sale), amount: '100.00' }] });
      expect(await balanceOf(client.id)).toBe('0.00');
    });

    it('two collections of the same item at once: only the one that fits is registered', async () => {
      const client = await customer();
      const sale = await creditSale(client.id, '100.00', inDays(5));
      const attempt = () => collecting().collections.create({ customerId: client.id, date: today(), tenders: [cash('70.00')], allocations: [{ itemId: creditPaymentOf(sale), amount: '70.00' }] });
      const results = await Promise.allSettled([attempt(), attempt()]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.find((result) => result.status === 'rejected') as PromiseRejectedResult;
      expect((rejected.reason as { getResponse: () => { code: string } }).getResponse().code).toBe('EXCEEDS_BALANCE');
      expect(await balanceOf(client.id)).toBe('30.00');
    });

    it('without an open shift the cash goes to "Caja general": no shift and no cash movement', async () => {
      const client = await customer();
      const sale = await creditSale(client.id, '100.00', inDays(5));
      const detail = await as(state.noShift).collections.create({ customerId: client.id, date: today(), tenders: [cash('100.00')], allocations: [{ itemId: creditPaymentOf(sale), amount: '100.00' }] });
      expect(detail.shift).toBeNull();
      expect(await state.base.cashMovement.count({ where: { companyId: state.companyId, refType: 'COLLECTION' } })).toBe(0);
    });

    it('bank money needs an active account in Bs', async () => {
      const client = await customer();
      const sale = await creditSale(client.id, '100.00', inDays(5));
      const base = { customerId: client.id, date: today(), allocations: [{ itemId: creditPaymentOf(sale), amount: '10.00' }] };
      const usd = await fx.newPaymentAccount('USD');
      expect(await codeOf(collecting().collections.create({ ...base, tenders: [{ method: 'DEPOSIT', amount: '10.00', paymentAccountId: usd.id }] }))).toBe('PAYMENT_ACCOUNT_CURRENCY_MISMATCH');
      const inactive = await fx.newPaymentAccount();
      await state.base.paymentAccount.update({ where: { id: inactive.id }, data: { status: 'INACTIVE' } });
      expect(await codeOf(collecting().collections.create({ ...base, tenders: [{ method: 'CHEQUE', amount: '10.00', paymentAccountId: inactive.id }] }))).toBe('PAYMENT_ACCOUNT_INACTIVE');
    });

    it('an item of the opening entry can be collected', async () => {
      const client = await customer();
      const ar = await state.base.account.findFirstOrThrow({ where: { companyId: state.companyId, code: '1.1.2.01' } });
      const capital = await state.base.account.findFirstOrThrow({ where: { companyId: state.companyId, code: '3.1.1.01' } });
      await accountant().opening.save({
        date: today(),
        lines: [
          { accountId: ar.id, debit: '70.00', credit: '0.00', partyType: 'CUSTOMER', partyId: client.id },
          { accountId: capital.id, debit: '0.00', credit: '70.00' },
        ],
      });
      await accountant().opening.post();
      const context = await collecting().collections.formContext(client.id);
      expect(context.openItems).toHaveLength(1);
      expect(context.openItems[0]).toMatchObject({ kind: 'OPENING', owed: '70.00', dueDate: today() });
      expect(context.openItems[0]?.documentNumber).toMatch(/^A-\d{4}-0001$/);
      await collecting().collections.create({ customerId: client.id, date: today(), tenders: [cash('20.00')], allocations: [{ itemId: context.openItems[0]!.id, amount: '20.00' }] });
      expect(await balanceOf(client.id)).toBe('50.00');
    });
  });

  describe('cancelling', () => {
    it('restores the owed amount, takes the cash out of the shift and queues the reversal', async () => {
      const client = await customer();
      const sale = await creditSale(client.id, '100.00', inDays(5));
      const detail = await collecting().collections.create({ customerId: client.id, date: today(), tenders: [cash('100.00')], allocations: [{ itemId: creditPaymentOf(sale), amount: '100.00' }] });
      const before = await loadShiftCash(state.base.tenant as never, collector.shiftId, '100.00');
      expect(await codeOf(collecting().collections.cancel(detail.id, { reason: 'corto', expectedUpdatedAt: detail.updatedAt }))).toBe('CANCEL_REASON_REQUIRED');
      expect(await codeOf(collecting().collections.cancel(detail.id, { reason: 'Cobro registrado dos veces', expectedUpdatedAt: new Date(0).toISOString() }))).toBe('COLLECTION_MODIFIED');
      const cancelled = await collecting().collections.cancel(detail.id, { reason: 'Cobro registrado dos veces', expectedUpdatedAt: detail.updatedAt });
      expect(cancelled).toMatchObject({ status: 'CANCELLED', cancelReason: 'Cobro registrado dos veces', canCancel: false });
      expect(await balanceOf(client.id)).toBe('100.00');
      const after = await loadShiftCash(state.base.tenant as never, collector.shiftId, '100.00');
      expect(Decimal.of(before.expected).sub(Decimal.of(after.expected)).toString()).toBe('100.00');
      expect(await state.base.outboxEvent.count({ where: { companyId: state.companyId, type: 'collection.cancelled' } })).toBe(1);
      expect(await codeOf(collecting().collections.cancel(detail.id, { reason: 'Cobro registrado dos veces', expectedUpdatedAt: cancelled.updatedAt }))).toBe('COLLECTION_ALREADY_CANCELLED');
    });

    it('cash that went through a closed shift cannot be cancelled', async () => {
      const client = await customer();
      const sale = await creditSale(client.id, '100.00', inDays(5));
      const detail = await collecting().collections.create({ customerId: client.id, date: today(), tenders: [cash('100.00')], allocations: [{ itemId: creditPaymentOf(sale), amount: '100.00' }] });
      await state.base.cashShift.update({ where: { id: collector.shiftId }, data: { status: 'CLOSED', closedAt: new Date() } });
      const shown = await accountant().collections.detail(detail.id);
      expect(shown.canCancel).toBe(false);
      expect(await codeOf(accountant().collections.cancel(detail.id, { reason: 'Cobro registrado dos veces', expectedUpdatedAt: detail.updatedAt }))).toBe('CASH_SHIFT_CLOSED');
    });
  });

  describe('store credit', () => {
    /** A customer with a credit sale of 100 and a store credit of 30 from a return of a sale paid in cash. */
    async function withStoreCredit() {
      const client = await customer();
      const credit = await creditSale(client.id, '100.00', inDays(5));
      // a sale fully paid in cash and returned as store credit: all of it becomes store credit
      const checkout = await state.base.posCheckout.create({ data: { companyId: state.companyId, cashierId: seller.caller.userId, shiftId: seller.shiftId, status: 'COMPLETED' } });
      const cashSale = await state.base.sale.create({
        data: { companyId: state.companyId, number: `V-C${randomUUID().slice(0, 8)}`, checkoutId: checkout.id, shiftId: seller.shiftId, branchId: state.branchId, warehouseId: state.centralId, customerId: client.id, subtotal: '30.00', total: '30.00', createdById: seller.caller.userId, payments: { create: [{ companyId: state.companyId, method: 'CASH', amount: '30.00' }] } },
      });
      await saleReturn(cashSale.id, '30.00', 'STORE_CREDIT');
      return { client, credit };
    }

    it('shows the balance in favour, applies it in a collection and refuses to use more than there is', async () => {
      const { client, credit } = await withStoreCredit();
      const context = await collecting().collections.formContext(client.id);
      expect(context.storeCredit).toBe('30.00');
      const item = creditPaymentOf(credit);
      expect(await codeOf(collecting().collections.create({ customerId: client.id, date: today(), tenders: [{ method: 'STORE_CREDIT', amount: '30.01' }, cash('9.99')], allocations: [{ itemId: item, amount: '40.00' }] }))).toBe('STORE_CREDIT_INSUFFICIENT');
      await collecting().collections.create({ customerId: client.id, date: today(), tenders: [{ method: 'STORE_CREDIT', amount: '30.00' }, cash('20.00')], allocations: [{ itemId: item, amount: '50.00' }] });
      expect((await collecting().collections.formContext(client.id)).storeCredit).toBe('0.00');
      expect(await balanceOf(client.id)).toBe('50.00');
    });

    it('refunds it as money, and a second refund cannot take more than is left', async () => {
      const { client } = await withStoreCredit();
      const refund = await collecting().storeCredit.refund({ customerId: client.id, date: today(), amount: '20.00', method: 'CASH' });
      expect(refund).toMatchObject({ status: 'REFUNDED', amount: '20.00' });
      expect(refund.number).toMatch(/^DS-\d{4}$/);
      expect(await state.base.cashMovement.count({ where: { companyId: state.companyId, refType: 'STORE_CREDIT_REFUND', type: 'REFUND' } })).toBe(1);
      expect((await collecting().collections.formContext(client.id)).storeCredit).toBe('10.00');
      expect(await codeOf(collecting().storeCredit.refund({ customerId: client.id, date: today(), amount: '10.01', method: 'CASH' }))).toBe('STORE_CREDIT_INSUFFICIENT');
      expect(await codeOf(as(state.noShift).storeCredit.refund({ customerId: client.id, date: today(), amount: '5.00', method: 'CASH' }))).toBe('CASH_SHIFT_REQUIRED');
      const account = await fx.newPaymentAccount();
      await collecting().storeCredit.refund({ customerId: client.id, date: today(), amount: '10.00', method: 'TRANSFER', paymentAccountId: account.id });
      expect((await collecting().collections.formContext(client.id)).storeCredit).toBe('0.00');
    });

    it('cancelling a refund gives the credit back', async () => {
      const { client } = await withStoreCredit();
      const refund = await collecting().storeCredit.refund({ customerId: client.id, date: today(), amount: '30.00', method: 'CASH' });
      const cancelled = await collecting().storeCredit.cancel(refund.id, { reason: 'Se devolvió por error', expectedUpdatedAt: refund.updatedAt });
      expect(cancelled.status).toBe('CANCELLED');
      expect((await collecting().collections.formContext(client.id)).storeCredit).toBe('30.00');
      expect(await state.base.outboxEvent.count({ where: { companyId: state.companyId, type: 'store-credit.refund-cancelled' } })).toBe(1);
    });

    it('a refund and a collection applying the same credit at once give one winner', async () => {
      const { client, credit } = await withStoreCredit();
      const results = await Promise.allSettled([
        collecting().storeCredit.refund({ customerId: client.id, date: today(), amount: '30.00', method: 'CASH' }),
        collecting().collections.create({ customerId: client.id, date: today(), tenders: [{ method: 'STORE_CREDIT', amount: '30.00' }], allocations: [{ itemId: creditPaymentOf(credit), amount: '30.00' }] }),
      ]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect((await loadStoreCredit(state.base.tenant as never, [client.id])).get(client.id)?.toString()).toBe('0.00');
    });
  });

  describe('lists, aging and statement', () => {
    it('lists the customers that owe, with their overdue part, and filters the overdue ones', async () => {
      const late = await customer('Moroso');
      const fine = await customer('Al día');
      await creditSale(late.id, '100.00', inDays(-10));
      await creditSale(fine.id, '80.00', inDays(10));
      const all = await collecting().receivables.list({});
      expect(all.rows.find((row) => row.customerId === late.id)).toMatchObject({ balance: '100.00', overdue: '100.00', openItems: 1, nextDueDate: inDays(-10) });
      expect(all.rows.find((row) => row.customerId === fine.id)).toMatchObject({ balance: '80.00', overdue: '0.00' });
      const overdue = await collecting().receivables.list({ status: 'overdue' });
      expect(overdue.rows.map((row) => row.customerId)).toEqual([late.id]);
      expect(overdue.totals.overdue).toBe('100.00');
    });

    it('buckets the aging by days past due and exports it as Excel', async () => {
      const client = await customer();
      await creditSale(client.id, '10.00', inDays(5));
      await creditSale(client.id, '20.00', inDays(-5));
      await creditSale(client.id, '30.00', inDays(-45));
      await creditSale(client.id, '40.00', inDays(-100));
      const aging = await collecting().receivables.aging({});
      const row = aging.rows.find((r) => r.customerId === client.id)!;
      expect(row.buckets).toEqual({ CURRENT: '10.00', DAYS_1_30: '20.00', DAYS_31_60: '30.00', DAYS_61_90: '0.00', OVER_90: '40.00' });
      expect(row.total).toBe('100.00');
      const file = await collecting().receivables.exportAging({}, 'xlsx');
      expect(file.filename).toBe(`antiguedad-de-saldos-${today()}.xlsx`);
      expect(file.content.subarray(0, 2).toString()).toBe('PK');
      expect(await codeOf(collecting().receivables.exportAging({}, 'pdf'))).toBe('FORMAT_INVALID');
    });

    it('the statement runs the balance over sales, returns, collections and refunds, and ends at the balance of the customer', async () => {
      const client = await customer();
      const sale = await creditSale(client.id, '100.00', inDays(5));
      await saleReturn(sale.id, '10.00', 'STORE_CREDIT');
      await collecting().collections.create({ customerId: client.id, date: today(), tenders: [cash('40.00')], allocations: [{ itemId: creditPaymentOf(sale), amount: '40.00' }] });
      const response = await collecting().statement.get(client.id);
      expect(response.statement.lines.map((line) => [line.kind, line.charge, line.payment, line.balance])).toEqual([
        ['SALE', '100.00', '0.00', '100.00'],
        ['RETURN', '0.00', '10.00', '90.00'],
        ['COLLECTION', '0.00', '40.00', '50.00'],
      ]);
      expect(response.statement.closingBalance).toBe(response.balance);
      expect(response.balance).toBe('50.00');
      const pdf = await collecting().statement.pdf(client.id);
      expect(pdf.content.subarray(0, 4).toString()).toBe('%PDF');
    });

    it('sends the statement by e-mail through the outbox, to the customer or to the address given', async () => {
      const client = await customer();
      await creditSale(client.id, '100.00', inDays(5));
      expect(await collecting().statement.email(client.id, {})).toEqual({ queued: true, to: client.email });
      await collecting().statement.email(client.id, { email: 'otro@example.com' });
      const events = await state.base.outboxEvent.findMany({ where: { companyId: state.companyId, type: 'customer-statement.email' }, orderBy: { id: 'asc' } });
      expect(events.map((event) => (event.payload as { email: string }).email)).toEqual([client.email, 'otro@example.com']);
      expect((events[0]?.payload as { pdfBase64: string }).pdfBase64.length).toBeGreaterThan(100);
      await state.base.customer.update({ where: { id: client.id }, data: { email: null } });
      expect(await codeOf(collecting().statement.email(client.id, {}))).toBe('CUSTOMER_EMAIL_MISSING');
    });
  });

  describe('the shared balance', () => {
    it('only the part of a return that was not collected reduces the credit (50 cash + 50 credit, return 30: still 50 owed)', async () => {
      const client = await customer();
      const sale = await creditSale(client.id, '50.00', inDays(5), '50.00');
      await saleReturn(sale.id, '30.00', 'CASH');
      expect(await balanceOf(client.id)).toBe('50.00');
      await saleReturn(sale.id, '40.00', 'CASH');
      // 70 returned against 50 collected: 20 of it reduces the credit
      expect(await balanceOf(client.id)).toBe('30.00');
    });

    it('the POS and the CRM read the balance after a collection', async () => {
      const client = await customer();
      const sale = await creditSale(client.id, '100.00', inDays(-3));
      expect((await fx.as(state.cashier).customers.creditBalance(client.id)).overdue).toBe('100.00');
      await collecting().collections.create({ customerId: client.id, date: today(), tenders: [cash('100.00')], allocations: [{ itemId: creditPaymentOf(sale), amount: '100.00' }] });
      const balance = await fx.as(state.cashier).customers.creditBalance(client.id);
      expect(balance).toMatchObject({ balance: '0.00', overdue: '0.00', openSales: 0, nextDueDate: null });
    });
  });

  describe('tenant isolation', () => {
    it('another company sees none of it', async () => {
      const client = await customer();
      const sale = await creditSale(client.id, '100.00', inDays(5));
      const detail = await collecting().collections.create({ customerId: client.id, date: today(), tenders: [cash('10.00')], allocations: [{ itemId: creditPaymentOf(sale), amount: '10.00' }] });
      const stranger = fx.accounting(state.other, state.otherCompanyId);
      expect(await codeOf(stranger.collections.detail(detail.id))).toBe('COLLECTION_NOT_FOUND');
      expect(await codeOf(stranger.collections.formContext(client.id))).toBe('CUSTOMER_NOT_FOUND');
      expect(await codeOf(stranger.statement.get(client.id))).toBe('CUSTOMER_NOT_FOUND');
      expect((await stranger.receivables.list({})).rows).toEqual([]);
      expect((await stranger.collections.list({})).rows).toEqual([]);
      fx.useCompany(state.companyId);
    });
  });

  describe('the invariant with the ledger', () => {
    /** The balance of `ar.customers` of a customer in the ledger, and its store credit (credit − debit of `customer.store-credit`). */
    async function ledger(customerId: string) {
      const accounts = await state.base.accountMapping.findMany({ where: { companyId: state.companyId, role: { in: ['ar.customers', 'customer.store-credit'] } } });
      const idOf = (role: string) => accounts.find((mapping) => mapping.role === role)!.accountId!;
      const sum = async (accountId: string) => {
        const lines = await state.base.journalLine.findMany({ where: { companyId: state.companyId, accountId, partyType: 'CUSTOMER', partyId: customerId, entry: { status: { in: ['POSTED', 'REVERSED'] } } } });
        return lines.reduce((acc, line) => acc.add(Decimal.of(line.debit.toFixed(2))).sub(Decimal.of(line.credit.toFixed(2))), Decimal.zero());
      };
      return { receivable: (await sum(idOf('ar.customers'))).toString(), storeCredit: (await sum(idOf('customer.store-credit'))).neg().toString() };
    }

    async function openItemsBalance(customerId: string) {
      const items = (await loadOpenItems(state.base.tenant as never, [customerId])).get(customerId) ?? [];
      const balance = items.reduce((acc, item) => acc.add(Decimal.of(item.status === 'CANCELLED' ? '0.00' : Decimal.of(item.amount).sub(Decimal.of(item.creditReduction)).sub(Decimal.of(item.allocated)).toString())), Decimal.zero());
      return balance.toString();
    }

    const post = async (event: string, payload: Record<string, unknown>) => {
      const outcome = await worker.handle(event, state.companyId, null, payload);
      expect({ event, status: outcome.status, why: 'code' in outcome ? `${outcome.code} ${outcome.detail ?? ''}` : '' }).toEqual({ event, status: expect.stringMatching(/^(POSTED|ALREADY_POSTED)$/), why: '' });
    };

    it('open items equal the ledger balance of ar.customers per customer after sales, returns, collections, the opening entry and a cancellation', async () => {
      const client = await customer();
      const ar = await state.base.account.findFirstOrThrow({ where: { companyId: state.companyId, code: '1.1.2.01' } });
      const capital = await state.base.account.findFirstOrThrow({ where: { companyId: state.companyId, code: '3.1.1.01' } });
      await accountant().opening.save({
        date: today(),
        lines: [
          { accountId: ar.id, debit: '70.00', credit: '0.00', partyType: 'CUSTOMER', partyId: client.id },
          { accountId: capital.id, debit: '0.00', credit: '70.00' },
        ],
      });
      await accountant().opening.post();

      const credit = await creditSale(client.id, '200.00', inDays(10));
      const mixed = await creditSale(client.id, '50.00', inDays(-2), '50.00');
      await post('sale.completed', { saleId: credit.id });
      await post('sale.completed', { saleId: mixed.id });

      // returns: the credit-only sale gives 40 back as store credit (all of it reduces the debt); the mixed sale gives 30 then 40 back
      const returns = [await saleReturn(credit.id, '40.00', 'STORE_CREDIT'), await saleReturn(mixed.id, '30.00', 'CASH'), await saleReturn(mixed.id, '40.00', 'STORE_CREDIT')];
      const splits = new Map<string, { paidOut: string; onCredit: string }>();
      for (const [saleId, collected] of [[credit.id, '0.00'], [mixed.id, '50.00']] as const) {
        const mine = returns.filter((row) => row.saleId === saleId);
        for (const split of splitSaleReturns(mine.map((row) => ({ id: row.id, total: row.total.toFixed(2), at: (row.approvedAt as Date).toISOString() })), collected)) splits.set(split.id, split);
      }
      for (const row of returns) await post('sales.return.completed', { returnId: row.id, paidOut: splits.get(row.id)!.paidOut, creditReduction: splits.get(row.id)!.onCredit });

      // a partial collection over three items: cash, a bank account and 10 of store credit
      const account = await fx.newPaymentAccount();
      const context = await collecting().collections.formContext(client.id);
      expect(Number(context.storeCredit)).toBeGreaterThan(0);
      const [first, second, third] = context.openItems;
      const detail = await collecting().collections.create({
        customerId: client.id,
        date: today(),
        tenders: [cash('60.00'), { method: 'QR', amount: '50.00', paymentAccountId: account.id }, { method: 'STORE_CREDIT', amount: '10.00' }],
        allocations: [
          { itemId: first!.id, amount: Decimal.of(first!.owed).toString() },
          { itemId: second!.id, amount: '20.00' },
          { itemId: third!.id, amount: Decimal.of('120.00').sub(Decimal.of(first!.owed)).sub(Decimal.of('20.00')).toString() },
        ],
      });
      await post('collection.registered', { collectionId: detail.id });

      const check = async () => {
        const books = await ledger(client.id);
        expect(books.receivable).toBe(await openItemsBalance(client.id));
        expect(books.receivable).toBe(await balanceOf(client.id));
        expect(books.storeCredit).toBe((await loadStoreCredit(state.base.tenant as never, [client.id])).get(client.id)?.toString());
      };
      await check();

      // cancelling the collection restores both sides
      await collecting().collections.cancel(detail.id, { reason: 'Cobro registrado dos veces', expectedUpdatedAt: detail.updatedAt });
      await post('collection.cancelled', { collectionId: detail.id });
      await check();
    });

    describe('what was collected on a sale that is cancelled or returned afterwards becomes store credit', () => {
      // sales are only booked once the opening entry is posted; an earlier test may already have posted it
      beforeEach(async () => {
        const cash = await state.base.account.findFirstOrThrow({ where: { companyId: state.companyId, code: '1.1.1.01' } });
        const capital = await state.base.account.findFirstOrThrow({ where: { companyId: state.companyId, code: '3.1.1.01' } });
        try {
          await accountant().opening.save({
            date: today(),
            lines: [
              { accountId: cash.id, debit: '1.00', credit: '0.00' },
              { accountId: capital.id, debit: '0.00', credit: '1.00' },
            ],
          });
          await accountant().opening.post();
        } catch {
          // already posted
        }
      }, 60_000);

      /** The books and the shared figures must agree: what is owed equals `ar.customers`, store credit equals `customer.store-credit`. */
      async function agree(customerId: string, expected: { owed: string; credit: string }) {
        const books = await ledger(customerId);
        expect(books.receivable).toBe(expected.owed);
        expect(books.storeCredit).toBe(expected.credit);
        expect(await balanceOf(customerId)).toBe(expected.owed);
        expect((await loadStoreCredit(state.base.tenant as never, [customerId])).get(customerId)?.toString() ?? '0.00').toBe(expected.credit);
      }

      /** Collects `amount` of the credit of a sale and books it. */
      async function collect(customerId: string, sale: Awaited<ReturnType<typeof creditSale>>, amount: string) {
        const detail = await collecting().collections.create({ customerId, date: today(), tenders: [cash(amount)], allocations: [{ itemId: creditPaymentOf(sale), amount }] });
        await post('collection.registered', { collectionId: detail.id });
        return detail;
      }

      /** The return as the service publishes it: what is paid out, what lowers the credit, and the part of that already collected. */
      async function bookReturn(sale: Awaited<ReturnType<typeof creditSale>>, total: string, refundMethod: 'CASH' | 'STORE_CREDIT') {
        const row = await saleReturn(sale.id, total, refundMethod);
        const all = await state.base.saleReturn.findMany({ where: { saleId: sale.id } });
        const collectedElsewhere = sale.payments.filter((payment) => payment.method !== 'CREDIT').reduce((acc, payment) => acc.add(Decimal.of(payment.amount.toFixed(2))), Decimal.zero());
        const splits = splitSaleReturns(all.map((item) => ({ id: item.id, total: item.total.toFixed(2), at: (item.approvedAt as Date).toISOString() })), collectedElsewhere.toString());
        const mine = splits.find((split) => split.id === row.id)!;
        const allocated = await state.base.collectionAllocation.aggregate({ where: { salePaymentId: creditPaymentOf(sale), collection: { status: 'REGISTERED' } }, _sum: { amount: true } });
        const creditTotal = Decimal.of(sale.payments.find((payment) => payment.method === 'CREDIT')!.amount.toFixed(2));
        const conversion = (reduction: Decimal) => creditConversion({ amount: creditTotal.toString(), allocated: (allocated._sum.amount ?? 0).toString(), creditReduction: reduction.toString(), cancelled: false });
        const before = splits.filter((split) => split.id !== row.id).reduce((acc, split) => acc.add(Decimal.of(split.onCredit)), Decimal.zero());
        const converted = conversion(before.add(Decimal.of(mine.onCredit))).sub(conversion(before));
        await post('sales.return.completed', { returnId: row.id, paidOut: mine.paidOut, creditReduction: mine.onCredit, creditConverted: converted.toString() });
      }

      it('a partly collected sale that is cancelled: the collected part is store credit, the rest is written off, and the books agree', async () => {
        const client = await customer();
        const sale = await creditSale(client.id, '100.00', inDays(10));
        await post('sale.completed', { saleId: sale.id });
        await collect(client.id, sale, '60.00');
        await agree(client.id, { owed: '40.00', credit: '0.00' });
        await state.base.sale.update({ where: { id: sale.id }, data: { status: 'CANCELLED' } });
        await post('sales.cancellation.approved', { saleId: sale.id });
        await agree(client.id, { owed: '0.00', credit: '60.00' });
        // the credit shows in the form of the next collection, where it can be applied, and it can be refunded
        const context = await collecting().collections.formContext(client.id);
        expect(context.storeCredit).toBe('60.00');
      });

      it('a fully collected sale that is cancelled gives all of it as store credit, and its collection can no longer be cancelled', async () => {
        const client = await customer();
        const sale = await creditSale(client.id, '100.00', inDays(10));
        await post('sale.completed', { saleId: sale.id });
        const detail = await collect(client.id, sale, '100.00');
        await state.base.sale.update({ where: { id: sale.id }, data: { status: 'CANCELLED' } });
        await post('sales.cancellation.approved', { saleId: sale.id });
        await agree(client.id, { owed: '0.00', credit: '100.00' });
        expect(await codeOf(collecting().collections.cancel(detail.id, { reason: 'Cobro registrado por error', expectedUpdatedAt: detail.updatedAt }))).toBe('COLLECTION_FUNDS_CONVERTED');
      });

      it('a fully collected sale that is returned in full: the credit reduction is store credit, not a negative receivable', async () => {
        const client = await customer();
        const sale = await creditSale(client.id, '100.00', inDays(10));
        await post('sale.completed', { saleId: sale.id });
        await collect(client.id, sale, '100.00');
        await bookReturn(sale, '100.00', 'CASH');
        await agree(client.id, { owed: '0.00', credit: '100.00' });
      });

      it('a partial collection then returns: only what the collection plus the returns exceed of the sale becomes store credit', async () => {
        const client = await customer();
        const sale = await creditSale(client.id, '100.00', inDays(10));
        await post('sale.completed', { saleId: sale.id });
        await collect(client.id, sale, '30.00');
        // 40 returned: 30 collected + 40 = 70, below 100, so the debt is just smaller
        await bookReturn(sale, '40.00', 'CASH');
        await agree(client.id, { owed: '30.00', credit: '0.00' });
        // 50 more: 30 + 90 = 120, so 20 of what was collected is now the customer's
        await bookReturn(sale, '50.00', 'CASH');
        await agree(client.id, { owed: '0.00', credit: '20.00' });
      });

      it('a collection made after the return is limited to what is still owed and converts nothing', async () => {
        const client = await customer();
        const sale = await creditSale(client.id, '100.00', inDays(10));
        await post('sale.completed', { saleId: sale.id });
        await bookReturn(sale, '40.00', 'CASH');
        const context = await collecting().collections.formContext(client.id);
        expect(context.openItems[0]?.owed).toBe('60.00');
        await collect(client.id, sale, '60.00');
        await agree(client.id, { owed: '0.00', credit: '0.00' });
      });

      it('a collection that starts while the cancellation holds the customer waits and then finds the sale cancelled: nothing is allocated to it', async () => {
        const client = await customer();
        const sale = await creditSale(client.id, '100.00', inDays(10));
        await post('sale.completed', { saleId: sale.id });
        const item = creditPaymentOf(sale);
        let release!: () => void;
        const held = new Promise<void>((resolve) => (release = resolve));
        let locked!: () => void;
        const lockTaken = new Promise<void>((resolve) => (locked = resolve));
        // the cancellation as the service does it: the customer row first, then the status, and the commit at the end
        const cancellation = state.base.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT id FROM customers WHERE id = ${client.id}::uuid FOR UPDATE`;
            locked();
            await held;
            await tx.sale.update({ where: { id: sale.id }, data: { status: 'CANCELLED' } });
          },
          { timeout: 60_000 },
        );
        await lockTaken;
        const attempt = collecting().collections.create({ customerId: client.id, date: today(), tenders: [cash('40.00')], allocations: [{ itemId: item, amount: '40.00' }] });
        const outcome = codeOf(attempt);
        await new Promise((resolve) => setTimeout(resolve, 500));
        release();
        await cancellation;
        expect(await outcome).toBe('ITEM_NOT_OPEN');
        expect(await state.base.collectionAllocation.count({ where: { salePaymentId: item } })).toBe(0);
      });
    });

    it('the worker books a collection once, and the cash movement of the collection is not booked again as other income', async () => {
      await fx.setSetting('accounting.startDate', inDays(-30));
      const client = await customer();
      const sale = await creditSale(client.id, '100.00', inDays(5));
      await post('sale.completed', { saleId: sale.id });
      const detail = await collecting().collections.create({ customerId: client.id, date: today(), tenders: [cash('100.00')], allocations: [{ itemId: creditPaymentOf(sale), amount: '100.00' }] });
      await post('collection.registered', { collectionId: detail.id });
      await post('collection.registered', { collectionId: detail.id });
      expect(await state.base.journalEntry.count({ where: { companyId: state.companyId, sourceType: 'COLLECTION', sourceId: detail.id } })).toBe(1);
      // the cash movement of the collection is booked by the collection entry only
      const movement = await state.base.cashMovement.findFirstOrThrow({ where: { companyId: state.companyId, refType: 'COLLECTION' } });
      expect(await worker.handle('sales.cash-movement.created', state.companyId, null, { movementId: movement.id })).toEqual({ status: 'SKIPPED', reason: 'BOOKED_BY_RECEIVABLES' });
      const entry = await state.base.journalEntry.findFirstOrThrow({ where: { companyId: state.companyId, sourceType: 'COLLECTION', sourceId: detail.id }, include: { lines: true } });
      expect(entry.gloss).toBe(`Cobro ${detail.number}`);
      expect(entry.lines.every((line) => line.partyId === null || line.partyId === client.id)).toBe(true);
    });
  });
});
