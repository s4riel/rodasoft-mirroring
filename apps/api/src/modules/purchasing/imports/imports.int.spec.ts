/**
 * Integration test of the import files (HU-COM-15, 16, 04, 17) against the real Postgres: the file that opens when a foreign order is
 * sent, shipping and customs, receipts against an order in import (provisional cost, average untouched), the costs, the apportionment
 * by FOB, weight and quantity, the cost visibility, the confirmation (revalue or keep) that cannot be undone, cancelling, the
 * concurrency of two confirmations, and tenant isolation.
 */
import { codeOf } from '../../sales/pos/pos.int-fixture';
import { createPurchasingFixture, KNOWN_NIT } from '../purchasing.int-fixture';

const fx = createPurchasingFixture('imports');
const { state } = fx;

const tomorrow = () => new Date(Date.now() - 4 * 3_600_000 + 86_400_000).toISOString().slice(0, 10);

describe('Import files (integration, real Postgres)', () => {
  beforeAll(() => fx.setup(), 60_000);
  afterAll(() => fx.teardown());
  beforeEach(async () => {
    fx.useCompany(state.companyId);
    await fx.setSetting('purchasing.approvalThreshold', '100000000');
    await fx.setSetting('purchasing.usdExchangeRate', '6.9600');
  });
  afterEach(() => fx.clean());

  const buyer = () => fx.as(state.cashier, { permissions: ['purchasing.orders.create'] });
  const warehouse = () => fx.as(state.cashier, { permissions: ['purchasing.receipts.record', 'purchasing.receipts.view'] });
  const manager = () => fx.as(state.cashier, { permissions: ['purchasing.imports.view', 'purchasing.imports.manage'] });
  const accountant = () => fx.as(state.cashier, { permissions: ['purchasing.imports.view', 'purchasing.imports.manage', 'inventory.costs.view'] });
  let seq = 0;

  const supplier = async (overrides: Record<string, unknown> = {}) => {
    seq += 1;
    return state.base.supplier.create({
      data: {
        companyId: state.companyId,
        code: `PR-M${seq}`,
        name: `Proveedor ${seq}`,
        origin: 'FOREIGN',
        nitStatus: 'NOT_APPLICABLE',
        currency: 'USD',
        paymentTermDays: 0,
        createdById: state.cashier.userId,
        ...overrides,
      },
    });
  };

  /** A product with 4 pieces at Bs 100 and the given weight. */
  const product = async (weight: string | null = '2.000') => {
    const created = await fx.newProduct({ stock: { [state.centralId]: 4 } });
    if (weight !== null) await state.base.productDimension.create({ data: { productId: created.id, companyId: state.companyId, weight } });
    return created;
  };

  /** A sent order to a foreign supplier: line A, 10 × USD 100 (2 kg) and line B, 5 × USD 200 (10 kg). FOB USD 2.000 = Bs 13.920. */
  const importOrder = async (opts: { weightB?: string | null } = {}) => {
    const a = await product('2.000');
    const b = await product(opts.weightB === undefined ? '10.000' : opts.weightB);
    const draft = await buyer().orders.create({
      supplierId: (await supplier()).id,
      currency: 'USD',
      branchId: state.branchId,
      expectedAt: tomorrow(),
      lines: [
        { productId: a.id, quantity: 10, unitCost: '100.0000' },
        { productId: b.id, quantity: 5, unitCost: '200.0000' },
      ],
    });
    const approved = await buyer().lifecycle.submit(draft.id, draft.updatedAt);
    const sent = await buyer().sending.send(approved.id, { via: 'PRINT', expectedUpdatedAt: approved.updatedAt });
    const file = await state.base.importFile.findFirstOrThrow({ where: { purchaseOrderId: sent.id } });
    return { a, b, order: sent, file };
  };

  const receive = (order: { id: string; lines: { id: string }[] }, quantities: number[]) =>
    warehouse().receiptConfirmation.create({ purchaseOrderId: order.id, lines: order.lines.map((line, index) => ({ orderItemId: line.id, received: quantities[index] })) });

  const costBody = (expectedUpdatedAt: string, over: Record<string, unknown> = {}) => ({
    dui: 'DUI-2026-001',
    customsAgent: 'Agencia Andina',
    exchangeRate: '6.9600',
    costs: [
      { type: 'FREIGHT' as const, concept: 'Flete marítimo', currency: 'USD' as const, amount: '500.00', exchangeRate: '6.9600' },
      { type: 'DUTY' as const, concept: 'Arancel', currency: 'BOB' as const, amount: '1000.00', exchangeRate: '1.0000' },
    ],
    expectedUpdatedAt,
    ...over,
  });

  const stockOf = async (productId: string) => (await state.base.stockLevel.findUniqueOrThrow({ where: { productId_warehouseId: { productId, warehouseId: state.centralId } } })).quantity;
  const costOf = async (productId: string) => (await state.base.product.findFirstOrThrow({ where: { id: productId } })).cost?.toFixed(4);

  describe('the file of an order (HU-COM-15)', () => {
    it('opens IMP-001 as ORDERED when an order to a foreign supplier is sent, with a snapshot of its lines, in the same transaction', async () => {
      const { order, file, a, b } = await importOrder();
      expect(order.status).toBe('IN_IMPORT');
      expect(file).toMatchObject({ number: 'IMP-001', status: 'ORDERED', currency: 'USD', supplierId: order.supplier.id, dui: null, customsAgent: null });
      expect(file.exchangeRate.toFixed(4)).toBe('6.9600');
      const items = await state.base.importFileItem.findMany({ where: { importFileId: file.id }, orderBy: { position: 'asc' } });
      expect(items.map((item) => [item.productId, item.quantity, item.fobUnit.toFixed(4), item.weightKg?.toFixed(3)])).toEqual([
        [a.id, 10, '100.0000', '2.000'],
        [b.id, 5, '200.0000', '10.000'],
      ]);
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'purchasing.import.open', entityId: file.id } })).toBe(1);
    });

    it('does not open a file for a domestic supplier, and numbers the next file IMP-002', async () => {
      const domestic = await supplier({ origin: 'DOMESTIC', nit: `${KNOWN_NIT.slice(0, 6)}7001`, nitStatus: 'VERIFIED', currency: 'BOB', paymentTermDays: 30 });
      const p = await product();
      const draft = await buyer().orders.create({ supplierId: domestic.id, currency: 'BOB', branchId: state.branchId, expectedAt: tomorrow(), lines: [{ productId: p.id, quantity: 1, unitCost: '1.0000' }] });
      const approved = await buyer().lifecycle.submit(draft.id, draft.updatedAt);
      const sent = await buyer().sending.send(approved.id, { via: 'PRINT', expectedUpdatedAt: approved.updatedAt });
      expect(sent.status).toBe('SENT');
      expect(await state.base.importFile.count({ where: { companyId: state.companyId } })).toBe(0);
      await importOrder();
      expect((await importOrder()).file.number).toBe('IMP-002');
    });

    it('lists the files with the FOB per currency, the filters and the branch scope, and shows the detail with its timeline', async () => {
      const first = await importOrder();
      const second = await importOrder();
      const shipped = await manager().importCommands.ship(second.file.id, second.file.updatedAt.toISOString());
      expect(shipped.status).toBe('SHIPPED');

      const all = await manager().imports.list({});
      expect(all).toMatchObject({ total: 2, empty: false });
      expect(all.totals).toEqual({ BOB: '0.00', USD: '4000.00' });
      expect(all.items.map((item) => [item.number, item.status, item.fobTotal, item.supplierName === first.order.supplier.name])).toEqual([
        ['IMP-002', 'SHIPPED', '2000.00', false],
        ['IMP-001', 'ORDERED', '2000.00', true],
      ]);
      expect((await manager().imports.list({ q: 'IMP-001' })).items.map((item) => item.number)).toEqual(['IMP-001']);
      expect((await manager().imports.list({ q: second.order.number })).items.map((item) => item.number)).toEqual(['IMP-002']);
      expect((await manager().imports.list({ status: 'SHIPPED' })).items.map((item) => item.number)).toEqual(['IMP-002']);
      expect((await manager().imports.list({ supplierId: first.order.supplier.id })).items.map((item) => item.number)).toEqual(['IMP-001']);
      const period = new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 7);
      expect((await manager().imports.list({ period })).total).toBe(2);
      expect((await manager().imports.list({ period: '2020-01' })).total).toBe(0);
      await expect(codeOf(manager().imports.list({ period: '2026-13' }))).resolves.toBe('INVALID_FILTER');
      expect(await fx.as(state.cashier, { operableBranchIds: [] }).imports.list({})).toMatchObject({ total: 0, empty: true });

      const detail = await manager().imports.detail(second.file.id);
      expect(detail).toMatchObject({ number: 'IMP-002', status: 'SHIPPED', fobTotal: '2000.00', costStatus: 'PENDING', canShip: false, canArrive: true, canCancel: true, canEditCosts: true });
      expect(detail.timeline.map((step) => [step.key, step.state])).toEqual([['ORDERED', 'done'], ['SHIPPED', 'current'], ['IN_CUSTOMS', 'pending'], ['RECEIVED', 'pending'], ['CLOSED', 'pending']]);
      expect(detail.timeline[2].note).toBe('DUI pendiente');
      expect(detail.items.map((item) => [item.quantity, item.received, item.fobTotal, item.state])).toEqual([[10, 0, '1000.00', 'PENDING'], [5, 0, '1000.00', 'PENDING']]);
    });

    it('ships and arrives in order, refuses a stale read and a step out of order', async () => {
      const { file } = await importOrder();
      await expect(codeOf(manager().importCommands.arrive(file.id, file.updatedAt.toISOString()))).resolves.toBe('INVALID_TRANSITION');
      await expect(codeOf(manager().importCommands.ship(file.id, '2020-01-01T00:00:00.000Z'))).resolves.toBe('IMPORT_FILE_MODIFIED');
      const shipped = await manager().importCommands.ship(file.id, file.updatedAt.toISOString());
      await expect(codeOf(manager().importCommands.ship(file.id, shipped.updatedAt))).resolves.toBe('INVALID_TRANSITION');
      const arrived = await manager().importCommands.arrive(file.id, shipped.updatedAt);
      expect(arrived).toMatchObject({ status: 'IN_CUSTOMS', canArrive: false });
      expect(arrived.timeline.find((step) => step.key === 'IN_CUSTOMS')).toMatchObject({ state: 'current', note: 'DUI pendiente' });
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, entityId: file.id, action: { in: ['purchasing.import.ship', 'purchasing.import.arrive'] } } })).toBe(2);
    });
  });

  describe('receipts against an order in import (HU-COM-16)', () => {
    it('enter stock at the provisional cost (FOB × rate) and leave the average untouched; the one receipt of the order receives the file', async () => {
      const { order, file, a, b } = await importOrder();
      const receipt = await receive(order, [10, 5]);
      expect(receipt).toMatchObject({ status: 'CONFIRMED', importFile: { id: file.id, number: 'IMP-001' } });
      const movement = await state.base.stockMovement.findFirstOrThrow({ where: { productId: a.id, type: 'PURCHASE_RECEIPT' } });
      expect(movement.unitCost?.toFixed(4)).toBe('696.0000');
      expect(await costOf(a.id)).toBe('100.0000');
      expect(await costOf(b.id)).toBe('100.0000');
      expect(await stockOf(a.id)).toBe(14);
      expect(await stockOf(b.id)).toBe(9);
      const after = await manager().imports.detail(file.id);
      expect(after).toMatchObject({ status: 'RECEIVED', canCancel: false, canConfirm: true });
      expect(after.receipts.map((r) => r.number)).toEqual(['RC-0001']);
      expect(after.items.map((item) => [item.received, item.state])).toEqual([[10, 'RECEIVED'], [5, 'RECEIVED']]);
      // the order stays in import until the file is confirmed
      expect((await buyer().orders.detail(order.id)).status).toBe('IN_IMPORT');
    });

    it('are refused once the file is cancelled', async () => {
      const { order, file } = await importOrder();
      await manager().importCommands.cancel(file.id, file.updatedAt.toISOString());
      await expect(codeOf(receive(order, [1, 0]))).resolves.toBe('GOODS_RECEIPT_ORDER_NOT_RECEIVABLE');
    });
  });

  describe('costs (HU-COM-04)', () => {
    it('saves the DUI, the agent, the rate and the expenses with the Bs of each line, and gives the totals of CO-15', async () => {
      const { file } = await importOrder();
      const saved = await manager().importCommands.saveCosts(file.id, costBody(file.updatedAt.toISOString()));
      expect(saved).toMatchObject({ dui: 'DUI-2026-001', customsAgent: 'Agencia Andina', exchangeRate: '6.9600', costStatus: 'SAVED' });
      expect(saved.costs.map((cost) => [cost.type, cost.amount, cost.amountBob])).toEqual([['FREIGHT', '500.00', '3480.00'], ['DUTY', '1000.00', '1000.00']]);
      // FOB Bs 13.920 + expenses Bs 4.480
      expect(saved.summary).toMatchObject({ fobBob: '13920.00', expensesBob: '4480.00', totalBob: '18400.00', expensesOverFob: '0.321839' });
      expect(saved.summary.lines.map((line) => line.type)).toEqual(['FOB', 'FREIGHT', 'DUTY']);
    });

    it('is idempotent: saving twice leaves the same rows', async () => {
      const { file } = await importOrder();
      const first = await manager().importCommands.saveCosts(file.id, costBody(file.updatedAt.toISOString()));
      const second = await manager().importCommands.saveCosts(file.id, costBody(first.updatedAt));
      expect(second.costs).toHaveLength(2);
      expect(await state.base.importCost.count({ where: { importFileId: file.id } })).toBe(2);
      const replaced = await manager().importCommands.saveCosts(file.id, costBody(second.updatedAt, { costs: [] }));
      expect(replaced.costs).toEqual([]);
      expect(replaced.summary.expensesBob).toBe('0.00');
    });

    it('refuses a missing DUI, agent or rate, a cost that is not valid, a stale read and a closed file', async () => {
      const { file } = await importOrder();
      const at = file.updatedAt.toISOString();
      await expect(codeOf(manager().importCommands.saveCosts(file.id, costBody(at, { dui: ' ' })))).resolves.toBe('IMPORT_FILE_DUI_REQUIRED');
      await expect(codeOf(manager().importCommands.saveCosts(file.id, costBody(at, { customsAgent: '' })))).resolves.toBe('IMPORT_FILE_CUSTOMS_AGENT_REQUIRED');
      await expect(codeOf(manager().importCommands.saveCosts(file.id, costBody(at, { exchangeRate: '' })))).resolves.toBe('IMPORT_FILE_RATE_REQUIRED');
      await expect(codeOf(manager().importCommands.saveCosts(file.id, costBody(at, { costs: [{ type: 'FOB', concept: 'x', currency: 'USD', amount: '1.00', exchangeRate: '6.9600' }] })))).resolves.toBe('IMPORT_COST_INVALID');
      await expect(codeOf(manager().importCommands.saveCosts(file.id, costBody(at, { costs: [{ type: 'LOCAL', concept: 'Bodega', currency: 'BOB', amount: '10.00', exchangeRate: '6.9600' }] })))).resolves.toBe('IMPORT_COST_INVALID');
      await expect(codeOf(manager().importCommands.saveCosts(file.id, costBody('2020-01-01T00:00:00.000Z')))).resolves.toBe('IMPORT_FILE_MODIFIED');
      expect(await state.base.importCost.count({ where: { importFileId: file.id } })).toBe(0);
      await state.base.importFile.update({ where: { id: file.id }, data: { status: 'CLOSED' } });
      const closed = await state.base.importFile.findFirstOrThrow({ where: { id: file.id } });
      await expect(codeOf(manager().importCommands.saveCosts(file.id, costBody(closed.updatedAt.toISOString())))).resolves.toBe('IMPORT_FILE_NOT_EDITABLE');
    });
  });

  describe('apportionment and confirmation (HU-COM-17)', () => {
    /** An order whose whole quantity arrived, with its costs saved: the file is RECEIVED. */
    const receivedFile = async () => {
      const made = await importOrder();
      await receive(made.order, [10, 5]);
      const current = await state.base.importFile.findFirstOrThrow({ where: { id: made.file.id } });
      await manager().importCommands.saveCosts(made.file.id, costBody(current.updatedAt.toISOString()));
      return made;
    };

    it('previews the apportionment by FOB, weight and quantity without storing anything', async () => {
      const { file } = await receivedFile();
      const byFob = await manager().imports.apportionment(file.id, { basis: 'FOB_VALUE', scope: 'ALL_PRODUCTS' });
      expect(byFob).toMatchObject({ fobBob: '13920.00', expensesBob: '4480.00', factor: '0.321839' });
      expect(byFob.items.map((item) => [item.expensesBob, item.finalUnitCost])).toEqual([['2240.00', '920.0000'], ['2240.00', '1840.0000']]);
      // weight: A 20 kg, B 50 kg → 4480 × 20/70 = 1280 and 3200
      const byWeight = await manager().imports.apportionment(file.id, { basis: 'WEIGHT', scope: 'ALL_PRODUCTS' });
      expect(byWeight.items.map((item) => [item.expensesBob, item.finalUnitCost])).toEqual([['1280.00', '824.0000'], ['3200.00', '2032.0000']]);
      // quantity: 10 and 5 pieces → 2986.67 and 1493.33
      const byQuantity = await manager().imports.apportionment(file.id, { basis: 'QUANTITY', scope: 'ALL_PRODUCTS' });
      expect(byQuantity.items.map((item) => item.expensesBob)).toEqual(['2986.67', '1493.33']);
      expect(await state.base.importFileItem.count({ where: { importFileId: file.id, finalUnitCost: { not: null } } })).toBe(0);
    });

    it('shows the current cost and the new average only to who may see costs', async () => {
      const { file, a } = await receivedFile();
      const without = await manager().imports.apportionment(file.id, { basis: 'FOB_VALUE', scope: 'ALL_PRODUCTS', branchId: state.branchId });
      expect(without.canViewCosts).toBe(false);
      expect(without.items.every((item) => item.currentCost === null && item.newAverage === null)).toBe(true);
      expect(without.branch?.id).toBe(state.branchId);
      expect(JSON.stringify(without)).not.toContain('"currentCost":"100');
      const withCosts = await accountant().imports.apportionment(file.id, { basis: 'FOB_VALUE', scope: 'ALL_PRODUCTS', branchId: state.branchId });
      expect(withCosts.canViewCosts).toBe(true);
      // 14 pieces now, 10 from this import: (4 × 100 + 10 × 920) / 14
      expect(withCosts.items[0]).toMatchObject({ productId: a.id, currentCost: '100.0000', stock: 14, newAverage: '685.7143' });
      expect(withCosts.items[1].newAverage).toBe('1066.6667');
    });

    it('refuses the weight basis when a product has no weight', async () => {
      const made = await importOrder({ weightB: null });
      await receive(made.order, [10, 5]);
      await expect(codeOf(manager().imports.apportionment(made.file.id, { basis: 'WEIGHT', scope: 'ALL_PRODUCTS' }))).resolves.toBe('IMPORT_FILE_WEIGHT_MISSING');
      await expect(manager().imports.apportionment(made.file.id, { basis: 'QUANTITY', scope: 'ALL_PRODUCTS' })).resolves.toMatchObject({ basis: 'QUANTITY' });
    });

    it('confirms with "Actualizar costo promedio": snapshots the lines, closes the file and the order, and revalues the products', async () => {
      const { file, order, a, b } = await receivedFile();
      const current = await state.base.importFile.findFirstOrThrow({ where: { id: file.id } });
      const closed = await accountant().importCommands.confirm(file.id, { basis: 'FOB_VALUE', scope: 'ALL_PRODUCTS', branchId: state.branchId, decision: 'UPDATE', comment: ' Cierre de noviembre ', expectedUpdatedAt: current.updatedAt.toISOString() });
      expect(closed).toMatchObject({ status: 'CLOSED', basis: 'FOB_VALUE', scope: 'ALL_PRODUCTS', factor: '0.321839', costDecision: 'UPDATE', comment: 'Cierre de noviembre', costStatus: 'CONFIRMED', canConfirm: false, canEditCosts: false });
      expect(closed.items.map((item) => [item.expensesBob, item.finalUnitCost])).toEqual([['2240.00', '920.0000'], ['2240.00', '1840.0000']]);
      expect((await buyer().orders.detail(order.id)).status).toBe('RECEIVED');
      expect(await costOf(a.id)).toBe('685.7143');
      expect(await costOf(b.id)).toBe('1066.6667');
      // the stock is the one the receipts wrote: confirming moves none
      expect(await stockOf(a.id)).toBe(14);
      const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'purchasing.import.confirm', entityId: file.id } });
      expect(audit.after).toMatchObject({ status: 'CLOSED', decision: 'UPDATE', productsUpdated: 2, factor: '0.321839', comment: 'Cierre de noviembre' });
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'inventory.product.cost-update', entityId: a.id } })).toBe(1);
      const event = await state.base.outboxEvent.findFirstOrThrow({ where: { companyId: state.companyId, type: 'import-file.confirmed' } });
      expect(event.payload).toMatchObject({ importFileId: file.id, number: 'IMP-001', expensesBob: '4480.00', decision: 'UPDATE', productsUpdated: 2 });
    });

    it('revalues only the pieces still on hand when part of the stock was sold before the confirmation', async () => {
      const { file, a } = await receivedFile();
      // 14 pieces on hand after the receipt; 11 were sold since: 3 are left, all from this import
      await state.base.stockLevel.update({ where: { productId_warehouseId: { productId: a.id, warehouseId: state.centralId } }, data: { quantity: 3 } });
      const current = await state.base.importFile.findFirstOrThrow({ where: { id: file.id } });
      await accountant().importCommands.confirm(file.id, { basis: 'FOB_VALUE', scope: 'ALL_PRODUCTS', branchId: state.branchId, decision: 'UPDATE', expectedUpdatedAt: current.updatedAt.toISOString() });
      // the 3 pieces left cost the final unit cost: the old pieces are gone and do not weigh in the average
      expect(await costOf(a.id)).toBe('920.0000');
    });

    it('keeps the current cost with "Mantener costo actual", and cannot be confirmed twice', async () => {
      const { file, a } = await receivedFile();
      const current = await state.base.importFile.findFirstOrThrow({ where: { id: file.id } });
      const body = { basis: 'QUANTITY' as const, scope: 'ALL_PRODUCTS' as const, branchId: state.branchId, decision: 'KEEP' as const };
      const closed = await manager().importCommands.confirm(file.id, { ...body, expectedUpdatedAt: current.updatedAt.toISOString() });
      expect(closed).toMatchObject({ status: 'CLOSED', costDecision: 'KEEP', basis: 'QUANTITY' });
      expect(await costOf(a.id)).toBe('100.0000');
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'inventory.product.cost-update' } })).toBe(0);
      await expect(codeOf(manager().importCommands.confirm(file.id, { ...body, expectedUpdatedAt: closed.updatedAt }))).resolves.toBe('INVALID_TRANSITION');
      await expect(codeOf(manager().importCommands.cancel(file.id, closed.updatedAt))).resolves.toBe('INVALID_TRANSITION');
    });

    it('needs the file received, the DUI and the costs before it is confirmed', async () => {
      const { order, file } = await importOrder();
      const at = file.updatedAt.toISOString();
      const body = { basis: 'FOB_VALUE' as const, branchId: state.branchId, decision: 'UPDATE' as const };
      await expect(codeOf(manager().importCommands.confirm(file.id, { ...body, scope: 'ALL_PRODUCTS', expectedUpdatedAt: at }))).resolves.toBe('IMPORT_FILE_NOT_RECEIVED');
      await expect(codeOf(manager().importCommands.confirm(file.id, { ...body, scope: 'RECEIVED_ONLY', expectedUpdatedAt: at }))).resolves.toBe('IMPORT_FILE_NOT_RECEIVED');

      await receive(order, [10, 5]);
      const afterReceipt = await state.base.importFile.findFirstOrThrow({ where: { id: file.id } });
      await expect(codeOf(manager().importCommands.confirm(file.id, { ...body, scope: 'ALL_PRODUCTS', expectedUpdatedAt: afterReceipt.updatedAt.toISOString() }))).resolves.toBe('IMPORT_FILE_DUI_REQUIRED');
      const saved = await manager().importCommands.saveCosts(file.id, costBody(afterReceipt.updatedAt.toISOString()));
      const closed = await manager().importCommands.confirm(file.id, { ...body, scope: 'ALL_PRODUCTS', expectedUpdatedAt: saved.updatedAt });
      expect(closed).toMatchObject({ status: 'CLOSED', scope: 'ALL_PRODUCTS' });
    });

    it('needs a branch the user operates, and refuses a user who does not operate the file\'s branch', async () => {
      const { file } = await receivedFile();
      const current = await state.base.importFile.findFirstOrThrow({ where: { id: file.id } });
      const body = { basis: 'FOB_VALUE' as const, scope: 'ALL_PRODUCTS' as const, decision: 'KEEP' as const, expectedUpdatedAt: current.updatedAt.toISOString() };
      await expect(codeOf(manager().importCommands.confirm(file.id, { ...body, branchId: '00000000-0000-7000-8000-000000000000' }))).resolves.toBe('BRANCH_NOT_FOUND');
      const limited = fx.as(state.cashier, { permissions: ['purchasing.imports.manage'], operableBranchIds: [] });
      await expect(codeOf(limited.importCommands.confirm(file.id, { ...body, branchId: state.branchId }))).resolves.toBe('IMPORT_FILE_NOT_FOUND');
      expect((await state.base.importFile.findFirstOrThrow({ where: { id: file.id } })).status).toBe('RECEIVED');
    });

    it('gives one winner when two confirmations arrive at once', async () => {
      const { file, a } = await receivedFile();
      const current = await state.base.importFile.findFirstOrThrow({ where: { id: file.id } });
      const body = { basis: 'FOB_VALUE' as const, scope: 'ALL_PRODUCTS' as const, branchId: state.branchId, decision: 'UPDATE' as const, expectedUpdatedAt: current.updatedAt.toISOString() };
      const results = await Promise.allSettled([manager().importCommands.confirm(file.id, body), manager().importCommands.confirm(file.id, body)]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(await costOf(a.id)).toBe('685.7143');
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'purchasing.import.confirm', entityId: file.id } })).toBe(1);
    });
  });

  describe('cancel (HU-COM-16)', () => {
    it('cancels a file with no receipts and the order with it', async () => {
      const { file, order } = await importOrder();
      const cancelled = await manager().importCommands.cancel(file.id, file.updatedAt.toISOString());
      expect(cancelled).toMatchObject({ status: 'CANCELLED', canCancel: false, canEditCosts: false });
      expect(cancelled.timeline.find((step) => step.key === 'ORDERED')?.state).toBe('warning');
      expect((await buyer().orders.detail(order.id)).status).toBe('CANCELLED');
    });

    it('refuses to cancel a file that was already received', async () => {
      const { file, order } = await importOrder();
      await receive(order, [10, 5]);
      const current = await state.base.importFile.findFirstOrThrow({ where: { id: file.id } });
      await expect(codeOf(manager().importCommands.cancel(file.id, current.updatedAt.toISOString()))).resolves.toBe('INVALID_TRANSITION');
      expect((await buyer().orders.detail(order.id)).status).toBe('IN_IMPORT');
    });
  });

  describe('concurrency', () => {
    it('gives one winner when a receipt and the cancellation of the file arrive together, and leaves a consistent file, order and stock', async () => {
      const { order, file, a } = await importOrder();
      const at = file.updatedAt.toISOString();
      const [received, cancelled] = await Promise.allSettled([receive(order, [10, 5]), manager().importCommands.cancel(file.id, at)]);
      // never both, never a deadlock
      expect([received.status, cancelled.status].filter((status) => status === 'fulfilled')).toHaveLength(1);
      const stored = await state.base.importFile.findFirstOrThrow({ where: { id: file.id } });
      const orderRow = await state.base.purchaseOrder.findFirstOrThrow({ where: { id: order.id } });
      const receipts = await state.base.goodsReceipt.count({ where: { companyId: state.companyId } });
      if (received.status === 'fulfilled') {
        expect(stored.status).toBe('RECEIVED');
        expect(orderRow.status).toBe('IN_IMPORT');
        expect(receipts).toBe(1);
        expect(await stockOf(a.id)).toBe(14);
      } else {
        expect(stored.status).toBe('CANCELLED');
        expect(orderRow.status).toBe('CANCELLED');
        expect(receipts).toBe(0);
        expect(await stockOf(a.id)).toBe(4);
      }
    });
  });

  it('keeps the files of each company apart', async () => {
    const { file } = await importOrder();
    const theirs = fx.as(state.other, { companyId: state.otherCompanyId, permissions: ['purchasing.imports.view', 'purchasing.imports.manage'] });
    expect(await theirs.imports.list({})).toMatchObject({ total: 0, empty: true });
    await expect(codeOf(theirs.imports.detail(file.id))).resolves.toBe('IMPORT_FILE_NOT_FOUND');
    await expect(codeOf(theirs.importCommands.ship(file.id, file.updatedAt.toISOString()))).resolves.toBe('IMPORT_FILE_NOT_FOUND');
    fx.useCompany(state.companyId);
  });
});
