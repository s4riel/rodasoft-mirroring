/**
 * Integration test of the entries of fixed assets (HU-CON-29, 30) against the real Postgres: an asset bought with an invoice or against a counter account books its
 * reclassification, an existing one books nothing, the monthly run books balanced lines on the category accounts and the cost center, the disposal books the gain or
 * the loss, a cancelled run is mirrored, every event books once and a missing account parks the event.
 */
import { cleanup, entriesOf, isBalancedEntry, nextOutbox, prisma, seed, service, today, type Seed } from './accounting-posting.int-fixture';

const dayDate = () => new Date(`${today()}T00:00:00.000Z`);
const period = () => today().slice(0, 7);
let seq = 0;

async function setup(s: Seed) {
  const account = (code: string, name: string, type: 'ASSET' | 'EXPENSE' | 'INCOME', nature: 'DEBIT' | 'CREDIT') => prisma.account.create({ data: { companyId: s.company.id, code, name, level: 4, type, nature } });
  const asset = await account('1.2.1.04', 'Equipos de computación', 'ASSET', 'DEBIT');
  const accumulated = await account('1.2.2.04', 'Depreciación acumulada de equipos', 'ASSET', 'CREDIT');
  const vehicleAsset = await account('1.2.1.05', 'Vehículos', 'ASSET', 'DEBIT');
  const vehicleAccumulated = await account('1.2.2.05', 'Depreciación acumulada de vehículos', 'ASSET', 'CREDIT');
  const gain = await account('4.3.1.03', 'Ganancia en venta de activos', 'INCOME', 'CREDIT');
  const loss = await account('5.2.2.07', 'Pérdida en baja de activos', 'EXPENSE', 'DEBIT');
  const depreciation = await account('5.2.3.05', 'Depreciación de activos fijos', 'EXPENSE', 'DEBIT');
  await prisma.accountMapping.createMany({
    data: [
      { companyId: s.company.id, role: 'depreciation.expense', accountId: depreciation.id },
      { companyId: s.company.id, role: 'assets.disposal-gain', accountId: gain.id },
      { companyId: s.company.id, role: 'assets.disposal-loss', accountId: loss.id },
    ],
  });
  const center = await prisma.costCenter.create({ data: { companyId: s.company.id, code: 'CC-01', name: 'Central', branchId: s.branch.id } });
  const computers = await prisma.assetCategory.create({ data: { companyId: s.company.id, code: 'COMPUTERS', name: 'Equipos de computación', usefulLifeYears: 4, ratePercent: '25.00', assetAccountId: asset.id, accumulatedAccountId: accumulated.id } });
  const vehicles = await prisma.assetCategory.create({ data: { companyId: s.company.id, code: 'VEHICLES', name: 'Vehículos', usefulLifeYears: 5, ratePercent: '20.00', assetAccountId: vehicleAsset.id, accumulatedAccountId: vehicleAccumulated.id } });
  return { depreciation, asset, accumulated, vehicleAsset, vehicleAccumulated, gain, loss, center, computers, vehicles };
}
type Env = Awaited<ReturnType<typeof setup>>;

async function newAsset(s: Seed, env: Env, over: Record<string, unknown> = {}) {
  seq += 1;
  return prisma.fixedAsset.create({
    data: {
      companyId: s.company.id,
      number: `AF-${String(seq).padStart(4, '0')}`,
      name: `Activo ${seq}`,
      categoryId: env.computers.id,
      branchId: s.branch.id,
      costCenterId: env.center.id,
      responsibleName: 'Ana',
      acquisitionSource: 'OTHER',
      acquisitionDate: dayDate(),
      acquisitionValue: '4800.00',
      depreciationStartPeriod: period(),
      createdById: s.user.id,
      ...over,
    } as never,
  });
}

const handle = (s: Seed, event: string, payload: Record<string, unknown>, outbox: string | null = nextOutbox()) => service.handle(event, s.company.id, outbox, payload);
const codesOf = (entry: Awaited<ReturnType<typeof entriesOf>>[number] | undefined, byId: Map<string, string>) => entry?.lines.map((line) => [byId.get(line.accountId), line.debit.toFixed(2), line.credit.toFixed(2)]);

describe('Fixed assets entries (integration, real Postgres)', () => {
  afterAll(cleanup);

  it('an asset bought against a counter account books its category account once, with the cost center', async () => {
    const s = await seed('fa1');
    const env = await setup(s);
    const row = await newAsset(s, env, { counterAccountId: s.accounts.get('cash.default') });
    const id = nextOutbox();
    expect((await handle(s, 'fixed-asset.registered', { assetId: row.id }, id)).status).toBe('POSTED');
    expect((await handle(s, 'fixed-asset.registered', { assetId: row.id }, id)).status).toBe('ALREADY_POSTED');
    const entries = await entriesOf(s);
    expect(entries).toHaveLength(1);
    expect(isBalancedEntry(entries[0])).toBe(true);
    const names = new Map([[env.asset.id, 'asset'], [s.accounts.get('cash.default') as string, 'cash']]);
    expect(codesOf(entries[0], names)).toEqual([['asset', '4800.00', '0.00'], ['cash', '0.00', '4800.00']]);
    expect(entries[0]?.lines[0]?.costCenterId).toBe(env.center.id);
    expect(entries[0]).toMatchObject({ sourceType: 'FIXED_ASSET', sourceEvent: 'fixed-asset.registered' });
  });

  it('an asset linked to a purchase invoice with no order takes over the expense the invoice used', async () => {
    const s = await seed('fa2');
    const env = await setup(s);
    const supplier = await prisma.supplier.create({ data: { companyId: s.company.id, code: 'PR-FA2', name: 'Proveedor', origin: 'DOMESTIC', nit: '1020304050', nitStatus: 'VERIFIED', currency: 'BOB', paymentTermDays: 30, createdById: s.user.id } });
    const invoice = await prisma.purchaseInvoice.create({
      data: { companyId: s.company.id, supplierId: supplier.id, invoiceNumber: '777', date: dayDate(), currency: 'BOB', exchangeRate: '1.0000', total: '4800.00', withVatCredit: true, vatCredit: '624.00', status: 'REGISTERED', dueDate: dayDate(), paymentTermDays: 30, registeredAt: new Date(), createdById: s.user.id },
    });
    const row = await newAsset(s, env, { acquisitionSource: 'PURCHASE_INVOICE', purchaseInvoiceId: invoice.id, acquisitionValue: '4176.00' });
    expect((await handle(s, 'fixed-asset.registered', { assetId: row.id })).status).toBe('POSTED');
    const entries = await entriesOf(s);
    expect(codesOf(entries[0], new Map([[env.asset.id, 'asset'], [s.accounts.get('expenses.default') as string, 'expenses']]))).toEqual([['asset', '4176.00', '0.00'], ['expenses', '0.00', '4176.00']]);
  });

  describe('reclassifying from the order of the invoice', () => {
    async function invoiceOfOrder(s: Seed, code: string, withImport: boolean) {
      const supplier = await prisma.supplier.create({ data: { companyId: s.company.id, code: `PR-${code}`, name: 'Proveedor', origin: 'DOMESTIC', nit: '1020304050', nitStatus: 'VERIFIED', currency: 'BOB', paymentTermDays: 30, createdById: s.user.id } });
      const order = await prisma.purchaseOrder.create({
        data: { companyId: s.company.id, number: `OC-${code}`, supplierId: supplier.id, branchId: s.branch.id, warehouseId: s.warehouse.id, currency: 'BOB', exchangeRate: '1.0000', paymentTermDays: 30, expectedAt: dayDate(), status: 'RECEIVED', total: '4800.00', createdById: s.user.id },
      });
      if (withImport) await prisma.importFile.create({ data: { companyId: s.company.id, number: `IMP-${code}`, purchaseOrderId: order.id, supplierId: supplier.id, currency: 'BOB', exchangeRate: '1.0000', createdById: s.user.id } });
      return prisma.purchaseInvoice.create({
        data: { companyId: s.company.id, supplierId: supplier.id, invoiceNumber: `8${code}`, date: dayDate(), purchaseOrderId: order.id, currency: 'BOB', exchangeRate: '1.0000', total: '4800.00', withVatCredit: true, vatCredit: '624.00', status: 'REGISTERED', dueDate: dayDate(), paymentTermDays: 30, registeredAt: new Date(), createdById: s.user.id },
      });
    }

    it('an invoice booked through goods received not invoiced hands over its GRNI', async () => {
      const s = await seed('fa2g');
      const env = await setup(s);
      const invoice = await invoiceOfOrder(s, '1', false);
      const row = await newAsset(s, env, { acquisitionSource: 'PURCHASE_INVOICE', purchaseInvoiceId: invoice.id, acquisitionValue: '4176.00' });
      expect((await handle(s, 'fixed-asset.registered', { assetId: row.id })).status).toBe('POSTED');
      const entries = await entriesOf(s);
      expect(codesOf(entries[0], new Map([[env.asset.id, 'asset'], [s.accounts.get('grni') as string, 'grni']]))).toEqual([['asset', '4176.00', '0.00'], ['grni', '0.00', '4176.00']]);
    });

    it('an invoice of an import hands over the imports in transit', async () => {
      const s = await seed('fa2i');
      const env = await setup(s);
      const invoice = await invoiceOfOrder(s, '2', true);
      const row = await newAsset(s, env, { acquisitionSource: 'PURCHASE_INVOICE', purchaseInvoiceId: invoice.id, acquisitionValue: '4176.00' });
      expect((await handle(s, 'fixed-asset.registered', { assetId: row.id })).status).toBe('POSTED');
      const entries = await entriesOf(s);
      expect(codesOf(entries[0], new Map([[env.asset.id, 'asset'], [s.accounts.get('imports.in-transit') as string, 'transit']]))).toEqual([['asset', '4176.00', '0.00'], ['transit', '0.00', '4176.00']]);
    });
  });

  it('an asset that was already in the opening balance books nothing', async () => {
    const s = await seed('fa3');
    const env = await setup(s);
    const row = await newAsset(s, env, { acquisitionSource: 'EXISTING', accumulatedAtStart: '1000.00' });
    expect(await handle(s, 'fixed-asset.registered', { assetId: row.id })).toEqual({ status: 'SKIPPED', reason: 'OPENING_BALANCE' });
    expect(await entriesOf(s)).toHaveLength(0);
  });

  it('a missing counter or invoice role parks the event instead of booking', async () => {
    const s = await seed('fa4');
    const env = await setup(s);
    const row = await newAsset(s, env, { acquisitionSource: 'PURCHASE_INVOICE' });
    await prisma.accountMapping.deleteMany({ where: { companyId: s.company.id, role: 'expenses.default' } });
    const outcome = await handle(s, 'fixed-asset.registered', { assetId: row.id });
    expect(outcome).toMatchObject({ status: 'PENDING', code: 'MAPPING_MISSING', detail: 'expenses.default' });
    expect(await prisma.pendingPosting.count({ where: { companyId: s.company.id, sourceType: 'FIXED_ASSET', status: 'WAITING' } })).toBe(1);
  });

  describe('depreciation run', () => {
    async function run(s: Seed, env: Env) {
      const first = await newAsset(s, env);
      const second = await newAsset(s, env, { acquisitionValue: '1200.00' });
      const vehicle = await newAsset(s, env, { categoryId: env.vehicles.id, acquisitionValue: '24000.00' });
      const posted = await prisma.depreciationRun.create({ data: { companyId: s.company.id, period: period(), total: '700.00', assetCount: 3, createdById: s.user.id } });
      await prisma.depreciationRunLine.createMany({
        data: [
          { companyId: s.company.id, runId: posted.id, assetId: first.id, amount: '100.00', accumulatedAfter: '100.00', bookValueAfter: '4700.00' },
          { companyId: s.company.id, runId: posted.id, assetId: second.id, amount: '25.00', accumulatedAfter: '25.00', bookValueAfter: '1175.00' },
          { companyId: s.company.id, runId: posted.id, assetId: vehicle.id, amount: '400.00', accumulatedAfter: '400.00', bookValueAfter: '23600.00' },
        ],
      });
      return posted;
    }

    it('books one balanced entry by category and cost center, dated the last day of the month, on the category accounts', async () => {
      const s = await seed('fa5');
      const env = await setup(s);
      const posted = await run(s, env);
      const id = nextOutbox();
      expect((await handle(s, 'depreciation-run.posted', { runId: posted.id }, id)).status).toBe('POSTED');
      expect((await handle(s, 'depreciation-run.posted', { runId: posted.id }, id)).status).toBe('ALREADY_POSTED');
      const entries = await entriesOf(s);
      expect(entries).toHaveLength(1);
      expect(isBalancedEntry(entries[0])).toBe(true);
      const names = new Map([[env.accumulated.id, 'acc-pc'], [env.vehicleAccumulated.id, 'acc-veh']]);
      // the categories have no expense account of their own: both debits go to the role depreciation.expense
      expect(entries[0]?.lines).toHaveLength(4);
      expect(entries[0]?.lines.filter((line) => line.debit.gt(0)).map((line) => [line.accountId, line.debit.toFixed(2)])).toEqual([[env.depreciation.id, '125.00'], [env.depreciation.id, '400.00']]);
      const credits = entries[0]?.lines.filter((line) => line.credit.gt(0)).map((line) => [names.get(line.accountId), line.credit.toFixed(2)]);
      expect(credits).toEqual([['acc-pc', '125.00'], ['acc-veh', '400.00']]);
      expect(entries[0]?.lines.filter((line) => line.debit.gt(0)).every((line) => line.costCenterId === env.center.id)).toBe(true);
      expect(entries[0]?.date.toISOString().slice(0, 10)).toBe(`${period()}-${String(new Date(Date.UTC(Number(period().slice(0, 4)), Number(period().slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}`);
      expect(entries[0]).toMatchObject({ sourceType: 'DEPRECIATION_RUN', sourceEvent: 'depreciation-run.posted' });
    });

    it('uses the expense account of the category when it has one', async () => {
      const s = await seed('fa6');
      const env = await setup(s);
      const expense = await prisma.account.create({ data: { companyId: s.company.id, code: '5.2.3.09', name: 'Depreciación de vehículos', level: 4, type: 'EXPENSE', nature: 'DEBIT' } });
      await prisma.assetCategory.update({ where: { id: env.vehicles.id }, data: { expenseAccountId: expense.id } });
      const posted = await run(s, env);
      expect((await handle(s, 'depreciation-run.posted', { runId: posted.id })).status).toBe('POSTED');
      const entry = (await entriesOf(s))[0];
      expect(entry?.lines.find((line) => line.accountId === expense.id)?.debit.toFixed(2)).toBe('400.00');
    });

    it('a category without its accumulated account parks the run', async () => {
      const s = await seed('fa7');
      const env = await setup(s);
      const posted = await run(s, env);
      await prisma.assetCategory.update({ where: { id: env.vehicles.id }, data: { accumulatedAccountId: null } });
      expect(await handle(s, 'depreciation-run.posted', { runId: posted.id })).toMatchObject({ status: 'PENDING', code: 'MAPPING_MISSING' });
      expect(await entriesOf(s)).toHaveLength(0);
    });

    it('cancelling mirrors the entry', async () => {
      const s = await seed('fa8');
      const env = await setup(s);
      const posted = await run(s, env);
      await handle(s, 'depreciation-run.posted', { runId: posted.id });
      await prisma.depreciationRun.update({ where: { id: posted.id }, data: { status: 'CANCELLED', cancelReason: 'Motivo de prueba' } });
      expect((await handle(s, 'depreciation-run.cancelled', { runId: posted.id })).status).toBe('POSTED');
      const [original, mirror] = await entriesOf(s);
      expect(isBalancedEntry(mirror)).toBe(true);
      expect(mirror?.lines.map((line) => [line.accountId, line.debit.toFixed(2), line.credit.toFixed(2)])).toEqual(original?.lines.map((line) => [line.accountId, line.credit.toFixed(2), line.debit.toFixed(2)]));
      expect(mirror).toMatchObject({ sourceEvent: 'depreciation-run.cancelled' });
    });

    it('a cancel without its original entry waits', async () => {
      const s = await seed('fa9');
      const env = await setup(s);
      const posted = await run(s, env);
      expect(await handle(s, 'depreciation-run.cancelled', { runId: posted.id })).toMatchObject({ status: 'PENDING', code: 'ORIGINAL_ENTRY_MISSING' });
    });
  });

  describe('disposal', () => {
    const disposed = async (s: Seed, env: Env, status: 'SOLD' | 'DISPOSED', price: string | null) =>
      newAsset(s, env, { status, disposedAt: dayDate(), salePrice: price, disposalCounterAccountId: price ? s.accounts.get('bank.bob') : null, disposalReason: 'Motivo de prueba', disposedById: s.user.id });

    it('a sale above the book value books a gain', async () => {
      const s = await seed('fa10');
      const env = await setup(s);
      const row = await disposed(s, env, 'SOLD', '4800.00');
      const id = nextOutbox();
      expect((await handle(s, 'fixed-asset.disposed', { assetId: row.id, accumulated: '200.00', price: '4800.00' }, id)).status).toBe('POSTED');
      expect((await handle(s, 'fixed-asset.disposed', { assetId: row.id, accumulated: '200.00', price: '4800.00' }, id)).status).toBe('ALREADY_POSTED');
      const entry = (await entriesOf(s))[0];
      expect(isBalancedEntry(entry)).toBe(true);
      const names = new Map([[env.accumulated.id, 'acc'], [s.accounts.get('bank.bob') as string, 'bank'], [env.asset.id, 'asset'], [env.gain.id, 'gain'], [env.loss.id, 'loss']]);
      expect(codesOf(entry, names)).toEqual([['acc', '200.00', '0.00'], ['bank', '4800.00', '0.00'], ['asset', '0.00', '4800.00'], ['gain', '0.00', '200.00']]);
      expect(entry).toMatchObject({ sourceEvent: 'fixed-asset.disposed' });
    });

    it('a sale below the book value books a loss and a baja writes off the book value', async () => {
      const s = await seed('fa11');
      const env = await setup(s);
      const sold = await disposed(s, env, 'SOLD', '3000.00');
      const written = await disposed(s, env, 'DISPOSED', null);
      expect((await handle(s, 'fixed-asset.disposed', { assetId: sold.id, accumulated: '200.00', price: '3000.00' })).status).toBe('POSTED');
      expect((await handle(s, 'fixed-asset.disposed', { assetId: written.id, accumulated: '200.00', price: '0.00' })).status).toBe('POSTED');
      const [sale, baja] = await entriesOf(s);
      expect(sale?.lines.find((line) => line.accountId === env.loss.id)?.debit.toFixed(2)).toBe('1600.00');
      expect(baja?.lines.find((line) => line.accountId === env.loss.id)?.debit.toFixed(2)).toBe('4600.00');
      expect(isBalancedEntry(sale) && isBalancedEntry(baja)).toBe(true);
    });

    it('without the result accounts the disposal waits', async () => {
      const s = await seed('fa12');
      const env = await setup(s);
      const row = await disposed(s, env, 'SOLD', '4800.00');
      await prisma.accountMapping.deleteMany({ where: { companyId: s.company.id, role: 'assets.disposal-gain' } });
      expect(await handle(s, 'fixed-asset.disposed', { assetId: row.id, accumulated: '200.00', price: '4800.00' })).toMatchObject({ status: 'PENDING', code: 'MAPPING_MISSING', detail: 'assets.disposal-gain' });
    });
  });
});
