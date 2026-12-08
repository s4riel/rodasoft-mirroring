/**
 * Integration test of the purchase orders (HU-COM-02, 09, 10) against the real Postgres: the draft with the number, term, rate and
 * totals the server computes, the edit guards, sending to approval (and the threshold that skips it), cancelling, the list with its
 * totals per currency, the detail with timeline and stock flags, the approvals inbox, and tenant isolation.
 */
import { codeOf } from '../../sales/pos/pos.int-fixture';
import { createPurchasingFixture, KNOWN_NIT } from '../purchasing.int-fixture';

const fx = createPurchasingFixture('orders');
const { state } = fx;

const tomorrow = () => new Date(Date.now() - 4 * 3_600_000 + 86_400_000).toISOString().slice(0, 10);
const yesterday = () => new Date(Date.now() - 4 * 3_600_000 - 86_400_000).toISOString().slice(0, 10);

describe('Purchase orders (integration, real Postgres)', () => {
  beforeAll(() => fx.setup(), 60_000);
  afterAll(() => fx.teardown());
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(() => fx.clean());

  const buyer = () => fx.as(state.cashier);
  let seq = 0;

  const supplier = async (overrides: Record<string, unknown> = {}) => {
    seq += 1;
    return state.base.supplier.create({
      data: {
        companyId: state.companyId,
        code: `PR-T${seq}`,
        name: `Proveedor ${seq}`,
        origin: 'DOMESTIC',
        nit: `${KNOWN_NIT.slice(0, 6)}${String(1000 + seq)}`,
        nitStatus: 'VERIFIED',
        currency: 'BOB',
        paymentTermDays: 30,
        createdById: state.cashier.userId,
        ...overrides,
      },
    });
  };

  const request = async (overrides: Record<string, unknown> = {}) => {
    const product = await fx.newProduct({ stock: { [state.centralId]: 4 } });
    return {
      supplierId: (await supplier()).id,
      currency: 'BOB' as const,
      branchId: state.branchId,
      expectedAt: tomorrow(),
      lines: [{ productId: product.id, quantity: 10, unitCost: '12.5000' }],
      ...overrides,
    };
  };

  describe('create (HU-COM-02)', () => {
    it('saves a draft OC-0001 with the term of the supplier, the main warehouse of the branch and the totals it computes', async () => {
      const a = await fx.newProduct({ stock: { [state.centralId]: 3 } });
      const b = await fx.newProduct();
      const sup = await supplier({ paymentTermDays: 45 });
      const order = await buyer().orders.create({
        supplierId: sup.id,
        currency: 'BOB',
        branchId: state.branchId,
        expectedAt: tomorrow(),
        notes: 'Entrega en puerta 2',
        lines: [
          { productId: a.id, quantity: 10, unitCost: '12.5000' },
          { productId: b.id, quantity: 3, unitCost: '0.3333' },
        ],
      });
      expect(order.number).toBe('OC-0001');
      expect(order.status).toBe('DRAFT');
      expect(order.paymentTermDays).toBe(45);
      expect(order.termLabel).toBe('45 días');
      expect(order.warehouse.id).toBe(state.centralId);
      expect(order.branch.id).toBe(state.branchId);
      expect(order.exchangeRate).toBe('1.0000');
      expect(order.lines.map((line) => [line.quantity, line.unitCost, line.subtotal, line.stock])).toEqual([
        [10, '12.5000', '125.00', 3],
        [3, '0.3333', '1.00', 0],
      ]);
      expect(order.total).toBe('126.00');
      expect(order.createdBy).toBe('User cashier');
      expect(order.canEdit).toBe(true);
      expect(order.canSubmit).toBe(true);
      const audit = await state.base.auditLog.findFirst({ where: { companyId: state.companyId, action: 'purchasing.order.create', entityId: order.id } });
      expect(audit).not.toBeNull();
    });

    it('stores the rate of the setting in a USD order and 1 in a Bs order', async () => {
      await fx.setSetting('purchasing.usdExchangeRate', '6.9100');
      const usd = await buyer().orders.create(await request({ currency: 'USD' }));
      expect(usd.currency).toBe('USD');
      expect(usd.exchangeRate).toBe('6.9100');
      expect(usd.totalInBob).toBe('863.75');
      await fx.setSetting('purchasing.usdExchangeRate', '7.0000');
      const later = await buyer().orders.detail(usd.id);
      expect(later.exchangeRate).toBe('6.9100');
      const bob = await buyer().orders.create(await request());
      expect(bob.exchangeRate).toBe('1.0000');
      expect(bob.totalInBob).toBe(bob.total);
    });

    it('uses the default rate 6.96 when the company has not set one', async () => {
      const usd = await buyer().orders.create(await request({ currency: 'USD' }));
      expect(usd.exchangeRate).toBe('6.9600');
    });

    it('lets a draft be saved without lines', async () => {
      const draft = await buyer().orders.create(await request({ lines: [] }));
      expect(draft.total).toBe('0.00');
      expect(draft.canSubmit).toBe(false);
    });

    it('takes ten different consecutive numbers when ten orders are created at once', async () => {
      const requests = await Promise.all(Array.from({ length: 10 }, () => request()));
      const orders = await Promise.all(requests.map((body) => buyer().orders.create(body)));
      expect(orders.map((order) => order.number).sort()).toEqual(Array.from({ length: 10 }, (_, i) => `OC-${String(i + 1).padStart(4, '0')}`));
    });

    it('does not use a supplier that is inactive or not found', async () => {
      const inactive = await supplier({ status: 'INACTIVE' });
      await expect(codeOf(buyer().orders.create(await request({ supplierId: inactive.id })))).resolves.toBe('SUPPLIER_INACTIVE');
      await expect(codeOf(buyer().orders.create(await request({ supplierId: '00000000-0000-7000-8000-000000000000' })))).resolves.toBe('SUPPLIER_NOT_FOUND');
    });

    it('does not use a supplier of another company', async () => {
      const theirs = await state.base.supplier.create({
        data: { companyId: state.otherCompanyId, code: 'PR-X1', name: 'Ajeno', origin: 'FOREIGN', nitStatus: 'NOT_APPLICABLE', currency: 'USD', paymentTermDays: 0, createdById: state.other.userId },
      });
      await expect(codeOf(buyer().orders.create(await request({ supplierId: theirs.id })))).resolves.toBe('SUPPLIER_NOT_FOUND');
    });

    it('needs a branch the user operates, with an active main warehouse', async () => {
      const other = await fx.newBranch('Sucursal Norte');
      void other;
      const body = await request();
      await expect(codeOf(fx.as(state.cashier, { operableBranchIds: [] }).orders.create(body))).resolves.toBe('BRANCH_NOT_ALLOWED');
      await expect(codeOf(buyer().orders.create({ ...body, branchId: state.otherBranchId }))).resolves.toBe('BRANCH_NOT_FOUND');
      const branches = await state.base.branch.findMany({ where: { companyId: state.companyId, name: 'Sucursal Norte' } });
      await expect(codeOf(buyer().orders.create({ ...body, branchId: branches[0].id }))).resolves.toBe('PURCHASE_WAREHOUSE_NOT_FOUND');
    });

    it('refuses inactive and repeated products and unknown ones', async () => {
      const inactive = await fx.newProduct({ status: 'INACTIVE' });
      const active = await fx.newProduct();
      const base = await request();
      await expect(codeOf(buyer().orders.create({ ...base, lines: [{ productId: inactive.id, quantity: 1, unitCost: '1.0000' }] }))).resolves.toBe('PRODUCT_INACTIVE');
      await expect(
        codeOf(buyer().orders.create({ ...base, lines: [{ productId: active.id, quantity: 1, unitCost: '1' }, { productId: active.id, quantity: 2, unitCost: '1' }] })),
      ).resolves.toBe('PURCHASE_ORDER_DUPLICATE_PRODUCT');
      await expect(codeOf(buyer().orders.create({ ...base, lines: [{ productId: '00000000-0000-7000-8000-000000000000', quantity: 1, unitCost: '1' }] }))).resolves.toBe('PRODUCT_NOT_FOUND');
      const foreignProduct = await fx.newProduct({ companyId: state.otherCompanyId, brandId: state.otherBrandId, categoryId: state.otherCategoryId });
      await expect(codeOf(buyer().orders.create({ ...base, lines: [{ productId: foreignProduct.id, quantity: 1, unitCost: '1' }] }))).resolves.toBe('PRODUCT_NOT_FOUND');
    });

    it('refuses a total that does not fit the column with its own code instead of a database error', async () => {
      const product = await fx.newProduct();
      const body = await request({ lines: [{ productId: product.id, quantity: 1000000, unitCost: '9999999999' }] });
      await expect(codeOf(buyer().orders.create(body))).resolves.toBe('PURCHASE_ORDER_TOTAL_TOO_LARGE');
    });

    it('checks the delivery day', async () => {
      await expect(codeOf(buyer().orders.create(await request({ expectedAt: yesterday() })))).resolves.toBe('PURCHASE_ORDER_DATE_IN_PAST');
      await expect(codeOf(buyer().orders.create(await request({ expectedAt: '2026-02-30' })))).resolves.toBe('PURCHASE_ORDER_DATE_INVALID');
    });

    it('does not trust a total the client sends: the amounts are computed again', async () => {
      const body = (await request()) as Record<string, unknown>;
      const order = await buyer().orders.create({ ...body, total: '1.00' } as never);
      expect(order.total).toBe('125.00');
    });
  });

  describe('update (HU-COM-02)', () => {
    it('replaces the header and the lines of a draft and recomputes the rate and the total', async () => {
      const draft = await buyer().orders.create(await request());
      const product = await fx.newProduct();
      const edited = await buyer().orders.update(draft.id, {
        supplierId: draft.supplier.id,
        currency: 'USD',
        branchId: state.branchId,
        expectedAt: tomorrow(),
        lines: [{ productId: product.id, quantity: 2, unitCost: '50.0000' }],
        expectedUpdatedAt: draft.updatedAt,
      });
      expect(edited.number).toBe(draft.number);
      expect(edited.currency).toBe('USD');
      expect(edited.exchangeRate).toBe('6.9600');
      expect(edited.lines).toHaveLength(1);
      expect(edited.total).toBe('100.00');
      expect(await state.base.purchaseOrderItem.count({ where: { purchaseOrderId: draft.id } })).toBe(1);
    });

    it('refuses to overwrite an order that somebody saved after it was read', async () => {
      const draft = await buyer().orders.create(await request());
      const body = (await request({ supplierId: draft.supplier.id })) as Parameters<ReturnType<typeof buyer>['orders']['update']>[1];
      await buyer().orders.update(draft.id, body);
      await expect(codeOf(buyer().orders.update(draft.id, { ...body, expectedUpdatedAt: draft.updatedAt }))).resolves.toBe('PURCHASE_ORDER_MODIFIED');
    });

    it('refuses to edit an order that is not a draft', async () => {
      const draft = await buyer().orders.create(await request());
      await buyer().lifecycle.submit(draft.id);
      const body = (await request({ supplierId: draft.supplier.id })) as Parameters<ReturnType<typeof buyer>['orders']['update']>[1];
      await expect(codeOf(buyer().orders.update(draft.id, body))).resolves.toBe('PURCHASE_ORDER_NOT_EDITABLE');
    });

    it('keeps the supplier of a draft even if it was deactivated since, but not a new inactive one', async () => {
      const draft = await buyer().orders.create(await request());
      await state.base.supplier.update({ where: { id: draft.supplier.id }, data: { status: 'INACTIVE' } });
      const body = (await request({ supplierId: draft.supplier.id })) as Parameters<ReturnType<typeof buyer>['orders']['update']>[1];
      await expect(buyer().orders.update(draft.id, body)).resolves.toMatchObject({ number: draft.number });
      const another = await supplier({ status: 'INACTIVE' });
      await expect(codeOf(buyer().orders.update(draft.id, { ...body, supplierId: another.id }))).resolves.toBe('SUPPLIER_INACTIVE');
    });

    it('does not find an order of another company', async () => {
      const theirs = await state.base.purchaseOrder.create({
        data: {
          companyId: state.otherCompanyId,
          number: 'OC-9999',
          supplierId: (await state.base.supplier.create({ data: { companyId: state.otherCompanyId, code: 'PR-X2', name: 'Ajeno', origin: 'FOREIGN', nitStatus: 'NOT_APPLICABLE', currency: 'USD', paymentTermDays: 0, createdById: state.other.userId } })).id,
          branchId: state.otherBranchId,
          warehouseId: state.otherCentralId,
          currency: 'USD',
          exchangeRate: '6.9600',
          paymentTermDays: 0,
          expectedAt: new Date('2030-01-01T00:00:00Z'),
          total: '10.00',
          createdById: state.other.userId,
        },
      });
      await expect(codeOf(buyer().orders.detail(theirs.id))).resolves.toBe('PURCHASE_ORDER_NOT_FOUND');
      await expect(codeOf(buyer().lifecycle.submit(theirs.id))).resolves.toBe('PURCHASE_ORDER_NOT_FOUND');
      await expect(codeOf(buyer().lifecycle.cancel(theirs.id))).resolves.toBe('PURCHASE_ORDER_NOT_FOUND');
      await state.base.purchaseOrder.delete({ where: { id: theirs.id } });
    });
  });

  describe('submit (HU-COM-02)', () => {
    it('moves the draft to "Por aprobar" with exactly one pending approval request', async () => {
      const draft = await buyer().orders.create(await request());
      const submitted = await buyer().lifecycle.submit(draft.id, draft.updatedAt);
      expect(submitted.status).toBe('PENDING_APPROVAL');
      expect(submitted.canEdit).toBe(false);
      expect(submitted.canSubmit).toBe(false);
      expect(submitted.approval).toMatchObject({ status: 'PENDING', decidedAt: null });
      expect(submitted.autoApproved).toBe(false);
      expect(submitted.timeline.map((step) => step.state)).toEqual(['done', 'current', 'pending', 'pending', 'pending']);

      const requests = await state.base.approvalRequest.findMany({ where: { companyId: state.companyId, subjectId: draft.id } });
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({ type: 'PURCHASE_ORDER', status: 'PENDING', requestedById: state.cashier.userId });
      const audit = await state.base.auditLog.findFirst({ where: { companyId: state.companyId, action: 'purchasing.order.submit', entityId: draft.id } });
      expect(audit?.after).toMatchObject({ status: 'PENDING_APPROVAL' });
    });

    it('does not submit twice nor leave a second request', async () => {
      const draft = await buyer().orders.create(await request());
      await buyer().lifecycle.submit(draft.id);
      await expect(codeOf(buyer().lifecycle.submit(draft.id))).resolves.toBe('INVALID_TRANSITION');
      expect(await state.base.approvalRequest.count({ where: { companyId: state.companyId, subjectId: draft.id } })).toBe(1);
    });

    it('lets only one of two simultaneous submissions through', async () => {
      const draft = await buyer().orders.create(await request());
      const results = await Promise.all([codeOf(buyer().lifecycle.submit(draft.id)), codeOf(fx.as(state.second).lifecycle.submit(draft.id))]);
      expect(results.filter((code) => code === null)).toHaveLength(1);
      expect(results.filter((code) => code === 'INVALID_TRANSITION')).toHaveLength(1);
      expect(await state.base.approvalRequest.count({ where: { companyId: state.companyId, subjectId: draft.id } })).toBe(1);
    });

    it('refuses an order without lines', async () => {
      const draft = await buyer().orders.create(await request({ lines: [] }));
      await expect(codeOf(buyer().lifecycle.submit(draft.id))).resolves.toBe('PURCHASE_ORDER_EMPTY');
      expect((await buyer().orders.detail(draft.id)).status).toBe('DRAFT');
    });

    it('refuses a draft saved by somebody else after it was read, and a supplier deactivated since', async () => {
      const draft = await buyer().orders.create(await request());
      await expect(codeOf(buyer().lifecycle.submit(draft.id, '2020-01-01T00:00:00.000Z'))).resolves.toBe('PURCHASE_ORDER_MODIFIED');
      await state.base.supplier.update({ where: { id: draft.supplier.id }, data: { status: 'INACTIVE' } });
      await expect(codeOf(buyer().lifecycle.submit(draft.id))).resolves.toBe('SUPPLIER_INACTIVE');
    });

    it('asks for approval every order when the company set no threshold', async () => {
      const draft = await buyer().orders.create(await request({ lines: [{ productId: (await fx.newProduct()).id, quantity: 1, unitCost: '0.0100' }] }));
      expect((await buyer().lifecycle.submit(draft.id)).status).toBe('PENDING_APPROVAL');
    });

    it('approves by itself an order whose total in Bs is below the threshold, and says so in the audit', async () => {
      await fx.setSetting('purchasing.approvalThreshold', '1000.00');
      const small = await buyer().orders.create(await request());
      const approved = await buyer().lifecycle.submit(small.id);
      expect(approved.status).toBe('APPROVED');
      expect(approved.autoApproved).toBe(true);
      expect(approved.approval).toBeNull();
      expect(approved.timeline.map((step) => step.state)).toEqual(['done', 'done', 'current', 'pending', 'pending']);
      expect(await state.base.approvalRequest.count({ where: { companyId: state.companyId, subjectId: small.id } })).toBe(0);
      const audit = await state.base.auditLog.findFirst({ where: { companyId: state.companyId, action: 'purchasing.order.auto-approve', entityId: small.id } });
      expect(audit?.after).toMatchObject({ status: 'APPROVED', autoApproved: true, threshold: '1000.00' });
    });

    it('asks for approval an order at or above the threshold, comparing a USD order in Bs', async () => {
      await fx.setSetting('purchasing.approvalThreshold', '1000.00');
      const product = await fx.newProduct();
      // 130 USD x 6.96 = 904.80 Bs: below; 150 USD x 6.96 = 1044.00 Bs: above
      const below = await buyer().orders.create(await request({ currency: 'USD', lines: [{ productId: product.id, quantity: 1, unitCost: '130.0000' }] }));
      expect((await buyer().lifecycle.submit(below.id)).status).toBe('APPROVED');
      const above = await buyer().orders.create(await request({ currency: 'USD', lines: [{ productId: product.id, quantity: 1, unitCost: '150.0000' }] }));
      expect((await buyer().lifecycle.submit(above.id)).status).toBe('PENDING_APPROVAL');
      const exact = await buyer().orders.create(await request({ lines: [{ productId: product.id, quantity: 1, unitCost: '1000.0000' }] }));
      expect((await buyer().lifecycle.submit(exact.id)).status).toBe('PENDING_APPROVAL');
    });

    it('lists the request of an order in the approvals inbox (HU-COM-11), with the order as its subject', async () => {
      const draft = await buyer().orders.create(await request());
      await buyer().lifecycle.submit(draft.id);
      const inbox = await buyer().approvals.list();
      const items = inbox.groups.flatMap((group) => group.items);
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ type: 'PURCHASE_ORDER', number: draft.number, subjectId: draft.id, currency: 'BOB' });
      expect(inbox.kpis.pending).toBe(1);
      await expect(buyer().approvals.summary()).resolves.toEqual({ pending: 1 });
    });
  });

  describe('stock neutrality (HU-COM-02)', () => {
    it('never changes stock: creating, editing, submitting and cancelling leave levels and movements as they were', async () => {
      const product = await fx.newProduct({ stock: { [state.centralId]: 7 } });
      const snapshot = async () => ({
        levels: await state.base.stockLevel.findMany({ where: { companyId: state.companyId, productId: product.id }, select: { warehouseId: true, quantity: true, reserved: true } }),
        movements: await state.base.stockMovement.count({ where: { companyId: state.companyId, productId: product.id } }),
      });
      const before = await snapshot();
      const body = await request({ lines: [{ productId: product.id, quantity: 5, unitCost: '3.0000' }] });
      const draft = await buyer().orders.create(body);
      await buyer().orders.update(draft.id, { ...body, lines: [{ productId: product.id, quantity: 9, unitCost: '3.0000' }] });
      await buyer().lifecycle.submit(draft.id);
      const other = await buyer().orders.create(body);
      await buyer().lifecycle.cancel(other.id);
      expect(await snapshot()).toEqual(before);
    });

    it('lets only one of a simultaneous submit and cancel win', async () => {
      const draft = await buyer().orders.create(await request());
      const results = await Promise.all([codeOf(buyer().lifecycle.submit(draft.id)), codeOf(fx.as(state.second).lifecycle.cancel(draft.id))]);
      expect(results.filter((code) => code === null)).toHaveLength(1);
      const final = await buyer().orders.detail(draft.id);
      expect(['PENDING_APPROVAL', 'CANCELLED']).toContain(final.status);
      expect(await state.base.approvalRequest.count({ where: { companyId: state.companyId, subjectId: draft.id, status: 'PENDING' } })).toBe(final.status === 'PENDING_APPROVAL' ? 1 : 0);
    });
  });

  describe('cancel (HU-COM-02)', () => {
    it('cancels a draft, audited', async () => {
      const draft = await buyer().orders.create(await request());
      const cancelled = await buyer().lifecycle.cancel(draft.id);
      expect(cancelled.status).toBe('CANCELLED');
      expect(cancelled.canCancel).toBe(false);
      expect(cancelled.timeline.map((step) => step.state)).toEqual(['warning', 'pending', 'pending', 'pending', 'pending']);
      const audit = await state.base.auditLog.findFirst({ where: { companyId: state.companyId, action: 'purchasing.order.cancel', entityId: draft.id } });
      expect(audit?.before).toMatchObject({ status: 'DRAFT' });
    });

    it('cancels an approved order but not one that waits for approval', async () => {
      await fx.setSetting('purchasing.approvalThreshold', '1000.00');
      const approved = await buyer().orders.create(await request());
      await buyer().lifecycle.submit(approved.id);
      expect((await buyer().lifecycle.cancel(approved.id)).status).toBe('CANCELLED');

      await fx.setSetting('purchasing.approvalThreshold', null);
      const pending = await buyer().orders.create(await request());
      await buyer().lifecycle.submit(pending.id);
      await expect(codeOf(buyer().lifecycle.cancel(pending.id))).resolves.toBe('INVALID_TRANSITION');
    });

    it('withdraws a request that is still pending when the order is cancelled', async () => {
      const draft = await buyer().orders.create(await request());
      await buyer().lifecycle.submit(draft.id);
      // a request still waiting on an approved order (it was approved by hand): the cancellation withdraws it
      await state.base.purchaseOrder.update({ where: { id: draft.id }, data: { status: 'APPROVED' } });
      expect((await buyer().lifecycle.cancel(draft.id)).status).toBe('CANCELLED');
      const approval = await state.base.approvalRequest.findFirstOrThrow({ where: { companyId: state.companyId, subjectId: draft.id } });
      expect(approval).toMatchObject({ status: 'WITHDRAWN', decidedById: state.cashier.userId });
    });

    it('does not cancel twice', async () => {
      const draft = await buyer().orders.create(await request());
      await buyer().lifecycle.cancel(draft.id);
      await expect(codeOf(buyer().lifecycle.cancel(draft.id))).resolves.toBe('INVALID_TRANSITION');
      await expect(codeOf(buyer().lifecycle.submit(draft.id))).resolves.toBe('INVALID_TRANSITION');
    });
  });

  describe('list (HU-COM-09)', () => {
    it('lists newest first with number, supplier, date, items, total and status', async () => {
      const a = await buyer().orders.create(await request());
      const b = await buyer().orders.create(await request());
      await buyer().lifecycle.submit(b.id);
      const list = await buyer().orders.list({});
      expect(list.items.map((item) => item.number)).toEqual([b.number, a.number]);
      expect(list.items[0]).toMatchObject({ supplierName: b.supplier.name, itemsCount: 10, total: '125.00', status: 'PENDING_APPROVAL', currency: 'BOB' });
      expect(list.empty).toBe(false);
    });

    it('searches by number or supplier and filters by supplier, currency and status', async () => {
      const bob = await buyer().orders.create(await request());
      const usd = await buyer().orders.create(await request({ currency: 'USD' }));
      await buyer().lifecycle.submit(usd.id);
      const numbers = async (query: Parameters<ReturnType<typeof buyer>['orders']['list']>[0]) => (await buyer().orders.list(query)).items.map((item) => item.number);

      await expect(numbers({ q: bob.number.toLowerCase() })).resolves.toEqual([bob.number]);
      await expect(numbers({ q: usd.supplier.name })).resolves.toEqual([usd.number]);
      await expect(numbers({ supplierId: bob.supplier.id })).resolves.toEqual([bob.number]);
      await expect(numbers({ currency: 'USD' })).resolves.toEqual([usd.number]);
      await expect(numbers({ status: 'PENDING_APPROVAL' })).resolves.toEqual([usd.number]);
      await expect(numbers({ status: 'RECEIVED' })).resolves.toEqual([]);
    });

    it('adds each currency apart over all the orders that match, never converted', async () => {
      await buyer().orders.create(await request());
      await buyer().orders.create(await request());
      await buyer().orders.create(await request({ currency: 'USD' }));
      const all = await buyer().orders.list({ pageSize: 1 });
      expect(all.items).toHaveLength(1);
      expect(all.total).toBe(3);
      expect(all.totals).toEqual({ BOB: '250.00', USD: '125.00' });
      expect((await buyer().orders.list({ currency: 'USD' })).totals).toEqual({ BOB: '0.00', USD: '125.00' });
    });

    it('flags the empty state only when the company has no orders at all', async () => {
      expect((await buyer().orders.list({})).empty).toBe(true);
      const order = await buyer().orders.create(await request());
      const none = await buyer().orders.list({ q: 'does-not-match' });
      expect(none).toMatchObject({ total: 0, empty: false, totals: { BOB: '0.00', USD: '0.00' } });
      expect(order.number).toBe('OC-0001');
    });

    it('only lists the orders of the branches the user operates, and does not list another company', async () => {
      await buyer().orders.create(await request());
      expect((await fx.as(state.cashier, { operableBranchIds: [] }).orders.list({})).items).toEqual([]);
      expect((await fx.as(state.other, { companyId: state.otherCompanyId }).orders.list({})).items).toEqual([]);
      fx.useCompany(state.companyId);
    });
  });

  describe('detail (HU-COM-10)', () => {
    it('shows each line with the stock of the receiving warehouse and "Bajo mínimo" from the thresholds', async () => {
      const low = await fx.newProduct({ stock: { [state.centralId]: 5 }, minStock: { [state.centralId]: 10 } });
      const fine = await fx.newProduct({ stock: { [state.centralId]: 50 }, minStock: { [state.centralId]: 10 } });
      const unset = await fx.newProduct({ stock: { [state.annexId]: 7 } });
      const order = await buyer().orders.create(
        await request({
          lines: [
            { productId: low.id, quantity: 1, unitCost: '1' },
            { productId: fine.id, quantity: 1, unitCost: '1' },
            { productId: unset.id, quantity: 1, unitCost: '1' },
          ],
        }),
      );
      expect(order.lines.map((line) => [line.stock, line.stockFlag])).toEqual([
        [5, 'BELOW_MINIMUM'],
        [50, 'NORMAL'],
        [0, 'NORMAL'],
      ]);
    });

    it('shows the supplier, term, branch, indicators and the timeline with its dates', async () => {
      const draft = await buyer().orders.create(await request());
      const detail = await buyer().orders.detail(draft.id);
      expect(detail.supplier).toMatchObject({ id: draft.supplier.id, origin: 'DOMESTIC' });
      expect(detail.termLabel).toBe('30 días');
      expect(detail.expectedAt).toBe(tomorrow());
      expect(detail.timeline.map((step) => step.key)).toEqual(['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'RECEIVED']);
      expect(detail.timeline[0]).toMatchObject({ state: 'current' });
      expect(detail.timeline[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(detail.approval).toBeNull();
    });

    it('shows a rejected order as a warning at "Por aprobar" with the answer of Management', async () => {
      const draft = await buyer().orders.create(await request());
      await buyer().lifecycle.submit(draft.id);
      await state.base.purchaseOrder.update({ where: { id: draft.id }, data: { status: 'REJECTED' } });
      await state.base.approvalRequest.updateMany({ where: { subjectId: draft.id }, data: { status: 'REJECTED', decidedAt: new Date(), comment: 'Muy caro' } });
      const detail = await buyer().orders.detail(draft.id);
      expect(detail.timeline.map((step) => step.state)).toEqual(['done', 'warning', 'pending', 'pending', 'pending']);
      expect(detail.approval).toMatchObject({ status: 'REJECTED', comment: 'Muy caro' });
      expect(detail.canCancel).toBe(false);
    });

    it('does not show the order to a user who does not operate its branch', async () => {
      const draft = await buyer().orders.create(await request());
      await expect(codeOf(fx.as(state.cashier, { operableBranchIds: [] }).orders.detail(draft.id))).resolves.toBe('PURCHASE_ORDER_NOT_FOUND');
    });
  });

  describe('editor (HU-COM-02)', () => {
    it('offers the rate, the threshold and the branches the user operates with their main warehouse', async () => {
      await fx.setSetting('purchasing.usdExchangeRate', '6.9100');
      await fx.setSetting('purchasing.approvalThreshold', '5000.00');
      const context = await buyer().orders.context();
      expect(context.usdExchangeRate).toBe('6.9100');
      expect(context.approvalThreshold).toBe('5000.00');
      expect(context.branches).toEqual([{ id: state.branchId, name: 'Sucursal central', warehouseId: state.centralId, warehouseName: 'Central' }]);
      expect((await fx.as(state.cashier, { operableBranchIds: [] }).orders.context()).branches).toEqual([]);
    });

    it('searches products with the stock of the warehouse and never a cost', async () => {
      const product = await fx.newProduct({ code: 'SRCH-6204', name: 'Rodamiento 6204', stock: { [state.centralId]: 12 } });
      await fx.newProduct({ code: 'SRCH-INACTIVE', status: 'INACTIVE' });
      const result = await buyer().orders.searchProducts('SRCH-6204', state.centralId);
      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({ id: product.id, code: 'SRCH-6204', stock: 12 });
      expect(Object.keys(result.items[0]).sort()).toEqual(['brandName', 'code', 'id', 'name', 'sku', 'stock']);
      expect((await buyer().orders.searchProducts('SRCH-INACTIVE', state.centralId)).items).toEqual([]);
      expect((await buyer().orders.searchProducts('  ', state.centralId)).items).toEqual([]);
      await expect(codeOf(fx.as(state.cashier, { operableBranchIds: [] }).orders.searchProducts('SRCH', state.centralId))).resolves.toBe('BRANCH_NOT_ALLOWED');
      await expect(codeOf(buyer().orders.searchProducts('SRCH', state.otherCentralId))).resolves.toBe('BRANCH_NOT_ALLOWED');
    });
  });
});
