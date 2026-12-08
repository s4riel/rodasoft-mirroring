/** Integration test of the fiscal years and their periods (HU-CON-08) against the real Postgres. */
import { fiscalYearOfDay, laPazToday } from '@rodasoft/domain';
import { codeOf } from '../../sales/pos/pos.int-fixture';
import { createAccountingFixture } from '../accounting.int-fixture';

const fx = createAccountingFixture('acfy');
const { state } = fx;
const accountant = () => fx.accounting(state.cashier);
const currentYear = () => fiscalYearOfDay('12-31', laPazToday(new Date()));

describe('Fiscal years and periods (integration, real Postgres)', () => {
  beforeAll(() => fx.setup());
  afterAll(() => fx.teardown());
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(() => fx.clean());

  it('provisioning creates the current year with its 12 open periods', async () => {
    await fx.provision();
    const [year] = await accountant().years.list();
    expect(year).toMatchObject({ year: currentYear(), status: 'OPEN', startDate: `${currentYear()}-01-01`, endDate: `${currentYear()}-12-31`, closedAt: null });
    const periods = await accountant().years.periods(year?.id as string);
    expect(periods).toHaveLength(12);
    expect(periods.map((period) => period.period)[0]).toBe(`${currentYear()}-01`);
    expect(periods.every((period) => period.status === 'OPEN' && period.closedByName === null && period.reopenReason === null)).toBe(true);
  });

  it('creates the next year with its periods, by default and by number', async () => {
    await fx.provision();
    const next = await accountant().years.create();
    expect(next.year).toBe(currentYear() + 1);
    expect(await accountant().years.periods(next.id)).toHaveLength(12);
    const after = await accountant().years.create(currentYear() + 2);
    expect(after.startDate).toBe(`${currentYear() + 2}-01-01`);
    expect((await accountant().years.list()).map((year) => year.year)).toEqual([currentYear() + 2, currentYear() + 1, currentYear()]);
  });

  it('refuses a year that exists and a year that skips one', async () => {
    await fx.provision();
    expect(await codeOf(accountant().years.create(currentYear()))).toBe('FISCAL_YEAR_EXISTS');
    expect(await codeOf(accountant().years.create(currentYear() + 2))).toBe('FISCAL_YEAR_NOT_CONSECUTIVE');
    expect(await codeOf(accountant().years.create(currentYear() - 2))).toBe('FISCAL_YEAR_NOT_CONSECUTIVE');
  });

  it('a year that ends in March starts in April of the year before and has its periods across the calendar year', async () => {
    await fx.setSetting('accounting.fiscalYearEnd', '03-31');
    const year = await accountant().years.create(2027);
    expect(year).toMatchObject({ startDate: '2026-04-01', endDate: '2027-03-31' });
    const periods = await accountant().years.periods(year.id);
    expect(periods.map((period) => period.period)).toEqual(['2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03']);
  });

  it('parallel creations of the same year: one wins, the others get FISCAL_YEAR_EXISTS', async () => {
    await fx.provision();
    const results = await Promise.all(Array.from({ length: 4 }, () => codeOf(accountant().years.create(currentYear() + 1))));
    expect(results.filter((code) => code === null)).toHaveLength(1);
    expect(results.filter((code) => code === 'FISCAL_YEAR_EXISTS')).toHaveLength(3);
    expect(await state.base.fiscalYear.count({ where: { companyId: state.companyId, year: currentYear() + 1 } })).toBe(1);
    expect(await state.base.accountingPeriod.count({ where: { companyId: state.companyId, period: { startsWith: `${currentYear() + 1}-` } } })).toBe(12);
  });

  it('shows who closed a period and why it was reopened', async () => {
    await fx.provision();
    const [year] = await accountant().years.list();
    const period = await state.base.accountingPeriod.findFirstOrThrow({ where: { fiscalYearId: year?.id, period: `${currentYear()}-01` } });
    await state.base.accountingPeriod.update({
      where: { id: period.id },
      data: { status: 'CLOSED', closedAt: new Date(), closedById: state.cashier.userId, reopenReason: 'Ajuste de inventario', reopenedAt: new Date(), reopenedById: state.cashier.userId },
    });
    const periods = await accountant().years.periods(year?.id as string);
    expect(periods[0]).toMatchObject({ status: 'CLOSED', closedByName: 'User cashier', reopenReason: 'Ajuste de inventario' });
  });

  it('keeps the companies apart and answers 404 for a year of another company or an unknown one', async () => {
    await fx.provision();
    await fx.provision(state.otherCompanyId);
    const [year] = await accountant().years.list();
    expect(await fx.accounting(state.other, state.otherCompanyId).years.list()).toHaveLength(1);
    expect(await codeOf(fx.accounting(state.other, state.otherCompanyId).years.periods(year?.id as string))).toBe('FISCAL_YEAR_NOT_FOUND');
  });
});
