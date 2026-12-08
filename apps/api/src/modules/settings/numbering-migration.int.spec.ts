/**
 * Integration test of the data step of the migration `numbering_per_branch` (HU-CFG-04) against the real Postgres: the company-wide
 * counters that existed before become one counter per branch, and no branch can ever repeat a number it already issued.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSettingsFixture } from './settings.int-fixture';

const fx = createSettingsFixture('cfgm');
const { state } = fx;

/** The statements of step 3 of the migration (the existing counters), as the deploy runs them, for the company of the test only. */
function migrationStatements(companyId: string): string[] {
  const file = join(__dirname, '../../../prisma/migrations/20261207120000_numbering_per_branch/migration.sql');
  const step = readFileSync(file, 'utf8').split('-- 3.')[1]?.split('-- 4.')[0] ?? '';
  return step
    .split(/\r?\n/)
    .slice(1) // the rest of the heading line of step 3
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean);
}

/** Runs the data step the way the deploy does: one connection, so the temporary table lives through it. */
const migrate = () =>
  state.base.$transaction(async (tx) => {
    for (const statement of migrationStatements(state.companyId)) await tx.$executeRawUnsafe(statement);
  });

describe('Migration of the existing numbering counters (integration, real Postgres)', () => {
  beforeAll(() => fx.setup(), 60_000);
  afterAll(() => fx.teardown(), 60_000);
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(async () => {
    await state.base.cashShift.deleteMany({ where: { companyId: state.companyId } });
    await state.base.cashRegister.deleteMany({ where: { companyId: state.companyId } });
    await state.base.siatPointOfSale.deleteMany({ where: { companyId: state.companyId } });
    await state.base.warehouse.deleteMany({ where: { companyId: state.companyId } });
    await fx.clean();
  });

  const legacy = (key: string, last: number, prefix: string | null = null, padding: number | null = null) =>
    state.base.documentSequence.create({ data: { companyId: state.companyId, key, last, prefix, padding } });

  /** A closed cash shift of a branch, numbered the way the old company-wide series did. */
  async function shiftOf(branchId: string, number: string) {
    const pos = await state.base.siatPointOfSale.create({ data: { companyId: state.companyId, branchId, code: Math.floor(Math.random() * 90_000) + 10, name: `Caja ${number}` } });
    const warehouse = await state.base.warehouse.create({ data: { companyId: state.companyId, branchId, code: `M-${number}-${state.run}`, name: `Almacén ${number}` } });
    const register = await state.base.cashRegister.create({ data: { companyId: state.companyId, branchId, pointOfSaleId: pos.id, warehouseId: warehouse.id, name: `Caja ${number}` } });
    await state.base.cashShift.create({ data: { companyId: state.companyId, registerId: register.id, number, status: 'CLOSED', closedAt: new Date(), openingFloat: 100, openedById: state.admin.userId } });
  }

  const rowOf = (key: string, branchId: string | null) => state.base.documentSequence.findFirst({ where: { companyId: state.companyId, key, branchId } });

  it('gives every branch its own counter, above what the branch already issued, with the prefix and digits of the old counter', async () => {
    await legacy('CASH_SHIFT', 40, 'TT-', 5);
    await shiftOf(state.annexId, 'T-0007');
    await shiftOf(state.annexId, 'T-0012');
    await shiftOf(state.headOfficeId, 'T-0003');
    await migrate();
    // the next number of each branch is above its own highest, and none goes below what it used
    expect(await rowOf('CASH_SHIFT', state.annexId)).toMatchObject({ last: 12n, prefix: 'TT-', padding: 5 });
    expect(await rowOf('CASH_SHIFT', state.headOfficeId)).toMatchObject({ last: 3n, prefix: 'TT-', padding: 5 });
  });

  it('keeps the company-wide counter as it was, for the documents with no branch and as the template of new branches', async () => {
    await legacy('CASH_SHIFT', 40, 'TT-', 5);
    await migrate();
    expect(await rowOf('CASH_SHIFT', null)).toMatchObject({ last: 40n, prefix: 'TT-', padding: 5 });
  });

  it('a branch that issued nothing starts at 1, and a document type nobody used has no rows at all', async () => {
    await legacy('CASH_SHIFT', 9);
    await migrate();
    expect(await rowOf('CASH_SHIFT', state.headOfficeId)).toMatchObject({ last: 0n, prefix: null, padding: null });
    expect(await state.base.documentSequence.count({ where: { companyId: state.companyId, key: 'SALE' } })).toBe(0);
  });

  it('the company-wide documents (quotes, suppliers, CRM…) keep their one counter', async () => {
    await legacy('QUOTE', 21, 'PRO-');
    await legacy('SUPPLIER', 5);
    await migrate();
    expect(await state.base.documentSequence.count({ where: { companyId: state.companyId, key: { in: ['QUOTE', 'SUPPLIER'] }, branchId: { not: null } } })).toBe(0);
    expect(await rowOf('QUOTE', null)).toMatchObject({ last: 21n, prefix: 'PRO-' });
  });

  it('is safe to run for a company without branches or counters', async () => {
    await migrate();
    expect(await state.base.documentSequence.count({ where: { companyId: state.companyId } })).toBe(0);
  });
});
