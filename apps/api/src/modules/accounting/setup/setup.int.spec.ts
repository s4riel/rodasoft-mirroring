/** Integration test of the accounting setup (HU-CON-09): account mappings, cost centers and the exchange rate, against the real Postgres. */
import { ACCOUNT_MAPPING_ROLES, laPazToday } from '@rodasoft/domain';
import { codeOf } from '../../sales/pos/pos.int-fixture';
import { createAccountingFixture } from '../accounting.int-fixture';

const fx = createAccountingFixture('acset');
const { state } = fx;
const accountant = () => fx.accounting(state.cashier);
const byCode = (code: string) => state.base.account.findFirstOrThrow({ where: { companyId: state.companyId, code } });

describe('Accounting setup (integration, real Postgres)', () => {
  beforeAll(() => fx.setup());
  afterAll(() => fx.teardown());
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(() => fx.clean());

  describe('account mappings', () => {
    it('lists every posting role, preloaded, grouped, with the cash register and the payment accounts', async () => {
      const payment = await fx.newPaymentAccount('BOB');
      await fx.provision();
      const groups = await accountant().mappings.list();
      expect(groups.map((group) => group.label)).toEqual(['Ventas', 'Impuestos', 'Caja y bancos', 'Inventario y compras', 'Resultados', 'Activos fijos']);
      const items = groups.flatMap((group) => group.items);
      for (const { role } of ACCOUNT_MAPPING_ROLES) expect(items.find((item) => item.role === role)?.accountCode).not.toBeNull();
      expect(items.find((item) => item.role === 'vat.debit')).toMatchObject({ accountCode: '2.1.2.01', accountName: 'Débito fiscal IVA' });
      const register = await state.base.cashRegister.findFirstOrThrow({ where: { companyId: state.companyId } });
      expect(items.find((item) => item.role === `cash.register:${register.id}`)?.accountCode).toBe('1.1.1.01');
      expect(items.find((item) => item.role === `bank:${payment.id}`)?.accountCode).toBe('1.1.1.03');
    });

    it('a role without a mapping shows as unmapped', async () => {
      const groups = await accountant().mappings.list();
      expect(groups.flatMap((group) => group.items).every((item) => item.accountId === null)).toBe(true);
    });

    it('maps a role to a postable account and audits before and after', async () => {
      await fx.provision();
      const target = await byCode('4.1.2.01');
      const saved = await accountant().mappings.set('sales.revenue', target.id);
      expect(saved).toMatchObject({ role: 'sales.revenue', accountCode: '4.1.2.01' });
      const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'accounting.mapping.set' } });
      expect(audit.before).toMatchObject({ role: 'sales.revenue' });
      expect(audit.after).toMatchObject({ role: 'sales.revenue', accountId: target.id });
    });

    it('refuses a parent, an inactive account, an unknown account and an unknown role', async () => {
      await fx.provision();
      expect(await codeOf(accountant().mappings.set('sales.revenue', (await byCode('4.1')).id))).toBe('MAPPING_ACCOUNT_NOT_POSTABLE');
      const inactive = await byCode('4.1.2.01');
      await state.base.account.update({ where: { id: inactive.id }, data: { status: 'INACTIVE' } });
      expect(await codeOf(accountant().mappings.set('sales.revenue', inactive.id))).toBe('MAPPING_ACCOUNT_NOT_POSTABLE');
      expect(await codeOf(accountant().mappings.set('sales.revenue', '00000000-0000-4000-8000-000000000000'))).toBe('ACCOUNT_NOT_FOUND');
      expect(await codeOf(accountant().mappings.set('made.up', inactive.id))).toBe('MAPPING_ROLE_UNKNOWN');
      expect(await codeOf(accountant().mappings.set('cash.register:00000000-0000-4000-8000-000000000000', inactive.id))).toBe('MAPPING_ROLE_UNKNOWN');
    });

    it('cannot map an account of another company, and can clear a role', async () => {
      await fx.provision();
      await fx.provision(state.otherCompanyId);
      const foreign = await state.base.account.findFirstOrThrow({ where: { companyId: state.otherCompanyId, code: '4.1.1.01' } });
      expect(await codeOf(accountant().mappings.set('sales.revenue', foreign.id))).toBe('ACCOUNT_NOT_FOUND');
      expect((await accountant().mappings.set('sales.revenue', null)).accountId).toBeNull();
    });
  });

  describe('cost centers', () => {
    it('provisioning creates one per branch; a new one can be added and edited', async () => {
      await fx.provision();
      const [first] = await accountant().costCenters.list();
      expect(first).toMatchObject({ code: 'CC-00', name: 'Sucursal central', branchName: 'Sucursal central', status: 'ACTIVE' });
      const created = await accountant().costCenters.create({ code: 'PROY-1', name: 'Proyecto minería' });
      expect(created).toMatchObject({ branchId: null, branchName: null });
      const renamed = await accountant().costCenters.update(created.id, { name: 'Proyecto minería 2027', status: 'INACTIVE' });
      expect(renamed).toMatchObject({ name: 'Proyecto minería 2027', status: 'INACTIVE' });
    });

    it('refuses a repeated code and a second center for the same branch', async () => {
      await fx.provision();
      expect(await codeOf(accountant().costCenters.create({ code: 'CC-00', name: 'Otro' }))).toBe('COST_CENTER_CODE_TAKEN');
      expect(await codeOf(accountant().costCenters.create({ code: 'CC-99', name: 'Otro', branchId: state.branchId }))).toBe('COST_CENTER_BRANCH_TAKEN');
      expect(await codeOf(accountant().costCenters.create({ code: 'CC-98', name: 'Otro', branchId: '00000000-0000-4000-8000-000000000000' }))).toBe('BRANCH_NOT_FOUND');
    });

    it('deletes a free center but never the one of a branch, nor one with entries', async () => {
      await fx.provision();
      const branchCenter = (await accountant().costCenters.list())[0];
      expect(await codeOf(accountant().costCenters.remove(branchCenter?.id as string))).toBe('COST_CENTER_LINKED_TO_BRANCH');
      const free = await accountant().costCenters.create({ code: 'LIBRE', name: 'Libre' });
      await accountant().costCenters.remove(free.id);
      expect(await codeOf(accountant().costCenters.remove(free.id))).toBe('COST_CENTER_NOT_FOUND');
      const used = await accountant().costCenters.create({ code: 'USADO', name: 'Usado' });
      const entry = await fx.postEntry((await byCode('1.1.1.01')).id);
      await state.base.journalLine.updateMany({ where: { entryId: entry.id }, data: { costCenterId: used.id } });
      expect(await codeOf(accountant().costCenters.remove(used.id))).toBe('COST_CENTER_IN_USE');
    });

    it('does not show the centers of another company', async () => {
      await fx.provision();
      await fx.provision(state.otherCompanyId);
      const foreign = (await fx.accounting(state.other, state.otherCompanyId).costCenters.list())[0];
      expect(await codeOf(accountant().costCenters.update(foreign?.id as string, { name: 'Robado' }))).toBe('COST_CENTER_NOT_FOUND');
    });
  });

  describe('exchange rate', () => {
    it('falls back to the purchasing setting (6.96) when no rate was registered', async () => {
      const effective = await accountant().rates.effective('2026-12-02');
      expect(effective).toEqual({ date: '2026-12-02', currency: 'USD', rate: '6.9600', rateDate: null, source: 'SETTING' });
      await fx.setSetting('purchasing.usdExchangeRate', '7.10');
      expect((await accountant().rates.effective('2026-12-02')).rate).toBe('7.1000');
    });

    it('registers a rate by day and uses the last one on or before a date', async () => {
      await accountant().rates.set('2026-12-01', '6.9700');
      await accountant().rates.set('2026-12-05', '7.0100');
      expect(await accountant().rates.effective('2026-12-04')).toMatchObject({ rate: '6.9700', rateDate: '2026-12-01', source: 'RATE' });
      expect(await accountant().rates.effective('2026-12-05')).toMatchObject({ rate: '7.0100', rateDate: '2026-12-05' });
      expect((await accountant().rates.effective('2026-11-30')).source).toBe('SETTING');
      const today = laPazToday(new Date());
      expect((await accountant().rates.effective()).date).toBe(today);
    });

    it('corrects the rate of a day instead of repeating it, and lists by range', async () => {
      await accountant().rates.set('2026-12-01', '6.9700');
      const corrected = await accountant().rates.set('2026-12-01', '6,98');
      expect(corrected).toMatchObject({ date: '2026-12-01', rate: '6.9800', createdByName: 'User cashier' });
      await accountant().rates.set('2026-12-10', '7.0000');
      expect(await state.base.exchangeRate.count({ where: { companyId: state.companyId, date: new Date('2026-12-01T00:00:00Z') } })).toBe(1);
      expect((await accountant().rates.list('2026-12-05', '2026-12-31')).map((row) => row.date)).toEqual(['2026-12-10']);
      expect((await accountant().rates.list()).map((row) => row.date)).toEqual(['2026-12-10', '2026-12-01']);
    });

    it('refuses a rate that is not positive or a day that does not exist', async () => {
      expect(await codeOf(accountant().rates.set('2026-12-01', '0'))).toBe('EXCHANGE_RATE_INVALID');
      expect(await codeOf(accountant().rates.set('2026-12-01', '0.0000'))).toBe('EXCHANGE_RATE_INVALID');
      expect(await codeOf(accountant().rates.set('2026-12-01', 'abc'))).toBe('EXCHANGE_RATE_INVALID');
      expect(await codeOf(accountant().rates.set('2026-12-01', '5000'))).toBe('EXCHANGE_RATE_INVALID');
      expect(await codeOf(accountant().rates.set('2026-02-31', '6.96'))).toBe('EXCHANGE_RATE_DATE_INVALID');
      expect(await codeOf(accountant().rates.effective('nope'))).toBe('EXCHANGE_RATE_DATE_INVALID');
    });

    it('the database also refuses a rate that is not positive', async () => {
      await expect(state.base.$executeRaw`INSERT INTO exchange_rates (id, company_id, date, currency, rate, updated_at) VALUES (gen_random_uuid(), ${state.companyId}::uuid, '2026-01-01', 'USD', 0, now())`).rejects.toThrow();
    });

    it('keeps the companies apart', async () => {
      await accountant().rates.set('2026-12-01', '7.2000');
      expect((await fx.accounting(state.other, state.otherCompanyId).rates.effective('2026-12-01')).source).toBe('SETTING');
    });
  });
});
