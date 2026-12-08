/**
 * Integration test of the goods receipts (HU-COM-03, 13, 14) against the real Postgres: stock and kardex, the cost of a domestic
 * receipt, the shortfall as a pending adjustment, what refuses a receipt, the list and the form context, tenant isolation, and the
 * concurrency cases (excess race, receipt against a sale, numbering).
 */
import type { PrismaService } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { StockMovementService } from '../../inventory/stock-movement.service';
import { codeOf } from '../../sales/pos/pos.int-fixture';
import { createPurchasingFixture, KNOWN_NIT } from '../purchasing.int-fixture';

const fx = createPurchasingFixture('receipts');
const { state } = fx;

const tomorrow = () => new Date(Date.now() - 4 * 3_600_000 + 86_400_000).toISOString().slice(0, 10);

describe('Goods receipts (integration, real Postgres)', () => {
  beforeAll(() => fx.setup(), 60_000);
  afterAll(() => fx.teardown());
  beforeEach(async () => {
    fx.useCompany(state.companyId);
    // every order is approved by itself, so a test only has to send it
    await fx.setSetting('purchasing.approvalThreshold', '1000000');
  });
  afterEach(() => fx.clean());

  const buyer = () => fx.as(state.cashier, { permissions: ['purchasing.orders.create'] });
  const warehouse = () => fx.as(state.cashier, { permissions: ['purchasing.receipts.record', 'purchasing.receipts.view'] });
  let seq = 0;

  const supplier = async (overrides: Record<string, unknown> = {}) => {
    seq += 1;
    return state.base.supplier.create({
      data: {
        companyId: state.companyId,
        code: `PR-R${seq}`,
        name: `Proveedor ${seq}`,
        origin: 'DOMESTIC',
        nit: `${KNOWN_NIT.slice(0, 6)}${String(3000 + seq)}`,
        nitStatus: 'VERIFIED',
        currency: 'BOB',
        paymentTermDays: 30,
        createdById: state.cashier.userId,
        ...overrides,
      },
    });
  };

  /** A product with 4 pieces in the central warehouse, cost Bs 100. */
  const product = () => fx.newProduct({ stock: { [state.centralId]: 4 } });

  /** A sent order. `lines` are [product, quantity, unit cost]. */
  const sentOrder = async (opts: { currency?: 'BOB' | 'USD'; lines?: { productId: string; quantity: number; unitCost: string }[]; supplierId?: string } = {}) => {
    const lines = opts.lines ?? [{ productId: (await product()).id, quantity: 10, unitCost: '12.5000' }];
    const draft = await buyer().orders.create({
      supplierId: opts.supplierId ?? (await supplier()).id,
      currency: opts.currency ?? 'BOB',
      branchId: state.branchId,
      expectedAt: tomorrow(),
      lines,
    });
    const approved = await buyer().lifecycle.submit(draft.id, draft.updatedAt);
    expect(approved.status).toBe('APPROVED');
    return buyer().sending.send(approved.id, { via: 'PRINT', expectedUpdatedAt: approved.updatedAt });
  };

  const stockOf = async (productId: string, warehouseId = state.centralId) =>
    (await state.base.stockLevel.findUnique({ where: { productId_warehouseId: { productId, warehouseId } } }))?.quantity ?? 0;

  const lineOf = (order: { lines: { id: string }[] }, index = 0) => order.lines[index].id;

  describe('confirm (HU-COM-03)', () => {
    it('adds the received pieces to the warehouse of the order and writes a PURCHASE_RECEIPT movement with the cost of the order times its rate', async () => {
      const p = await product();
      const order = await sentOrder({ currency: 'USD', lines: [{ productId: p.id, quantity: 10, unitCost: '250.0000' }] });
      expect(order.status).toBe('SENT');

      const receipt = await warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: lineOf(order), received: 10 }] });
      expect(receipt).toMatchObject({ number: 'RC-0001', status: 'CONFIRMED', currency: 'USD', total: '2500.00', shortfallPieces: 0, adjustment: null });
      expect(receipt.warehouse.id).toBe(state.centralId);
      expect(receipt.branch.id).toBe(state.branchId);
      expect(receipt.lines[0]).toMatchObject({ pending: 10, received: 10, difference: 0, unitCost: '250.0000', subtotal: '2500.00' });
      expect(await stockOf(p.id)).toBe(14);

      const movement = await state.base.stockMovement.findFirstOrThrow({ where: { productId: p.id, type: 'PURCHASE_RECEIPT' } });
      expect(movement).toMatchObject({ quantity: 10, balanceAfter: 14, refType: 'GOODS_RECEIPT', refId: receipt.id, refNumber: 'RC-0001', warehouseId: state.centralId });
      expect(movement.unitCost?.toFixed(4)).toBe('1740.0000');

      const after = await buyer().orders.detail(order.id);
      expect(after.status).toBe('RECEIVED');
      expect(await state.base.purchaseOrderItem.findFirstOrThrow({ where: { purchaseOrderId: order.id } })).toMatchObject({ receivedQuantity: 10 });
      expect((await state.base.purchaseOrder.findFirstOrThrow({ where: { id: order.id } })).receivedAt).not.toBeNull();

      const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'purchasing.receipt.confirm', entityId: receipt.id } });
      expect(audit.after).toMatchObject({ number: 'RC-0001', orderStatus: 'RECEIVED', pieces: 10 });
      const event = await state.base.outboxEvent.findFirstOrThrow({ where: { companyId: state.companyId, type: 'goods-receipt.confirmed' } });
      expect(event.payload).toMatchObject({ receiptId: receipt.id, number: 'RC-0001', total: '2500.00' });
    });

    it('updates the weighted average cost of a domestic receipt from the cost of the order times its rate, with an audit row', async () => {
      const p = await product(); // 4 pieces at Bs 100
      const order = await sentOrder({ lines: [{ productId: p.id, quantity: 10, unitCost: '12.5000' }] });
      await warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: lineOf(order), received: 10 }] });
      // (4 × 100 + 10 × 12.5) / 14 = 37.5
      expect((await state.base.product.findFirstOrThrow({ where: { id: p.id } })).cost?.toFixed(4)).toBe('37.5000');
      const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'inventory.product.cost-update', entityId: p.id } });
      expect(audit.before).toEqual({ cost: '100.0000' });
      expect(audit.after).toMatchObject({ cost: '37.5000', stockBefore: 4, inQty: 10, inUnitCost: '12.5000' });
    });

    it('leaves the cost alone when the company turned the update off', async () => {
      await fx.setSetting('purchasing.updateCostOnReceipt', false);
      const p = await product();
      const order = await sentOrder({ lines: [{ productId: p.id, quantity: 10, unitCost: '12.5000' }] });
      await warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: lineOf(order), received: 10 }] });
      expect((await state.base.product.findFirstOrThrow({ where: { id: p.id } })).cost?.toFixed(4)).toBe('100.0000');
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'inventory.product.cost-update' } })).toBe(0);
    });

    it('has no partial receipts: a short receipt is refused and changes nothing, and the whole order is received with one receipt', async () => {
      const a = await product();
      const b = await product();
      const order = await sentOrder({
        lines: [
          { productId: a.id, quantity: 12, unitCost: '10.0000' },
          { productId: b.id, quantity: 6, unitCost: '20.0000' },
        ],
      });
      await expect(codeOf(warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: order.lines[0].id, received: 12 }, { orderItemId: order.lines[1].id, received: 4 }] }))).resolves.toBe('GOODS_RECEIPT_PARTIAL_NOT_ALLOWED');
      await expect(codeOf(warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: order.lines[0].id, received: 12 }] }))).resolves.toBe('GOODS_RECEIPT_PARTIAL_NOT_ALLOWED');
      expect(await state.base.goodsReceipt.count({ where: { companyId: state.companyId } })).toBe(0);
      expect(await stockOf(a.id)).toBe(4);
      expect((await buyer().orders.detail(order.id)).status).toBe('SENT');

      const receipt = await warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: order.lines[0].id, received: 12 }, { orderItemId: order.lines[1].id, received: 6 }] });
      expect(receipt).toMatchObject({ status: 'CONFIRMED', shortfallPieces: 0, adjustment: null, total: '240.00' });
      expect(await stockOf(a.id)).toBe(16);
      expect(await stockOf(b.id)).toBe(10);
      expect((await buyer().orders.detail(order.id)).status).toBe('RECEIVED');
      // the order is received: a second receipt is refused
      await expect(codeOf(warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: order.lines[0].id, received: 1 }] }))).resolves.toBe('GOODS_RECEIPT_ORDER_NOT_RECEIVABLE');
    });

    it('is refused for an order that was not sent, and the client cannot pick the warehouse', async () => {
      const p = await product();
      const draft = await buyer().orders.create({
        supplierId: (await supplier()).id,
        currency: 'BOB',
        branchId: state.branchId,
        expectedAt: tomorrow(),
        lines: [{ productId: p.id, quantity: 5, unitCost: '1.0000' }],
      });
      await expect(codeOf(warehouse().receiptConfirmation.create({ purchaseOrderId: draft.id, lines: [{ orderItemId: draft.lines[0].id, received: 5 }] }))).resolves.toBe('GOODS_RECEIPT_ORDER_NOT_RECEIVABLE');
      const approved = await buyer().lifecycle.submit(draft.id, draft.updatedAt);
      expect(approved.status).toBe('APPROVED');
      await expect(codeOf(warehouse().receiptConfirmation.create({ purchaseOrderId: draft.id, lines: [{ orderItemId: draft.lines[0].id, received: 5 }] }))).resolves.toBe('GOODS_RECEIPT_ORDER_NOT_RECEIVABLE');
      expect(await stockOf(p.id)).toBe(4);
      // the request has no warehouse field: the receipt takes the one of the order
      const sent = await buyer().sending.send(draft.id, { via: 'PRINT', expectedUpdatedAt: approved.updatedAt });
      const receipt = await warehouse().receiptConfirmation.create({ purchaseOrderId: sent.id, lines: [{ orderItemId: lineOf(sent), received: 5 }] });
      expect(receipt.warehouse.id).toBe(sent.warehouse.id);
    });

    it('refuses excess, an empty receipt, partial pieces, and unknown or repeated lines', async () => {
      const order = await sentOrder();
      const item = lineOf(order);
      await expect(codeOf(warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: item, received: 11 }] }))).resolves.toBe('GOODS_RECEIPT_EXCESS');
      await expect(codeOf(warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: item, received: 0 }] }))).resolves.toBe('GOODS_RECEIPT_EMPTY');
      await expect(codeOf(warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: '00000000-0000-7000-8000-000000000000', received: 1 }] }))).resolves.toBe('GOODS_RECEIPT_LINE_INVALID');
      await expect(
        codeOf(warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: item, received: 1 }, { orderItemId: item, received: 2 }] })),
      ).resolves.toBe('GOODS_RECEIPT_LINE_INVALID');

      await expect(codeOf(warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: item, received: 6 }] }))).resolves.toBe('GOODS_RECEIPT_PARTIAL_NOT_ALLOWED');
      const ok = await warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: item, received: 10 }] });
      expect(ok.status).toBe('CONFIRMED');
      expect(await state.base.goodsReceipt.count({ where: { companyId: state.companyId } })).toBe(1);
    });

    it('hides the order of a branch the user does not operate and the orders of another company', async () => {
      const order = await sentOrder();
      await expect(codeOf(fx.as(state.cashier, { operableBranchIds: [] }).receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: lineOf(order), received: 1 }] }))).resolves.toBe('PURCHASE_ORDER_NOT_FOUND');
      await expect(codeOf(fx.as(state.other, { companyId: state.otherCompanyId }).receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: lineOf(order), received: 1 }] }))).resolves.toBe('PURCHASE_ORDER_NOT_FOUND');
      expect(await state.base.goodsReceipt.count({ where: { companyId: state.companyId } })).toBe(0);
    });
  });

  describe('list, detail and form (HU-COM-13, HU-COM-03)', () => {
    it('lists the receipts with the value per currency, filters and the branch scope', async () => {
      const sup1 = await supplier({ name: 'Andina' });
      const sup2 = await supplier({ name: 'Boliviana', origin: 'FOREIGN', nit: null, nitStatus: 'NOT_APPLICABLE', currency: 'USD' });
      const o1 = await sentOrder({ supplierId: sup1.id });
      const p2 = await product();
      const o2 = await sentOrder({ supplierId: sup2.id, currency: 'USD', lines: [{ productId: p2.id, quantity: 10, unitCost: '3.0000' }] });
      await warehouse().receiptConfirmation.create({ purchaseOrderId: o1.id, lines: [{ orderItemId: lineOf(o1), received: 10 }] });
      await warehouse().receiptConfirmation.create({ purchaseOrderId: o2.id, lines: [{ orderItemId: lineOf(o2), received: 10 }] });

      const all = await warehouse().receipts.list({});
      expect(all.empty).toBe(false);
      expect(all.total).toBe(2);
      expect(all.totals).toEqual({ BOB: '125.00', USD: '30.00' });
      expect(all.items.map((item) => [item.number, item.supplierName, item.orderNumber, item.itemsCount, item.value, item.status])).toEqual([
        ['RC-0002', 'Boliviana', o2.number, 10, '30.00', 'CONFIRMED'],
        ['RC-0001', 'Andina', o1.number, 10, '125.00', 'CONFIRMED'],
      ]);

      expect((await warehouse().receipts.list({ q: 'andina' })).items.map((item) => item.number)).toEqual(['RC-0001']);
      expect((await warehouse().receipts.list({ q: o2.number })).items.map((item) => item.number)).toEqual(['RC-0002']);
      expect((await warehouse().receipts.list({ q: 'RC-0002' })).total).toBe(1);
      expect((await warehouse().receipts.list({ supplierId: sup1.id })).total).toBe(1);
      expect((await warehouse().receipts.list({ status: 'PARTIAL' })).total).toBe(0);
      expect((await warehouse().receipts.list({ status: 'CONFIRMED' })).total).toBe(2);
      expect((await warehouse().receipts.list({ branchId: state.branchId })).total).toBe(2);
      expect((await warehouse().receipts.list({ branchId: '00000000-0000-7000-8000-000000000000' })).total).toBe(0);
      const none = await warehouse().receipts.list({ status: 'CONFIRMED', q: 'zzz' });
      expect(none).toMatchObject({ total: 0, empty: false });

      const scoped = fx.as(state.cashier, { operableBranchIds: [] });
      expect(await scoped.receipts.list({})).toMatchObject({ total: 0, empty: true });
      await expect(codeOf(scoped.receipts.detail(all.items[0].id))).resolves.toBe('GOODS_RECEIPT_NOT_FOUND');
    });

    it('is empty only when the company has no receipt at all, and isolates the companies', async () => {
      expect((await warehouse().receipts.list({})).empty).toBe(true);
      const order = await sentOrder();
      const receipt = await warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: lineOf(order), received: 10 }] });
      const theirs = fx.as(state.other, { companyId: state.otherCompanyId });
      expect((await theirs.receipts.list({})).items).toEqual([]);
      await expect(codeOf(theirs.receipts.detail(receipt.id))).resolves.toBe('GOODS_RECEIPT_NOT_FOUND');
      fx.useCompany(state.companyId);
    });

    it('gives the detail with its lines and who confirmed it', async () => {
      const order = await sentOrder();
      const created = await warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, notes: 'Caja dañada', lines: [{ orderItemId: lineOf(order), received: 10 }] });
      const detail = await warehouse().receipts.detail(created.id);
      expect(detail).toMatchObject({ number: 'RC-0001', status: 'CONFIRMED', notes: 'Caja dañada', confirmedBy: 'User cashier', shortfallPieces: 0, adjustment: null, order: { id: order.id, status: 'RECEIVED' } });
      expect(detail.lines[0]).toMatchObject({ pending: 10, received: 10, difference: 0 });
    });

    it('lists the orders that can receive and gives the form with what is pending per line', async () => {
      const a = await product();
      const sent = await sentOrder({ lines: [{ productId: a.id, quantity: 10, unitCost: '2.0000' }] });
      const draft = await buyer().orders.create({
        supplierId: (await supplier()).id,
        currency: 'BOB',
        branchId: state.branchId,
        expectedAt: tomorrow(),
        lines: [{ productId: a.id, quantity: 1, unitCost: '1.0000' }],
      });
      expect((await warehouse().receipts.receivableOrders()).items.map((item) => [item.id, item.pendingPieces])).toEqual([[sent.id, 10]]);
      await expect(codeOf(warehouse().receipts.formContext(draft.id))).resolves.toBe('GOODS_RECEIPT_ORDER_NOT_RECEIVABLE');

      const form = await warehouse().receipts.formContext(sent.id);
      expect(form.lines).toHaveLength(1);
      expect(form.lines[0]).toMatchObject({ ordered: 10, receivedBefore: 0, pending: 10, unitCost: '2.0000' });
      expect(form.order).toMatchObject({ id: sent.id, status: 'SENT', currency: 'BOB' });

      await warehouse().receiptConfirmation.create({ purchaseOrderId: sent.id, lines: [{ orderItemId: lineOf(sent), received: 10 }] });
      expect((await warehouse().receipts.receivableOrders()).items).toEqual([]);
      expect((await fx.as(state.cashier, { operableBranchIds: [] }).receipts.receivableOrders()).items).toEqual([]);
    });
  });

  describe('concurrency', () => {
    it('gives one winner when two receipts of the same order arrive together, and the stock equals one receipt', async () => {
      const p = await product();
      const order = await sentOrder({ lines: [{ productId: p.id, quantity: 10, unitCost: '5.0000' }] });
      const results = await Promise.allSettled([
        warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: lineOf(order), received: 10 }] }),
        warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: lineOf(order), received: 10 }] }),
      ]);
      const ok = results.filter((result) => result.status === 'fulfilled');
      const failed = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
      expect(ok).toHaveLength(1);
      expect(failed).toHaveLength(1);
      expect((failed[0].reason as { getResponse: () => { code: string } }).getResponse().code).toBe('GOODS_RECEIPT_ORDER_NOT_RECEIVABLE');
      expect(await stockOf(p.id)).toBe(14); // 4 + 10, once
      expect(await state.base.goodsReceipt.count({ where: { companyId: state.companyId } })).toBe(1);
      expect((await state.base.purchaseOrderItem.findFirstOrThrow({ where: { purchaseOrderId: order.id } })).receivedQuantity).toBe(10);
    });

    it('does not deadlock a receipt and a sale of the same product, and the balances add up', async () => {
      const p = await product(); // 4 pieces
      const order = await sentOrder({ lines: [{ productId: p.id, quantity: 20, unitCost: '5.0000' }] });
      const prisma = state.base as unknown as PrismaService;
      const stock = new StockMovementService(
        { get: (k: string) => (k === 'companyId' ? state.companyId : k === 'userId' ? state.cashier.userId : null) } as never,
        new SettingsService(prisma),
      );
      const sales = Array.from({ length: 3 }, () =>
        prisma.tenant.$transaction((tx) => stock.apply(tx, { productId: p.id, warehouseId: state.centralId, type: 'SALE', quantity: -1, reason: 'Venta de prueba', refType: 'SALE', refNumber: 'V-TEST' })),
      );
      const results = await Promise.all([warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: lineOf(order), received: 20 }] }), ...sales]);
      expect(results[0]).toMatchObject({ status: 'CONFIRMED' });
      expect(await stockOf(p.id)).toBe(4 + 20 - 3);
      const movements = await state.base.stockMovement.findMany({ where: { productId: p.id }, orderBy: { createdAt: 'asc' } });
      // the chain of balances is consistent whatever the order the movements ran in
      let balance = 0;
      for (const movement of movements) {
        balance += movement.quantity;
        expect(movement.balanceAfter).toBe(balance);
      }
    });

    it('gives ten parallel receipts ten consecutive numbers', async () => {
      const orders = [];
      for (let i = 0; i < 10; i += 1) orders.push(await sentOrder({ lines: [{ productId: (await product()).id, quantity: 3, unitCost: '1.0000' }] }));
      const receipts = await Promise.all(orders.map((order) => warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, lines: [{ orderItemId: lineOf(order), received: 3 }] })));
      const numbers = receipts.map((receipt) => Number(receipt.number.slice(3))).sort((a, b) => a - b);
      expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    }, 60_000);
  });
});
