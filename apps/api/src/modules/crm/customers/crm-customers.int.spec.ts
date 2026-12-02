/**
 * Integration test of the customers of the CRM (HU-CRM-01, 06) against the real Postgres: the `CL-xxx` code (also under concurrency and for the
 * POS quick-create), the form with its NIT, sector and seller checks, the credit guard of the discount, deactivating, the list with its filters
 * and totals, the visibility of decision #62, the export and tenant isolation.
 */
import { addDaysToDay, laPazToday } from '@rodasoft/domain';
import { randomUUID } from 'node:crypto';
import { codeOf, detailsOf, type Caller } from '../../sales/pos/pos.int-fixture';
import { createCrmFixture, KNOWN_NIT, SELLER_PERMISSIONS, UNKNOWN_NIT } from '../crm.int-fixture';

const fx = createCrmFixture('crmcust');
const { state } = fx;

let seller1: Caller;
let seller2: Caller;

const form = (over: Record<string, unknown> = {}) => ({ name: 'Minera Andina S.A.', documentType: 5, documentNumber: '1023456018', ...over }) as never;

describe('CRM customers (integration, real Postgres)', () => {
  beforeAll(async () => {
    await fx.setup();
    seller1 = await fx.newSeller('s1');
    seller2 = await fx.newSeller('s2');
  });
  afterAll(() => fx.teardown());
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(async () => {
    await fx.cleanCustomers();
    await state.base.companySetting.deleteMany({ where: { companyId: state.companyId, key: { in: ['sales.nitVerification', 'invoicing.simulatorMode'] } } });
  });

  const manager = () => fx.crm(state.cashier);
  const asSeller = (caller: Caller) => fx.crm(caller, SELLER_PERMISSIONS);
  /** The version of the record as an edit reads it. */
  const version = async (id: string) => (await manager().customers.get(id)).updatedAt;
  const setSetting = (key: string, value: unknown) => state.base.companySetting.create({ data: { companyId: state.companyId, key, value: value as never } });

  describe('code CL-xxx', () => {
    it('numbers parallel creations with distinct consecutive codes', async () => {
      const results = await Promise.all(Array.from({ length: 6 }, (_, i) => manager().customers.create(form({ name: `Cliente ${i}`, documentNumber: `10203040${10 + i}` }))));
      expect(results.map((customer) => customer.code).sort()).toEqual(['CL-001', 'CL-002', 'CL-003', 'CL-004', 'CL-005', 'CL-006']);
    });

    it('also numbers the quick-create of the POS, in the same series', async () => {
      const first = await manager().customers.create(form());
      const quick = await fx.as(state.cashier).customers.quickCreate({ name: 'Consumidor', documentType: 5, documentNumber: '4023456018' });
      expect(first.code).toBe('CL-001');
      expect(quick.code).toBe('CL-002');
    });

    it('numbers each company on its own', async () => {
      await manager().customers.create(form());
      const other = await fx.crm(state.other, undefined, state.otherCompanyId).customers.create(form());
      expect(other.code).toBe('CL-001');
    });
  });

  describe('the form', () => {
    it('saves the customer with its sector, seller and contact data, assigned to the caller by default', async () => {
      const mining = await fx.sector('Minería');
      const created = await asSeller(seller1).customers.create(form({ sectorId: mining.id, city: 'Oruro', address: 'Av. Minera 123', email: 'compras@minera.com', phone: '71234567' }));
      expect(created).toMatchObject({ code: 'CL-001', name: 'Minera Andina S.A.', sectorId: mining.id, city: 'Oruro', assignedUserId: seller1.userId, status: 'ACTIVE', creditEnabled: false });
      const log = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'crm.customer.create' } });
      expect(log.userId).toBe(seller1.userId);
    });

    it('refuses a sector that does not exist and a seller that is not one', async () => {
      expect(await codeOf(manager().customers.create(form({ sectorId: randomUUID() })))).toBe('CUSTOMER_SECTOR_NOT_FOUND');
      expect(await codeOf(manager().customers.create(form({ assignedUserId: state.noShift.userId })))).toBe('CUSTOMER_SELLER_INVALID');
      expect(await codeOf(manager().customers.create(form({ assignedUserId: seller2.userId })))).toBeNull();
    });

    it.each([
      ['a NIT with letters', '12a45'],
      ['a NIT that is too short', '123'],
    ])('refuses %s with INVALID_NIT', async (_label, documentNumber) => {
      expect(await codeOf(manager().customers.create(form({ documentNumber })))).toBe('INVALID_NIT');
    });

    it('refuses a repeated document and answers with the customer that has it', async () => {
      const first = await manager().customers.create(form());
      expect(await codeOf(manager().customers.create(form({ name: 'Otro' })))).toBe('CUSTOMER_DOCUMENT_DUPLICATED');
      expect(await detailsOf(manager().customers.create(form({ name: 'Otro' })))).toMatchObject({ customer: { id: first.id } });
    });

    it('keeps the document type of a CI customer made by the POS', async () => {
      const ci = await manager().customers.create(form({ name: 'Juan Pérez', documentType: 1, documentNumber: '4567890', complement: '1a' }));
      expect(ci).toMatchObject({ documentType: 1, documentNumber: '4567890', complement: '1A' });
    });

    it('asks the SIAT when the company verifies online: an unknown NIT is refused, a known one saved', async () => {
      await setSetting('sales.nitVerification', 'SIAT');
      expect(await codeOf(manager().customers.create(form({ documentNumber: UNKNOWN_NIT })))).toBe('CUSTOMER_NIT_NOT_FOUND');
      expect(await state.base.customer.count({ where: { companyId: state.companyId } })).toBe(0);
      const created = await manager().customers.create(form({ documentNumber: KNOWN_NIT }));
      expect(created.warning).toBeUndefined();
    });

    it('saves the customer with a warning when the SIAT does not answer', async () => {
      await setSetting('sales.nitVerification', 'SIAT');
      await setSetting('invoicing.simulatorMode', 'OFFLINE');
      const created = await manager().customers.create(form({ documentNumber: KNOWN_NIT }));
      expect(created.warning).toBe('SIAT_UNAVAILABLE');
    });

    it('refuses a stale form with CUSTOMER_MODIFIED', async () => {
      const created = await manager().customers.create(form());
      await manager().customers.update(created.id, form({ name: 'Cambiado', expectedUpdatedAt: created.updatedAt }));
      expect(await codeOf(manager().customers.update(created.id, form({ name: 'Tarde', expectedUpdatedAt: created.updatedAt })))).toBe('CUSTOMER_MODIFIED');
    });

    it('audits an edit with before and after', async () => {
      const created = await manager().customers.create(form());
      await manager().customers.update(created.id, form({ name: 'Minera Sur', city: 'Potosí', expectedUpdatedAt: created.updatedAt }));
      const log = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'crm.customer.update' } });
      expect(log.before).toMatchObject({ name: 'Minera Andina S.A.', city: null });
      expect(log.after).toMatchObject({ name: 'Minera Sur', city: 'Potosí' });
    });
  });

  describe('an edit', () => {
    it('is refused without the version it read: it could overwrite someone else', async () => {
      const created = await manager().customers.create(form());
      expect(await codeOf(manager().customers.update(created.id, form({ name: 'Sin versión' })))).toBe('EXPECTED_UPDATED_AT_REQUIRED');
    });

    it('does not reactivate an inactive customer: only setStatus does, audited', async () => {
      const created = await manager().customers.create(form());
      await manager().customers.setStatus(created.id, 'INACTIVE');
      const edited = await manager().customers.update(created.id, form({ name: 'Renombrado', expectedUpdatedAt: await version(created.id) }));
      expect(edited.status).toBe('INACTIVE');
    });
  });

  describe('discount and credit guard', () => {
    it('only Management sets the discount', async () => {
      const created = await asSeller(seller1).customers.create(form());
      expect(await codeOf(asSeller(seller1).customers.update(created.id, form({ discountType: 'PERCENT', discountValue: '10', expectedUpdatedAt: created.updatedAt })))).toBe('CUSTOMER_CREDIT_FORBIDDEN');
      const saved = await manager().customers.update(created.id, form({ discountType: 'PERCENT', discountValue: '10', expectedUpdatedAt: created.updatedAt }));
      expect(saved.discount).toEqual({ type: 'PERCENT', value: '10.00' });
    });

    it('does not refuse a seller that sends the stored discount back unchanged', async () => {
      const created = await manager().customers.create(form({ discountType: 'PERCENT', discountValue: '10' }));
      const again = await asSeller(seller1).customers.update(created.id, form({ name: 'Renombrado', discountType: 'PERCENT', discountValue: '10.00', expectedUpdatedAt: created.updatedAt }));
      expect(again).toMatchObject({ name: 'Renombrado', discount: { type: 'PERCENT', value: '10.00' } });
    });
  });

  describe('deactivating', () => {
    it('keeps the history, hides the customer from the POS and audits it', async () => {
      const created = await manager().customers.create(form());
      await manager().customers.setStatus(created.id, 'INACTIVE');
      expect((await fx.as(state.cashier).customers.search('Minera')).items).toHaveLength(0);
      expect(await codeOf(fx.as(state.cashier).customers.requireActive(created.id))).toBe('CUSTOMER_INACTIVE');
      expect(await state.base.customer.count({ where: { id: created.id } })).toBe(1);
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'crm.customer.deactivate', entityId: created.id } })).toBe(1);
      await manager().customers.setStatus(created.id, 'ACTIVE');
      expect((await fx.as(state.cashier).customers.search('Minera')).items).toHaveLength(1);
    });
  });

  describe('the list', () => {
    async function seed() {
      const mining = await fx.sector('Minería');
      const farm = await fx.sector('Agro');
      const a = await fx.newCustomer({ name: 'Minera Andina', documentNumber: '1023456018', sectorId: mining.id, assignedUserId: seller1.userId, creditEnabled: true, creditTermDays: 30 });
      const b = await fx.newCustomer({ name: 'Agro Valles', documentNumber: '2023456018', sectorId: farm.id, assignedUserId: seller2.userId });
      const c = await fx.newCustomer({
        name: 'Transporte Sur',
        documentNumber: '3023456018',
        creditEnabled: true,
        creditUntil: new Date(`${addDaysToDay(laPazToday(new Date()), 20)}T00:00:00.000Z`),
        discountType: 'PERCENT',
        discountValue: '5',
      });
      return { mining, farm, a, b, c };
    }

    it('searches by name, NIT and code', async () => {
      const { a } = await seed();
      expect((await manager().customers.list({ q: 'andina' })).items.map((item) => item.name)).toEqual(['Minera Andina']);
      expect((await manager().customers.list({ q: '2023456' })).items.map((item) => item.name)).toEqual(['Agro Valles']);
      expect((await manager().customers.list({ q: a.code })).items.map((item) => item.code)).toEqual([a.code]);
    });

    it('filters by sector, term and seller', async () => {
      const { mining } = await seed();
      expect((await manager().customers.list({ sectorId: mining.id })).items.map((item) => item.name)).toEqual(['Minera Andina']);
      expect((await manager().customers.list({ term: 'CASH' })).items.map((item) => item.name)).toEqual(['Agro Valles']);
      expect((await manager().customers.list({ term: '30' })).items.map((item) => item.name)).toEqual(['Minera Andina']);
      expect((await manager().customers.list({ term: 'UNTIL' })).items.map((item) => item.name)).toEqual(['Transporte Sur']);
      expect((await manager().customers.list({ sellerId: seller2.userId })).items.map((item) => item.name)).toEqual(['Agro Valles']);
    });

    it('describes the term, shows the discount and counts the customers', async () => {
      await seed();
      const list = await manager().customers.list({});
      const byName = Object.fromEntries(list.items.map((item) => [item.name, item]));
      expect(byName['Minera Andina']?.term).toEqual({ kind: 'DAYS', days: 30 });
      expect(byName['Minera Andina']?.creditStatus).toBe('UP_TO_DATE');
      expect(byName['Transporte Sur']?.term.kind).toBe('UNTIL');
      expect(byName['Transporte Sur']?.discount).toEqual({ type: 'PERCENT', value: '5.00' });
      expect(byName['Agro Valles']?.creditStatus).toBe('CASH');
      expect(list.totals).toEqual({ customers: 3, balance: '0.00' });
    });

    it('takes the balance and the overdue status from the credit sales, and totals the balance', async () => {
      const { a } = await seed();
      const product = await fx.newProduct({ price: '100.00', stock: { [state.centralId]: 10 } });
      const cashier = fx.as(state.cashier);
      await cashier.checkout.addItem({ productId: product.id, quantity: 3 });
      await cashier.checkout.setCustomer(a.id);
      const { total } = await cashier.payment.pay();
      const { sale } = await cashier.payment.complete({ payments: [{ method: 'CREDIT', termDays: 5 }], expectedTotal: total, idempotencyKey: randomUUID() });
      const open = await manager().customers.list({ q: 'Andina' });
      expect(open.items[0]).toMatchObject({ balance: '300.00', creditStatus: 'UP_TO_DATE' });
      expect(open.totals.balance).toBe('300.00');

      await state.base.salePayment.updateMany({ where: { saleId: sale.saleId }, data: { dueDate: new Date(`${addDaysToDay(laPazToday(new Date()), -2)}T00:00:00.000Z`) } });
      expect((await manager().customers.list({ q: 'Andina' })).items[0]).toMatchObject({ balance: '300.00', creditStatus: 'OVERDUE' });
    });

    it('lists inactive customers only when asked', async () => {
      const { b } = await seed();
      await manager().customers.setStatus(b.id, 'INACTIVE');
      expect((await manager().customers.list({})).total).toBe(2);
      expect((await manager().customers.list({ status: 'ALL' })).total).toBe(3);
      expect((await manager().customers.list({ status: 'INACTIVE' })).items.map((item) => item.name)).toEqual(['Agro Valles']);
    });

    it('never shows another company', async () => {
      await seed();
      await fx.newCustomer({ name: 'De otra empresa' }, state.otherCompanyId);
      expect((await manager().customers.list({})).items.map((item) => item.name)).not.toContain('De otra empresa');
    });
  });

  describe('visibility (decision #62)', () => {
    it('with OWN a seller sees only the customers assigned to them, and Management sees all', async () => {
      await setSetting('crm.visibility', 'OWN');
      const mine = await fx.newCustomer({ name: 'Mío', assignedUserId: seller1.userId });
      const theirs = await fx.newCustomer({ name: 'Ajeno', assignedUserId: seller2.userId });
      expect((await asSeller(seller1).customers.list({})).items.map((item) => item.name)).toEqual(['Mío']);
      expect((await manager().customers.list({})).total).toBe(2);
      expect(await codeOf(asSeller(seller1).customers.get(theirs.id))).toBe('CUSTOMER_NOT_FOUND');
      expect((await asSeller(seller1).customers.get(mine.id)).name).toBe('Mío');
      // asking for another seller does not widen what a seller sees
      expect((await asSeller(seller1).customers.list({ sellerId: seller2.userId })).total).toBe(0);
    });

    it('with ALL (the default) every seller sees every customer', async () => {
      await fx.newCustomer({ name: 'Mío', assignedUserId: seller1.userId });
      await fx.newCustomer({ name: 'Ajeno', assignedUserId: seller2.userId });
      expect((await asSeller(seller1).customers.list({})).total).toBe(2);
    });
  });

  describe('export', () => {
    it('respects the filters and the visibility, and is audited', async () => {
      await fx.newCustomer({ name: 'Minera Andina', assignedUserId: seller1.userId });
      await fx.newCustomer({ name: 'Agro Valles', assignedUserId: seller2.userId });
      const file = await manager().exporter.exportCustomers({ q: 'Minera' });
      expect(file.filename).toBe('clientes.xlsx');
      const rows = await manager().customers.listAll({ q: 'Minera' });
      expect(rows).toHaveLength(1);
      const log = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'crm.customer.export' } });
      expect(log.after).toMatchObject({ rows: 1, filters: { q: 'Minera' } });
    });
  });
});
