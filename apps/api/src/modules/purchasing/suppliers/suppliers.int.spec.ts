/**
 * Integration test of the suppliers (HU-COM-01, 07, 08) against the real Postgres: the form with the SIAT check of the NIT, the
 * duplicate and deactivate-instead-of-delete rules, the list and its filters, the file with its indicators, the documents, the
 * export and tenant isolation.
 */
import ExcelJS from 'exceljs';
import { codeOf } from '../../sales/pos/pos.int-fixture';
import { createPurchasingFixture, KNOWN_NIT, UNKNOWN_NIT } from '../purchasing.int-fixture';

const fx = createPurchasingFixture('suppliers');
const { state } = fx;

const PDF = Buffer.from('%PDF-1.4\n%demo contract\n');
const EXE = Buffer.from('MZ\x90\x00 not allowed');

describe('Suppliers (integration, real Postgres)', () => {
  beforeAll(() => fx.setup(), 60_000);
  afterAll(() => fx.teardown());
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(() => fx.clean());

  const buyer = () => fx.as(state.cashier);
  let nitSeq = 0;
  const domestic = (overrides: Record<string, unknown> = {}) => {
    nitSeq += 1;
    return { name: 'Distribuidora Demo', origin: 'DOMESTIC' as const, nit: `${KNOWN_NIT.slice(0, 7)}${String(100 + nitSeq)}`, paymentTermDays: 30, ...overrides };
  };
  const foreign = async (overrides: Record<string, unknown> = {}) => {
    const country = await state.base.country.upsert({
      where: { companyId_code: { companyId: state.companyId, code: 'SE' } },
      update: {},
      create: { companyId: state.companyId, code: 'SE', name: 'Suecia' },
    });
    return { name: 'SKF Sweden AB', origin: 'FOREIGN' as const, countryId: country.id, paymentTermDays: 0, advancePercent: '50', ...overrides };
  };

  describe('create (HU-COM-01)', () => {
    it('creates a domestic supplier PR-001 in Bs whose NIT the SIN knows as VERIFIED, by whom and when', async () => {
      const supplier = await buyer().suppliers.create(domestic({ address: 'Av. Blanco Galindo' }));
      expect(supplier.code).toBe('PR-001');
      expect(supplier.currency).toBe('BOB');
      expect(supplier.nitStatus).toBe('VERIFIED');
      expect(supplier.nitVerifiedBy).toBe('User cashier');
      expect(supplier.nitVerifiedAt).not.toBeNull();
      expect(supplier.termLabel).toBe('30 días');
      expect(supplier.status).toBe('ACTIVE');
      expect(supplier.createdBy).toBe('User cashier');
    });

    it('saves a NIT the SIN does not know as OBSERVED', async () => {
      const supplier = await buyer().suppliers.create(domestic({ nit: UNKNOWN_NIT }));
      expect(supplier.nitStatus).toBe('OBSERVED');
      expect(supplier.nitVerifiedAt).toBeNull();
    });

    it('saves the supplier as OBSERVED when the SIAT does not answer, and verifies it later', async () => {
      await fx.setSetting('invoicing.simulatorMode', 'OFFLINE');
      const supplier = await buyer().suppliers.create(domestic());
      expect(supplier.nitStatus).toBe('OBSERVED');
      await expect(codeOf(buyer().suppliers.verifyNit(supplier.id))).resolves.toBe('SIAT_UNAVAILABLE');

      await fx.setSetting('invoicing.simulatorMode', 'ONLINE');
      const verified = await buyer().suppliers.verifyNit(supplier.id);
      expect(verified.nitStatus).toBe('VERIFIED');
      expect(verified.nitVerifiedBy).toBe('User cashier');
      const audit = await state.base.auditLog.findMany({ where: { companyId: state.companyId, action: 'purchasing.supplier.verify-nit' } });
      expect(audit).toHaveLength(1);
    });

    it('needs a NIT for a domestic supplier and refuses a malformed one', async () => {
      await expect(codeOf(buyer().suppliers.create(domestic({ nit: null })))).resolves.toBe('SUPPLIER_NIT_REQUIRED');
      await expect(codeOf(buyer().suppliers.create(domestic({ nit: '12' })))).resolves.toBe('SUPPLIER_NIT_INVALID');
      await expect(codeOf(buyer().suppliers.create(domestic({ name: ' ' })))).resolves.toBe('VALIDATION_FAILED');
    });

    it('refuses a second supplier with the same NIT, whatever its spacing, but another company may have it', async () => {
      await buyer().suppliers.create(domestic({ nit: '1020304110' }));
      await expect(codeOf(buyer().suppliers.create(domestic({ nit: '1020.304-110' })))).resolves.toBe('SUPPLIER_NIT_DUPLICATE');
      const other = await fx.as(state.other, { companyId: state.otherCompanyId }).suppliers.create(domestic({ nit: '1020304110' }));
      expect(other.code).toBe('PR-001');
      fx.useCompany(state.companyId);
    });

    it('creates a foreign supplier "Sin NIT (exterior)" in USD, ignoring any NIT it is sent', async () => {
      const supplier = await buyer().suppliers.create(await foreign({ nit: KNOWN_NIT }));
      expect(supplier.nit).toBeNull();
      expect(supplier.nitStatus).toBe('NOT_APPLICABLE');
      expect(supplier.currency).toBe('USD');
      expect(supplier.country?.code).toBe('SE');
      expect(supplier.termLabel).toBe('50 % anticipo');
      await expect(codeOf(buyer().suppliers.verifyNit(supplier.id))).resolves.toBe('SUPPLIER_NIT_NOT_APPLICABLE');
    });

    it('needs the country of a foreign supplier and refuses one of another company', async () => {
      await expect(codeOf(buyer().suppliers.create(await foreign({ countryId: null })))).resolves.toBe('VALIDATION_FAILED');
      const otherCountry = await state.base.country.create({ data: { companyId: state.otherCompanyId, code: 'JP', name: 'Japón' } });
      await expect(codeOf(buyer().suppliers.create(await foreign({ countryId: otherCountry.id })))).resolves.toBe('COUNTRY_NOT_FOUND');
    });

    it('numbers the suppliers consecutively, also when they are created at the same time', async () => {
      const created = await Promise.all(Array.from({ length: 6 }, () => buyer().suppliers.create(domestic())));
      expect(created.map((supplier) => supplier.code).sort()).toEqual(['PR-001', 'PR-002', 'PR-003', 'PR-004', 'PR-005', 'PR-006']);
    });

    it('checks a NIT from the form without saving anything', async () => {
      await expect(buyer().suppliers.checkNit(KNOWN_NIT)).resolves.toEqual({ nitStatus: 'VERIFIED', messages: [] });
      expect((await buyer().suppliers.checkNit(UNKNOWN_NIT)).nitStatus).toBe('OBSERVED');
      await expect(codeOf(buyer().suppliers.checkNit('12'))).resolves.toBe('SUPPLIER_NIT_INVALID');
      await fx.setSetting('invoicing.simulatorMode', 'OFFLINE');
      await expect(codeOf(buyer().suppliers.checkNit(KNOWN_NIT))).resolves.toBe('SIAT_UNAVAILABLE');
      expect(await state.base.supplier.count({ where: { companyId: state.companyId } })).toBe(0);
    });

    it('offers the countries of the company, by name, and none of another company', async () => {
      await state.base.country.createMany({
        data: [
          { companyId: state.companyId, code: 'JP', name: 'Japón' },
          { companyId: state.companyId, code: 'DE', name: 'Alemania' },
          { companyId: state.otherCompanyId, code: 'US', name: 'Estados Unidos' },
        ],
        skipDuplicates: true,
      });
      const names = (await buyer().suppliers.countries()).map((country) => country.name);
      expect(names).toEqual(expect.arrayContaining(['Alemania', 'Japón']));
      expect(names).not.toContain('Estados Unidos');
      expect([...names].sort((a, b) => a.localeCompare(b))[0]).toBe(names[0]);
    });

    it('audits the creation', async () => {
      const supplier = await buyer().suppliers.create(domestic());
      const audit = await state.base.auditLog.findFirst({ where: { companyId: state.companyId, action: 'purchasing.supplier.create', entityId: supplier.id } });
      expect(audit?.userId).toBe(state.cashier.userId);
    });
  });

  describe('update and deactivate (HU-COM-01)', () => {
    it('edits the supplier and verifies a changed NIT again, keeping the verification of one that did not change', async () => {
      const supplier = await buyer().suppliers.create(domestic({ nit: KNOWN_NIT }));
      const kept = await buyer().suppliers.update(supplier.id, domestic({ nit: KNOWN_NIT, name: 'Nuevo nombre', paymentTermDays: 15 }));
      expect(kept.name).toBe('Nuevo nombre');
      expect(kept.paymentTermDays).toBe(15);
      expect(kept.nitStatus).toBe('VERIFIED');
      expect(kept.updatedBy).toBe('User cashier');
      const changed = await buyer().suppliers.update(supplier.id, domestic({ nit: UNKNOWN_NIT }));
      expect(changed.nitStatus).toBe('OBSERVED');
      expect(changed.nitVerifiedAt).toBeNull();
    });

    it('does not take a NIT another supplier has', async () => {
      await buyer().suppliers.create(domestic({ nit: '1020304110' }));
      const second = await buyer().suppliers.create(domestic({ nit: '1020304121' }));
      await expect(codeOf(buyer().suppliers.update(second.id, domestic({ nit: '1020304110' })))).resolves.toBe('SUPPLIER_NIT_DUPLICATE');
    });

    it('deactivates and reactivates a supplier, audited', async () => {
      const supplier = await buyer().suppliers.create(domestic());
      expect((await buyer().suppliers.deactivate(supplier.id)).status).toBe('INACTIVE');
      expect((await buyer().suppliers.reactivate(supplier.id)).status).toBe('ACTIVE');
      const actions = (await state.base.auditLog.findMany({ where: { companyId: state.companyId, entityId: supplier.id }, orderBy: { id: 'asc' } })).map((row) => row.action);
      expect(actions).toEqual(['purchasing.supplier.create', 'purchasing.supplier.deactivate', 'purchasing.supplier.reactivate']);
    });

    it('deletes a supplier without orders but only deactivates one with orders', async () => {
      const lonely = await buyer().suppliers.create(domestic());
      await buyer().suppliers.remove(lonely.id);
      await expect(codeOf(buyer().suppliers.detail(lonely.id))).resolves.toBe('SUPPLIER_NOT_FOUND');

      const used = await buyer().suppliers.create(domestic());
      await makeOrder(used.id);
      await expect(codeOf(buyer().suppliers.remove(used.id))).resolves.toBe('SUPPLIER_HAS_PURCHASES');
      expect((await buyer().suppliers.detail(used.id)).hasPurchases).toBe(true);
      expect((await buyer().suppliers.deactivate(used.id)).status).toBe('INACTIVE');
    });

    it('does not let a supplier with orders change its origin', async () => {
      const used = await buyer().suppliers.create(domestic());
      await makeOrder(used.id);
      await expect(codeOf(buyer().suppliers.update(used.id, await foreign()))).resolves.toBe('SUPPLIER_HAS_PURCHASES');
    });

    it('does not find, change or delete a supplier of another company', async () => {
      const theirs = await fx.as(state.other, { companyId: state.otherCompanyId }).suppliers.create(domestic());
      fx.useCompany(state.companyId);
      await expect(codeOf(buyer().suppliers.detail(theirs.id))).resolves.toBe('SUPPLIER_NOT_FOUND');
      await expect(codeOf(buyer().suppliers.update(theirs.id, domestic()))).resolves.toBe('SUPPLIER_NOT_FOUND');
      await expect(codeOf(buyer().suppliers.deactivate(theirs.id))).resolves.toBe('SUPPLIER_NOT_FOUND');
      await expect(codeOf(buyer().suppliers.remove(theirs.id))).resolves.toBe('SUPPLIER_NOT_FOUND');
      expect((await buyer().suppliers.list({})).total).toBe(0);
    });
  });

  describe('list (HU-COM-07)', () => {
    it('lists code, supplier, origin and currency, purchases, balance and term', async () => {
      const a = await buyer().suppliers.create(domestic({ name: 'Andina', paymentTermDays: 30 }));
      await buyer().suppliers.create(await foreign({ name: 'SKF' }));
      await makeOrder(a.id);
      await makeOrder(a.id, { status: 'CANCELLED' });
      const list = await buyer().suppliers.list({});
      expect(list.total).toBe(2);
      expect(list.items.map((item) => item.code)).toEqual(['PR-001', 'PR-002']);
      expect(list.items[0]).toMatchObject({ name: 'Andina', origin: 'DOMESTIC', currency: 'BOB', purchasesCount: 1, balance: '0.00', termLabel: '30 días', nitStatus: 'VERIFIED' });
      expect(list.items[1]).toMatchObject({ origin: 'FOREIGN', currency: 'USD', nit: null, termLabel: '50 % anticipo' });
      expect(list.totals).toEqual({ BOB: '0.00', USD: '0.00' });
    });

    it('searches by code, name and NIT, and filters by origin, currency, condition and status', async () => {
      const a = await buyer().suppliers.create(domestic({ name: 'Andina Rodamientos', nit: '1020304110', paymentTermDays: 30 }));
      await buyer().suppliers.create(domestic({ name: 'Transportes', nit: '1020304121', paymentTermDays: 0 }));
      await buyer().suppliers.create(await foreign({ name: 'SKF Sweden' }));
      await buyer().suppliers.deactivate(a.id);
      const names = async (query: Parameters<ReturnType<typeof buyer>['suppliers']['list']>[0]) => (await buyer().suppliers.list(query)).items.map((item) => item.name);

      await expect(names({ q: 'andina' })).resolves.toEqual(['Andina Rodamientos']);
      await expect(names({ q: 'PR-002' })).resolves.toEqual(['Transportes']);
      await expect(names({ q: '1020304121' })).resolves.toEqual(['Transportes']);
      await expect(names({ origin: 'FOREIGN' })).resolves.toEqual(['SKF Sweden']);
      await expect(names({ currency: 'BOB' })).resolves.toEqual(['Andina Rodamientos', 'Transportes']);
      await expect(names({ condition: '30' })).resolves.toEqual(['Andina Rodamientos']);
      await expect(names({ condition: '0' })).resolves.toEqual(['Transportes']);
      await expect(names({ condition: 'ADVANCE' })).resolves.toEqual(['SKF Sweden']);
      await expect(names({ status: 'INACTIVE' })).resolves.toEqual(['Andina Rodamientos']);
      await expect(codeOf(buyer().suppliers.list({ condition: 'soon' }))).resolves.toBe('INVALID_FILTER');
    });

    it('marks a supplier with an observed NIT', async () => {
      await buyer().suppliers.create(domestic({ nit: UNKNOWN_NIT }));
      expect((await buyer().suppliers.list({})).items[0].nitStatus).toBe('OBSERVED');
    });

    it('pages the list', async () => {
      for (let i = 0; i < 3; i++) await buyer().suppliers.create(domestic());
      const page = await buyer().suppliers.list({ page: 2, pageSize: 2 });
      expect(page).toMatchObject({ total: 3, page: 2, pageSize: 2 });
      expect(page.items.map((item) => item.code)).toEqual(['PR-003']);
    });
  });

  describe('file (HU-COM-08)', () => {
    it('shows the purchases of the year per currency, the last purchase and the recent orders', async () => {
      const supplier = await buyer().suppliers.create(domestic());
      await makeOrder(supplier.id, { total: '1000.00', currency: 'BOB' });
      await makeOrder(supplier.id, { total: '250.50', currency: 'USD' });
      await makeOrder(supplier.id, { total: '9999.00', currency: 'BOB', status: 'CANCELLED' });
      await makeOrder(supplier.id, { total: '700.00', currency: 'BOB', createdAt: new Date('2019-05-01T12:00:00Z') });
      const detail = await buyer().suppliers.detail(supplier.id);
      expect(detail.kpis.purchasesYear).toEqual({ BOB: '1000.00', USD: '250.50' });
      expect(detail.kpis.balance).toBe('0.00');
      expect(detail.kpis.nextDueDate).toBeNull();
      expect(detail.kpis.lastPurchase).toMatchObject({ total: '250.50', currency: 'USD' });
      expect(detail.recentOrders.map((order) => order.status)).toContain('CANCELLED');
      expect(detail.balanceSplit).toEqual({ invoices: '0.00', creditNotes: '0.00', advances: '0.00' });
    });

    it('only counts and shows the orders of the branches the user operates, but still knows the supplier has purchases', async () => {
      const supplier = await buyer().suppliers.create(domestic());
      const northWarehouse = await fx.newBranch('Sucursal Sur');
      const north = await state.base.warehouse.findUniqueOrThrow({ where: { id: northWarehouse } });
      await makeOrder(supplier.id, { total: '100.00' });
      await state.base.purchaseOrder.create({
        data: {
          companyId: state.companyId,
          number: 'OC-T9999',
          supplierId: supplier.id,
          branchId: north.branchId,
          warehouseId: northWarehouse,
          currency: 'BOB',
          exchangeRate: '1.0000',
          paymentTermDays: 30,
          expectedAt: new Date('2030-01-01T00:00:00Z'),
          total: '900.00',
          createdById: state.cashier.userId,
        },
      });
      const all = await buyer().suppliers.detail(supplier.id);
      expect(all.recentOrders).toHaveLength(2);
      expect(all.kpis.purchasesYear.BOB).toBe('1000.00');
      const scoped = fx.as(state.cashier, { operableBranchIds: [state.branchId] });
      const detail = await scoped.suppliers.detail(supplier.id);
      expect(detail.recentOrders.map((order) => order.number)).not.toContain('OC-T9999');
      expect(detail.recentOrders).toHaveLength(1);
      expect(detail.kpis.purchasesYear.BOB).toBe('100.00');
      expect(detail.hasPurchases).toBe(true);
      expect((await scoped.suppliers.list({})).items[0].purchasesCount).toBe(1);
    });

    it('shows who created and edited the record and who verified the NIT', async () => {
      const supplier = await buyer().suppliers.create(domestic());
      const edited = await fx.as(state.second).suppliers.update(supplier.id, domestic({ nit: supplier.nit }));
      expect(edited.createdBy).toBe('User cashier');
      expect(edited.updatedBy).toBe('User second');
      expect(edited.nitVerifiedBy).toBe('User cashier');
    });

    it('attaches, lists, downloads and removes a document, audited', async () => {
      const supplier = await buyer().suppliers.create(domestic());
      const doc = await buyer().documents.upload(supplier.id, { buffer: PDF, originalname: 'contrato.pdf' }, { kind: 'CONTRACT' });
      expect(doc).toMatchObject({ kind: 'CONTRACT', name: 'contrato.pdf', sizeBytes: PDF.byteLength });
      expect((await buyer().suppliers.detail(supplier.id)).documents.map((item) => item.id)).toEqual([doc.id]);
      const file = await buyer().documents.download(supplier.id, doc.id);
      expect(file.contentType).toBe('application/pdf');
      expect(file.content.equals(PDF)).toBe(true);
      await buyer().documents.remove(supplier.id, doc.id);
      expect((await buyer().suppliers.detail(supplier.id)).documents).toEqual([]);
      await expect(codeOf(buyer().documents.download(supplier.id, doc.id))).resolves.toBe('SUPPLIER_DOCUMENT_NOT_FOUND');
      const actions = (await state.base.auditLog.findMany({ where: { companyId: state.companyId, entityId: supplier.id }, orderBy: { id: 'asc' } })).map((row) => row.action);
      expect(actions).toEqual(['purchasing.supplier.create', 'purchasing.supplier.document-add', 'purchasing.supplier.document-remove']);
    });

    it('checks the file by its content, not its name, and by its size', async () => {
      const supplier = await buyer().suppliers.create(domestic());
      await expect(codeOf(buyer().documents.upload(supplier.id, { buffer: EXE, originalname: 'contrato.pdf' }, { kind: 'OTHER' }))).resolves.toBe('UNSUPPORTED_FILE_TYPE');
      const huge = Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)]);
      await expect(codeOf(buyer().documents.upload(supplier.id, { buffer: huge, originalname: 'big.pdf' }, { kind: 'OTHER' }))).resolves.toBe('FILE_TOO_LARGE');
      await expect(codeOf(buyer().documents.upload('00000000-0000-7000-8000-000000000000', { buffer: PDF }, { kind: 'OTHER' }))).resolves.toBe('SUPPLIER_NOT_FOUND');
    });

    it('does not serve a document through another supplier', async () => {
      const a = await buyer().suppliers.create(domestic());
      const b = await buyer().suppliers.create(domestic());
      const doc = await buyer().documents.upload(a.id, { buffer: PDF, originalname: 'c.pdf' }, { kind: 'OTHER' });
      await expect(codeOf(buyer().documents.download(b.id, doc.id))).resolves.toBe('SUPPLIER_DOCUMENT_NOT_FOUND');
      await expect(codeOf(buyer().documents.remove(b.id, doc.id))).resolves.toBe('SUPPLIER_DOCUMENT_NOT_FOUND');
    });
  });

  describe('export (HU-COM-07)', () => {
    it('exports the filtered rows as XLSX and audits it', async () => {
      await buyer().suppliers.create(domestic({ name: '=SUM(A1)', nit: '1020304110' }));
      await buyer().suppliers.create(await foreign({ name: 'SKF Sweden' }));
      const file = await buyer().exporter.export({ origin: 'DOMESTIC' });
      expect(file.filename).toBe('proveedores.xlsx');
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(file.content as never);
      const rows = workbook.getWorksheet('Proveedores')?.getSheetValues().slice(1) as (string | number)[][];
      expect(rows).toHaveLength(2);
      expect(rows[1].slice(1, 3)).toEqual(['PR-001', "'=SUM(A1)"]);
      const audit = await state.base.auditLog.findFirst({ where: { companyId: state.companyId, action: 'purchasing.supplier.export' } });
      expect(audit).not.toBeNull();
    });
  });

  /** An order of a supplier written straight to the table: these specs read orders, the order specs create them. */
  async function makeOrder(supplierId: string, opts: { status?: 'DRAFT' | 'CANCELLED'; total?: string; currency?: 'BOB' | 'USD'; createdAt?: Date } = {}) {
    const count = await state.base.purchaseOrder.count({ where: { companyId: state.companyId } });
    return state.base.purchaseOrder.create({
      data: {
        companyId: state.companyId,
        number: `OC-T${String(count + 1).padStart(4, '0')}`,
        supplierId,
        branchId: state.branchId,
        warehouseId: state.centralId,
        currency: opts.currency ?? 'BOB',
        exchangeRate: opts.currency === 'USD' ? '6.9600' : '1.0000',
        paymentTermDays: 30,
        expectedAt: new Date('2030-01-01T00:00:00Z'),
        status: opts.status ?? 'DRAFT',
        total: opts.total ?? '100.00',
        createdById: state.cashier.userId,
        ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
      },
    });
  }
});
