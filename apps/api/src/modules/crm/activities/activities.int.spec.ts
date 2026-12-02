/**
 * Integration test of the follow-up (HU-CRM-03, 10) against the real Postgres: logging and scheduling, completing with the next one in the
 * same transaction, the La Paz week agenda, the summary, the overdue list, rescheduling, the counter and who may see whose activities.
 */
import { addDaysToDay, laPazDayStart, laPazInstant, laPazToday, laPazWeek } from '@rodasoft/domain';
import { randomUUID } from 'node:crypto';
import { codeOf, type Caller } from '../../sales/pos/pos.int-fixture';
import { createCrmFixture, SELLER_PERMISSIONS } from '../crm.int-fixture';

const fx = createCrmFixture('crmact');
const { state } = fx;

let seller1: Caller;
let seller2: Caller;
const manager = () => fx.crm(state.cashier);
const asSeller = (caller: Caller) => fx.crm(caller, SELLER_PERMISSIONS);
const today = () => laPazToday(new Date());
const at = (offset: number, time = '10:00') => laPazInstant(addDaysToDay(today(), offset), time).toISOString();

describe('CRM activities (integration, real Postgres)', () => {
  beforeAll(async () => {
    await fx.setup();
    seller1 = await fx.newSeller('act1');
    seller2 = await fx.newSeller('act2');
  });
  afterAll(() => fx.teardown());
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(() => fx.cleanCustomers());

  const customer = (over: Record<string, unknown> = {}) => fx.newCustomer({ name: 'Minera', ...over } as never);

  describe('logging and scheduling', () => {
    it('logs an activity as done now, with its result, for the caller', async () => {
      const c = await customer();
      const contact = await state.base.customerContact.create({ data: { companyId: state.companyId, customerId: c.id, name: 'Ana', whatsapp: '71234567', isPrimary: true } });
      const done = await asSeller(seller1).activities.create({ type: 'CALL', customerId: c.id, contactId: contact.id, note: 'Cotización', result: 'Pide precio de SKF' });
      expect(done).toMatchObject({ type: 'CALL', ownerId: seller1.userId, contactName: 'Ana', contactWhatsapp: '71234567', result: 'Pide precio de SKF', timing: 'DONE' });
      expect(done.completedAt).not.toBeNull();
    });

    it('needs a result to log a done activity, not to schedule one', async () => {
      const c = await customer();
      expect(await codeOf(manager().activities.create({ type: 'VISIT', customerId: c.id }))).toBe('ACTIVITY_RESULT_REQUIRED');
      const scheduled = await manager().activities.create({ type: 'VISIT', customerId: c.id, scheduledAt: at(2) });
      expect(scheduled).toMatchObject({ completedAt: null, result: null, timing: 'UPCOMING' });
    });

    it('the contact and the opportunity must belong to the customer', async () => {
      const c = await customer();
      const other = await customer({ name: 'Agro' });
      const contact = await state.base.customerContact.create({ data: { companyId: state.companyId, customerId: other.id, name: 'Beto' } });
      const opportunity = await manager().opportunities.create({ customerId: other.id, amount: '10.00', expectedCloseDate: addDaysToDay(today(), 5) } as never);
      expect(await codeOf(manager().activities.create({ type: 'CALL', customerId: c.id, contactId: contact.id, result: 'x' }))).toBe('ACTIVITY_CONTACT_MISMATCH');
      expect(await codeOf(manager().activities.create({ type: 'CALL', customerId: c.id, opportunityId: opportunity.id, result: 'x' }))).toBe('ACTIVITY_OPPORTUNITY_MISMATCH');
    });

    it('a seller cannot log for another seller, Management can', async () => {
      const c = await customer();
      expect(await codeOf(asSeller(seller1).activities.create({ type: 'CALL', customerId: c.id, ownerId: seller2.userId, result: 'x' }))).toBe('NO_PERMISSION');
      expect((await manager().activities.create({ type: 'CALL', customerId: c.id, ownerId: seller2.userId, result: 'x' })).ownerId).toBe(seller2.userId);
    });
  });

  describe('completing', () => {
    it('records the result and schedules the next one in the same transaction', async () => {
      const c = await customer();
      const scheduled = await asSeller(seller1).activities.create({ type: 'WHATSAPP', customerId: c.id, scheduledAt: at(0, '09:00') });
      const done = await asSeller(seller1).activities.complete(scheduled.id, { result: 'Confirmó el pedido', next: { day: addDaysToDay(today(), 3), time: '15:30', note: 'Cobrar' } });
      expect(done).toMatchObject({ result: 'Confirmó el pedido', timing: 'DONE' });
      const next = await state.base.crmActivity.findFirstOrThrow({ where: { previousActivityId: scheduled.id } });
      expect(next).toMatchObject({ type: 'WHATSAPP', customerId: c.id, ownerId: seller1.userId, note: 'Cobrar', completedAt: null });
      expect(next.scheduledAt.toISOString()).toBe(laPazInstant(addDaysToDay(today(), 3), '15:30').toISOString());
    });

    it('completing twice is refused, and a failed next leaves the activity pending', async () => {
      const c = await customer();
      const scheduled = await manager().activities.create({ type: 'CALL', customerId: c.id, scheduledAt: at(1) });
      expect(await codeOf(manager().activities.complete(scheduled.id, { result: 'ok', next: { day: '2026-02-31', time: '10:00' } }))).toBe('ACTIVITY_DATE_INVALID');
      expect((await state.base.crmActivity.findUniqueOrThrow({ where: { id: scheduled.id } })).completedAt).toBeNull();
      await manager().activities.complete(scheduled.id, { result: 'ok' });
      expect(await codeOf(manager().activities.complete(scheduled.id, { result: 'again' }))).toBe('ACTIVITY_ALREADY_COMPLETED');
    });

    it('two parallel completions: exactly one succeeds', async () => {
      const c = await customer();
      const scheduled = await manager().activities.create({ type: 'CALL', customerId: c.id, scheduledAt: at(1) });
      const results = await Promise.allSettled([manager().activities.complete(scheduled.id, { result: 'a' }), manager().activities.complete(scheduled.id, { result: 'b' })]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    });

    it('a seller cannot complete the activity of another seller', async () => {
      const c = await customer();
      const theirs = await manager().activities.create({ type: 'CALL', customerId: c.id, ownerId: seller2.userId, scheduledAt: at(1) });
      expect(await codeOf(asSeller(seller1).activities.complete(theirs.id, { result: 'x' }))).toBe('ACTIVITY_NOT_FOUND');
    });
  });

  describe('the agenda and the summary', () => {
    it('lists the week (Monday to Sunday, La Paz) grouped by day, only the caller\'s', async () => {
      const c = await customer();
      const week = laPazWeek(today());
      await manager().activities.create({ type: 'CALL', customerId: c.id, scheduledAt: laPazInstant(week.days[2] as string, '10:00').toISOString() });
      await manager().activities.create({ type: 'VISIT', customerId: c.id, scheduledAt: laPazInstant(week.days[2] as string, '16:00').toISOString() });
      await manager().activities.create({ type: 'CALL', customerId: c.id, scheduledAt: laPazInstant(addDaysToDay(week.from, 8), '10:00').toISOString() });
      await manager().activities.create({ type: 'CALL', customerId: c.id, ownerId: seller2.userId, scheduledAt: laPazInstant(week.days[3] as string, '10:00').toISOString() });
      const agenda = await manager().activities.agenda({});
      expect(agenda.from).toBe(week.from);
      expect(agenda.to).toBe(week.to);
      expect(agenda.days).toHaveLength(7);
      expect(agenda.days[2]?.items.map((item) => item.type)).toEqual(['CALL', 'VISIT']);
      expect(agenda.days.flatMap((day) => day.items)).toHaveLength(2);
      const next = await manager().activities.agenda({ weekOf: addDaysToDay(week.from, 8) });
      expect(next.days.flatMap((day) => day.items)).toHaveLength(1);
    });

    it('filters by customer, type and state', async () => {
      const c = await customer();
      const d = await customer({ name: 'Agro' });
      const week = laPazWeek(today());
      const when = laPazInstant(week.days[4] as string, '10:00').toISOString();
      await manager().activities.create({ type: 'CALL', customerId: c.id, scheduledAt: when });
      await manager().activities.create({ type: 'VISIT', customerId: d.id, scheduledAt: when });
      await manager().activities.create({ type: 'CALL', customerId: d.id, result: 'hecha', scheduledAt: null });
      const items = async (query: Record<string, unknown>) => (await manager().activities.agenda(query as never)).days.flatMap((day) => day.items);
      expect(await items({ customerId: d.id, state: 'PENDING' })).toHaveLength(1);
      expect(await items({ type: 'VISIT' })).toHaveLength(1);
      expect((await items({ state: 'DONE' })).every((item) => item.timing === 'DONE')).toBe(true);
    });

    it('summarizes the week and the overdue activities', async () => {
      const c = await customer();
      const opportunity = await manager().opportunities.create({ customerId: c.id, amount: '10.00', expectedCloseDate: addDaysToDay(today(), 5) } as never);
      await manager().activities.create({ type: 'CALL', customerId: c.id, opportunityId: opportunity.id, scheduledAt: laPazInstant(addDaysToDay(laPazWeek(today()).to, 0), '12:00').toISOString() });
      await manager().activities.create({ type: 'CALL', customerId: c.id, result: 'hecha hoy' });
      await manager().activities.create({ type: 'VISIT', customerId: c.id, scheduledAt: at(-3) });
      const summary = await manager().activities.summary();
      expect(summary.overdue).toBe(1);
      expect(summary.doneThisWeek).toBe(1);
      expect(summary.opportunitiesWithTask).toBe(1);
      expect(summary.scheduled).toBeGreaterThanOrEqual(1);
    });
  });

  describe('overdue, rescheduling and the counter', () => {
    it('lists only the pending activities of a previous day, the oldest first, with their delay in days', async () => {
      const c = await customer();
      await manager().activities.create({ type: 'CALL', customerId: c.id, scheduledAt: at(-2) });
      await manager().activities.create({ type: 'VISIT', customerId: c.id, scheduledAt: at(-5) });
      await manager().activities.create({ type: 'CALL', customerId: c.id, scheduledAt: at(0, '23:30') });
      await manager().activities.create({ type: 'CALL', customerId: c.id, scheduledAt: at(2) });
      const overdue = await manager().activities.overdue({});
      expect(overdue.total).toBe(2);
      expect(overdue.items.map((item) => [item.type, item.delayDays])).toEqual([['VISIT', 5], ['CALL', 2]]);
      expect((await manager().activities.overdue({ type: 'CALL' })).items).toHaveLength(1);
      expect((await manager().activities.overdue({ minDelayDays: 3 })).items.map((item) => item.type)).toEqual(['VISIT']);
    });

    it('reschedules the selected rows and makes their reminder go out again', async () => {
      const c = await customer();
      const late = await manager().activities.create({ type: 'CALL', customerId: c.id, scheduledAt: at(-2) });
      await state.base.crmActivity.update({ where: { id: late.id }, data: { reminderSentAt: new Date() } });
      const target = at(3, '11:00');
      expect(await manager().activities.reschedule({ ids: [late.id, randomUUID()], scheduledAt: target })).toEqual({ rescheduled: 1 });
      const stored = await state.base.crmActivity.findUniqueOrThrow({ where: { id: late.id } });
      expect(stored.scheduledAt.toISOString()).toBe(target);
      expect(stored.reminderSentAt).toBeNull();
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'crm.activity.reschedule' } })).toBe(1);
    });

    it('does not reschedule a completed activity or one of another seller', async () => {
      const c = await customer();
      const done = await manager().activities.create({ type: 'CALL', customerId: c.id, result: 'hecha' });
      const theirs = await manager().activities.create({ type: 'CALL', customerId: c.id, ownerId: seller2.userId, scheduledAt: at(-1) });
      expect(await asSeller(seller1).activities.reschedule({ ids: [done.id, theirs.id], scheduledAt: at(5) })).toEqual({ rescheduled: 0 });
    });

    it('counts what is due: the late ones and the ones of today', async () => {
      const c = await customer();
      await manager().activities.create({ type: 'CALL', customerId: c.id, scheduledAt: at(-1) });
      await manager().activities.create({ type: 'CALL', customerId: c.id, scheduledAt: at(0, '23:00') });
      await manager().activities.create({ type: 'CALL', customerId: c.id, scheduledAt: at(4) });
      await manager().activities.create({ type: 'CALL', customerId: c.id, ownerId: seller2.userId, scheduledAt: at(-1) });
      expect(await manager().activities.pendingCount()).toEqual({ overdue: 1, today: 1, total: 2 });
      expect(await asSeller(seller2).activities.pendingCount()).toEqual({ overdue: 1, today: 0, total: 1 });
    });
  });

  describe('who sees whose', () => {
    it('only with crm.activities.view-all can a caller look at another seller or at everyone', async () => {
      const c = await customer();
      await manager().activities.create({ type: 'CALL', customerId: c.id, ownerId: seller2.userId, scheduledAt: at(-1) });
      expect(await codeOf(asSeller(seller1).activities.overdue({ ownerId: seller2.userId }))).toBe('NO_PERMISSION');
      expect(await codeOf(asSeller(seller1).activities.agenda({ ownerId: 'ALL' }))).toBe('NO_PERMISSION');
      expect((await manager().activities.overdue({ ownerId: seller2.userId })).total).toBe(1);
      expect((await manager().activities.overdue({ ownerId: 'ALL' })).total).toBe(1);
      expect((await manager().activities.overdue({})).total).toBe(0);
    });

    it('shows the history of a customer, newest first, and never another company', async () => {
      const c = await customer();
      await manager().activities.create({ type: 'CALL', customerId: c.id, result: 'primera' });
      await manager().activities.create({ type: 'VISIT', customerId: c.id, scheduledAt: at(2) });
      expect((await manager().activities.history({ customerId: c.id })).map((item) => item.type)).toEqual(['VISIT', 'CALL']);
      expect(await codeOf(fx.crm(state.other, undefined, state.otherCompanyId).activities.history({ customerId: c.id }))).toBe('CUSTOMER_NOT_FOUND');
    });

    it('a seller reads only their own activities in a history, and a history needs a customer or an opportunity', async () => {
      const c = await customer();
      await manager().activities.create({ type: 'CALL', customerId: c.id, ownerId: seller2.userId, result: 'de otro' });
      await asSeller(seller1).activities.create({ type: 'CALL', customerId: c.id, result: 'mía' });
      expect((await asSeller(seller1).activities.history({ customerId: c.id })).map((item) => item.result)).toEqual(['mía']);
      expect((await manager().activities.history({ customerId: c.id })).map((item) => item.result).sort()).toEqual(['de otro', 'mía']);
      expect(await codeOf(manager().activities.history({}))).toBe('INVALID_FILTER');
      expect(await codeOf(asSeller(seller1).activities.history({ opportunityId: randomUUID() }))).toBe('OPPORTUNITY_NOT_FOUND');
    });

    it('the day of an instant is its La Paz day', () => {
      expect(laPazDayStart(today()).toISOString().slice(11, 13)).toBe('04');
    });
  });
});
