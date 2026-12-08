/**
 * Integration test of the segments and their export (HU-CRM-04, 11) against the real Postgres: every rule on its own and combined, the
 * preview, the numbering, the membership evaluated on read, and the export without inactive customers.
 */
import { addDaysToDay, laPazToday } from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { codeOf, type Caller } from '../../sales/pos/pos.int-fixture';
import { createCrmFixture } from '../crm.int-fixture';
import { segmentMembersQuery } from './segment-query';

const fx = createCrmFixture('crmseg');
const { state } = fx;

let seller1: Caller;
const manager = () => fx.crm(state.cashier);
const today = () => laPazToday(new Date());
const names = async (rules: Record<string, unknown>) => (await manager().segments.preview(rules as never)).sample.map((member) => member.name).sort();

describe('CRM segments (integration, real Postgres)', () => {
  beforeAll(async () => {
    await fx.setup();
    seller1 = await fx.newSeller('seg1');
  });
  afterAll(() => fx.teardown());
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(() => fx.cleanCustomers());

  async function seed() {
    const mining = await fx.sector('Minería');
    const farm = await fx.sector('Agro');
    const a = await fx.newCustomer({ name: 'A Minera', sectorId: mining.id, assignedUserId: seller1.userId, discountType: 'PERCENT', discountValue: '10', creditEnabled: true, creditTermDays: 30 });
    const b = await fx.newCustomer({ name: 'B Agro', sectorId: farm.id, discountType: 'PERCENT', discountValue: '2' });
    const c = await fx.newCustomer({ name: 'C Minera 2', sectorId: mining.id, creditEnabled: true, creditUntil: new Date(`${addDaysToDay(today(), 30)}T00:00:00.000Z`) });
    const inactive = await fx.newCustomer({ name: 'D Inactiva', sectorId: mining.id, status: 'INACTIVE' });
    return { mining, farm, a, b, c, inactive };
  }

  describe('the rules', () => {
    it('by sector, never including inactive customers', async () => {
      const { mining } = await seed();
      expect(await names({ sectorId: mining.id })).toEqual(['A Minera', 'C Minera 2']);
    });

    it('by assigned seller', async () => {
      await seed();
      expect(await names({ assignedUserId: seller1.userId })).toEqual(['A Minera']);
    });

    it('by minimum discount percent', async () => {
      await seed();
      expect(await names({ minDiscountPercent: '5' })).toEqual(['A Minera']);
      expect(await names({ minDiscountPercent: '2' })).toEqual(['A Minera', 'B Agro']);
    });

    it('by credit term: cash, a number of days, or a custom date', async () => {
      await seed();
      expect(await names({ creditTerm: { mode: 'CASH' } })).toEqual(['B Agro']);
      expect(await names({ creditTerm: { mode: 'DAYS', days: 30 } })).toEqual(['A Minera']);
      expect(await names({ creditTerm: { mode: 'UNTIL' } })).toEqual(['C Minera 2']);
    });

    it('by days since the last purchase, counting a customer that never bought', async () => {
      const { a } = await seed();
      const product = await fx.newProduct({ price: '10.00', stock: { [state.centralId]: 5 } });
      const cashier = fx.as(state.cashier);
      await cashier.checkout.addItem({ productId: product.id, quantity: 1 });
      await cashier.checkout.setCustomer(a.id);
      const { total } = await cashier.payment.pay();
      await cashier.payment.complete({ payments: [{ method: 'CASH', received: '10.00' }], expectedTotal: total, idempotencyKey: crypto.randomUUID() } as never);
      // A bought today, so it is not "without a purchase for 60 days"; B and C never bought
      expect(await names({ lastPurchaseOverDays: 60 })).toEqual(['B Agro', 'C Minera 2']);
      await state.base.sale.updateMany({ where: { customerId: a.id }, data: { createdAt: new Date(Date.now() - 90 * 86_400_000) } });
      expect(await names({ lastPurchaseOverDays: 60 })).toEqual(['A Minera', 'B Agro', 'C Minera 2']);
    });

    it('combines the rules: a customer must meet all of them', async () => {
      const { mining } = await seed();
      expect(await names({ sectorId: mining.id, creditTerm: { mode: 'DAYS', days: 30 } })).toEqual(['A Minera']);
      expect(await names({ sectorId: mining.id, minDiscountPercent: '50' })).toEqual([]);
    });

    it('never mixes another company and never lets a rule inject SQL', async () => {
      await seed();
      await fx.newCustomer({ name: 'Ajena', discountType: 'PERCENT', discountValue: '50' }, state.otherCompanyId);
      expect(await names({ minDiscountPercent: '5' })).toEqual(['A Minera']);
      const query = segmentMembersQuery(state.companyId, { sectorId: "'; DROP TABLE customers; --" }, null);
      expect(query.sql).not.toContain('DROP');
      expect(query.values).toContain("'; DROP TABLE customers; --");
    });
  });

  describe('a segment without rules', () => {
    it('has no members: a draft is not "everyone"', async () => {
      await seed();
      const draft = await manager().segments.create({ name: 'Borrador', rules: {}, status: 'DRAFT' });
      expect(draft.customers).toBe(0);
      expect((await manager().segments.members(draft.id)).members).toEqual([]);
      expect((await manager().segments.preview({})).matching).toBe(0);
    });
  });

  describe('the preview', () => {
    it('counts the customers that match out of all the active ones', async () => {
      await seed();
      const preview = await manager().segments.preview({ minDiscountPercent: '5' });
      expect(preview).toMatchObject({ matching: 1, total: 3 });
    });

    it('refuses a rule that is not valid', async () => {
      expect(await codeOf(manager().segments.preview({ lastPurchaseOverDays: 0 }))).toBe('SEGMENT_RULES_INVALID');
      expect(await codeOf(manager().segments.preview({ minDiscountPercent: '500' }))).toBe('SEGMENT_RULES_INVALID');
    });
  });

  describe('saving', () => {
    it('numbers SG-01… and keeps a draft without rules, but an active one needs a rule', async () => {
      const { mining } = await seed();
      const draft = await manager().segments.create({ name: 'Borrador', rules: {}, status: 'DRAFT' });
      expect(draft).toMatchObject({ code: 'SG-01', status: 'DRAFT' });
      expect(await codeOf(manager().segments.create({ name: 'Vacío', rules: {}, status: 'ACTIVE' }))).toBe('SEGMENT_RULES_INVALID');
      const active = await manager().segments.create({ name: 'Minería', rules: { sectorId: mining.id }, status: 'ACTIVE' });
      expect(active).toMatchObject({ code: 'SG-02', customers: 2, ownerId: state.cashier.userId });
    });

    it('evaluates the members on read, so a customer joins and leaves as its data changes, and can be in several segments', async () => {
      const { mining, a, b } = await seed();
      const one = await manager().segments.create({ name: 'Minería', rules: { sectorId: mining.id }, status: 'ACTIVE' });
      const two = await manager().segments.create({ name: 'Con descuento', rules: { minDiscountPercent: '5' }, status: 'ACTIVE' });
      expect((await manager().segments.members(one.id)).members.map((m) => m.name)).toContain('A Minera');
      expect((await manager().segments.members(two.id)).members.map((m) => m.name)).toContain('A Minera');
      await state.base.customer.update({ where: { id: b.id }, data: { discountType: 'PERCENT', discountValue: '8' } });
      expect((await manager().segments.get(two.id)).customers).toBe(2);
      await state.base.customer.update({ where: { id: a.id }, data: { status: 'INACTIVE' } });
      expect((await manager().segments.get(two.id)).customers).toBe(1);
    });

    it('refuses a sector or a seller that does not exist', async () => {
      expect(await codeOf(manager().segments.create({ name: 'X', rules: { sectorId: crypto.randomUUID() }, status: 'DRAFT' }))).toBe('CUSTOMER_SECTOR_NOT_FOUND');
      expect(await codeOf(manager().segments.create({ name: 'X', rules: { assignedUserId: state.noShift.userId }, status: 'DRAFT' }))).toBe('CUSTOMER_SELLER_INVALID');
    });

    it('lists with the customers and the year purchases of each, filters, totals and audits the changes', async () => {
      const { mining } = await seed();
      const one = await manager().segments.create({ name: 'Minería', rules: { sectorId: mining.id }, status: 'ACTIVE' });
      await manager().segments.create({ name: 'Borrador', rules: { minDiscountPercent: '5' }, status: 'DRAFT' });
      const all = await manager().segments.list({});
      expect(all.items.map((item) => [item.code, item.customers, item.purchasesYear])).toEqual([['SG-01', 2, '0.00'], ['SG-02', 1, '0.00']]);
      expect(all.totals).toEqual({ customers: 3, purchasesYear: '0.00' });
      expect((await manager().segments.list({ status: 'DRAFT' })).items.map((item) => item.code)).toEqual(['SG-02']);
      expect((await manager().segments.list({ rule: 'SECTOR' })).items.map((item) => item.code)).toEqual(['SG-01']);
      await manager().segments.update(one.id, { name: 'Minería 2', rules: { sectorId: mining.id }, status: 'ACTIVE' });
      await manager().segments.remove(one.id);
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: { in: ['crm.segment.create', 'crm.segment.update', 'crm.segment.delete'] } } })).toBe(4);
      expect(await codeOf(manager().segments.get(one.id))).toBe('SEGMENT_NOT_FOUND');
    });
  });

  describe('export (HU-CRM-11)', () => {
    async function segmentWithContacts() {
      const { mining, a } = await seed();
      await state.base.customerContact.create({
        data: { companyId: state.companyId, customerId: a.id, name: 'Ana Rojas', phone: '2222222', whatsapp: '71234567', email: 'ana@minera.com', isPrimary: true },
      });
      return manager().segments.create({ name: 'Minería', rules: { sectorId: mining.id }, status: 'ACTIVE' });
    }

    it('exports Excel with the primary contact, phone, WhatsApp, e-mail, term and discount, without inactive customers', async () => {
      const segment = await segmentWithContacts();
      const file = await manager().segmentsExport.export(segment.id, 'xlsx');
      expect(file.filename).toBe('segmento-sg-01.xlsx');
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(file.content as unknown as ArrayBuffer);
      const rows = (workbook.worksheets[0]?.getSheetValues() as unknown[][]).slice(1).map((row) => row.slice(1));
      expect(rows[0]).toEqual(['Cliente', 'Contacto principal', 'Teléfono', 'WhatsApp', 'Correo', 'Plazo de crédito', 'Descuento']);
      expect(rows[1]).toEqual(['A Minera', 'Ana Rojas', '2222222', '71234567', 'ana@minera.com', '30 días', '10.00 %']);
      expect(rows).toHaveLength(3);
      expect(rows.flat()).not.toContain('D Inactiva');
    });

    it('exports CSV with a BOM and quoted fields', async () => {
      const segment = await segmentWithContacts();
      await state.base.customer.updateMany({ where: { name: 'C Minera 2' }, data: { name: 'Comas, "Citas" SRL' } });
      const file = await manager().segmentsExport.export(segment.id, 'csv');
      const text = file.content.toString('utf8');
      expect(text.charCodeAt(0)).toBe(0xfeff);
      expect(text).toContain('"Comas, ""Citas"" SRL"');
      expect(text.split('\r\n')[0]).toContain('Cliente,Contacto principal');
    });

    it('writes a formula-looking name as text, and audits the export', async () => {
      const segment = await segmentWithContacts();
      await state.base.customer.updateMany({ where: { name: 'A Minera' }, data: { name: '=HYPERLINK("x")' } });
      const file = await manager().segmentsExport.export(segment.id, 'csv');
      expect(file.content.toString('utf8')).toContain("'=HYPERLINK");
      const log = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'crm.segment.export' } });
      expect(log.after).toMatchObject({ format: 'csv' });
    });

    it('lists the members with their WhatsApp for the one-by-one dialog and the e-mails for the BCC', async () => {
      const segment = await segmentWithContacts();
      const { members } = await manager().segments.members(segment.id);
      expect(members.find((member) => member.name === 'A Minera')).toMatchObject({ whatsapp: '71234567', email: 'ana@minera.com' });
    });
  });
});
