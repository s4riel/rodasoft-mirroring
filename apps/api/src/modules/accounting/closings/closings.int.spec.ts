/**
 * Integration test of the monthly close (HU-CON-06) against the real Postgres: the checklist counts, every blocker, the close and its audit,
 * the closed month refusing vouchers, reopening (reason, order, republishing the parked events) and a posting racing a close.
 */
import { randomUUID } from 'node:crypto';
import { createAccountingFixture } from '../accounting.int-fixture';
import { insertFiscalYear } from '../fiscal-years/fiscal-years.service';

const fx = createAccountingFixture('closings');
const { state } = fx;
const accountant = () => fx.accounting(state.cashier);
/** Months of 2020 are long past, so the "month ended" rule never gets in the way. */
const NOW = new Date('2021-02-10T15:00:00Z');
const MARCH = '2020-03';

const codeOf = async (promise: Promise<unknown>): Promise<string | undefined> => {
  try {
    await promise;
  } catch (error) {
    return ((error as { getResponse?: () => { code?: string } }).getResponse?.() ?? {}).code;
  }
  return undefined;
};

/** The code and the blocker keys of a refused close. */
const blockedWith = async (promise: Promise<unknown>): Promise<{ code?: string; blockers?: string[] }> => {
  try {
    await promise;
  } catch (error) {
    const body = (error as { getResponse: () => { code?: string; details?: { blockers?: string[] } } }).getResponse();
    return { code: body.code, blockers: body.details?.blockers };
  }
  return {};
};

describe('Monthly close (integration, real Postgres)', () => {
  beforeAll(() => fx.setup());
  afterAll(() => fx.teardown());
  beforeEach(async () => {
    fx.useCompany(state.companyId);
    await fx.provision();
    await insertFiscalYear(state.base as never, state.companyId, '12-31', 2020);
    // the books start in March 2020: February and before need no close of their own
    await fx.setSetting('accounting.startDate', '2020-03-01');
    fx.grantAccounting(state.cashier, 'accounting.closings.manage', 'accounting.entries.view');
  });
  afterEach(() => fx.clean());

  const account = async (code: string) => state.base.account.findFirstOrThrow({ where: { companyId: state.companyId, code } });

  async function draft(date: string, amount = '100.00') {
    const cash = await account('1.1.1.01');
    const other = await account('1.1.1.02');
    return accountant().entries.create({
      type: 'EXPENSE',
      date,
      gloss: 'Pago de prueba',
      lines: [
        { accountId: other.id, debit: amount, credit: '0.00' },
        { accountId: cash.id, debit: '0.00', credit: amount },
      ],
    });
  }

  async function version(period = MARCH): Promise<string> {
    return (await accountant().closings.detail(period, NOW)).updatedAt;
  }

  const closeMarch = async () => accountant().closings.close(MARCH, await version(), NOW);

  const park = (reasonCode: string, sourceDate: string) =>
    state.base.pendingPosting.create({
      data: { companyId: state.companyId, outboxId: randomUUID(), event: 'sale.completed', payload: {}, sourceType: 'SALE', sourceId: randomUUID(), reasonCode, sourceDate: new Date(`${sourceDate}T00:00:00Z`), lastAttemptAt: new Date() },
    });

  it('lists the 12 months of the year with the blocker and warning counts, and the actions the caller may take', async () => {
    await draft('2020-03-10');
    await park('MAPPING_MISSING', '2020-03-12');
    const list = await accountant().closings.list(undefined, NOW);
    // the current year is provisioned too: ask for 2020 explicitly
    const year = await state.base.fiscalYear.findFirstOrThrow({ where: { companyId: state.companyId, year: 2020 } });
    const march = (await accountant().closings.list(year.id, NOW)).items.find((row) => row.period === MARCH);
    expect(list.items).toHaveLength(12);
    expect(march).toMatchObject({ status: 'OPEN', blockerCount: 1, warningCount: 1, actions: ['CLOSE'] });
  });

  it('shows the checklist of a month with its counts', async () => {
    await draft('2020-03-10');
    await draft('2020-03-11');
    await park('MAPPING_MISSING', '2020-03-12');
    const detail = await accountant().closings.detail(MARCH, NOW);
    const item = (key: string) => detail.checklist.items.find((row) => row.key === key);
    expect(item('NO_DRAFTS')).toMatchObject({ state: 'WARNING', count: 2 });
    expect(item('NO_WAITING_EVENTS')).toMatchObject({ state: 'BLOCKER', count: 1 });
    expect(item('MONTH_ENDED')?.state).toBe('OK');
    expect(item('PREVIOUS_CLOSED')?.state).toBe('OK');
    expect(item('BANKS_RECONCILED')?.state).toBe('NOT_APPLICABLE');
    expect(detail.checklist.canClose).toBe(false);
  });

  it('blocks the close with the list of blockers', async () => {
    await park('MAPPING_MISSING', '2020-03-12');
    expect(await blockedWith(accountant().closings.close(MARCH, await version(), NOW))).toEqual({ code: 'CLOSE_BLOCKED', blockers: ['NO_WAITING_EVENTS'] });
  });

  it('blocks a month that has not ended and one whose previous month is open', async () => {
    expect(await codeOf(accountant().closings.close(MARCH, await version(), new Date('2020-03-20T15:00:00Z')))).toBe('CLOSE_BLOCKED');
    await fx.setSetting('accounting.startDate', '2020-01-01');
    expect((await blockedWith(accountant().closings.close(MARCH, await version(), NOW))).blockers).toEqual(['PREVIOUS_CLOSED']);
  });

  it('closes the month with drafts as a warning, audits it and refuses a second close', async () => {
    await draft('2020-03-10');
    const closed = await closeMarch();
    expect(closed).toMatchObject({ status: 'CLOSED', actions: ['REOPEN'] });
    expect(closed.closedAt).not.toBeNull();
    const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'accounting.period.close' } });
    expect(audit.after).toMatchObject({ status: 'CLOSED', period: MARCH, warnings: ['NO_DRAFTS'] });
    expect(await codeOf(accountant().closings.close(MARCH, closed.updatedAt, NOW))).toBe('ACCOUNTING_PERIOD_ALREADY_CLOSED');
  });

  it('refuses a close made with a stale version', async () => {
    const stale = await version();
    await state.base.accountingPeriod.updateMany({ where: { companyId: state.companyId, period: MARCH }, data: { updatedAt: new Date() } });
    expect(await codeOf(accountant().closings.close(MARCH, stale, NOW))).toBe('PERIOD_MODIFIED');
  });

  it('validates the period and answers 404 when no fiscal year covers it', async () => {
    expect(await codeOf(accountant().closings.detail('2020-13', NOW))).toBe('PERIOD_INVALID');
    expect(await codeOf(accountant().closings.detail('1999-01', NOW))).toBe('FISCAL_YEAR_NOT_FOUND');
  });

  it('a closed month accepts no vouchers: posting, reversing and posting a copy are refused', async () => {
    const posted = await accountant().posting.post((await draft('2020-03-05')).id);
    const pending = await draft('2020-03-20');
    await closeMarch();
    expect(await codeOf(accountant().posting.post(pending.id))).toBe('ACCOUNTING_PERIOD_CLOSED');
    expect(await codeOf(accountant().posting.reverse(posted.id, { date: '2020-03-25', reason: 'Error de registro' }))).toBe('ACCOUNTING_PERIOD_CLOSED');
    // a copy is dated today: moving it into the closed month and posting it is refused as well
    const copy = await accountant().entries.copy(posted.id);
    await accountant().entries.update(copy.id, {
      type: 'EXPENSE',
      date: '2020-03-28',
      gloss: copy.gloss,
      lines: copy.lines.map((line) => ({ accountId: line.accountId, debit: line.debit, credit: line.credit })),
      expectedUpdatedAt: copy.updatedAt,
    });
    expect(await codeOf(accountant().posting.post(copy.id))).toBe('ACCOUNTING_PERIOD_CLOSED');
  });

  it('reopening needs a reason of 10 to 500 characters', async () => {
    const closed = await closeMarch();
    expect(await codeOf(accountant().closings.reopen(MARCH, '', closed.updatedAt, NOW))).toBe('REASON_REQUIRED');
    expect(await codeOf(accountant().closings.reopen(MARCH, 'corto', closed.updatedAt, NOW))).toBe('REASON_TOO_SHORT');
    expect(await codeOf(accountant().closings.reopen(MARCH, 'x'.repeat(501), closed.updatedAt, NOW))).toBe('REASON_TOO_LONG');
  });

  it('reopens with a reason, audits it and lets vouchers in again', async () => {
    const pending = await draft('2020-03-20');
    const closed = await closeMarch();
    const reopened = await accountant().closings.reopen(MARCH, '  Falta contabilizar una factura  ', closed.updatedAt, NOW);
    expect(reopened).toMatchObject({ status: 'OPEN', closedAt: null, reopenReason: 'Falta contabilizar una factura', actions: ['CLOSE'] });
    expect(reopened.reopenedAt).not.toBeNull();
    const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'accounting.period.reopen' } });
    expect(audit.after).toMatchObject({ status: 'OPEN', reason: 'Falta contabilizar una factura' });
    expect((await accountant().posting.post(pending.id)).status).toBe('POSTED');
    expect(await codeOf(accountant().closings.reopen(MARCH, 'Otra vez sin motivo', reopened.updatedAt, NOW))).toBe('ACCOUNTING_PERIOD_NOT_CLOSED');
  });

  it('refuses to reopen while the next month is closed', async () => {
    const march = await closeMarch();
    const april = await accountant().closings.close('2020-04', await version('2020-04'), NOW);
    expect(await codeOf(accountant().closings.reopen(MARCH, 'Corrección necesaria', march.updatedAt, NOW))).toBe('NEXT_PERIOD_CLOSED');
    await accountant().closings.reopen('2020-04', 'Corrección en abril', april.updatedAt, NOW);
    expect((await accountant().closings.reopen(MARCH, 'Corrección necesaria', await version(), NOW)).status).toBe('OPEN');
  });

  it('refuses to reopen a month of a closed fiscal year', async () => {
    const closed = await closeMarch();
    await state.base.fiscalYear.updateMany({ where: { companyId: state.companyId, year: 2020 }, data: { status: 'CLOSED' } });
    expect(await codeOf(accountant().closings.reopen(MARCH, 'Corrección necesaria', closed.updatedAt, NOW))).toBe('FISCAL_YEAR_CLOSED');
  });

  it('reopening republishes entry.generate for the events the closed month parked, and only those', async () => {
    const closed = await closeMarch();
    // the worker parks the events dated in the closed month (and the other reasons wait as they were)
    const parked = await park('ACCOUNTING_PERIOD_CLOSED', '2020-03-15');
    await park('ACCOUNTING_PERIOD_CLOSED', '2020-04-15');
    await park('MAPPING_MISSING', '2020-03-16');
    expect((await accountant().closings.detail(MARCH, NOW)).waitingCount).toBe(1);
    await accountant().closings.reopen(MARCH, 'Se reabre para contabilizar', closed.updatedAt, NOW);
    const events = await state.base.outboxEvent.findMany({ where: { type: 'entry.generate', companyId: state.companyId } });
    expect(events.map((event) => (event.payload as { pendingPostingId: string }).pendingPostingId)).toEqual([parked.id]);
    const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'accounting.period.reopen' } });
    expect(audit.after).toMatchObject({ republished: 1 });
  });

  it('a posting and a close of the same month never interleave: no entry is posted after the close', async () => {
    for (let round = 0; round < 4; round++) {
      const entry = await draft('2020-03-10');
      const expected = await version();
      const [posting, closing] = await Promise.allSettled([accountant().posting.post(entry.id), accountant().closings.close(MARCH, expected, NOW)]);
      expect(closing.status).toBe('fulfilled');
      const period = await state.base.accountingPeriod.findFirstOrThrow({ where: { companyId: state.companyId, period: MARCH } });
      const row = await state.base.journalEntry.findFirstOrThrow({ where: { id: entry.id } });
      if (posting.status === 'fulfilled') {
        expect(row.status).toBe('POSTED');
        expect(row.postedAt!.getTime()).toBeLessThanOrEqual((period.closedAt as Date).getTime());
      } else {
        expect(((posting.reason as { getResponse: () => { code: string } }).getResponse()).code).toBe('ACCOUNTING_PERIOD_CLOSED');
        expect(row.status).toBe('DRAFT');
      }
      const posted = await state.base.journalEntry.count({ where: { companyId: state.companyId, period: MARCH, status: 'POSTED', postedAt: { gt: period.closedAt as Date } } });
      expect(posted).toBe(0);
      await accountant().closings.reopen(MARCH, 'Siguiente ronda de la prueba', period.updatedAt.toISOString(), NOW);
    }
  });

  it('only shows the actions the caller holds, and keeps companies apart', async () => {
    fx.grantAccounting(state.cashier, 'accounting.entries.view');
    expect((await accountant().closings.detail(MARCH, NOW)).actions).toEqual([]);
    const other = fx.accounting(state.second, state.otherCompanyId);
    expect(await codeOf(other.closings.detail(MARCH, NOW))).toBe('FISCAL_YEAR_NOT_FOUND');
    fx.useCompany(state.companyId);
  });
});
