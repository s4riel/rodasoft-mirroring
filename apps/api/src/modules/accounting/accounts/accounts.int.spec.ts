/**
 * Integration test of the chart of accounts (HU-CON-01, 07) against the real Postgres: the code rules, the leaf-only posting rule, the rules of an
 * account with movements, concurrency, provisioning of the standard chart, and the Excel import and export.
 */
import { BOLIVIAN_CHART_OF_ACCOUNTS, CHART_IMPORT_COLUMNS } from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { codeOf } from '../../sales/pos/pos.int-fixture';
import { createAccountingFixture } from '../accounting.int-fixture';

const fx = createAccountingFixture('acct');
const { state } = fx;
const accountant = () => fx.accounting(state.cashier);

const sheet = async (rows: string[][]): Promise<{ buffer: Buffer; size: number; originalname: string }> => {
  const workbook = new ExcelJS.Workbook();
  const ws = workbook.addWorksheet('Plan de cuentas');
  ws.addRow([...CHART_IMPORT_COLUMNS]);
  for (const row of rows) ws.addRow(row);
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  return { buffer, size: buffer.length, originalname: 'plan.xlsx' };
};

describe('Chart of accounts (integration, real Postgres)', () => {
  beforeAll(() => fx.setup());
  afterAll(() => fx.teardown());
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(() => fx.clean());

  const byCode = async (code: string, companyId: string = state.companyId) => state.base.account.findFirstOrThrow({ where: { companyId, code } });

  describe('provisioning (HU-CON-07)', () => {
    it('gives a company the standard chart, the current fiscal year, a cost center per branch and the default mappings', async () => {
      const result = await fx.provision();
      expect(result.accounts).toBe(BOLIVIAN_CHART_OF_ACCOUNTS.length);
      expect(result.fiscalYears).toBe(1);
      expect(result.costCenters).toBe(1);
      expect(await state.base.accountingPeriod.count({ where: { companyId: state.companyId } })).toBe(12);
      const caja = await byCode('1.1.1.01');
      expect((await state.base.accountMapping.findFirstOrThrow({ where: { companyId: state.companyId, role: 'cash.default' } })).accountId).toBe(caja.id);
      expect(caja.isPostable).toBe(true);
      expect((await byCode('1.1')).isPostable).toBe(false);
    });

    it('is idempotent: running it twice changes nothing', async () => {
      await fx.provision();
      const counts = async () => [
        await state.base.account.count({ where: { companyId: state.companyId } }),
        await state.base.fiscalYear.count({ where: { companyId: state.companyId } }),
        await state.base.costCenter.count({ where: { companyId: state.companyId } }),
        await state.base.accountMapping.count({ where: { companyId: state.companyId } }),
      ];
      const first = await counts();
      expect(await fx.provision()).toEqual({ accounts: 0, fiscalYears: 0, costCenters: 0, mappings: 0, assetCategories: 0 });
      expect(await counts()).toEqual(first);
    });

    it('gives a new branch its cost center and a new register or payment account its default account', async () => {
      await fx.provision();
      await fx.newBranch('Sucursal norte');
      const payment = await fx.newPaymentAccount('USD');
      const result = await fx.provision();
      expect(result.costCenters).toBe(1);
      expect(result.mappings).toBeGreaterThanOrEqual(1);
      expect((await state.base.accountMapping.findFirstOrThrow({ where: { role: `bank:${payment.id}` } })).accountId).toBe((await byCode('1.1.1.04')).id);
    });

    it('never touches a chart that already exists', async () => {
      await fx.account('1');
      const result = await fx.provision();
      expect(result.accounts).toBe(0);
      expect(await state.base.account.count({ where: { companyId: state.companyId } })).toBe(1);
    });

    it('keeps the companies apart', async () => {
      await fx.provision();
      expect(await accountant().accounts.list({})).not.toHaveLength(0);
      expect(await fx.accounting(state.other, state.otherCompanyId).accounts.list({})).toHaveLength(0);
    });
  });

  describe('creating accounts (HU-CON-01)', () => {
    it('adds a child under a leaf, which stops being postable', async () => {
      await fx.provision();
      const parent = await byCode('1.1.1.02');
      const child = await accountant().accounts.create({ code: '1.1.1.02.001', name: 'Caja Sucursal Norte', parentId: parent.id });
      expect(child).toMatchObject({ level: 5, type: 'ASSET', nature: 'DEBIT', isPostable: true, parentId: parent.id, currency: 'BOB', requiresParty: false });
      expect((await byCode('1.1.1.02')).isPostable).toBe(false);
    });

    it('creates a root with its type from the first digit and takes the flags', async () => {
      const root = await accountant().accounts.create({ code: '1', name: 'ACTIVO', requiresParty: true, requiresCostCenter: true, currency: 'USD', cashFlowClass: 'CASH' });
      expect(root).toMatchObject({ level: 1, type: 'ASSET', parentId: null, requiresParty: true, requiresCostCenter: true, currency: 'USD', cashFlowClass: 'CASH' });
    });

    it('lets a contra account have the opposite nature', async () => {
      await fx.provision();
      const parent = await byCode('1.2.2');
      const contra = await accountant().accounts.create({ code: '1.2.2.08', name: 'Depreciación acumulada de otros', parentId: parent.id, nature: 'CREDIT' });
      expect(contra.nature).toBe('CREDIT');
    });

    it('refuses a code that breaks the mask, the parent prefix or the level limit', async () => {
      await fx.provision();
      const parent = await byCode('1.1.1.02');
      const deep = await accountant().accounts.create({ code: '1.1.1.02.001', name: 'Nivel 5', parentId: parent.id });
      expect(await codeOf(accountant().accounts.create({ code: '1.1.1.02.002', name: 'x', parentId: (await byCode('1.1.1')).id }))).toBe('ACCOUNT_CODE_INVALID');
      expect(await codeOf(accountant().accounts.create({ code: '1.1.1.9', name: 'x', parentId: (await byCode('1.1.1')).id }))).toBe('ACCOUNT_CODE_INVALID');
      expect(await codeOf(accountant().accounts.create({ code: '1.1.1.02.001.001', name: 'x', parentId: deep.id }))).toBe('ACCOUNT_LEVEL_EXCEEDED');
      expect(await codeOf(accountant().accounts.create({ code: '9', name: 'x' }))).toBe('ACCOUNT_CODE_INVALID');
    });

    it('refuses an unknown parent, a type that differs from the parent and a taken code', async () => {
      await fx.provision();
      expect(await codeOf(accountant().accounts.create({ code: '1.1.1.05', name: 'x', parentId: '00000000-0000-4000-8000-000000000000' }))).toBe('ACCOUNT_PARENT_NOT_FOUND');
      expect(await codeOf(accountant().accounts.create({ code: '1.1.1.05', name: 'x', parentId: (await byCode('1.1.1')).id, type: 'EXPENSE' }))).toBe('ACCOUNT_TYPE_MISMATCH');
      expect(await codeOf(accountant().accounts.create({ code: '1.1.1.01', name: 'x', parentId: (await byCode('1.1.1')).id }))).toBe('ACCOUNT_CODE_TAKEN');
    });

    it('refuses a child under an account that has movements', async () => {
      await fx.provision();
      const caja = await byCode('1.1.1.01');
      await fx.postEntry(caja.id);
      expect(await codeOf(accountant().accounts.create({ code: '1.1.1.01.001', name: 'x', parentId: caja.id }))).toBe('ACCOUNT_HAS_MOVEMENTS');
    });

    it('two parallel creates of the same code: one wins, the other gets ACCOUNT_CODE_TAKEN', async () => {
      await fx.provision();
      const parent = await byCode('1.1.1');
      const results = await Promise.all(Array.from({ length: 4 }, () => codeOf(accountant().accounts.create({ code: '1.1.1.05', name: 'Paralela', parentId: parent.id }))));
      expect(results.filter((code) => code === null)).toHaveLength(1);
      expect(results.filter((code) => code === 'ACCOUNT_CODE_TAKEN')).toHaveLength(3);
      expect(await state.base.account.count({ where: { companyId: state.companyId, code: '1.1.1.05' } })).toBe(1);
    });

    it('two parallel children of one leaf both succeed and leave the parent as a non-postable account', async () => {
      await fx.provision();
      const parent = await byCode('1.1.1.02');
      const results = await Promise.all(['1.1.1.02.001', '1.1.1.02.002'].map((code) => codeOf(accountant().accounts.create({ code, name: code, parentId: parent.id }))));
      expect(results).toEqual([null, null]);
      expect((await byCode('1.1.1.02')).isPostable).toBe(false);
    });
  });

  describe('listing', () => {
    it('lists the flat tree with child counts and movements', async () => {
      await fx.provision();
      const caja = await byCode('1.1.1.01');
      await fx.postEntry(caja.id);
      const items = await accountant().accounts.list({});
      expect(items).toHaveLength(BOLIVIAN_CHART_OF_ACCOUNTS.length);
      expect(items[0]?.code).toBe('1');
      expect(items.find((item) => item.code === '1.1.1')?.childCount).toBe(4);
      expect(items.find((item) => item.code === '1.1.1.01')?.hasMovements).toBe(true);
      expect(items.find((item) => item.code === '1.1.1.02')?.hasMovements).toBe(false);
    });

    it('searches by code or name and keeps the ancestors of a match', async () => {
      await fx.provision();
      const byName = await accountant().accounts.list({ q: 'caja chica' });
      expect(byName.filter((item) => item.matched).map((item) => item.code)).toEqual(['1.1.1.02']);
      expect(byName.map((item) => item.code)).toEqual(expect.arrayContaining(['1', '1.1', '1.1.1', '1.1.1.02']));
      const byCodePrefix = await accountant().accounts.list({ q: '2.1.2' });
      expect(byCodePrefix.filter((item) => item.matched).every((item) => item.code.startsWith('2.1.2'))).toBe(true);
    });

    it('filters by status and by postable', async () => {
      await fx.provision();
      const leaves = await accountant().accounts.list({ postable: true });
      expect(leaves.filter((item) => item.matched).every((item) => item.isPostable)).toBe(true);
      await accountant().accounts.deactivate((await byCode('1.1.4.03')).id);
      const inactive = await accountant().accounts.list({ status: 'INACTIVE' });
      expect(inactive.filter((item) => item.matched).map((item) => item.code)).toEqual(['1.1.4.03']);
    });
  });

  describe('editing, deactivating and deleting', () => {
    it('updates the name and the flags, and refuses a stale edit', async () => {
      await fx.provision();
      const row = await byCode('1.1.2.05');
      const updated = await accountant().accounts.update(row.id, { expectedUpdatedAt: row.updatedAt.toISOString(), name: 'Otras cuentas por cobrar (varias)', requiresParty: false });
      expect(updated.name).toBe('Otras cuentas por cobrar (varias)');
      expect(await codeOf(accountant().accounts.update(row.id, { expectedUpdatedAt: row.updatedAt.toISOString(), name: 'Otra vez' }))).toBe('STALE_UPDATE');
      expect(await codeOf(accountant().accounts.update(row.id, {} as never))).toBe('EXPECTED_UPDATED_AT_REQUIRED');
    });

    it('changes the code of a leaf without movements, and refuses it with movements or with children', async () => {
      await fx.provision();
      const free = await byCode('1.1.4.03');
      expect((await accountant().accounts.update(free.id, { expectedUpdatedAt: free.updatedAt.toISOString(), code: '1.1.4.09' })).code).toBe('1.1.4.09');
      const caja = await byCode('1.1.1.01');
      await fx.postEntry(caja.id);
      expect(await codeOf(accountant().accounts.update(caja.id, { expectedUpdatedAt: caja.updatedAt.toISOString(), code: '1.1.1.09' }))).toBe('ACCOUNT_HAS_MOVEMENTS');
      const group = await byCode('1.1.1');
      expect(await codeOf(accountant().accounts.update(group.id, { expectedUpdatedAt: group.updatedAt.toISOString(), code: '1.1.9' }))).toBe('ACCOUNT_HAS_CHILDREN');
      expect(await codeOf(accountant().accounts.update(free.id, { expectedUpdatedAt: (await byCode('1.1.4.09')).updatedAt.toISOString(), code: '1.1.4.02' }))).toBe('ACCOUNT_CODE_TAKEN');
    });

    it('refuses to change the type, nature or currency of an account with movements', async () => {
      await fx.provision();
      const caja = await byCode('1.1.1.01');
      await fx.postEntry(caja.id);
      expect(await codeOf(accountant().accounts.update(caja.id, { expectedUpdatedAt: caja.updatedAt.toISOString(), nature: 'CREDIT' }))).toBe('ACCOUNT_HAS_MOVEMENTS');
      expect(await codeOf(accountant().accounts.update(caja.id, { expectedUpdatedAt: caja.updatedAt.toISOString(), currency: 'USD' }))).toBe('ACCOUNT_HAS_MOVEMENTS');
      expect(await codeOf(accountant().accounts.update(caja.id, { expectedUpdatedAt: caja.updatedAt.toISOString(), type: 'EXPENSE' }))).toBe('ACCOUNT_TYPE_MISMATCH');
    });

    it('refuses a child under a mapped account or under an inactive one, so mappings stay on leaves', async () => {
      await fx.provision();
      const mapped = await byCode('1.1.1.01');
      expect(await codeOf(accountant().accounts.create({ code: '1.1.1.01.001', name: 'Hija', parentId: mapped.id }))).toBe('ACCOUNT_IN_USE_BY_MAPPING');
      expect((await byCode('1.1.1.01')).isPostable).toBe(true);
      const free = await byCode('1.1.4.03');
      await accountant().accounts.deactivate(free.id);
      expect(await codeOf(accountant().accounts.create({ code: '1.1.4.03.001', name: 'Hija', parentId: free.id }))).toBe('ACCOUNT_PARENT_INACTIVE');
    });

    it('deactivates and reactivates; an account with active children or a mapping cannot be deactivated', async () => {
      await fx.provision();
      const free = await byCode('1.1.4.03');
      expect((await accountant().accounts.deactivate(free.id)).status).toBe('INACTIVE');
      expect((await accountant().accounts.activate(free.id)).status).toBe('ACTIVE');
      expect(await codeOf(accountant().accounts.deactivate((await byCode('1.1.4')).id))).toBe('ACCOUNT_HAS_ACTIVE_CHILDREN');
      expect(await codeOf(accountant().accounts.deactivate((await byCode('4.1.1.01')).id))).toBe('ACCOUNT_IN_USE_BY_MAPPING');
      await accountant().accounts.deactivate((await byCode('1.1.4.01')).id);
      await accountant().accounts.deactivate((await byCode('1.1.4.02')).id);
      await accountant().accounts.deactivate(free.id);
      await accountant().accounts.deactivate((await byCode('1.1.4')).id);
      expect(await codeOf(accountant().accounts.activate(free.id))).toBe('ACCOUNT_PARENT_INACTIVE');
    });

    it('deletes an unused leaf and makes its parent a leaf again; refuses movements, children and mappings', async () => {
      await fx.provision();
      const parent = await byCode('1.1.4.03');
      const child = await accountant().accounts.create({ code: '1.1.4.03.001', name: 'Hija', parentId: parent.id });
      expect(await codeOf(accountant().accounts.remove(parent.id))).toBe('ACCOUNT_HAS_CHILDREN');
      await accountant().accounts.remove(child.id);
      expect((await byCode('1.1.4.03')).isPostable).toBe(true);
      await fx.postEntry((await byCode('1.1.1.02')).id);
      expect(await codeOf(accountant().accounts.remove((await byCode('1.1.1.02')).id))).toBe('ACCOUNT_HAS_MOVEMENTS');
      expect(await codeOf(accountant().accounts.remove((await byCode('4.1.1.01')).id))).toBe('ACCOUNT_IN_USE_BY_MAPPING');
      expect(await codeOf(accountant().accounts.get(child.id))).toBe('ACCOUNT_NOT_FOUND');
    });
  });

  describe('import and export (HU-CON-07)', () => {
    const FILE_ROWS = [
      ['1', 'ACTIVO'],
      ['1.1', 'Activo corriente'],
      ['1.1.1', 'Disponible'],
      ['1.1.1.01', 'Caja', 'Activo', 'Deudora', 'BOB', 'No', 'Sí', 'Efectivo y equivalentes'],
      ['1.1.1.02', 'Bancos'],
      ['2', 'PASIVO'],
      ['2.1', 'Pasivo corriente'],
      ['2.1.1', 'Proveedores'],
      ['2.1.1.01', 'Proveedores nacionales', '', '', '', 'Sí'],
    ];

    it('a dry run reports the file and writes nothing', async () => {
      await fx.provision();
      const before = await state.base.account.count({ where: { companyId: state.companyId } });
      const summary = await accountant().importer.dryRun(await sheet(FILE_ROWS));
      expect(summary).toMatchObject({ dryRun: true, total: 9, valid: 9, created: 0, errors: [], locked: false });
      expect(await state.base.account.count({ where: { companyId: state.companyId } })).toBe(before);
    });

    it('reports every error with its row, and refuses to commit a file with errors', async () => {
      await fx.provision();
      const file = await sheet([['1', 'ACTIVO'], ['1', 'Repetida'], ['2', 'PASIVO', 'Cosa'], ['3.1.1.1', 'Mala'], ['1.1.1', 'Sin padre'], ['4', '']]);
      const summary = await accountant().importer.dryRun(file);
      expect(summary.errors.map((error) => [error.row, error.code])).toEqual([
        [3, 'ACCOUNT_CODE_DUPLICATED_IN_FILE'],
        [4, 'ACCOUNT_TYPE_UNKNOWN'],
        [5, 'ACCOUNT_CODE_INVALID'],
        [6, 'ACCOUNT_PARENT_NOT_FOUND'],
        [7, 'ACCOUNT_NAME_REQUIRED'],
      ]);
      const committed = await accountant().importer.commit(file);
      expect(committed.created).toBe(0);
      expect(await state.base.account.count({ where: { companyId: state.companyId } })).toBe(BOLIVIAN_CHART_OF_ACCOUNTS.length);
    });

    it('replaces the whole chart and keeps the mappings whose account is still there, clearing and listing the others', async () => {
      await fx.provision();
      const summary = await accountant().importer.commit(await sheet(FILE_ROWS));
      expect(summary).toMatchObject({ dryRun: false, created: 9, errors: [], locked: false });
      expect(summary.clearedMappings).toContain('sales.revenue');
      expect(summary.clearedMappings).not.toContain('cash.default');
      const accounts = await state.base.account.findMany({ where: { companyId: state.companyId }, orderBy: { code: 'asc' } });
      expect(accounts.map((account) => account.code)).toEqual(['1', '1.1', '1.1.1', '1.1.1.01', '1.1.1.02', '2', '2.1', '2.1.1', '2.1.1.01']);
      expect(accounts.find((account) => account.code === '1.1')?.isPostable).toBe(false);
      expect(accounts.find((account) => account.code === '1.1.1.01')).toMatchObject({ requiresCostCenter: true, cashFlowClass: 'CASH', isPostable: true });
      expect(accounts.find((account) => account.code === '1.1.1.01')?.parentId).toBe(accounts.find((account) => account.code === '1.1.1')?.id);
      const cash = await state.base.accountMapping.findFirstOrThrow({ where: { companyId: state.companyId, role: 'cash.default' } });
      expect(cash.accountId).toBe(accounts.find((account) => account.code === '1.1.1.01')?.id);
      const revenue = await state.base.accountMapping.findFirstOrThrow({ where: { companyId: state.companyId, role: 'sales.revenue' } });
      expect(revenue.accountId).toBeNull();
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'accounting.chart.import' } })).toBe(1);
    });

    it('is locked once the company has a posted entry', async () => {
      await fx.provision();
      await fx.postEntry((await byCode('1.1.1.01')).id);
      const dry = await accountant().importer.dryRun(await sheet(FILE_ROWS));
      expect(dry.locked).toBe(true);
      expect(await codeOf(accountant().importer.commit(await sheet(FILE_ROWS)))).toBe('CHART_IMPORT_LOCKED');
      expect((await accountant().accounts.info()).importLocked).toBe(true);
      expect(await state.base.account.count({ where: { companyId: state.companyId } })).toBe(BOLIVIAN_CHART_OF_ACCOUNTS.length);
    });

    it('reports how many accounts no longer follow the mask', async () => {
      await fx.provision();
      expect((await accountant().accounts.info()).maskConflicts).toBe(0);
      await state.base.account.update({ where: { id: (await byCode('1.1.1.01')).id }, data: { code: '1.1.1.1' } });
      expect((await accountant().accounts.info()).maskConflicts).toBe(1);
    });

    it('requires a file and refuses an empty one', async () => {
      expect(await codeOf(accountant().importer.dryRun(undefined))).toBe('FILE_REQUIRED');
      expect(await codeOf(accountant().importer.commit(await sheet([])))).toBe('IMPORT_EMPTY');
    });

    it('the template has the columns, and an export imports back with no errors (round trip)', async () => {
      await fx.provision();
      const template = new ExcelJS.Workbook();
      await template.xlsx.load((await accountant().importer.template()).content as unknown as ArrayBuffer);
      expect(template.worksheets[0]?.getRow(1).values).toEqual([undefined, ...CHART_IMPORT_COLUMNS]);

      const exported = await accountant().importer.export();
      expect(exported.filename).toBe('plan-de-cuentas.xlsx');
      const back = await accountant().importer.dryRun({ buffer: exported.content, size: exported.content.length, originalname: 'plan.xlsx' });
      expect(back.errors).toEqual([]);
      expect(back.valid).toBe(BOLIVIAN_CHART_OF_ACCOUNTS.length);
      expect(back.clearedMappings).toEqual([]);
    });

    it('keeps the status of each account through an export and an import (Estado column)', async () => {
      await fx.provision();
      const mapped = new Set((await state.base.accountMapping.findMany({ where: { companyId: state.companyId, accountId: { not: null } } })).map((row) => row.accountId));
      const leaf = (await state.base.account.findMany({ where: { companyId: state.companyId, isPostable: true, status: 'ACTIVE' }, orderBy: { code: 'asc' } })).find((row) => !mapped.has(row.id));
      expect(leaf).toBeDefined();
      await state.base.account.update({ where: { id: leaf?.id }, data: { status: 'INACTIVE' } });

      const exported = await accountant().importer.export();
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(exported.content as unknown as ArrayBuffer);
      const sheetRows = book.worksheets[0]?.getSheetValues() as unknown[][];
      const header = sheetRows[1] as unknown[];
      const statusColumn = header.indexOf('Estado');
      expect(statusColumn).toBeGreaterThan(0);
      const line = sheetRows.find((cells) => cells?.[1] === leaf?.code) as unknown[];
      expect(line[statusColumn]).toBe('Inactiva');

      const summary = await accountant().importer.commit({ buffer: exported.content, size: exported.content.length, originalname: 'plan.xlsx' });
      expect(summary.errors).toEqual([]);
      const after = await state.base.account.findMany({ where: { companyId: state.companyId } });
      expect(after.filter((row) => row.status === 'INACTIVE').map((row) => row.code)).toEqual([leaf?.code]);
    });

    it('refuses a status that is not Activa or Inactiva, and an active account under an inactive one', async () => {
      await fx.provision();
      const bad = await accountant().importer.dryRun(await sheet([['1', 'ACTIVO', '', '', '', '', '', '', 'Quizás']]));
      expect(bad.errors).toEqual([{ row: 2, field: 'status', code: 'ACCOUNT_STATUS_INVALID' }]);
      const inconsistent = await accountant().importer.dryRun(await sheet([['1', 'ACTIVO', '', '', '', '', '', '', 'Inactiva'], ['1.1', 'Corriente']]));
      expect(inconsistent.errors).toEqual([{ row: 3, field: 'status', code: 'ACCOUNT_PARENT_INACTIVE' }]);
    });
  });
});
