/**
 * Integration test of deciding and sending a purchase order (HU-COM-11, 12) against the real Postgres: approve, query and reject with
 * their audit rows and the request they close, the comment rule, the stale read and the double decision, the approvals inbox, and the
 * send by e-mail (outbox row with the PDF), by print and both.
 */
import { codeOf } from '../../sales/pos/pos.int-fixture';
import { createPurchasingFixture, KNOWN_NIT } from '../purchasing.int-fixture';

const fx = createPurchasingFixture('orderdecision');
const { state } = fx;

const tomorrow = () => new Date(Date.now() - 4 * 3_600_000 + 86_400_000).toISOString().slice(0, 10);

describe('Deciding and sending a purchase order (integration, real Postgres)', () => {
  beforeAll(() => fx.setup(), 60_000);
  afterAll(() => fx.teardown());
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(() => fx.clean());

  const buyer = () => fx.as(state.cashier, { permissions: ['purchasing.orders.create'] });
  const manager = () => fx.as(state.cashier, { permissions: ['purchasing.orders.approve'] });
  let seq = 0;

  /** An order waiting for Management (no threshold: every order needs a decision). */
  const pending = async (supplierOverrides: Record<string, unknown> = {}, currency: 'BOB' | 'USD' = 'BOB') => {
    seq += 1;
    const supplier = await state.base.supplier.create({
      data: {
        companyId: state.companyId,
        code: `PR-D${seq}`,
        name: `Proveedor ${seq}`,
        origin: 'DOMESTIC',
        nit: `${KNOWN_NIT.slice(0, 6)}${String(2000 + seq)}`,
        nitStatus: 'VERIFIED',
        currency: 'BOB',
        paymentTermDays: 30,
        email: 'ventas@proveedor.test',
        createdById: state.cashier.userId,
        ...supplierOverrides,
      },
    });
    const product = await fx.newProduct({ stock: { [state.centralId]: 4 } });
    const draft = await buyer().orders.create({
      supplierId: supplier.id,
      currency,
      branchId: state.branchId,
      expectedAt: tomorrow(),
      lines: [{ productId: product.id, quantity: 10, unitCost: '12.5000' }],
    });
    return buyer().lifecycle.submit(draft.id, draft.updatedAt);
  };

  describe('decide (HU-COM-11)', () => {
    it('approves: the order is APPROVED, the request is APPROVED and the audit row says who, when and how much', async () => {
      const order = await pending();
      expect(order.status).toBe('PENDING_APPROVAL');
      expect(order.canDecide).toBe(false);
      const done = await manager().decision.decide(order.id, { decision: 'APPROVE', comment: ' Va ', expectedUpdatedAt: order.updatedAt });
      expect(done.status).toBe('APPROVED');
      expect(done.approval).toMatchObject({ status: 'APPROVED', comment: 'Va' });
      expect(done.canDecide).toBe(false);
      expect(done.canSend).toBe(false);

      const request = await state.base.approvalRequest.findFirstOrThrow({ where: { subjectId: order.id } });
      expect(request).toMatchObject({ status: 'APPROVED', decidedById: state.cashier.userId, comment: 'Va' });
      expect(request.decidedAt).not.toBeNull();
      const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'purchasing.order.approve', entityId: order.id } });
      expect(audit.after).toMatchObject({ decision: 'APPROVE', comment: 'Va', total: '125.00', currency: 'BOB', totalInBob: '125.00' });
    });

    it('queries: the order goes back to the draft, can be edited and submitted again with a new request', async () => {
      const order = await pending();
      const queried = await manager().decision.decide(order.id, { decision: 'QUERY', comment: 'Falta el costo del flete', expectedUpdatedAt: order.updatedAt });
      expect(queried.status).toBe('DRAFT');
      expect(queried.canEdit).toBe(true);
      expect(queried.approval).toMatchObject({ status: 'REJECTED', comment: 'Falta el costo del flete' });
      const audit = await state.base.auditLog.findFirst({ where: { companyId: state.companyId, action: 'purchasing.order.query', entityId: order.id } });
      expect(audit).not.toBeNull();

      const again = await buyer().lifecycle.submit(order.id, queried.updatedAt);
      expect(again.status).toBe('PENDING_APPROVAL');
      const requests = await state.base.approvalRequest.findMany({ where: { subjectId: order.id }, orderBy: { createdAt: 'asc' } });
      expect(requests.map((row) => row.status)).toEqual(['REJECTED', 'PENDING']);
    });

    it('rejects: the order is closed as REJECTED and cannot be decided again', async () => {
      const order = await pending();
      const rejected = await manager().decision.decide(order.id, { decision: 'REJECT', comment: 'Proveedor no autorizado', expectedUpdatedAt: order.updatedAt });
      expect(rejected.status).toBe('REJECTED');
      expect(rejected.canEdit).toBe(false);
      const row = await state.base.purchaseOrder.findFirstOrThrow({ where: { id: order.id } });
      expect(row.rejectedAt).not.toBeNull();
      await expect(codeOf(manager().decision.decide(order.id, { decision: 'APPROVE', expectedUpdatedAt: rejected.updatedAt }))).resolves.toBe('INVALID_TRANSITION');
    });

    it('needs a comment to query or reject', async () => {
      const order = await pending();
      for (const decision of ['QUERY', 'REJECT'] as const) {
        await expect(codeOf(manager().decision.decide(order.id, { decision, comment: '  ', expectedUpdatedAt: order.updatedAt }))).resolves.toBe('PURCHASE_ORDER_COMMENT_REQUIRED');
        await expect(codeOf(manager().decision.decide(order.id, { decision, expectedUpdatedAt: order.updatedAt }))).resolves.toBe('PURCHASE_ORDER_COMMENT_REQUIRED');
      }
      expect((await buyer().orders.detail(order.id)).status).toBe('PENDING_APPROVAL');
    });

    it('refuses a stale read and an order that does not wait for a decision', async () => {
      const order = await pending();
      await expect(codeOf(manager().decision.decide(order.id, { decision: 'APPROVE', expectedUpdatedAt: '2020-01-01T00:00:00.000Z' }))).resolves.toBe('PURCHASE_ORDER_MODIFIED');
      const draft = await buyer().orders.create({
        supplierId: order.supplier.id,
        currency: 'BOB',
        branchId: state.branchId,
        expectedAt: tomorrow(),
        lines: [{ productId: order.lines[0].productId, quantity: 1, unitCost: '1' }],
      });
      await expect(codeOf(manager().decision.decide(draft.id, { decision: 'APPROVE', expectedUpdatedAt: draft.updatedAt }))).resolves.toBe('INVALID_TRANSITION');
    });

    it('hides an order of a branch the user does not operate', async () => {
      const order = await pending();
      await expect(codeOf(fx.as(state.cashier, { operableBranchIds: [] }).decision.decide(order.id, { decision: 'APPROVE', expectedUpdatedAt: order.updatedAt }))).resolves.toBe('PURCHASE_ORDER_NOT_FOUND');
    });

    it('gives one winner when two decisions arrive at once', async () => {
      const order = await pending();
      const results = await Promise.allSettled([
        manager().decision.decide(order.id, { decision: 'APPROVE', expectedUpdatedAt: order.updatedAt }),
        manager().decision.decide(order.id, { decision: 'APPROVE', expectedUpdatedAt: order.updatedAt }),
      ]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(await state.base.approvalRequest.count({ where: { subjectId: order.id, status: 'APPROVED' } })).toBe(1);
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'purchasing.order.approve', entityId: order.id } })).toBe(1);
    });

    it('lists the request in the approvals inbox with its supplier, total in its own currency and pieces', async () => {
      const order = await pending({}, 'USD');
      const inbox = await manager().approvals.list();
      const group = inbox.groups.find((g) => g.type === 'PURCHASE_ORDER');
      expect(group?.count).toBe(1);
      expect(group?.items[0]).toMatchObject({ number: order.number, supplierName: order.supplier.name, amount: '125.00', currency: 'USD', pieces: 10, subjectId: order.id });
    });
  });

  describe('send (HU-COM-12)', () => {
    const approved = async (supplierOverrides: Record<string, unknown> = {}, currency: 'BOB' | 'USD' = 'BOB') => {
      const order = await pending(supplierOverrides, currency);
      return manager().decision.decide(order.id, { decision: 'APPROVE', expectedUpdatedAt: order.updatedAt });
    };

    it('sends by e-mail to the e-mail of the supplier: SENT, with an outbox row that carries the PDF in the same transaction', async () => {
      const order = await approved({}, 'USD');
      const sent = await buyer().sending.send(order.id, { via: 'EMAIL', expectedUpdatedAt: order.updatedAt });
      expect(sent).toMatchObject({ status: 'SENT', sendVia: 'EMAIL', sentToEmail: 'ventas@proveedor.test' });
      const events = await state.base.outboxEvent.findMany({ where: { companyId: state.companyId, type: 'purchase-order.email' } });
      expect(events).toHaveLength(1);
      const payload = events[0].payload as { email: string; number: string; total: string; currency: string; pdfBase64: string };
      expect(payload).toMatchObject({ email: 'ventas@proveedor.test', number: order.number, total: '125.00', currency: 'USD' });
      expect(Buffer.from(payload.pdfBase64, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
      const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'purchasing.order.send', entityId: order.id } });
      expect(audit.after).toMatchObject({ status: 'SENT', via: 'EMAIL', email: 'ventas@proveedor.test' });
    });

    it('lets the e-mail be changed', async () => {
      const order = await approved();
      const sent = await buyer().sending.send(order.id, { via: 'BOTH', email: ' compras@otro.test ', expectedUpdatedAt: order.updatedAt });
      expect(sent).toMatchObject({ sendVia: 'BOTH', sentToEmail: 'compras@otro.test' });
    });

    it('prints without an e-mail and writes no mail', async () => {
      const order = await approved({ email: null });
      const sent = await buyer().sending.send(order.id, { via: 'PRINT', expectedUpdatedAt: order.updatedAt });
      expect(sent).toMatchObject({ status: 'SENT', sendVia: 'PRINT', sentToEmail: null });
      expect(await state.base.outboxEvent.count({ where: { companyId: state.companyId, type: 'purchase-order.email' } })).toBe(0);
    });

    it('needs an e-mail by e-mail or both, and a valid one', async () => {
      const order = await approved({ email: null });
      await expect(codeOf(buyer().sending.send(order.id, { via: 'EMAIL', expectedUpdatedAt: order.updatedAt }))).resolves.toBe('PURCHASE_ORDER_EMAIL_REQUIRED');
      await expect(codeOf(buyer().sending.send(order.id, { via: 'BOTH', email: 'no-es-correo', expectedUpdatedAt: order.updatedAt }))).resolves.toBe('PURCHASE_ORDER_EMAIL_INVALID');
      expect((await buyer().orders.detail(order.id)).status).toBe('APPROVED');
    });

    it('only an approved order is sent, and only once', async () => {
      const waiting = await pending();
      await expect(codeOf(buyer().sending.send(waiting.id, { via: 'PRINT', expectedUpdatedAt: waiting.updatedAt }))).resolves.toBe('INVALID_TRANSITION');
      const order = await approved();
      const sent = await buyer().sending.send(order.id, { via: 'PRINT', expectedUpdatedAt: order.updatedAt });
      await expect(codeOf(buyer().sending.send(order.id, { via: 'PRINT', expectedUpdatedAt: sent.updatedAt }))).resolves.toBe('INVALID_TRANSITION');
    });

    it('offers the actions to who has the permission', async () => {
      const order = await approved();
      expect((await fx.as(state.cashier, { permissions: ['purchasing.orders.create'] }).orders.detail(order.id)).canSend).toBe(true);
      expect((await fx.as(state.cashier, { permissions: ['purchasing.orders.view'] }).orders.detail(order.id)).canSend).toBe(false);
      expect((await fx.as(state.cashier, { permissions: ['purchasing.orders.create'] }).orders.detail(order.id)).supplierEmail).toBe('ventas@proveedor.test');
      // who can only view the order does not get the address of the supplier
      expect((await fx.as(state.cashier, { permissions: ['purchasing.orders.view'] }).orders.detail(order.id)).supplierEmail).toBeNull();
    });
  });
});
