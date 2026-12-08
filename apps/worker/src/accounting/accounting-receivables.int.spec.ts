/**
 * Integration test of the entries of receivables (HU-CON-03, 15) against the real Postgres: a collection in cash through a shift, in a bank account and with store
 * credit, a store credit refund, the reversal of both when cancelled, once per event, and the cash movement of a collection that is never booked as other income.
 */
import { cleanup, entriesOf, isBalancedEntry, linesByRole, nextOutbox, prisma, seed, service, today, type Seed } from './accounting-posting.int-fixture';

const dayDate = () => new Date(`${today()}T00:00:00.000Z`);
let seq = 0;

async function newCustomer(s: Seed) {
  seq += 1;
  return prisma.customer.create({ data: { companyId: s.company.id, name: `Cliente ${seq}`, documentType: 1, documentNumber: `77${seq}${Date.now() % 100000}`, creditEnabled: true, creditTermDays: 30 } });
}

async function newCollection(s: Seed, customerId: string, tenders: { method: 'CASH' | 'TRANSFER' | 'QR' | 'STORE_CREDIT'; amount: string; paymentAccountId?: string }[], shiftId: string | null) {
  seq += 1;
  const total = tenders.reduce((acc, tender) => acc + Math.round(Number(tender.amount) * 100), 0) / 100;
  return prisma.collection.create({
    data: {
      companyId: s.company.id,
      number: `CB-${String(seq).padStart(4, '0')}`,
      customerId,
      date: dayDate(),
      total: total.toFixed(2),
      shiftId,
      createdById: s.user.id,
      tenders: { create: tenders.map((tender) => ({ companyId: s.company.id, method: tender.method, amount: tender.amount, paymentAccountId: tender.paymentAccountId ?? null })) },
    },
    include: { tenders: true },
  });
}

describe('Entries of receivables (integration, real Postgres)', () => {
  afterAll(cleanup);

  it('books a collection: cash of the shift register, bank money and store credit against the receivable of the customer', async () => {
    const s = await seed('cb1');
    const customer = await newCustomer(s);
    const cashAccount = await prisma.account.create({ data: { companyId: s.company.id, code: '1.1.1.09', name: 'Caja 1', level: 4, type: 'ASSET', nature: 'DEBIT' } });
    await prisma.accountMapping.create({ data: { companyId: s.company.id, role: `cash.register:${s.register.id}`, accountId: cashAccount.id } });
    const bank = await prisma.paymentAccount.create({ data: { companyId: s.company.id, name: 'Unión', bankName: 'Banco Unión', accountNumber: '123', currency: 'BOB' } });
    const bankAccount = await prisma.account.create({ data: { companyId: s.company.id, code: '1.1.1.10', name: 'Banco Unión', level: 4, type: 'ASSET', nature: 'DEBIT' } });
    await prisma.accountMapping.create({ data: { companyId: s.company.id, role: `bank:${bank.id}`, accountId: bankAccount.id } });
    const collection = await newCollection(s, customer.id, [{ method: 'CASH', amount: '60.00' }, { method: 'QR', amount: '30.00', paymentAccountId: bank.id }, { method: 'STORE_CREDIT', amount: '10.00' }], s.shift.id);

    const outcome = await service.handle('collection.registered', s.company.id, nextOutbox(), { collectionId: collection.id });
    expect(outcome).toMatchObject({ status: 'POSTED' });
    const [entry] = await entriesOf(s);
    expect(entry?.gloss).toBe(`Cobro ${collection.number}`);
    expect(isBalancedEntry(entry)).toBe(true);
    expect(entry?.sourceType).toBe('COLLECTION');
    const byAccount = Object.fromEntries((entry?.lines ?? []).map((line) => [line.accountId, line]));
    expect(byAccount[cashAccount.id]?.debit.toFixed(2)).toBe('60.00');
    expect(byAccount[bankAccount.id]?.debit.toFixed(2)).toBe('30.00');
    expect(linesByRole(s, entry)).toMatchObject({ 'customer.store-credit': { debit: '10.00', credit: '0.00' }, 'ar.customers': { debit: '0.00', credit: '100.00' } });
    expect(entry?.lines.filter((line) => line.partyId === customer.id)).toHaveLength(2);
  });

  it('without a shift the cash is debited to the general cash, and the same event books once', async () => {
    const s = await seed('cb2');
    const customer = await newCustomer(s);
    const collection = await newCollection(s, customer.id, [{ method: 'CASH', amount: '80.00' }], null);
    const outbox = nextOutbox();
    expect((await service.handle('collection.registered', s.company.id, outbox, { collectionId: collection.id })).status).toBe('POSTED');
    expect((await service.handle('collection.registered', s.company.id, outbox, { collectionId: collection.id })).status).toBe('ALREADY_POSTED');
    const entries = await entriesOf(s);
    expect(entries).toHaveLength(1);
    expect(linesByRole(s, entries[0])).toMatchObject({ 'cash.default': { debit: '80.00', credit: '0.00' }, 'ar.customers': { debit: '0.00', credit: '80.00' } });
  });

  it('a bank method falls back to the default bank account when the account has no mapping', async () => {
    const s = await seed('cb3');
    const customer = await newCustomer(s);
    const bank = await prisma.paymentAccount.create({ data: { companyId: s.company.id, name: 'Sin mapa', bankName: 'Banco', accountNumber: '9', currency: 'BOB' } });
    const collection = await newCollection(s, customer.id, [{ method: 'TRANSFER', amount: '25.00', paymentAccountId: bank.id }], null);
    await service.handle('collection.registered', s.company.id, nextOutbox(), { collectionId: collection.id });
    expect(linesByRole(s, (await entriesOf(s))[0])).toMatchObject({ 'bank.bob': { debit: '25.00', credit: '0.00' } });
  });

  it('cancelling reverses the entry of the collection, once', async () => {
    const s = await seed('cb4');
    const customer = await newCustomer(s);
    const collection = await newCollection(s, customer.id, [{ method: 'CASH', amount: '40.00' }], null);
    await service.handle('collection.registered', s.company.id, nextOutbox(), { collectionId: collection.id });
    const cancel = nextOutbox();
    expect((await service.handle('collection.cancelled', s.company.id, cancel, { collectionId: collection.id })).status).toBe('POSTED');
    expect((await service.handle('collection.cancelled', s.company.id, cancel, { collectionId: collection.id })).status).toBe('ALREADY_POSTED');
    const entries = await entriesOf(s);
    expect(entries).toHaveLength(2);
    expect(linesByRole(s, entries.find((entry) => entry.sourceEvent === 'collection.cancelled'))).toMatchObject({ 'cash.default': { debit: '0.00', credit: '40.00' }, 'ar.customers': { debit: '40.00', credit: '0.00' } });
  });

  it('a cancellation with no entry to mirror waits in the inbox', async () => {
    const s = await seed('cb5');
    const customer = await newCustomer(s);
    const collection = await newCollection(s, customer.id, [{ method: 'CASH', amount: '40.00' }], null);
    expect(await service.handle('collection.cancelled', s.company.id, nextOutbox(), { collectionId: collection.id })).toMatchObject({ status: 'PENDING', code: 'ORIGINAL_ENTRY_MISSING' });
  });

  it('books a store credit refund against cash or the bank, and reverses it when cancelled', async () => {
    const s = await seed('cb6');
    const customer = await newCustomer(s);
    seq += 1;
    const refund = await prisma.storeCreditRefund.create({ data: { companyId: s.company.id, number: `DS-${String(seq).padStart(4, '0')}`, customerId: customer.id, date: dayDate(), amount: '35.00', method: 'CASH', shiftId: s.shift.id, createdById: s.user.id } });
    expect((await service.handle('store-credit.refunded', s.company.id, nextOutbox(), { refundId: refund.id })).status).toBe('POSTED');
    let entries = await entriesOf(s);
    expect(linesByRole(s, entries[0])).toMatchObject({ 'customer.store-credit': { debit: '35.00', credit: '0.00' }, 'cash.default': { debit: '0.00', credit: '35.00' } });
    const original = entries[0];
    expect((await service.handle('store-credit.refund-cancelled', s.company.id, nextOutbox(), { refundId: refund.id })).status).toBe('POSTED');
    entries = await entriesOf(s);
    expect(entries).toHaveLength(2);
    // the refund and its reversal are vouchers of different types, each numbered from 1: pick the reversal by id, not by position
    expect(linesByRole(s, entries.find((entry) => entry.id !== original?.id))).toMatchObject({ 'customer.store-credit': { debit: '0.00', credit: '35.00' } });
  });

  it('the cash movement of a collection or of a refund is never booked as other income or expense', async () => {
    const s = await seed('cb7');
    const movement = await prisma.cashMovement.create({ data: { companyId: s.company.id, shiftId: s.shift.id, type: 'INCOME', amount: '50.00', reason: 'Cobro CB-0001', refType: 'COLLECTION', refId: s.shift.id, userId: s.user.id } });
    expect(await service.handle('sales.cash-movement.created', s.company.id, nextOutbox(), { movementId: movement.id })).toEqual({ status: 'SKIPPED', reason: 'BOOKED_BY_RECEIVABLES' });
    expect(await entriesOf(s)).toHaveLength(0);
  });

  describe('what was collected on a sale that is cancelled or returned afterwards becomes store credit', () => {
    /** A credit sale of `total` for the customer, with its only payment on credit. */
    async function creditSale(s: Seed, customerId: string, number: string, total: string) {
      const checkout = await prisma.posCheckout.create({ data: { companyId: s.company.id, cashierId: s.user.id, shiftId: s.shift.id, status: 'COMPLETED' } });
      return prisma.sale.create({
        data: {
          companyId: s.company.id,
          number,
          checkoutId: checkout.id,
          shiftId: s.shift.id,
          branchId: s.branch.id,
          warehouseId: s.warehouse.id,
          customerId,
          subtotal: total,
          total,
          createdById: s.user.id,
          payments: { create: [{ companyId: s.company.id, method: 'CREDIT', amount: total, dueDate: dayDate() }] },
        },
        include: { payments: true },
      });
    }

    /** A collection in cash of `amount`, applied to the credit of the sale. */
    async function collect(s: Seed, customerId: string, sale: Awaited<ReturnType<typeof creditSale>>, amount: string) {
      const collection = await newCollection(s, customerId, [{ method: 'CASH', amount }], null);
      await prisma.collectionAllocation.create({ data: { companyId: s.company.id, collectionId: collection.id, salePaymentId: sale.payments[0]!.id, amount } });
      expect((await service.handle('collection.registered', s.company.id, nextOutbox(), { collectionId: collection.id })).status).toBe('POSTED');
      return collection;
    }

    async function newReturn(s: Seed, saleId: string, number: string, total: string) {
      return prisma.saleReturn.create({
        data: { companyId: s.company.id, saleId, number, reason: 'Producto con falla', refundMethod: 'CASH', total, shiftId: s.shift.id, registerId: s.shift.registerId, createdById: s.user.id, approvedAt: new Date() },
      });
    }

    /** The balance of a role for one customer over all the entries, debit minus credit. */
    async function balance(s: Seed, role: string, customerId: string) {
      const lines = await prisma.journalLine.findMany({ where: { companyId: s.company.id, accountId: s.accounts.get(role) as string, partyId: customerId } });
      return (lines.reduce((acc, line) => acc + Math.round(Number(line.debit) * 100) - Math.round(Number(line.credit) * 100), 0) / 100).toFixed(2);
    }

    it('cancelling a partly collected sale credits store credit with the collected part and the receivable with the rest, once', async () => {
      const s = await seed('cv1');
      const customer = await newCustomer(s);
      const sale = await creditSale(s, customer.id, 'V-1', '100.00');
      expect((await service.handle('sale.completed', s.company.id, nextOutbox(), { saleId: sale.id, number: 'V-1', total: '100.00' })).status).toBe('POSTED');
      await collect(s, customer.id, sale, '60.00');
      await prisma.sale.update({ where: { id: sale.id }, data: { status: 'CANCELLED' } });
      const id = nextOutbox();
      expect((await service.handle('sales.cancellation.approved', s.company.id, id, { saleId: sale.id, saleNumber: 'V-1' })).status).toBe('POSTED');
      expect((await service.handle('sales.cancellation.approved', s.company.id, id, { saleId: sale.id, saleNumber: 'V-1' })).status).toBe('ALREADY_POSTED');
      const entries = await entriesOf(s);
      expect(entries).toHaveLength(3);
      const cancellation = entries.find((entry) => entry.sourceEvent === 'sales.cancellation.approved');
      expect(isBalancedEntry(cancellation)).toBe(true);
      expect(linesByRole(s, cancellation)).toMatchObject({ 'ar.customers': { debit: '0.00', credit: '40.00' }, 'customer.store-credit': { debit: '0.00', credit: '60.00' } });
      // the receivable of the customer is closed and the collected 60 is owed to the customer as store credit
      expect(await balance(s, 'ar.customers', customer.id)).toBe('0.00');
      expect(await balance(s, 'customer.store-credit', customer.id)).toBe('-60.00');
    });

    it('cancelling a sale with nothing collected books the plain mirror', async () => {
      const s = await seed('cv2');
      const customer = await newCustomer(s);
      const sale = await creditSale(s, customer.id, 'V-1', '100.00');
      await service.handle('sale.completed', s.company.id, nextOutbox(), { saleId: sale.id, number: 'V-1', total: '100.00' });
      await prisma.sale.update({ where: { id: sale.id }, data: { status: 'CANCELLED' } });
      expect((await service.handle('sales.cancellation.approved', s.company.id, nextOutbox(), { saleId: sale.id, saleNumber: 'V-1' })).status).toBe('POSTED');
      const cancellation = (await entriesOf(s)).find((entry) => entry.sourceEvent === 'sales.cancellation.approved');
      expect(linesByRole(s, cancellation)['customer.store-credit']).toBeUndefined();
      expect(await balance(s, 'ar.customers', customer.id)).toBe('0.00');
    });

    it('a return of a fully collected sale takes the whole credit reduction to store credit and leaves the receivable alone', async () => {
      const s = await seed('cv3');
      const customer = await newCustomer(s);
      const sale = await creditSale(s, customer.id, 'V-1', '100.00');
      await service.handle('sale.completed', s.company.id, nextOutbox(), { saleId: sale.id, number: 'V-1', total: '100.00' });
      await collect(s, customer.id, sale, '100.00');
      const row = await newReturn(s, sale.id, 'D-1', '40.00');
      const payload = { returnId: row.id, paidOut: '0.00', creditReduction: '40.00', creditConverted: '40.00' };
      const id = nextOutbox();
      expect((await service.handle('sales.return.completed', s.company.id, id, payload)).status).toBe('POSTED');
      expect((await service.handle('sales.return.completed', s.company.id, id, payload)).status).toBe('ALREADY_POSTED');
      const entry = (await entriesOf(s)).find((item) => item.sourceType === 'SALE_RETURN');
      expect(isBalancedEntry(entry)).toBe(true);
      expect(linesByRole(s, entry)['ar.customers']).toBeUndefined();
      expect(linesByRole(s, entry)['customer.store-credit']).toEqual({ debit: '0.00', credit: '40.00' });
      expect(await balance(s, 'ar.customers', customer.id)).toBe('0.00');
      expect(await balance(s, 'customer.store-credit', customer.id)).toBe('-40.00');
    });

    it('a return of a partly collected sale: only what the collection exceeds is store credit and the rest lowers the receivable', async () => {
      const s = await seed('cv4');
      const customer = await newCustomer(s);
      const sale = await creditSale(s, customer.id, 'V-1', '100.00');
      await service.handle('sale.completed', s.company.id, nextOutbox(), { saleId: sale.id, number: 'V-1', total: '100.00' });
      await collect(s, customer.id, sale, '60.00');
      // 70 returned: the 40 still owed is written off and 30 of what was collected becomes store credit
      const row = await newReturn(s, sale.id, 'D-1', '70.00');
      expect((await service.handle('sales.return.completed', s.company.id, nextOutbox(), { returnId: row.id, paidOut: '0.00', creditReduction: '70.00', creditConverted: '30.00' })).status).toBe('POSTED');
      const entry = (await entriesOf(s)).find((item) => item.sourceType === 'SALE_RETURN');
      expect(linesByRole(s, entry)).toMatchObject({ 'ar.customers': { debit: '0.00', credit: '40.00' }, 'customer.store-credit': { debit: '0.00', credit: '30.00' } });
      expect(await balance(s, 'ar.customers', customer.id)).toBe('0.00');
      expect(await balance(s, 'customer.store-credit', customer.id)).toBe('-30.00');
    });

    it('waits when the converted part is more than the credit reduction', async () => {
      const s = await seed('cv5');
      const customer = await newCustomer(s);
      const sale = await creditSale(s, customer.id, 'V-1', '100.00');
      await service.handle('sale.completed', s.company.id, nextOutbox(), { saleId: sale.id, number: 'V-1', total: '100.00' });
      const row = await newReturn(s, sale.id, 'D-1', '40.00');
      const outcome = await service.handle('sales.return.completed', s.company.id, nextOutbox(), { returnId: row.id, paidOut: '0.00', creditReduction: '40.00', creditConverted: '50.00' });
      expect(outcome).toMatchObject({ status: 'PENDING', code: 'REFUND_MISMATCH' });
    });
  });
});
