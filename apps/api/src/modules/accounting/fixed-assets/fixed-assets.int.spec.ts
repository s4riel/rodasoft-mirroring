/**
 * Integration test of fixed assets and depreciation (HU-CON-29, 30) against the real Postgres: the seeded DS 24051 categories, the three acquisition sources and
 * their entries, the monthly run (preview = post, order, closed month, two runs racing, cancelling), the disposal and the sale with gain or loss, the close item
 * and the isolation of tenants. The worker books the entries through its posting service.
 */
import { Decimal } from '@rodasoft/domain';
// eslint-disable-next-line @nx/enforce-module-boundaries -- this integration test drives the worker's posting service to prove the entries
import { AccountingPostingService } from '../../../../../worker/src/accounting/accounting-posting.service';
import { codeOf } from '../../sales/pos/pos.int-fixture';
import { createAccountingFixture } from '../accounting.int-fixture';
import { insertFiscalYear } from '../fiscal-years/fiscal-years.service';

const fx = createAccountingFixture('assets');
const { state } = fx;
const NOW = new Date('2021-02-10T15:00:00Z');

describe('Fixed assets (integration, real Postgres)', () => {
  const worker = new AccountingPostingService(state.base as never);
  const accountant = () => fx.accounting(state.cashier);

  beforeAll(() => fx.setup(), 60_000);
  afterAll(() => fx.teardown(), 60_000);
  beforeEach(async () => {
    fx.useCompany(state.companyId);
    await fx.provision();
    await insertFiscalYear(state.base as never, state.companyId, '12-31', 2020);
    await fx.setSetting('accounting.startDate', '2020-01-01');
    fx.grantAccounting(state.cashier, 'accounting.closings.manage', 'accounting.entries.view');
  }, 60_000);
  afterEach(async () => {
    jest.useRealTimers();
    await fx.clean();
    await state.base.costCenter.deleteMany({ where: { companyId: state.companyId, code: 'CC-RACE' } });
    await state.base.outboxEvent.deleteMany({ where: { companyId: state.companyId } });
    await state.base.purchaseInvoice.deleteMany({ where: { companyId: state.companyId } });
    await state.base.supplier.deleteMany({ where: { companyId: state.companyId } });
  }, 60_000);

  const account = (code: string) => state.base.account.findFirstOrThrow({ where: { companyId: state.companyId, code } });
  const category = (code: string) => state.base.assetCategory.findFirstOrThrow({ where: { companyId: state.companyId, code } });

  async function create(over: Record<string, unknown> = {}) {
    const computers = await category('COMPUTERS');
    return accountant().fixedAssets.create({
      name: 'Laptop gerencia',
      categoryId: computers.id,
      branchId: state.branchId,
      responsibleName: 'Ana Pérez',
      acquisitionSource: 'OTHER',
      counterAccountId: (await account('1.1.1.01')).id,
      acquisitionDate: '2020-01-15',
      acquisitionValue: '4800.00',
      ...over,
    } as never);
  }

  async function book(event: string, payload: Record<string, unknown>) {
    const outcome = await worker.handle(event, state.companyId, null, payload);
    expect({ event, status: outcome.status, why: 'code' in outcome ? `${outcome.code} ${outcome.detail ?? ''}` : '' }).toEqual({ event, status: expect.stringMatching(/^(POSTED|ALREADY_POSTED)$/), why: '' });
    return outcome;
  }

  const entryOf = (sourceType: string, sourceId: string, sourceEvent: string) =>
    state.base.journalEntry.findFirstOrThrow({ where: { companyId: state.companyId, sourceType, sourceId, sourceEvent }, include: { lines: { include: { account: true }, orderBy: { lineNo: 'asc' } } } });
  const sum = (lines: { debit: { toFixed: (n: number) => string }; credit: { toFixed: (n: number) => string } }[], side: 'debit' | 'credit') => lines.reduce((total, line) => total.add(Decimal.of(line[side].toFixed(2))), Decimal.zero()).toString();

  /** Posts the run of a month and books its entry. */
  async function depreciate(period: string) {
    const run = await accountant().depreciationRuns.post(period);
    await book('depreciation-run.posted', { runId: run.id });
    return run;
  }

  describe('categories', () => {
    it('seeds the DS 24051 categories on their accounts, with the disposal accounts and roles', async () => {
      const { items } = await accountant().assetCategories.list();
      expect(items.map((row) => [row.name, row.ratePercent, row.assetAccount.code, row.accumulatedAccount?.code ?? null])).toEqual(
        expect.arrayContaining([
          ['Edificaciones', '2.50', '1.2.1.02', '1.2.2.02'],
          ['Muebles y enseres', '10.00', '1.2.1.03', '1.2.2.03'],
          ['Maquinaria', '12.50', '1.2.1.06', '1.2.2.06'],
          ['Vehículos', '20.00', '1.2.1.05', '1.2.2.05'],
          ['Equipos de computación', '25.00', '1.2.1.04', '1.2.2.04'],
          ['Herramientas', '25.00', '1.2.1.07', '1.2.2.07'],
          ['Terrenos', '0.00', '1.2.1.01', null],
        ]),
      );
      expect(items).toHaveLength(7);
      const roles = await state.base.accountMapping.findMany({ where: { companyId: state.companyId, role: { in: ['assets.disposal-gain', 'assets.disposal-loss'] } }, include: { account: true } });
      expect(roles.map((row) => [row.role, row.account?.code]).sort()).toEqual([['assets.disposal-gain', '4.3.1.03'], ['assets.disposal-loss', '5.2.2.07']]);
    });

    it('provisioning is idempotent and gives the new accounts to a company that already had its chart', async () => {
      await state.base.accountMapping.deleteMany({ where: { companyId: state.companyId, role: { in: ['assets.disposal-gain', 'assets.disposal-loss'] } } });
      await state.base.account.deleteMany({ where: { companyId: state.companyId, code: { in: ['4.3.1.03', '5.2.2.07'] } } });
      const result = await fx.provision();
      expect(result).toMatchObject({ accounts: 2, mappings: 2, assetCategories: 0 });
      expect(await state.base.assetCategory.count({ where: { companyId: state.companyId } })).toBe(7);
    });

    it('edits the rate and life; the accounts freeze once the category has assets', async () => {
      const computers = await category('COMPUTERS');
      const row = await accountant().assetCategories.update(computers.id, { name: 'Equipos de computación', usefulLifeYears: 5, ratePercent: '20.00', depreciable: true, assetAccountId: computers.assetAccountId, accumulatedAccountId: computers.accumulatedAccountId });
      expect(row).toMatchObject({ ratePercent: '20.00', usefulLifeYears: 5 });
      await create();
      const other = await account('1.2.1.07');
      expect(await codeOf(accountant().assetCategories.update(computers.id, { name: 'Equipos', usefulLifeYears: 5, ratePercent: '20.00', depreciable: true, assetAccountId: other.id, accumulatedAccountId: computers.accumulatedAccountId }))).toBe('CATEGORY_HAS_ASSETS');
      expect((await accountant().assetCategories.update(computers.id, { name: 'Equipos', usefulLifeYears: 4, ratePercent: '25.00', depreciable: true, assetAccountId: computers.assetAccountId, accumulatedAccountId: computers.accumulatedAccountId })).ratePercent).toBe('25.00');
    });

    it('creates a category, refuses a repeated code and a depreciable one without accumulated account', async () => {
      const asset = await account('1.2.1.07');
      const accumulated = await account('1.2.2.07');
      const created = await accountant().assetCategories.create({ code: 'DRONES', name: 'Drones', usefulLifeYears: 5, ratePercent: '20.00', depreciable: true, assetAccountId: asset.id, accumulatedAccountId: accumulated.id });
      expect(created).toMatchObject({ code: 'DRONES', status: 'ACTIVE', assetCount: 0, expenseAccount: null });
      expect(await codeOf(accountant().assetCategories.create({ code: 'DRONES', name: 'Otro', usefulLifeYears: 5, ratePercent: '20.00', depreciable: true, assetAccountId: asset.id, accumulatedAccountId: accumulated.id }))).toBe('ASSET_CATEGORY_CODE_TAKEN');
      expect(await codeOf(accountant().assetCategories.create({ code: 'NOACC', name: 'X', usefulLifeYears: 5, ratePercent: '20.00', depreciable: true, assetAccountId: asset.id }))).toBe('ASSET_ACCUMULATED_ACCOUNT_REQUIRED');
      const group = await account('1.2.1');
      expect(await codeOf(accountant().assetCategories.create({ code: 'GROUP', name: 'X', usefulLifeYears: null, ratePercent: '0', depreciable: false, assetAccountId: group.id }))).toBe('ASSET_ACCOUNT_INVALID');
    });
  });

  describe('registering an asset', () => {
    it('against a counter account: AF- number, outbox event and the entry debits the category account', async () => {
      const asset = await create();
      expect(asset).toMatchObject({ number: 'AF-0001', status: 'ACTIVE', acquisitionValue: '4800.00', accumulated: '0.00', bookValue: '4800.00', depreciationStartPeriod: '2020-02', acquisitionSource: 'OTHER' });
      expect(asset.costCenter).not.toBeNull();
      const event = await state.base.outboxEvent.findFirstOrThrow({ where: { companyId: state.companyId, type: 'fixed-asset.registered' } });
      expect((event.payload as { assetId: string }).assetId).toBe(asset.id);
      await book('fixed-asset.registered', { assetId: asset.id });
      const entry = await entryOf('FIXED_ASSET', asset.id, 'fixed-asset.registered');
      expect(entry.lines.map((line) => [line.account.code, line.debit.toFixed(2), line.credit.toFixed(2)])).toEqual([['1.2.1.04', '4800.00', '0.00'], ['1.1.1.01', '0.00', '4800.00']]);
      expect(entry.lines[0]?.costCenterId).toBe(asset.costCenter?.id);
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'accounting.fixed-asset.create', entityId: asset.id } })).toBe(1);
      expect((await accountant().fixedAssets.detail(asset.id)).acquisitionEntry).not.toBeNull();
    });

    it('the second asset takes the next number', async () => {
      await create();
      expect((await create({ name: 'Otra' })).number).toBe('AF-0002');
    });

    async function purchaseInvoice(over: Record<string, unknown> = {}) {
      const supplier = await state.base.supplier.create({ data: { companyId: state.companyId, code: `PR-${Math.random().toString().slice(2, 6)}`, name: 'Proveedor SA', origin: 'DOMESTIC', nit: '1020304050', nitStatus: 'VERIFIED', currency: 'BOB', paymentTermDays: 30, createdById: state.cashier.userId } });
      return state.base.purchaseInvoice.create({
        data: { companyId: state.companyId, supplierId: supplier.id, invoiceNumber: '1001', date: new Date('2020-01-10T00:00:00Z'), currency: 'BOB', exchangeRate: '1.0000', total: '4800.00', withVatCredit: true, vatCredit: '624.00', status: 'REGISTERED', dueDate: new Date('2020-02-10T00:00:00Z'), paymentTermDays: 30, registeredAt: new Date(), createdById: state.cashier.userId, ...over } as never,
      });
    }

    it('from a purchase invoice: the net value is offered and the entry reclassifies the expense the invoice used', async () => {
      const invoice = await purchaseInvoice();
      const context = await accountant().fixedAssets.formContext();
      expect(context.purchaseInvoices).toEqual([expect.objectContaining({ id: invoice.id, number: '1001', netValue: '4176.00' })]);
      const asset = await create({ acquisitionSource: 'PURCHASE_INVOICE', counterAccountId: null, purchaseInvoiceId: invoice.id, acquisitionValue: '4176.00' });
      expect(asset.purchaseInvoice).toEqual({ id: invoice.id, number: '1001' });
      await book('fixed-asset.registered', { assetId: asset.id });
      const entry = await entryOf('FIXED_ASSET', asset.id, 'fixed-asset.registered');
      expect(entry.lines.map((line) => [line.account.code, line.debit.toFixed(2), line.credit.toFixed(2)])).toEqual([['1.2.1.04', '4176.00', '0.00'], ['5.2.2.06', '0.00', '4176.00']]);
    });

    it('the assets of one invoice cannot add up to more than its net value', async () => {
      const invoice = await purchaseInvoice();
      await create({ acquisitionSource: 'PURCHASE_INVOICE', counterAccountId: null, purchaseInvoiceId: invoice.id, acquisitionValue: '4000.00' });
      expect(await codeOf(create({ name: 'Otra', acquisitionSource: 'PURCHASE_INVOICE', counterAccountId: null, purchaseInvoiceId: invoice.id, acquisitionValue: '200.00' }))).toBe('PURCHASE_INVOICE_VALUE_EXCEEDED');
      expect((await create({ name: 'Otra', acquisitionSource: 'PURCHASE_INVOICE', counterAccountId: null, purchaseInvoiceId: invoice.id, acquisitionValue: '176.00' })).number).toMatch(/^AF-/);
    });

    it('refuses an invoice that is not registered', async () => {
      const draft = await purchaseInvoice({ status: 'DRAFT', invoiceNumber: '1003' });
      expect(await codeOf(create({ acquisitionSource: 'PURCHASE_INVOICE', counterAccountId: null, purchaseInvoiceId: draft.id }))).toBe('PURCHASE_INVOICE_NOT_REGISTERED');
    });

    it('an asset already in the opening balance posts no entry and starts the month after the date its depreciation covers', async () => {
      const asset = await create({ acquisitionSource: 'EXISTING', counterAccountId: null, acquisitionDate: '2015-03-01', accumulatedAtStart: '3000.00', accumulatedAsOf: '2020-03-31' });
      expect(asset).toMatchObject({ accumulated: '3000.00', bookValue: '1800.00', depreciationStartPeriod: '2020-04', acquisitionEntry: null });
      expect(await state.base.outboxEvent.count({ where: { companyId: state.companyId, type: 'fixed-asset.registered' } })).toBe(0);
      expect(await state.base.journalEntry.count({ where: { companyId: state.companyId, sourceType: 'FIXED_ASSET' } })).toBe(0);
    });

    it('an existing asset already fully depreciated is registered as such', async () => {
      const asset = await create({ acquisitionSource: 'EXISTING', counterAccountId: null, acquisitionDate: '2012-03-01', accumulatedAtStart: '4800.00', accumulatedAsOf: '2020-03-31' });
      expect(asset.status).toBe('FULLY_DEPRECIATED');
    });

    it('refuses invalid data with its code', async () => {
      expect(await codeOf(create({ acquisitionValue: '0.00' }))).toBe('ASSET_VALUE_INVALID');
      expect(await codeOf(create({ residualValue: '4800.00' }))).toBe('ASSET_RESIDUAL_INVALID');
      expect(await codeOf(create({ responsibleName: '' }))).toBe('ASSET_RESPONSIBLE_REQUIRED');
      expect(await codeOf(create({ counterAccountId: null }))).toBe('ASSET_COUNTER_ACCOUNT_REQUIRED');
      expect(await codeOf(create({ acquisitionDate: '2999-01-01' }))).toBe('ASSET_DATE_INVALID');
      expect(await codeOf(create({ acquisitionSource: 'EXISTING', counterAccountId: null, accumulatedAtStart: '100.00' }))).toBe('ASSET_ACCUMULATED_DATE_REQUIRED');
    });

    it('refuses an acquisition in a closed month and one with an unknown category', async () => {
      await state.base.accountingPeriod.updateMany({ where: { companyId: state.companyId, period: '2020-01' }, data: { status: 'CLOSED' } });
      expect(await codeOf(create())).toBe('ACCOUNTING_PERIOD_CLOSED');
      expect(await codeOf(create({ categoryId: '00000000-0000-4000-8000-000000000000', acquisitionDate: '2020-02-10' }))).toBe('ASSET_CATEGORY_NOT_FOUND');
    });

    it('lists with filters and totals the accumulated depreciation', async () => {
      const first = await create();
      await create({ name: 'Mesa', categoryId: (await category('FURNITURE')).id, acquisitionValue: '1200.00' });
      expect((await accountant().fixedAssets.list({})).total).toBe(2);
      expect((await accountant().fixedAssets.list({ categoryId: first.category.id })).rows.map((row) => row.name)).toEqual(['Laptop gerencia']);
      expect((await accountant().fixedAssets.list({ q: 'af-0002' })).rows.map((row) => row.name)).toEqual(['Mesa']);
      expect((await accountant().fixedAssets.list({ status: 'SOLD' })).total).toBe(0);
    });

    it('edits the name and the responsible person with the version that was read', async () => {
      const asset = await create();
      expect(await codeOf(accountant().fixedAssets.update(asset.id, { name: 'Nuevo' }))).toBe('EXPECTED_UPDATED_AT_REQUIRED');
      const edited = await accountant().fixedAssets.update(asset.id, { name: 'Laptop contabilidad', responsibleName: 'Luis', expectedUpdatedAt: asset.updatedAt });
      expect(edited).toMatchObject({ name: 'Laptop contabilidad', responsibleName: 'Luis' });
      expect(await codeOf(accountant().fixedAssets.update(asset.id, { name: 'Otro', expectedUpdatedAt: asset.updatedAt }))).toBe('ASSET_MODIFIED');
    });

    it('isolates tenants', async () => {
      const mine = await create();
      fx.useCompany(state.otherCompanyId);
      const other = fx.accounting(state.other, state.otherCompanyId);
      expect(await codeOf(other.fixedAssets.detail(mine.id))).toBe('ASSET_NOT_FOUND');
      expect((await other.fixedAssets.list({})).total).toBe(0);
      expect(await codeOf(other.assetCategories.detail((await category('COMPUTERS')).id))).toBe('ASSET_CATEGORY_NOT_FOUND');
      fx.useCompany(state.companyId);
    });
  });

  describe('monthly depreciation', () => {
    it('the preview is what the run posts: one line per asset, the entry grouped by category and cost center', async () => {
      const laptop = await create();
      const desk = await create({ name: 'Escritorio', categoryId: (await category('FURNITURE')).id, acquisitionValue: '12000.00' });
      const preview = await accountant().depreciationRuns.preview('2020-02');
      expect(preview).toMatchObject({ period: '2020-02', total: '200.00', blocked: null });
      expect(preview.lines.map((line) => [line.number, line.amount, line.bookValueAfter])).toEqual(expect.arrayContaining([['AF-0001', '100.00', '4700.00'], ['AF-0002', '100.00', '11900.00']]));
      const run = await depreciate('2020-02');
      expect(run).toMatchObject({ period: '2020-02', status: 'POSTED', total: '200.00', assetCount: 2 });
      const lines = await state.base.depreciationRunLine.findMany({ where: { runId: run.id } });
      expect(lines.map((line) => [line.assetId, line.amount.toFixed(2)]).sort()).toEqual([[laptop.id, '100.00'], [desk.id, '100.00']].sort());

      const entry = await entryOf('DEPRECIATION_RUN', run.id, 'depreciation-run.posted');
      expect(entry.date.toISOString().slice(0, 10)).toBe('2020-02-29');
      expect(sum(entry.lines, 'debit')).toBe('200.00');
      expect(sum(entry.lines, 'credit')).toBe('200.00');
      expect(entry.lines.map((line) => [line.account.code, line.debit.toFixed(2), line.credit.toFixed(2)])).toEqual(
        expect.arrayContaining([['5.2.3.01', '100.00', '0.00'], ['1.2.2.04', '0.00', '100.00'], ['1.2.2.03', '0.00', '100.00']]),
      );
      expect(entry.lines.filter((line) => line.debit.gt(0)).every((line) => line.costCenterId !== null)).toBe(true);
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'accounting.depreciation-run.post', entityId: run.id } })).toBe(1);
      // the card shows the history and the new figures
      const card = await accountant().fixedAssets.detail(laptop.id);
      expect(card).toMatchObject({ accumulated: '100.00', bookValue: '4700.00' });
      expect(card.history).toEqual([expect.objectContaining({ period: '2020-02', amount: '100.00', bookValueAfter: '4700.00', entry: expect.objectContaining({ number: expect.any(String) }) })]);
      expect(card.schedule[0]).toMatchObject({ period: '2020-03', amount: '100.00' });
    });

    it('runs go in order: a month is refused while the previous one has depreciable assets and no run', async () => {
      await create();
      expect(await codeOf(accountant().depreciationRuns.post('2020-03'))).toBe('PREVIOUS_RUN_MISSING');
      expect((await accountant().depreciationRuns.preview('2020-03')).blocked).toBe('PREVIOUS_RUN_MISSING');
      await depreciate('2020-02');
      expect((await depreciate('2020-03')).period).toBe('2020-03');
      expect((await accountant().depreciationRuns.list()).suggestedPeriod).toBe('2020-04');
    });

    it('an asset that would start in a month that already has its run is refused', async () => {
      await create();
      await depreciate('2020-02');
      expect(await codeOf(create({ name: 'Otra laptop', acquisitionDate: '2020-01-20' }))).toBe('ASSET_DEPRECIATION_PERIOD_CLOSED');
      expect((await create({ name: 'Otra laptop', acquisitionDate: '2020-02-20' })).number).toMatch(/^AF-/);
    });

    it('a month is posted once', async () => {
      await create();
      await depreciate('2020-02');
      expect(await codeOf(accountant().depreciationRuns.post('2020-02'))).toBe('RUN_ALREADY_POSTED');
      expect((await accountant().depreciationRuns.preview('2020-02')).blocked).toBe('RUN_ALREADY_POSTED');
    });

    it('two runs of the same month racing: only one wins', async () => {
      await create();
      const results = await Promise.allSettled([accountant().depreciationRuns.post('2020-02'), accountant().depreciationRuns.post('2020-02')]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      const failed = results.find((result) => result.status === 'rejected') as PromiseRejectedResult;
      expect(((failed.reason as { getResponse: () => { code: string } }).getResponse()).code).toBe('RUN_ALREADY_POSTED');
      expect(await state.base.depreciationRun.count({ where: { companyId: state.companyId, status: 'POSTED' } })).toBe(1);
    });

    it('refuses a closed month, a future month and a month with nothing to depreciate', async () => {
      await create();
      await state.base.accountingPeriod.updateMany({ where: { companyId: state.companyId, period: '2020-02' }, data: { status: 'CLOSED' } });
      expect(await codeOf(accountant().depreciationRuns.post('2020-02'))).toBe('ACCOUNTING_PERIOD_CLOSED');
      expect((await accountant().depreciationRuns.preview('2020-02')).blocked).toBe('ACCOUNTING_PERIOD_CLOSED');
      expect(await codeOf(accountant().depreciationRuns.post('2999-01'))).toBe('RUN_PERIOD_INVALID');
      expect(await codeOf(accountant().depreciationRuns.post('2020-01'))).toBe('NOTHING_TO_DEPRECIATE');
    });

    it('the asset becomes fully depreciated with its last month and depreciates again if that run is cancelled', async () => {
      // 1200.00 at 25 % = 25.00 a month; 1150.00 already depreciated leaves two months
      const asset = await create({ acquisitionValue: '1200.00', acquisitionSource: 'EXISTING', counterAccountId: null, acquisitionDate: '2018-01-10', accumulatedAtStart: '1150.00', accumulatedAsOf: '2020-01-31' });
      await depreciate('2020-02');
      expect((await accountant().fixedAssets.detail(asset.id)).status).toBe('ACTIVE');
      const last = await depreciate('2020-03');
      expect(await accountant().fixedAssets.detail(asset.id)).toMatchObject({ status: 'FULLY_DEPRECIATED', accumulated: '1200.00', bookValue: '0.00', schedule: [] });
      expect(await codeOf(accountant().depreciationRuns.post('2020-04'))).toBe('NOTHING_TO_DEPRECIATE');
      await accountant().depreciationRuns.cancel(last.id, { reason: 'Error de cálculo' });
      expect((await accountant().fixedAssets.detail(asset.id)).status).toBe('ACTIVE');
    });

    it('cancelling the latest run posts the reversal and frees the month; an older run cannot be cancelled', async () => {
      await create();
      const first = await depreciate('2020-02');
      const second = await depreciate('2020-03');
      expect(await codeOf(accountant().depreciationRuns.cancel(first.id, { reason: 'Motivo suficiente' }))).toBe('RUN_NOT_LATEST');
      expect(await codeOf(accountant().depreciationRuns.cancel(second.id, { reason: 'corto' }))).toBe('RUN_REASON_REQUIRED');
      const cancelled = await accountant().depreciationRuns.cancel(second.id, { reason: 'Se registró mal el activo' });
      expect(cancelled).toMatchObject({ status: 'CANCELLED', cancelReason: 'Se registró mal el activo', canCancel: false });
      await book('depreciation-run.cancelled', { runId: second.id });
      const original = await entryOf('DEPRECIATION_RUN', second.id, 'depreciation-run.posted');
      const mirror = await entryOf('DEPRECIATION_RUN', second.id, 'depreciation-run.cancelled');
      expect(sum(mirror.lines, 'debit')).toBe(sum(original.lines, 'credit'));
      expect(await codeOf(accountant().depreciationRuns.cancel(second.id, { reason: 'Otra vez el motivo' }))).toBe('RUN_ALREADY_CANCELLED');
      // the month can be depreciated again, and the card ignores the cancelled run
      expect((await accountant().fixedAssets.list({})).rows[0]?.accumulated).toBe('100.00');
      expect((await depreciate('2020-03')).status).toBe('POSTED');
      expect((await accountant().depreciationRuns.list()).rows.filter((row) => row.period === '2020-03').map((row) => row.status).sort()).toEqual(['CANCELLED', 'POSTED']);
    });

    it('a run whose entry is not booked yet cannot be cancelled; a closed month neither', async () => {
      await create();
      const run = await accountant().depreciationRuns.post('2020-02');
      expect(await codeOf(accountant().depreciationRuns.cancel(run.id, { reason: 'Motivo suficiente' }))).toBe('RUN_NOT_POSTED');
      await book('depreciation-run.posted', { runId: run.id });
      await state.base.accountingPeriod.updateMany({ where: { companyId: state.companyId, period: '2020-02' }, data: { status: 'CLOSED' } });
      expect(await codeOf(accountant().depreciationRuns.cancel(run.id, { reason: 'Motivo suficiente' }))).toBe('ACCOUNTING_PERIOD_CLOSED');
      expect((await accountant().depreciationRuns.list()).rows[0]?.canCancel).toBe(false);
    });

    it('land is never depreciated', async () => {
      const land = await create({ name: 'Terreno', categoryId: (await category('LAND')).id, acquisitionValue: '100000.00' });
      expect(land.categoryRate).toBe('0.00');
      expect(await codeOf(accountant().depreciationRuns.post('2020-02'))).toBe('NOTHING_TO_DEPRECIATE');
    });
  });

  describe('a month in progress and an edit racing a run', () => {
    /** Only the clock moves: the database and the queues keep their real timers. */
    function clockAt(iso: string) {
      jest.useFakeTimers({ now: new Date(iso), doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'performance', 'hrtime'] });
    }

    it('refuses the depreciation of a month that has not reached its last day and allows it on that day', async () => {
      await create();
      clockAt('2020-02-28T16:00:00Z');
      expect((await accountant().depreciationRuns.preview('2020-02')).blocked).toBe('DEPRECIATION_MONTH_NOT_ENDED');
      expect(await codeOf(accountant().depreciationRuns.post('2020-02'))).toBe('DEPRECIATION_MONTH_NOT_ENDED');
      clockAt('2020-02-29T16:00:00Z');
      expect((await accountant().depreciationRuns.preview('2020-02')).blocked).toBeNull();
      const run = await accountant().depreciationRuns.post('2020-02');
      expect(run.status).toBe('POSTED');
    });

    it('an edit of the cost center and a run started together both succeed and the entry carries the final cost center', async () => {
      const asset = await create();
      const center = await state.base.costCenter.create({ data: { companyId: state.companyId, code: 'CC-RACE', name: 'Taller' } });
      const [edit, run] = await Promise.allSettled([accountant().fixedAssets.update(asset.id, { costCenterId: center.id, expectedUpdatedAt: asset.updatedAt }), accountant().depreciationRuns.post('2020-02')]);
      // both take the depreciation lock, so they run one after the other and neither is lost; the worker reads the cost center when it books
      expect(edit.status).toBe('fulfilled');
      expect(run.status).toBe('fulfilled');
      if (run.status !== 'fulfilled') return;
      await book('depreciation-run.posted', { runId: run.value.id });
      const entry = await entryOf('DEPRECIATION_RUN', run.value.id, 'depreciation-run.posted');
      expect(entry.lines.filter((line) => line.debit.gt(0)).map((line) => line.costCenterId)).toEqual([center.id]);
    });
  });

  describe('disposal and sale', () => {
    async function aged() {
      const asset = await create();
      await depreciate('2020-02');
      await depreciate('2020-03');
      return asset;
    }

    it('a disposal before the depreciation is up to date is refused', async () => {
      const asset = await create();
      await depreciate('2020-02');
      expect(await codeOf(accountant().fixedAssets.dispose(asset.id, { kind: 'DISPOSAL', date: '2020-05-10', reason: 'Equipo obsoleto' }))).toBe('DEPRECIATION_PENDING');
    });

    it('a sale with a gain: price + accumulated above the cost', async () => {
      const asset = await aged();
      const bank = await account('1.1.1.03');
      const sold = await accountant().fixedAssets.dispose(asset.id, { kind: 'SALE', date: '2020-04-20', reason: 'Se vendió a un tercero', price: '4800.00', counterAccountId: bank.id });
      expect(sold).toMatchObject({ status: 'SOLD', disposal: { kind: 'SALE', price: '4800.00', result: '200.00', date: '2020-04-20' }, disposeBlocked: 'ASSET_ALREADY_DISPOSED' });
      const event = await state.base.outboxEvent.findFirstOrThrow({ where: { companyId: state.companyId, type: 'fixed-asset.disposed' } });
      expect(event.payload).toMatchObject({ assetId: asset.id, accumulated: '200.00', price: '4800.00' });
      await book('fixed-asset.disposed', event.payload as Record<string, unknown>);
      const entry = await entryOf('FIXED_ASSET', asset.id, 'fixed-asset.disposed');
      expect(entry.date.toISOString().slice(0, 10)).toBe('2020-04-20');
      expect(entry.lines.map((line) => [line.account.code, line.debit.toFixed(2), line.credit.toFixed(2)])).toEqual([
        ['1.2.2.04', '200.00', '0.00'],
        ['1.1.1.03', '4800.00', '0.00'],
        ['1.2.1.04', '0.00', '4800.00'],
        ['4.3.1.03', '0.00', '200.00'],
      ]);
      expect(sum(entry.lines, 'debit')).toBe(sum(entry.lines, 'credit'));
      expect((await accountant().fixedAssets.detail(asset.id)).disposal?.entry).not.toBeNull();
    });

    it('a sale with a loss goes to the loss account', async () => {
      const asset = await aged();
      const bank = await account('1.1.1.03');
      await accountant().fixedAssets.dispose(asset.id, { kind: 'SALE', date: '2020-04-20', reason: 'Se vendió a un tercero', price: '3000.00', counterAccountId: bank.id });
      const event = await state.base.outboxEvent.findFirstOrThrow({ where: { companyId: state.companyId, type: 'fixed-asset.disposed' } });
      await book('fixed-asset.disposed', event.payload as Record<string, unknown>);
      const entry = await entryOf('FIXED_ASSET', asset.id, 'fixed-asset.disposed');
      expect(entry.lines.map((line) => [line.account.code, line.debit.toFixed(2)])).toContainEqual(['5.2.2.07', '1600.00']);
      expect(sum(entry.lines, 'debit')).toBe(sum(entry.lines, 'credit'));
    });

    it('a baja (no price) writes the book value off as a loss', async () => {
      const asset = await aged();
      const done = await accountant().fixedAssets.dispose(asset.id, { kind: 'DISPOSAL', date: '2020-04-20', reason: 'Equipo dañado sin reparación' });
      expect(done).toMatchObject({ status: 'DISPOSED', disposal: { kind: 'DISPOSAL', price: null, result: '-4600.00' } });
      const event = await state.base.outboxEvent.findFirstOrThrow({ where: { companyId: state.companyId, type: 'fixed-asset.disposed' } });
      await book('fixed-asset.disposed', event.payload as Record<string, unknown>);
      const entry = await entryOf('FIXED_ASSET', asset.id, 'fixed-asset.disposed');
      expect(entry.lines.map((line) => [line.account.code, line.debit.toFixed(2), line.credit.toFixed(2)])).toEqual([['1.2.2.04', '200.00', '0.00'], ['1.2.1.04', '0.00', '4800.00'], ['5.2.2.07', '4600.00', '0.00']]);
    });

    it('the disposed asset leaves the next runs and cannot be disposed twice', async () => {
      const asset = await aged();
      await accountant().fixedAssets.dispose(asset.id, { kind: 'DISPOSAL', date: '2020-04-20', reason: 'Equipo dañado sin reparación' });
      expect(await codeOf(accountant().fixedAssets.dispose(asset.id, { kind: 'DISPOSAL', date: '2020-04-21', reason: 'Equipo dañado sin reparación' }))).toBe('ASSET_ALREADY_DISPOSED');
      expect(await codeOf(accountant().depreciationRuns.post('2020-04'))).toBe('NOTHING_TO_DEPRECIATE');
    });

    it('an existing asset cannot be disposed before the month its opening depreciation starts', async () => {
      const existing = await create({ acquisitionSource: 'EXISTING', counterAccountId: null, accumulatedAtStart: '600.00', accumulatedAsOf: '2020-03-31' });
      expect(await codeOf(accountant().fixedAssets.dispose(existing.id, { kind: 'DISPOSAL', date: '2020-03-31', reason: 'Equipo obsoleto' }))).toBe('ASSET_DATE_BEFORE_ACQUISITION');
    });

    it('a disposed asset cannot be edited, and the rate freezes once a run depreciated the category', async () => {
      const asset = await aged();
      const computers = await category('COMPUTERS');
      expect(await codeOf(accountant().assetCategories.update(computers.id, { name: 'Equipos', usefulLifeYears: 5, ratePercent: '20.00', depreciable: true, assetAccountId: computers.assetAccountId, accumulatedAccountId: computers.accumulatedAccountId }))).toBe('CATEGORY_RATE_LOCKED');
      const done = await accountant().fixedAssets.dispose(asset.id, { kind: 'DISPOSAL', date: '2020-04-20', reason: 'Equipo dañado sin reparación' });
      expect(await codeOf(accountant().fixedAssets.update(asset.id, { name: 'Otro', expectedUpdatedAt: done.updatedAt }))).toBe('ASSET_ALREADY_DISPOSED');
    });

    it('an asset bought from an invoice needs the invoice', async () => {
      expect(await codeOf(create({ acquisitionSource: 'PURCHASE_INVOICE', counterAccountId: null, purchaseInvoiceId: null }))).toBe('ASSET_PURCHASE_INVOICE_REQUIRED');
    });

    it('a disposal of a month a run already depreciated is refused until that run is cancelled', async () => {
      const asset = await aged();
      expect(await codeOf(accountant().fixedAssets.dispose(asset.id, { kind: 'DISPOSAL', date: '2020-03-20', reason: 'Equipo dañado sin reparación' }))).toBe('DEPRECIATION_ALREADY_POSTED');
    });

    it('a run that depreciated an asset that was disposed afterwards cannot be cancelled', async () => {
      const asset = await aged();
      await accountant().fixedAssets.dispose(asset.id, { kind: 'DISPOSAL', date: '2020-04-20', reason: 'Equipo dañado sin reparación' });
      const latest = (await accountant().depreciationRuns.list()).rows.find((row) => row.period === '2020-03');
      expect(latest?.canCancel).toBe(false);
      expect(await codeOf(accountant().depreciationRuns.cancel(latest?.id as string, { reason: 'Motivo suficiente' }))).toBe('ASSET_ALREADY_DISPOSED');
    });

    it('validates the sale and the closed month', async () => {
      const asset = await aged();
      expect(await codeOf(accountant().fixedAssets.dispose(asset.id, { kind: 'SALE', date: '2020-04-20', reason: 'Se vendió a un tercero' }))).toBe('ASSET_PRICE_INVALID');
      expect(await codeOf(accountant().fixedAssets.dispose(asset.id, { kind: 'DISPOSAL', date: '2020-04-20', reason: 'corta' }))).toBe('ASSET_REASON_INVALID');
      expect(await codeOf(accountant().fixedAssets.dispose(asset.id, { kind: 'DISPOSAL', date: '2019-12-31', reason: 'Equipo dañado sin reparación' }))).toBe('ASSET_DATE_BEFORE_ACQUISITION');
      await state.base.accountingPeriod.updateMany({ where: { companyId: state.companyId, period: '2020-04' }, data: { status: 'CLOSED' } });
      expect(await codeOf(accountant().fixedAssets.dispose(asset.id, { kind: 'DISPOSAL', date: '2020-04-20', reason: 'Equipo dañado sin reparación' }))).toBe('ACCOUNTING_PERIOD_CLOSED');
    });
  });

  describe('monthly close item', () => {
    const item = async (period: string) => (await accountant().closings.detail(period, NOW)).checklist.items.find((row) => row.key === 'DEPRECIATION_POSTED');

    it('is not applicable without depreciable assets, a warning while the month has none posted, a blocker with the setting and OK once posted', async () => {
      expect(await item('2020-03')).toMatchObject({ state: 'NOT_APPLICABLE', linkTarget: 'FIXED_ASSETS' });
      await create();
      // January: the asset starts depreciating in February
      expect((await item('2020-01'))?.state).toBe('NOT_APPLICABLE');
      expect(await item('2020-02')).toMatchObject({ state: 'WARNING', count: 1, detail: '1 activo sin depreciar' });
      await fx.setSetting('accounting.closeRequiresDepreciation', true);
      expect(await item('2020-02')).toMatchObject({ state: 'BLOCKER', count: 1 });
      await depreciate('2020-02');
      expect(await item('2020-02')).toMatchObject({ state: 'OK', count: 0 });
      expect((await item('2020-03'))?.state).toBe('BLOCKER');
    });
  });
});
