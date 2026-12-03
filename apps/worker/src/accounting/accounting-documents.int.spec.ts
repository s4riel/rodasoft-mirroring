/**
 * Integration test of the automatic entries of the documents other than the sale (HU-CON-02) against the real Postgres: sales return, cash shift difference,
 * cash movements, goods receipt, purchase invoice, supplier payment and import file. Each one books balanced lines on the accounts of the mappings, once.
 */
import { randomUUID } from 'node:crypto';
import { cleanup, entriesOf, isBalancedEntry, linesByRole, newSale, nextOutbox, prisma, seed, service, today, type Seed } from './accounting-posting.int-fixture';

const fixedDay = () => new Date(`${today()}T00:00:00.000Z`);

async function newSupplier(s: Seed, code: string, nitStatus: 'VERIFIED' | 'OBSERVED' = 'VERIFIED') {
  return prisma.supplier.create({
    data: { companyId: s.company.id, code, name: `Proveedor ${code}`, origin: 'DOMESTIC', nit: `1${code.replace(/\D/g, '')}`, nitStatus, currency: 'BOB', paymentTermDays: 30, createdById: s.user.id },
  });
}

async function newOrder(s: Seed, supplierId: string, number: string, currency: 'BOB' | 'USD' = 'BOB') {
  return prisma.purchaseOrder.create({
    data: {
      companyId: s.company.id,
      number,
      supplierId,
      branchId: s.branch.id,
      warehouseId: s.warehouse.id,
      currency,
      exchangeRate: currency === 'USD' ? '6.9600' : '1.0000',
      paymentTermDays: 30,
      expectedAt: fixedDay(),
      status: 'RECEIVED',
      total: '1000.00',
      createdById: s.user.id,
    },
  });
}

async function newReceipt(s: Seed, orderId: string, number: string, total: string, currency: 'BOB' | 'USD' = 'BOB', importFileId: string | null = null) {
  return prisma.goodsReceipt.create({
    data: {
      companyId: s.company.id,
      number,
      purchaseOrderId: orderId,
      importFileId,
      branchId: s.branch.id,
      warehouseId: s.warehouse.id,
      currency,
      exchangeRate: currency === 'USD' ? '6.9600' : '1.0000',
      total,
      status: 'CONFIRMED',
      confirmedAt: new Date(),
      confirmedById: s.user.id,
    },
  });
}

async function newInvoice(
  s: Seed,
  supplierId: string,
  invoiceNumber: string,
  options: { total?: string; vatCredit?: string; status?: 'REGISTERED' | 'OBSERVED'; currency?: 'BOB' | 'USD'; orderId?: string; receiptId?: string } = {},
) {
  const currency = options.currency ?? 'BOB';
  return prisma.purchaseInvoice.create({
    data: {
      companyId: s.company.id,
      supplierId,
      invoiceNumber,
      date: fixedDay(),
      purchaseOrderId: options.orderId ?? null,
      goodsReceiptId: options.receiptId ?? null,
      currency,
      exchangeRate: currency === 'USD' ? '6.9600' : '1.0000',
      total: options.total ?? '100.00',
      withVatCredit: true,
      vatCredit: options.vatCredit ?? '13.00',
      status: options.status ?? 'REGISTERED',
      dueDate: fixedDay(),
      paymentTermDays: 30,
      registeredAt: new Date(),
      createdById: s.user.id,
    },
  });
}

describe('Automatic entries of the documents (integration, real Postgres)', () => {
  afterAll(cleanup);

  describe('sales return (sales.return.completed)', () => {
    const newReturn = (s: Seed, saleId: string, refundMethod: 'CASH' | 'STORE_CREDIT' | 'TRANSFER' = 'CASH') =>
      prisma.saleReturn.create({
        data: {
          companyId: s.company.id,
          saleId,
          number: 'D-1',
          reason: 'Producto con falla',
          refundMethod,
          total: '113.00',
          shiftId: s.shift.id,
          registerId: s.shift.registerId,
          createdById: s.user.id,
          approvedAt: new Date(),
        },
      });

    it('reverses sales, VAT and IT and pays the cash back, balanced and once', async () => {
      const s = await seed('return');
      const sale = await newSale(s, 'V-1');
      const row = await newReturn(s, sale.id);
      const payload = { returnId: row.id, paidOut: '113.00', creditReduction: '0.00' };
      const id = nextOutbox();
      expect((await service.handle('sales.return.completed', s.company.id, id, payload)).status).toBe('POSTED');
      const [entry] = await entriesOf(s);
      expect(entry).toMatchObject({ type: 'EXPENSE', origin: 'AUTOMATIC', sourceType: 'SALE_RETURN', sourceId: row.id, sourceEvent: 'sales.return.completed' });
      expect(isBalancedEntry(entry)).toBe(true);
      expect(linesByRole(s, entry)).toEqual({
        'sales.returns': { debit: '98.31', credit: '0.00' },
        'vat.debit': { debit: '14.69', credit: '0.00' },
        'cash.default': { debit: '0.00', credit: '113.00' },
        'it.payable': { debit: '3.39', credit: '0.00' },
        'it.expense': { debit: '0.00', credit: '3.39' },
      });
      expect(entry?.gloss).toContain('D-1');
      // the same event again, and another job of the same document, book nothing more
      expect((await service.handle('sales.return.completed', s.company.id, id, payload)).status).toBe('ALREADY_POSTED');
      expect((await service.handle('sales.return.completed', s.company.id, nextOutbox(), payload)).status).toBe('ALREADY_POSTED');
      expect(await entriesOf(s)).toHaveLength(1);
    });

    it('waits when the refund does not add up to the total of the return', async () => {
      const s = await seed('returnbad');
      const sale = await newSale(s, 'V-1');
      const row = await newReturn(s, sale.id, 'STORE_CREDIT');
      const outcome = await service.handle('sales.return.completed', s.company.id, nextOutbox(), { returnId: row.id, paidOut: '50.00', creditReduction: '50.00' });
      expect(outcome).toMatchObject({ status: 'PENDING', code: 'REFUND_MISMATCH' });
      expect(await entriesOf(s)).toHaveLength(0);
    });

    it('uses the cost of the stock movement of the returned goods', async () => {
      const s = await seed('returncost');
      const sale = await newSale(s, 'V-1');
      const row = await newReturn(s, sale.id);
      const brand = await prisma.brand.create({ data: { companyId: s.company.id, name: 'SKF' } });
      const category = await prisma.category.create({ data: { companyId: s.company.id, name: 'Rodamientos' } });
      const product = await prisma.product.create({
        data: { companyId: s.company.id, sku: `P-${row.id.slice(0, 8)}`, manufacturerCode: `M-${row.id.slice(0, 8)}`, brandId: brand.id, categoryId: category.id, name: 'Rodamiento', salePrice: '113.00', cost: '20.0000' },
      });
      await prisma.stockMovement.create({
        data: { companyId: s.company.id, productId: product.id, warehouseId: s.warehouse.id, type: 'RETURN', quantity: 2, balanceAfter: 2, refType: 'SALE_RETURN', refId: row.id, unitCost: '20.0000', userId: s.user.id },
      });
      expect((await service.handle('sales.return.completed', s.company.id, nextOutbox(), { returnId: row.id, paidOut: '113.00', creditReduction: '0.00' })).status).toBe('POSTED');
      const [entry] = await entriesOf(s);
      expect(isBalancedEntry(entry)).toBe(true);
      expect(linesByRole(s, entry)['inventory']).toEqual({ debit: '40.00', credit: '0.00' });
      expect(linesByRole(s, entry)['cogs']).toEqual({ debit: '0.00', credit: '40.00' });
    });
  });

  describe('cash shift difference (sales.cash-shift.closed / reviewed)', () => {
    const close = (s: Seed, difference: string) => prisma.cashShift.update({ where: { id: s.shift.id }, data: { status: 'CLOSED', closedAt: new Date(), differenceAmount: difference } });

    it('books a shortage against the cash of the register, once for the close and the review', async () => {
      const s = await seed('shortage');
      await close(s, '-5.00');
      const payload = { shiftId: s.shift.id };
      expect((await service.handle('sales.cash-shift.closed', s.company.id, nextOutbox(), payload)).status).toBe('POSTED');
      expect((await service.handle('sales.cash-shift.reviewed', s.company.id, nextOutbox(), payload)).status).toBe('ALREADY_POSTED');
      const entries = await entriesOf(s);
      expect(entries).toHaveLength(1);
      expect(isBalancedEntry(entries[0])).toBe(true);
      expect(linesByRole(s, entries[0])).toEqual({ 'cash.shortage': { debit: '5.00', credit: '0.00' }, 'cash.default': { debit: '0.00', credit: '5.00' } });
    });

    it('books a surplus as cash against the surplus account', async () => {
      const s = await seed('surplus');
      await close(s, '7.50');
      expect((await service.handle('sales.cash-shift.reviewed', s.company.id, nextOutbox(), { shiftId: s.shift.id })).status).toBe('POSTED');
      const [entry] = await entriesOf(s);
      expect(isBalancedEntry(entry)).toBe(true);
      expect(linesByRole(s, entry)).toEqual({ 'cash.default': { debit: '7.50', credit: '0.00' }, 'cash.surplus': { debit: '0.00', credit: '7.50' } });
    });

    it('books nothing when the count matched', async () => {
      const s = await seed('exact');
      await close(s, '0.00');
      expect(await service.handle('sales.cash-shift.closed', s.company.id, nextOutbox(), { shiftId: s.shift.id })).toEqual({ status: 'SKIPPED', reason: 'NO_DIFFERENCE' });
      expect(await entriesOf(s)).toHaveLength(0);
    });

    it('uses the account of the register when it has its own mapping', async () => {
      const s = await seed('ownregister');
      const own = await prisma.account.create({ data: { companyId: s.company.id, code: '1.1.1.77', name: 'Caja 1', level: 4, type: 'ASSET', nature: 'DEBIT' } });
      await prisma.accountMapping.create({ data: { companyId: s.company.id, role: `cash.register:${s.shift.registerId}`, accountId: own.id } });
      await close(s, '-3.00');
      await service.handle('sales.cash-shift.closed', s.company.id, nextOutbox(), { shiftId: s.shift.id });
      const [entry] = await entriesOf(s);
      expect(entry?.lines.find((line) => line.accountId === own.id)?.credit.toFixed(2)).toBe('3.00');
      expect(entry?.lines.find((line) => line.accountId === s.accounts.get('cash.default'))).toBeUndefined();
    });
  });

  describe('cash movements (sales.cash-movement.created / sales.cash-expense.decided)', () => {
    const movement = (s: Seed, data: { type: 'INCOME' | 'EXPENSE'; amount: string; concept?: string | null; reason?: string; status?: 'PENDING' | 'POSTED' | 'REJECTED' }) =>
      prisma.cashMovement.create({
        data: { companyId: s.company.id, shiftId: s.shift.id, type: data.type, amount: data.amount, concept: data.concept ?? null, reason: data.reason ?? null, status: data.status ?? 'POSTED', userId: s.user.id },
      });

    it('books an expense on the account of its concept against the cash, once', async () => {
      const s = await seed('expense');
      const row = await movement(s, { type: 'EXPENSE', amount: '40.00', concept: 'FREIGHT', reason: 'Flete de mercadería' });
      const payload = { movementId: row.id };
      expect((await service.handle('sales.cash-movement.created', s.company.id, nextOutbox(), payload)).status).toBe('POSTED');
      expect((await service.handle('sales.cash-movement.created', s.company.id, nextOutbox(), payload)).status).toBe('ALREADY_POSTED');
      const entries = await entriesOf(s);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ type: 'EXPENSE', sourceType: 'CASH_MOVEMENT' });
      expect(isBalancedEntry(entries[0])).toBe(true);
      expect(linesByRole(s, entries[0])).toEqual({ 'cash.expense:FREIGHT': { debit: '40.00', credit: '0.00' }, 'cash.default': { debit: '0.00', credit: '40.00' } });
      expect(entries[0]?.lines.find((line) => line.accountId === s.accounts.get('cash.expense:FREIGHT'))?.gloss).toBe('Flete de mercadería');
    });

    it('falls back to the default expense account for a concept with no account of its own', async () => {
      const s = await seed('expensedefault');
      const row = await movement(s, { type: 'EXPENSE', amount: '12.00', concept: 'SNACKS' });
      await service.handle('sales.cash-movement.created', s.company.id, nextOutbox(), { movementId: row.id });
      expect(linesByRole(s, (await entriesOf(s))[0])).toEqual({ 'expenses.default': { debit: '12.00', credit: '0.00' }, 'cash.default': { debit: '0.00', credit: '12.00' } });
    });

    it('books an income as cash against other income', async () => {
      const s = await seed('income');
      const row = await movement(s, { type: 'INCOME', amount: '25.00' });
      await service.handle('sales.cash-movement.created', s.company.id, nextOutbox(), { movementId: row.id });
      const [entry] = await entriesOf(s);
      expect(entry).toMatchObject({ type: 'INCOME' });
      expect(isBalancedEntry(entry)).toBe(true);
      expect(linesByRole(s, entry)).toEqual({ 'cash.default': { debit: '25.00', credit: '0.00' }, 'income.other': { debit: '0.00', credit: '25.00' } });
    });

    it('waits for the approval of a big expense and books it when it is decided', async () => {
      const s = await seed('approval');
      const row = await movement(s, { type: 'EXPENSE', amount: '900.00', concept: 'FREIGHT', status: 'PENDING' });
      expect(await service.handle('sales.cash-movement.created', s.company.id, nextOutbox(), { movementId: row.id })).toEqual({ status: 'SKIPPED', reason: 'NOT_A_MANUAL_MOVEMENT' });
      await prisma.cashMovement.update({ where: { id: row.id }, data: { status: 'REJECTED' } });
      expect((await service.handle('sales.cash-expense.decided', s.company.id, nextOutbox(), { movementId: row.id })).status).toBe('SKIPPED');
      expect(await entriesOf(s)).toHaveLength(0);
      await prisma.cashMovement.update({ where: { id: row.id }, data: { status: 'POSTED' } });
      expect((await service.handle('sales.cash-expense.decided', s.company.id, nextOutbox(), { movementId: row.id })).status).toBe('POSTED');
      expect(await entriesOf(s)).toHaveLength(1);
    });
  });

  describe('goods receipt (goods-receipt.confirmed)', () => {
    it('books the stock against goods received not invoiced, once', async () => {
      const s = await seed('receipt');
      const supplier = await newSupplier(s, 'P1');
      const order = await newOrder(s, supplier.id, 'OC-1');
      const receipt = await newReceipt(s, order.id, 'R-1', '500.00');
      const id = nextOutbox();
      expect((await service.handle('goods-receipt.confirmed', s.company.id, id, { receiptId: receipt.id })).status).toBe('POSTED');
      expect((await service.handle('goods-receipt.confirmed', s.company.id, id, { receiptId: receipt.id })).status).toBe('ALREADY_POSTED');
      const entries = await entriesOf(s);
      expect(entries).toHaveLength(1);
      expect(isBalancedEntry(entries[0])).toBe(true);
      expect(linesByRole(s, entries[0])).toEqual({ inventory: { debit: '500.00', credit: '0.00' }, grni: { debit: '0.00', credit: '500.00' } });
    });

    it('converts a receipt in dollars at its own rate', async () => {
      const s = await seed('receiptusd');
      const supplier = await newSupplier(s, 'P2');
      const order = await newOrder(s, supplier.id, 'OC-1', 'USD');
      const receipt = await newReceipt(s, order.id, 'R-1', '100.00', 'USD');
      await service.handle('goods-receipt.confirmed', s.company.id, nextOutbox(), { receiptId: receipt.id });
      expect(linesByRole(s, (await entriesOf(s))[0])).toEqual({ inventory: { debit: '696.00', credit: '0.00' }, grni: { debit: '0.00', credit: '696.00' } });
    });

    it('leaves the receipt of an import to its file', async () => {
      const s = await seed('receiptimport');
      const supplier = await newSupplier(s, 'P3');
      const order = await newOrder(s, supplier.id, 'OC-1');
      const file = await prisma.importFile.create({ data: { companyId: s.company.id, number: 'IMP-1', purchaseOrderId: order.id, supplierId: supplier.id, currency: 'BOB', exchangeRate: '1.0000', createdById: s.user.id } });
      const receipt = await newReceipt(s, order.id, 'R-1', '500.00', 'BOB', file.id);
      expect(await service.handle('goods-receipt.confirmed', s.company.id, nextOutbox(), { receiptId: receipt.id })).toEqual({ status: 'SKIPPED', reason: 'IMPORT_RECEIPT' });
      expect(await entriesOf(s)).toHaveLength(0);
    });
  });

  describe('purchase invoice (purchase-invoice.registered)', () => {
    it('books the net amount as expense, the VAT credit, and the payable to the supplier with its party, on the day of the invoice', async () => {
      const s = await seed('invoice');
      const supplier = await newSupplier(s, 'P4');
      const invoice = await newInvoice(s, supplier.id, 'F-100');
      const payload = { invoiceId: invoice.id };
      const id = nextOutbox();
      expect((await service.handle('purchase-invoice.registered', s.company.id, id, payload)).status).toBe('POSTED');
      expect((await service.handle('purchase-invoice.registered', s.company.id, id, payload)).status).toBe('ALREADY_POSTED');
      const entries = await entriesOf(s);
      expect(entries).toHaveLength(1);
      expect(entries[0]?.date.toISOString().slice(0, 10)).toBe(today());
      expect(isBalancedEntry(entries[0])).toBe(true);
      expect(linesByRole(s, entries[0])).toEqual({
        'expenses.default': { debit: '87.00', credit: '0.00' },
        'vat.credit': { debit: '13.00', credit: '0.00' },
        'ap.suppliers': { debit: '0.00', credit: '100.00' },
      });
      const payable = entries[0]?.lines.find((line) => line.accountId === s.accounts.get('ap.suppliers'));
      expect(payable).toMatchObject({ partyType: 'SUPPLIER', partyId: supplier.id });
    });

    it('gives no fiscal credit to an invoice of an observed NIT: the whole amount is cost', async () => {
      const s = await seed('observed');
      const supplier = await newSupplier(s, 'P5', 'OBSERVED');
      const invoice = await newInvoice(s, supplier.id, 'F-101', { status: 'OBSERVED' });
      expect((await service.handle('purchase-invoice.registered', s.company.id, nextOutbox(), { invoiceId: invoice.id })).status).toBe('POSTED');
      const [entry] = await entriesOf(s);
      expect(isBalancedEntry(entry)).toBe(true);
      expect(linesByRole(s, entry)).toEqual({ 'expenses.default': { debit: '100.00', credit: '0.00' }, 'ap.suppliers': { debit: '0.00', credit: '100.00' } });
    });

    it('clears goods received not invoiced when the invoice comes after the receipt', async () => {
      const s = await seed('invoicegrni');
      const supplier = await newSupplier(s, 'P6');
      const order = await newOrder(s, supplier.id, 'OC-1');
      const receipt = await newReceipt(s, order.id, 'R-1', '100.00');
      const invoice = await newInvoice(s, supplier.id, 'F-102', { orderId: order.id, receiptId: receipt.id });
      await service.handle('purchase-invoice.registered', s.company.id, nextOutbox(), { invoiceId: invoice.id });
      expect(linesByRole(s, (await entriesOf(s))[0])).toEqual({
        grni: { debit: '87.00', credit: '0.00' },
        'vat.credit': { debit: '13.00', credit: '0.00' },
        'ap.suppliers': { debit: '0.00', credit: '100.00' },
      });
    });

    it('books the net amount of an import invoice to the imports in transit, in Bs at the invoice rate', async () => {
      const s = await seed('invoiceimport');
      const supplier = await newSupplier(s, 'P7');
      const order = await newOrder(s, supplier.id, 'OC-1', 'USD');
      await prisma.importFile.create({ data: { companyId: s.company.id, number: 'IMP-1', purchaseOrderId: order.id, supplierId: supplier.id, currency: 'USD', exchangeRate: '6.9600', createdById: s.user.id } });
      const invoice = await newInvoice(s, supplier.id, 'F-103', { orderId: order.id, currency: 'USD', total: '100.00', vatCredit: '0.00' });
      await service.handle('purchase-invoice.registered', s.company.id, nextOutbox(), { invoiceId: invoice.id });
      const [entry] = await entriesOf(s);
      expect(isBalancedEntry(entry)).toBe(true);
      expect(linesByRole(s, entry)).toEqual({ 'imports.in-transit': { debit: '696.00', credit: '0.00' }, 'ap.suppliers': { debit: '0.00', credit: '696.00' } });
    });

    it('waits when the expense account of the invoice has no mapping', async () => {
      const s = await seed('invoicemissing');
      await prisma.accountMapping.updateMany({ where: { companyId: s.company.id, role: 'expenses.default' }, data: { accountId: null } });
      const supplier = await newSupplier(s, 'P8');
      const invoice = await newInvoice(s, supplier.id, 'F-104');
      expect(await service.handle('purchase-invoice.registered', s.company.id, nextOutbox(), { invoiceId: invoice.id })).toMatchObject({ status: 'PENDING', code: 'MAPPING_MISSING', detail: 'expenses.default' });
    });
  });

  describe('supplier payment (supplier-payment.paid)', () => {
    async function payment(s: Seed, supplierId: string, number: string, rate: string, accountRole: string | null) {
      const account = await prisma.paymentAccount.create({ data: { companyId: s.company.id, name: `Cuenta ${number}`, bankName: 'Banco', accountNumber: number, currency: 'USD' } });
      if (accountRole === 'own') {
        const own = await prisma.account.create({ data: { companyId: s.company.id, code: `1.1.1.9${number.slice(-1)}`, name: `Banco ${number}`, level: 4, type: 'ASSET', nature: 'DEBIT' } });
        await prisma.accountMapping.create({ data: { companyId: s.company.id, role: `bank:${account.id}`, accountId: own.id } });
      }
      const invoice = await newInvoice(s, supplierId, `F-${number}`, { currency: 'USD', total: '100.00', vatCredit: '0.00' });
      const row = await prisma.supplierPayment.create({
        data: {
          companyId: s.company.id,
          number,
          supplierId,
          date: fixedDay(),
          currency: 'USD',
          exchangeRate: rate,
          paymentAccountId: account.id,
          method: 'TRANSFER',
          total: '100.00',
          status: 'PAID',
          paidAt: new Date(),
          paidById: s.user.id,
          createdById: s.user.id,
          allocations: { create: [{ companyId: s.company.id, invoiceId: invoice.id, amount: '100.00' }] },
        },
      });
      return { row, account };
    }

    it('books the payable at the rate of its invoice, the bank at the rate of the payment, and the exchange loss', async () => {
      const s = await seed('paymentloss');
      const supplier = await newSupplier(s, 'P9');
      const { row, account } = await payment(s, supplier.id, 'PG-1', '7.0000', 'own');
      const id = nextOutbox();
      expect((await service.handle('supplier-payment.paid', s.company.id, id, { paymentId: row.id })).status).toBe('POSTED');
      expect((await service.handle('supplier-payment.paid', s.company.id, id, { paymentId: row.id })).status).toBe('ALREADY_POSTED');
      const entries = await entriesOf(s);
      expect(entries).toHaveLength(1);
      expect(entries[0]?.date.toISOString().slice(0, 10)).toBe(today());
      expect(isBalancedEntry(entries[0])).toBe(true);
      expect(linesByRole(s, entries[0])['ap.suppliers']).toEqual({ debit: '696.00', credit: '0.00' });
      expect(linesByRole(s, entries[0])['fx.loss']).toEqual({ debit: '4.00', credit: '0.00' });
      // the bank line is the specific account of the payment account, in dollars
      const own = await prisma.accountMapping.findFirstOrThrow({ where: { companyId: s.company.id, role: `bank:${account.id}` } });
      const bank = entries[0]?.lines.find((line) => line.accountId === own.accountId);
      expect(bank?.credit.toFixed(2)).toBe('700.00');
      expect(bank).toMatchObject({ currency: 'USD' });
      expect(bank?.foreignAmount?.toFixed(2)).toBe('100.00');
      expect(bank?.exchangeRate?.toFixed(4)).toBe('7.0000');
    });

    it('books an exchange gain on the general dollar account when the payment account has none of its own', async () => {
      const s = await seed('paymentgain');
      const supplier = await newSupplier(s, 'P10');
      const { row } = await payment(s, supplier.id, 'PG-2', '6.9000', null);
      expect((await service.handle('supplier-payment.paid', s.company.id, nextOutbox(), { paymentId: row.id })).status).toBe('POSTED');
      const [entry] = await entriesOf(s);
      expect(isBalancedEntry(entry)).toBe(true);
      expect(linesByRole(s, entry)).toEqual({
        'ap.suppliers': { debit: '696.00', credit: '0.00' },
        'bank.usd': { debit: '0.00', credit: '690.00' },
        'fx.gain': { debit: '0.00', credit: '6.00' },
      });
    });
  });

  describe('import file (import-file.confirmed)', () => {
    it('books FOB plus expenses to the stock against the imports in transit, once, and the receipt of the file books nothing', async () => {
      const s = await seed('importfile');
      const supplier = await newSupplier(s, 'P11');
      const order = await newOrder(s, supplier.id, 'OC-1', 'USD');
      const file = await prisma.importFile.create({
        data: { companyId: s.company.id, number: 'IMP-1', purchaseOrderId: order.id, supplierId: supplier.id, currency: 'USD', exchangeRate: '6.9600', status: 'CLOSED', confirmedAt: new Date(), confirmedById: s.user.id, createdById: s.user.id },
      });
      const payload = { importFileId: file.id, fobBob: '1000.00', expensesBob: '250.50' };
      const id = nextOutbox();
      expect((await service.handle('import-file.confirmed', s.company.id, id, payload)).status).toBe('POSTED');
      expect((await service.handle('import-file.confirmed', s.company.id, id, payload)).status).toBe('ALREADY_POSTED');
      const entries = await entriesOf(s);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ sourceType: 'IMPORT_FILE', sourceId: file.id });
      expect(isBalancedEntry(entries[0])).toBe(true);
      expect(linesByRole(s, entries[0])).toEqual({ inventory: { debit: '1250.50', credit: '0.00' }, 'imports.in-transit': { debit: '0.00', credit: '1250.50' } });
      const receipt = await newReceipt(s, order.id, 'R-1', '1250.50', 'USD', file.id);
      expect((await service.handle('goods-receipt.confirmed', s.company.id, nextOutbox(), { receiptId: receipt.id })).status).toBe('SKIPPED');
      expect(await entriesOf(s)).toHaveLength(1);
    });

    it('waits when the file is not there', async () => {
      const s = await seed('importmissing');
      expect(await service.handle('import-file.confirmed', s.company.id, nextOutbox(), { importFileId: randomUUID(), fobBob: '1.00', expensesBob: '0.00' })).toMatchObject({ status: 'PENDING', code: 'SOURCE_NOT_FOUND' });
    });
  });
});
