/**
 * Integration test of the opportunities (HU-CRM-02, 09) against the real Postgres: the `OP-xxxx` numbering under concurrency, the form with
 * its quote link, the board, the stage moves under the row lock, the lost reason, won, reopen, the visibility and the export.
 */
import { addDaysToDay, laPazToday } from '@rodasoft/domain';
import { randomUUID } from 'node:crypto';
import { codeOf, type Caller } from '../../sales/pos/pos.int-fixture';
import { createCrmFixture, SELLER_PERMISSIONS } from '../crm.int-fixture';

const fx = createCrmFixture('crmopp');
const { state } = fx;

let seller1: Caller;
let seller2: Caller;
const manager = () => fx.crm(state.cashier);
const asSeller = (caller: Caller) => fx.crm(caller, SELLER_PERMISSIONS);
const day = (offset: number) => addDaysToDay(laPazToday(new Date()), offset);

async function newQuote(customerId: string, total = '2500.00') {
  return state.base.quote.create({
    data: { companyId: state.companyId, number: `COT-${randomUUID().slice(0, 6)}`, customerId, validUntil: new Date(`${day(7)}T00:00:00.000Z`), subtotal: total, total, createdById: state.cashier.userId },
  });
}

describe('CRM opportunities (integration, real Postgres)', () => {
  beforeAll(async () => {
    await fx.setup();
    seller1 = await fx.newSeller('opp1');
    seller2 = await fx.newSeller('opp2');
  });
  afterAll(() => fx.teardown());
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(() => fx.cleanCustomers());

  const form = (customerId: string, over: Record<string, unknown> = {}) => ({ customerId, amount: '1000.00', expectedCloseDate: day(15), ...over }) as never;

  describe('the form', () => {
    it('numbers OP-0001…, also under concurrency', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const created = await Promise.all(Array.from({ length: 6 }, () => manager().opportunities.create(form(customer.id))));
      expect(created.map((item) => item.number).sort()).toEqual(['OP-0001', 'OP-0002', 'OP-0003', 'OP-0004', 'OP-0005', 'OP-0006']);
    });

    it('starts as a prospect owned by the caller and audits the creation', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const created = await asSeller(seller1).opportunities.create(form(customer.id));
      expect(created).toMatchObject({ stage: 'PROSPECT', ownerId: seller1.userId, amount: '1000.00', probability: 10, quoteId: null });
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'crm.opportunity.create', entityId: created.id } })).toBe(1);
    });

    it('takes the value of the quote when none is typed, and moves a prospect to "Cotizado"', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const quote = await newQuote(customer.id, '2500.00');
      const created = await manager().opportunities.create({ customerId: customer.id, quoteId: quote.id, expectedCloseDate: day(10) } as never);
      expect(created).toMatchObject({ amount: '2500.00', quoteId: quote.id, quoteNumber: quote.number, stage: 'QUOTED', probability: 30 });
    });

    it('refuses a quote of another customer, an unknown quote, a bad amount and a past date', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const other = await fx.newCustomer({ name: 'Agro' });
      const quote = await newQuote(other.id);
      expect(await codeOf(manager().opportunities.create(form(customer.id, { quoteId: quote.id })))).toBe('OPPORTUNITY_QUOTE_MISMATCH');
      expect(await codeOf(manager().opportunities.create(form(customer.id, { quoteId: randomUUID() })))).toBe('QUOTE_NOT_FOUND');
      expect(await codeOf(manager().opportunities.create(form(customer.id, { amount: '0' })))).toBe('OPPORTUNITY_AMOUNT_INVALID');
      expect(await codeOf(manager().opportunities.create(form(customer.id, { amount: undefined })))).toBe('OPPORTUNITY_AMOUNT_INVALID');
      expect(await codeOf(manager().opportunities.create(form(customer.id, { expectedCloseDate: day(-1) })))).toBe('OPPORTUNITY_DATE_INVALID');
      expect(await codeOf(manager().opportunities.create(form(customer.id, { expectedCloseDate: '2026-02-31' })))).toBe('OPPORTUNITY_DATE_INVALID');
    });

    it('refuses an inactive customer and an owner who is not a seller', async () => {
      const inactive = await fx.newCustomer({ name: 'Inactivo', status: 'INACTIVE' });
      const customer = await fx.newCustomer({ name: 'Minera' });
      expect(await codeOf(manager().opportunities.create(form(inactive.id)))).toBe('CUSTOMER_INACTIVE');
      expect(await codeOf(manager().opportunities.create(form(customer.id, { ownerId: state.noShift.userId })))).toBe('CUSTOMER_SELLER_INVALID');
      expect((await manager().opportunities.create(form(customer.id, { ownerId: seller2.userId }))).ownerId).toBe(seller2.userId);
    });

    it('edits an open opportunity and refuses a stale or a closed one', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const created = await manager().opportunities.create(form(customer.id));
      const edited = await manager().opportunities.update(created.id, form(customer.id, { amount: '1800.00', stage: 'NEGOTIATION', expectedUpdatedAt: created.updatedAt }));
      expect(edited).toMatchObject({ amount: '1800.00', stage: 'NEGOTIATION' });
      expect(await codeOf(manager().opportunities.update(created.id, form(customer.id, { expectedUpdatedAt: created.updatedAt })))).toBe('OPPORTUNITY_MODIFIED');
      await manager().opportunities.changeStage(created.id, { stage: 'WON', expectedUpdatedAt: edited.updatedAt });
      const fresh = (await manager().opportunities.get(created.id)).updatedAt;
      expect(await codeOf(manager().opportunities.update(created.id, form(customer.id, { expectedUpdatedAt: fresh })))).toBe('OPPORTUNITY_CLOSED');
      expect(await codeOf(manager().opportunities.update(created.id, form(customer.id)))).toBe('EXPECTED_UPDATED_AT_REQUIRED');
    });
  });

  describe('the board', () => {
    it('shows the won and lost of the last 90 days only, and the export has all of them', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const recent = await manager().opportunities.create(form(customer.id));
      const old = await manager().opportunities.create(form(customer.id));
      await manager().opportunities.changeStage(recent.id, { stage: 'WON', expectedUpdatedAt: recent.updatedAt });
      await manager().opportunities.changeStage(old.id, { stage: 'WON', expectedUpdatedAt: old.updatedAt });
      await state.base.opportunity.update({ where: { id: old.id }, data: { closedAt: new Date(Date.now() - 120 * 86_400_000) } });
      const won = (await manager().opportunities.board({})).columns.find((column) => column.stage === 'WON');
      expect(won?.items.map((item) => item.id)).toEqual([recent.id]);
      expect(await manager().opportunities.listAll({})).toHaveLength(2);
    });

    it('a change of stage in the form follows the machine and is audited as a stage move', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const created = await manager().opportunities.create(form(customer.id));
      await manager().opportunities.update(created.id, form(customer.id, { stage: 'NEGOTIATION', expectedUpdatedAt: created.updatedAt }));
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'crm.opportunity.stage', entityId: created.id } })).toBe(1);
    });

    async function seed() {
      const mining = await fx.sector('Minería');
      const a = await fx.newCustomer({ name: 'Minera Andina', sectorId: mining.id });
      const b = await fx.newCustomer({ name: 'Agro Valles' });
      const one = await asSeller(seller1).opportunities.create(form(a.id));
      const two = await asSeller(seller2).opportunities.create(form(b.id, { stage: 'NEGOTIATION' }));
      const three = await asSeller(seller1).opportunities.create(form(a.id));
      await manager().opportunities.changeStage(three.id, { stage: 'WON', expectedUpdatedAt: three.updatedAt });
      return { mining, a, b, one, two };
    }

    it('shows the five columns with their counts and probabilities', async () => {
      await seed();
      const board = await manager().opportunities.board({});
      expect(board.columns.map((column) => [column.stage, column.count])).toEqual([['PROSPECT', 1], ['QUOTED', 0], ['NEGOTIATION', 1], ['WON', 1], ['LOST', 0]]);
      const card = board.columns[0]?.items[0];
      expect(card).toMatchObject({ customerName: 'Minera Andina', amount: '1000.00', probability: 10, ownerName: 'User opp1' });
      expect(board.columns[3]?.items[0]?.probability).toBe(100);
    });

    it('filters by text, sector, stage and seller', async () => {
      const { mining } = await seed();
      const names = async (query: Record<string, unknown>) =>
        (await manager().opportunities.board(query as never)).columns.flatMap((column) => column.items.map((item) => item.customerName)).sort();
      expect(await names({ q: 'valles' })).toEqual(['Agro Valles']);
      expect(await names({ q: 'OP-0001' })).toEqual(['Minera Andina']);
      expect(await names({ sectorId: mining.id })).toEqual(['Minera Andina', 'Minera Andina']);
      expect(await names({ ownerId: seller2.userId })).toEqual(['Agro Valles']);
      const staged = await manager().opportunities.board({ stage: 'NEGOTIATION' });
      expect(staged.columns.map((column) => column.stage)).toEqual(['NEGOTIATION']);
    });

    it('with visibility OWN a seller sees only their own opportunities', async () => {
      await seed();
      await state.base.companySetting.create({ data: { companyId: state.companyId, key: 'crm.visibility', value: 'OWN' } });
      const mine = await asSeller(seller2).opportunities.board({});
      expect(mine.columns.flatMap((column) => column.items.map((item) => item.customerName))).toEqual(['Agro Valles']);
      expect((await manager().opportunities.board({})).columns.flatMap((column) => column.items)).toHaveLength(3);
    });

    it('shows the stages of the setting', async () => {
      await state.base.companySetting.create({ data: { companyId: state.companyId, key: 'crm.opportunityStages', value: ['QUOTED', 'NEGOTIATION'] } });
      expect((await manager().opportunities.board({})).columns.map((column) => column.stage)).toEqual(['QUOTED', 'NEGOTIATION', 'WON', 'LOST']);
    });

    it('exports with the same filters and audits it', async () => {
      await seed();
      const file = await manager().opportunitiesExport.export({ q: 'valles' });
      expect(file.filename).toBe('oportunidades.xlsx');
      const log = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'crm.opportunity.export' } });
      expect(log.after).toMatchObject({ rows: 1 });
    });
  });

  describe('stage moves', () => {
    it('moves between open stages in both directions, auditing each move with before and after', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const created = await manager().opportunities.create(form(customer.id));
      const toNegotiation = await manager().opportunities.changeStage(created.id, { stage: 'NEGOTIATION', expectedUpdatedAt: created.updatedAt });
      const back = await manager().opportunities.changeStage(created.id, { stage: 'QUOTED', expectedUpdatedAt: toNegotiation.updatedAt });
      expect(back).toMatchObject({ stage: 'QUOTED', lastOpenStage: 'QUOTED', probability: 30 });
      const logs = await state.base.auditLog.findMany({ where: { companyId: state.companyId, action: 'crm.opportunity.stage', entityId: created.id }, orderBy: { createdAt: 'asc' } });
      expect(logs).toHaveLength(2);
      expect(logs[0]?.before).toMatchObject({ stage: 'PROSPECT' });
      expect(logs[0]?.after).toMatchObject({ stage: 'NEGOTIATION' });
    });

    it('refuses staying in the same stage and going from won to lost', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const created = await manager().opportunities.create(form(customer.id));
      expect(await codeOf(manager().opportunities.changeStage(created.id, { stage: 'PROSPECT', expectedUpdatedAt: created.updatedAt }))).toBe('INVALID_TRANSITION');
      const won = await manager().opportunities.changeStage(created.id, { stage: 'WON', expectedUpdatedAt: created.updatedAt });
      expect(await codeOf(manager().opportunities.changeStage(created.id, { stage: 'LOST', lostReason: 'PRICE', expectedUpdatedAt: won.updatedAt }))).toBe('INVALID_TRANSITION');
    });

    it('a stale move is refused with OPPORTUNITY_MODIFIED', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const created = await manager().opportunities.create(form(customer.id));
      await manager().opportunities.changeStage(created.id, { stage: 'QUOTED', expectedUpdatedAt: created.updatedAt });
      expect(await codeOf(manager().opportunities.changeStage(created.id, { stage: 'NEGOTIATION', expectedUpdatedAt: created.updatedAt }))).toBe('OPPORTUNITY_MODIFIED');
    });

    it('two sellers moving the same card at once: one wins, the other is told it changed', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const created = await manager().opportunities.create(form(customer.id));
      const results = await Promise.allSettled([
        asSeller(seller1).opportunities.changeStage(created.id, { stage: 'QUOTED', expectedUpdatedAt: created.updatedAt }),
        asSeller(seller2).opportunities.changeStage(created.id, { stage: 'NEGOTIATION', expectedUpdatedAt: created.updatedAt }),
      ]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.find((result) => result.status === 'rejected') as PromiseRejectedResult;
      expect((rejected.reason as { getResponse: () => { code: string } }).getResponse().code).toBe('OPPORTUNITY_MODIFIED');
    });

    it('"Perdida" needs a reason from the list and keeps the comment', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const created = await manager().opportunities.create(form(customer.id));
      expect(await codeOf(manager().opportunities.changeStage(created.id, { stage: 'LOST', expectedUpdatedAt: created.updatedAt }))).toBe('OPPORTUNITY_LOST_REASON_REQUIRED');
      expect(await codeOf(manager().opportunities.changeStage(created.id, { stage: 'LOST', lostReason: 'NOPE' as never, expectedUpdatedAt: created.updatedAt }))).toBe('OPPORTUNITY_LOST_REASON_REQUIRED');
      expect(await codeOf(manager().opportunities.changeStage(created.id, { stage: 'LOST', lostReason: 'PRICE', lostComment: 'x'.repeat(501), expectedUpdatedAt: created.updatedAt }))).toBe('OPPORTUNITY_LOST_COMMENT_TOO_LONG');
      const lost = await manager().opportunities.changeStage(created.id, { stage: 'LOST', lostReason: 'OTHER_BRAND', lostComment: 'Compró SKF', expectedUpdatedAt: created.updatedAt });
      expect(lost).toMatchObject({ stage: 'LOST', lostReason: 'OTHER_BRAND', lostComment: 'Compró SKF', probability: 0 });
      expect(lost.closedAt).not.toBeNull();
    });

    it('"Ganada" records the date and keeps the linked quote', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const quote = await newQuote(customer.id);
      const created = await manager().opportunities.create(form(customer.id, { quoteId: quote.id }));
      const won = await manager().opportunities.changeStage(created.id, { stage: 'WON', expectedUpdatedAt: created.updatedAt });
      expect(won).toMatchObject({ stage: 'WON', quoteId: quote.id, probability: 100 });
      expect(won.closedAt).not.toBeNull();
    });

    it('reopens a closed opportunity to the last open stage, clearing the closing data, and audits it', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const created = await manager().opportunities.create(form(customer.id, { stage: 'NEGOTIATION' }));
      const lost = await manager().opportunities.changeStage(created.id, { stage: 'LOST', lostReason: 'PRICE', expectedUpdatedAt: created.updatedAt });
      const reopened = await manager().opportunities.reopen(created.id, lost.updatedAt);
      expect(reopened).toMatchObject({ stage: 'NEGOTIATION', lostReason: null, lostComment: null, closedAt: null });
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'crm.opportunity.reopen', entityId: created.id } })).toBe(1);
      expect(await codeOf(manager().opportunities.reopen(created.id, reopened.updatedAt))).toBe('INVALID_TRANSITION');
    });
  });

  describe('the detail', () => {
    it('shows the quote lines with their stock against the minimum, and the next pending activity', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const normal = await fx.newProduct({ price: '100.00', stock: { [state.centralId]: 10 } });
      const low = await fx.newProduct({ price: '50.00', stock: { [state.centralId]: 2 } });
      await state.base.stockThreshold.create({ data: { companyId: state.companyId, productId: low.id, warehouseId: state.centralId, minStock: 5 } });
      const quote = await newQuote(customer.id, '250.00');
      await state.base.quoteItem.createMany({
        data: [
          { companyId: state.companyId, quoteId: quote.id, productId: normal.id, quantity: 2, unitPrice: '100.00', lineTotal: '200.00', sortOrder: 0 },
          { companyId: state.companyId, quoteId: quote.id, productId: low.id, quantity: 1, unitPrice: '50.00', lineTotal: '50.00', sortOrder: 1 },
        ],
      });
      const created = await manager().opportunities.create(form(customer.id, { quoteId: quote.id }));
      await manager().activities.create({ type: 'CALL', customerId: customer.id, opportunityId: created.id, scheduledAt: new Date(Date.now() + 86_400_000).toISOString() });
      const detail = await manager().opportunities.get(created.id);
      expect(detail.quoteLines.map((line) => [line.quantity, line.stock, line.lowStock])).toEqual([[2, 10, false], [1, 2, true]]);
      expect(detail.nextActivity?.type).toBe('CALL');
      expect(detail.nextStage).toBe('NEGOTIATION');
      expect(detail.customerCode).toMatch(/^CL-/);
    });

    it('does not show another company or a customer the seller cannot see', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const created = await manager().opportunities.create(form(customer.id));
      expect(await codeOf(fx.crm(state.other, undefined, state.otherCompanyId).opportunities.get(created.id))).toBe('OPPORTUNITY_NOT_FOUND');
    });
  });
});
