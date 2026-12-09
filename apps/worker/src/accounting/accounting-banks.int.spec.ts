/**
 * Integration test of the bank tagging of the automatic entries (HU-CON-16, 04) against the real Postgres: the movements of a bank account book balanced lines
 * tagged with the account, the POS receipts by QR and transfer are tagged through `pos_methods`, collections, store-credit refunds and supplier payments carry the
 * account of their bank, the mirror of a cancellation keeps the tag, the cash movement of a deposit is never booked as other income, and every event books once.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, entriesOf, isBalancedEntry, linesByRole, nextOutbox, prisma, seed, service, today, type Seed } from './accounting-posting.int-fixture';

const dayDate = () => new Date(`${today()}T00:00:00.000Z`);
let seq = 0;

async function bankAccount(s: Seed, code: string, data: { currency?: 'BOB' | 'USD'; posMethods?: string[] } = {}) {
  seq += 1;
  const bank = await prisma.paymentAccount.create({ data: { companyId: s.company.id, name: `Banco ${seq}`, bankName: 'Banco Unión', accountNumber: `${seq}00`, currency: data.currency ?? 'BOB', posMethods: data.posMethods ?? [] } });
  const ledger = await prisma.account.create({ data: { companyId: s.company.id, code, name: `Banco ${seq}`, level: 4, type: 'ASSET', nature: 'DEBIT' } });
  await prisma.accountMapping.create({ data: { companyId: s.company.id, role: `bank:${bank.id}`, accountId: ledger.id } });
  return { bank, ledger };
}

async function movement(s: Seed, data: Partial<Parameters<typeof prisma.bankMovement.create>[0]['data']> & { bankAccountId: string; type: 'DEPOSIT' | 'WITHDRAWAL' | 'TRANSFER' | 'CHARGE' | 'ITF' | 'INTEREST' }) {
  seq += 1;
  return prisma.bankMovement.create({
    data: { companyId: s.company.id, number: `MB-${String(seq).padStart(4, '0')}`, date: dayDate(), amount: '100.00', currency: 'BOB', gloss: 'Prueba', createdById: s.user.id, ...(data as object) } as never,
  });
}

const linesOf = (entry: Awaited<ReturnType<typeof entriesOf>>[number] | undefined, accountId: string) => entry?.lines.filter((line) => line.accountId === accountId) ?? [];

describe('Bank tagging of the automatic entries (integration, real Postgres)', () => {
  afterAll(cleanup);

  it('a deposit books balanced lines and tags the bank line with the account', async () => {
    const s = await seed('bk1');
    const { bank, ledger } = await bankAccount(s, '1.1.1.20');
    const row = await movement(s, { bankAccountId: bank.id, type: 'DEPOSIT', registerId: s.register.id, shiftId: s.shift.id });
    const id = nextOutbox();
    expect((await service.handle('bank-movement.registered', s.company.id, id, { movementId: row.id })).status).toBe('POSTED');
    expect((await service.handle('bank-movement.registered', s.company.id, id, { movementId: row.id })).status).toBe('ALREADY_POSTED');
    const entries = await entriesOf(s);
    expect(entries).toHaveLength(1);
    expect(isBalancedEntry(entries[0])).toBe(true);
    expect(linesOf(entries[0], ledger.id)).toMatchObject([{ bankAccountId: bank.id }]);
    expect(linesByRole(s, entries[0])).toMatchObject({ 'cash.default': { debit: '0.00', credit: '100.00' } });
    expect(entries[0]?.lines.filter((line) => line.bankAccountId !== null)).toHaveLength(1);
  });

  it('charge, ITF and interest use their own roles; a transfer tags both legs', async () => {
    const s = await seed('bk2');
    const a = await bankAccount(s, '1.1.1.20');
    const b = await bankAccount(s, '1.1.1.21');
    for (const type of ['CHARGE', 'ITF', 'INTEREST'] as const) {
      const row = await movement(s, { bankAccountId: a.bank.id, type, amount: '7.00' });
      expect((await service.handle('bank-movement.registered', s.company.id, nextOutbox(), { movementId: row.id })).status).toBe('POSTED');
    }
    const transfer = await movement(s, { bankAccountId: a.bank.id, counterBankAccountId: b.bank.id, counterAmount: '100.00', type: 'TRANSFER' });
    expect((await service.handle('bank-movement.registered', s.company.id, nextOutbox(), { movementId: transfer.id })).status).toBe('POSTED');
    const entries = await entriesOf(s);
    const bySource = (id: string) => entries.find((entry) => entry.sourceId === id);
    const tagged = entries.flatMap((entry) => entry.lines).filter((line) => line.bankAccountId !== null);
    expect(tagged).toHaveLength(5);
    const legs = bySource(transfer.id)?.lines ?? [];
    expect(legs.map((line) => line.bankAccountId).sort()).toEqual([a.bank.id, b.bank.id].sort());
    expect(entries.every(isBalancedEntry)).toBe(true);
  });

  it('a USD movement keeps the foreign amount and is valued at the rate', async () => {
    const s = await seed('bk3');
    const { bank, ledger } = await bankAccount(s, '1.1.1.20', { currency: 'USD' });
    const row = await movement(s, { bankAccountId: bank.id, type: 'INTEREST', amount: '10.00', currency: 'USD', exchangeRate: '6.9600' });
    expect((await service.handle('bank-movement.registered', s.company.id, nextOutbox(), { movementId: row.id })).status).toBe('POSTED');
    const [line] = linesOf((await entriesOf(s))[0], ledger.id);
    expect(line).toMatchObject({ currency: 'USD', bankAccountId: bank.id });
    expect(line?.debit.toFixed(2)).toBe('69.60');
    expect(line?.foreignAmount?.toFixed(2)).toBe('10.00');
  });

  it('cancelling mirrors the entry and keeps the tag, so the book balance of the account returns to zero', async () => {
    const s = await seed('bk4');
    const { bank } = await bankAccount(s, '1.1.1.20');
    const row = await movement(s, { bankAccountId: bank.id, type: 'DEPOSIT' });
    await service.handle('bank-movement.registered', s.company.id, nextOutbox(), { movementId: row.id });
    expect((await service.handle('bank-movement.cancelled', s.company.id, nextOutbox(), { movementId: row.id })).status).toBe('POSTED');
    const lines = (await entriesOf(s)).flatMap((entry) => entry.lines).filter((line) => line.bankAccountId === bank.id);
    expect(lines).toHaveLength(2);
    expect(lines.reduce((acc, line) => acc + Number(line.debit) - Number(line.credit), 0)).toBe(0);
  });

  it('a cancellation with no entry to mirror waits; a movement that does not exist waits as well', async () => {
    const s = await seed('bk5');
    const { bank } = await bankAccount(s, '1.1.1.20');
    const row = await movement(s, { bankAccountId: bank.id, type: 'CHARGE' });
    expect(await service.handle('bank-movement.cancelled', s.company.id, nextOutbox(), { movementId: row.id })).toMatchObject({ status: 'PENDING', code: 'ORIGINAL_ENTRY_MISSING' });
    expect(await service.handle('bank-movement.registered', s.company.id, nextOutbox(), { movementId: s.shift.id })).toMatchObject({ status: 'PENDING', code: 'SOURCE_NOT_FOUND' });
  });

  it('the cash movement of a deposit or withdrawal (and of their cancellation) is never booked as other income or expense', async () => {
    const s = await seed('bk6');
    for (const refType of ['BANK_DEPOSIT', 'BANK_DEPOSIT_CANCEL', 'BANK_WITHDRAWAL', 'BANK_WITHDRAWAL_CANCEL']) {
      const cash = await prisma.cashMovement.create({ data: { companyId: s.company.id, shiftId: s.shift.id, type: refType.endsWith('CANCEL') ? 'INCOME' : 'EXPENSE', amount: '50.00', reason: refType, refType, refId: s.shift.id, userId: s.user.id } });
      expect(await service.handle('sales.cash-movement.created', s.company.id, nextOutbox(), { movementId: cash.id })).toEqual({ status: 'SKIPPED', reason: 'BOOKED_BY_BANKS' });
    }
    expect(await entriesOf(s)).toHaveLength(0);
  });

  it('POS receipts by QR and transfer are tagged through pos_methods; an untagged method and cash stay untagged', async () => {
    const s = await seed('bk7');
    const qr = await bankAccount(s, '1.1.1.20', { posMethods: ['QR'] });
    const transfer = await bankAccount(s, '1.1.1.21', { posMethods: ['TRANSFER'] });
    const checkout = await prisma.posCheckout.create({ data: { companyId: s.company.id, cashierId: s.user.id, shiftId: s.shift.id, status: 'COMPLETED' } });
    const sale = await prisma.sale.create({
      data: {
        companyId: s.company.id,
        number: 'V-BK7',
        checkoutId: checkout.id,
        shiftId: s.shift.id,
        branchId: s.branch.id,
        warehouseId: s.warehouse.id,
        subtotal: '300.00',
        total: '300.00',
        createdById: s.user.id,
        payments: {
          create: [
            { companyId: s.company.id, method: 'QR', amount: '100.00' },
            { companyId: s.company.id, method: 'TRANSFER', amount: '120.00' },
            { companyId: s.company.id, method: 'CASH', amount: '80.00' },
          ],
        },
      },
    });
    expect((await service.handle('sale.completed', s.company.id, nextOutbox(), { saleId: sale.id })).status).toBe('POSTED');
    const [entry] = await entriesOf(s);
    expect(isBalancedEntry(entry)).toBe(true);
    const qrLine = entry?.lines.find((line) => line.accountId === s.accounts.get('sales.receipts.qr'));
    const transferLine = entry?.lines.find((line) => line.accountId === s.accounts.get('sales.receipts.transfer'));
    const cashLine = entry?.lines.find((line) => line.accountId === s.accounts.get('cash.default'));
    expect([qrLine?.bankAccountId, transferLine?.bankAccountId, cashLine?.bankAccountId]).toEqual([qr.bank.id, transfer.bank.id, null]);
  });

  it('a POS method no account receives stays untagged', async () => {
    const s = await seed('bk8');
    await bankAccount(s, '1.1.1.20');
    const checkout = await prisma.posCheckout.create({ data: { companyId: s.company.id, cashierId: s.user.id, shiftId: s.shift.id, status: 'COMPLETED' } });
    const sale = await prisma.sale.create({
      data: { companyId: s.company.id, number: 'V-BK8', checkoutId: checkout.id, shiftId: s.shift.id, branchId: s.branch.id, warehouseId: s.warehouse.id, subtotal: '50.00', total: '50.00', createdById: s.user.id, payments: { create: [{ companyId: s.company.id, method: 'QR', amount: '50.00' }] } },
    });
    await service.handle('sale.completed', s.company.id, nextOutbox(), { saleId: sale.id });
    expect((await entriesOf(s))[0]?.lines.filter((line) => line.bankAccountId !== null)).toHaveLength(0);
  });

  it('collections, store-credit refunds and supplier payments tag the line of their bank account', async () => {
    const s = await seed('bk9');
    const a = await bankAccount(s, '1.1.1.20');
    const b = await bankAccount(s, '1.1.1.21');
    const customer = await prisma.customer.create({ data: { companyId: s.company.id, name: 'Cliente', documentType: 1, documentNumber: `55${Date.now() % 1000000}`, creditEnabled: true, creditTermDays: 30 } });
    seq += 1;
    const collection = await prisma.collection.create({
      data: {
        companyId: s.company.id,
        number: `CB-${seq}`,
        customerId: customer.id,
        date: dayDate(),
        total: '90.00',
        createdById: s.user.id,
        tenders: {
          create: [
            { companyId: s.company.id, method: 'TRANSFER', amount: '40.00', paymentAccountId: a.bank.id },
            { companyId: s.company.id, method: 'QR', amount: '50.00', paymentAccountId: b.bank.id },
          ],
        },
      },
    });
    await service.handle('collection.registered', s.company.id, nextOutbox(), { collectionId: collection.id });
    const first = (await entriesOf(s)).find((entry) => entry.sourceType === 'COLLECTION');
    const tags = new Map(first?.lines.filter((line) => line.bankAccountId).map((line) => [line.bankAccountId, line.debit.toFixed(2)]));
    expect(tags.get(a.bank.id)).toBe('40.00');
    expect(tags.get(b.bank.id)).toBe('50.00');

    const refund = await prisma.storeCreditRefund.create({ data: { companyId: s.company.id, number: `DS-${seq}`, customerId: customer.id, date: dayDate(), amount: '20.00', method: 'TRANSFER', paymentAccountId: a.bank.id, createdById: s.user.id } });
    await service.handle('store-credit.refunded', s.company.id, nextOutbox(), { refundId: refund.id });
    const refunded = (await entriesOf(s)).find((entry) => entry.sourceType === 'STORE_CREDIT_REFUND');
    expect(refunded?.lines.filter((line) => line.bankAccountId === a.bank.id)).toHaveLength(1);

    // a collection cancelled keeps both tags on the mirror
    await service.handle('collection.cancelled', s.company.id, nextOutbox(), { collectionId: collection.id });
    const mirror = (await entriesOf(s)).find((entry) => entry.sourceEvent === 'collection.cancelled');
    expect(mirror?.lines.filter((line) => line.bankAccountId !== null)).toHaveLength(2);
  });

  it('a supplier payment tags the line of the paying bank account', async () => {
    const s = await seed('bk10');
    const { bank, ledger } = await bankAccount(s, '1.1.1.20');
    const supplier = await prisma.supplier.create({ data: { companyId: s.company.id, code: 'P-BK', name: 'Proveedor BK', origin: 'DOMESTIC', nit: '1999', nitStatus: 'VERIFIED', currency: 'BOB', paymentTermDays: 30, createdById: s.user.id } });
    const invoice = await prisma.purchaseInvoice.create({
      data: {
        companyId: s.company.id,
        supplierId: supplier.id,
        invoiceNumber: 'F-BK',
        date: dayDate(),
        currency: 'BOB',
        exchangeRate: '1.0000',
        total: '100.00',
        withVatCredit: true,
        vatCredit: '13.00',
        status: 'REGISTERED',
        dueDate: dayDate(),
        paymentTermDays: 30,
        registeredAt: new Date(),
        createdById: s.user.id,
      },
    });
    seq += 1;
    const payment = await prisma.supplierPayment.create({
      data: {
        companyId: s.company.id,
        number: `PG-${seq}`,
        supplierId: supplier.id,
        date: dayDate(),
        currency: 'BOB',
        exchangeRate: '1.0000',
        paymentAccountId: bank.id,
        method: 'TRANSFER',
        total: '100.00',
        status: 'PAID',
        paidAt: new Date(),
        paidById: s.user.id,
        createdById: s.user.id,
        allocations: { create: [{ companyId: s.company.id, invoiceId: invoice.id, amount: '100.00' }] },
      },
    });
    expect((await service.handle('supplier-payment.paid', s.company.id, nextOutbox(), { paymentId: payment.id })).status).toBe('POSTED');
    const [entry] = await entriesOf(s);
    expect(linesOf(entry, ledger.id)).toMatchObject([{ bankAccountId: bank.id }]);
    expect(entry?.lines.filter((line) => line.bankAccountId !== null)).toHaveLength(1);
  });

  it('the backfill of the migration tags the lines booked before the column existed (collections, refunds, supplier payments)', async () => {
    const s = await seed('bk11');
    const a = await bankAccount(s, '1.1.1.20');
    const b = await bankAccount(s, '1.1.1.21');
    const customer = await prisma.customer.create({ data: { companyId: s.company.id, name: 'Cliente', documentType: 1, documentNumber: `66${Date.now() % 1000000}`, creditEnabled: true, creditTermDays: 30 } });
    seq += 1;
    const collection = await prisma.collection.create({
      data: {
        companyId: s.company.id,
        number: `CB-${seq}`,
        customerId: customer.id,
        date: dayDate(),
        total: '90.00',
        createdById: s.user.id,
        tenders: { create: [{ companyId: s.company.id, method: 'CASH', amount: '10.00' }, { companyId: s.company.id, method: 'TRANSFER', amount: '30.00', paymentAccountId: a.bank.id }, { companyId: s.company.id, method: 'QR', amount: '50.00', paymentAccountId: b.bank.id }] },
      },
    });
    const refund = await prisma.storeCreditRefund.create({ data: { companyId: s.company.id, number: `DS-${seq}`, customerId: customer.id, date: dayDate(), amount: '20.00', method: 'QR', paymentAccountId: b.bank.id, createdById: s.user.id } });
    await service.handle('collection.registered', s.company.id, nextOutbox(), { collectionId: collection.id });
    await service.handle('store-credit.refunded', s.company.id, nextOutbox(), { refundId: refund.id });
    // as if the entries had been booked before the column existed
    await prisma.journalLine.updateMany({ where: { companyId: s.company.id }, data: { bankAccountId: null } });

    const sql = readFileSync(join(__dirname, '../../../api/prisma/migrations/20261209130000_accounting_banks/migration.sql'), 'utf8');
    const backfill = sql.slice(sql.indexOf('-- Backfill'));
    const statements = backfill
      .split(/;\s*(?:\r?\n|$)/)
      .map((part) => part.replace(/^--.*$/gm, '').trim())
      .filter(Boolean);
    for (const statement of statements) await prisma.$executeRawUnsafe(statement);

    const entries = await entriesOf(s);
    const collected = entries.find((entry) => entry.sourceType === 'COLLECTION');
    expect(new Map(collected?.lines.filter((line) => line.bankAccountId).map((line) => [line.bankAccountId, line.debit.toFixed(2)]))).toEqual(new Map([[a.bank.id, '30.00'], [b.bank.id, '50.00']]));
    expect(entries.find((entry) => entry.sourceType === 'STORE_CREDIT_REFUND')?.lines.filter((line) => line.bankAccountId === b.bank.id)).toHaveLength(1);
    // the cash line of the collection stays untagged
    expect(collected?.lines.filter((line) => line.bankAccountId === null && Number(line.debit) > 0)).toHaveLength(1);
  });
});
