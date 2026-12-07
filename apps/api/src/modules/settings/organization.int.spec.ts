/** Integration test of company, branches, numbering, parameters and the exchange rate (HU-CFG-01, 03, 04 and the editor) against the real Postgres. */
import { laPazToday } from '@rodasoft/domain';
import { nextSeriesNumber } from '../sales/document-sequence';
import { ExchangeRatesService } from '../accounting/setup/exchange-rates.service';
import { AuditService } from '../../common/audit/audit.service';
import { codeOf, createSettingsFixture } from './settings.int-fixture';

const fx = createSettingsFixture('cfgo');
const { state } = fx;
const as = () => fx.settings(state.admin);
const saleSeries = { key: 'SALE', prefix: 'V-', digits: 6 };
/** A number the way a sale takes it, inside its own transaction. */
const takeNumber = (series = saleSeries) => state.base.$transaction((tx) => nextSeriesNumber(tx as never, state.companyId, series));

describe('Company, branches, numbering and parameters (integration, real Postgres)', () => {
  beforeAll(() => fx.setup());
  afterAll(() => fx.teardown());
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(() => fx.clean());

  describe('company (HU-CFG-01)', () => {
    it('reads and edits the contact data, audited; the slug and the brand are not touched', async () => {
      const before = await as().company.get();
      expect(before).toMatchObject({ phone: null, hasLogo: false, nitLocked: false });
      const saved = await as().company.update({ tradeName: 'Rodalaser Norte', phone: '4-4000000', email: 'info@example.com', address: 'Av. Blanco Galindo' });
      expect(saved).toMatchObject({ tradeName: 'Rodalaser Norte', phone: '4-4000000', slug: before.slug, brand: before.brand });
      const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'settings.company.update' } });
      expect(audit.before).toMatchObject({ tradeName: before.tradeName });
      expect(audit.after).toMatchObject({ tradeName: 'Rodalaser Norte', email: 'info@example.com' });
    });

    it('the NIT cannot change once SIAT is in production, but can before', async () => {
      const company = await as().company.get();
      await as().company.update({ nit: '1234567890' });
      await state.base.siatSettings.create({ data: { companyId: state.companyId, environment: 'PRODUCTION' } });
      expect((await as().company.get()).nitLocked).toBe(true);
      expect(await codeOf(as().company.update({ nit: '999888777' }))).toBe('NIT_LOCKED');
      // saving the same NIT with other fields is fine
      expect((await as().company.update({ nit: '1234567890', phone: '1' })).phone).toBe('1');
      expect(company.nit).not.toBe('1234567890');
    });

    it('stores a logo, refuses a file that is not an image, and serves it back', async () => {
      const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
      expect((await as().company.setLogo({ buffer: png })).hasLogo).toBe(true);
      expect((await as().company.logo()).contentType).toBe('image/png');
      expect(await codeOf(as().company.setLogo({ buffer: Buffer.from('%PDF-1.4 hello') }))).toBe('UNSUPPORTED_FILE_TYPE');
      expect(await codeOf(as().company.setLogo({ buffer: Buffer.from('plain text') }))).toBe('UNSUPPORTED_FILE_TYPE');
      expect(await codeOf(as().company.setLogo(undefined))).toBe('FILE_REQUIRED');
    });
  });

  describe('branches (HU-CFG-01)', () => {
    it('lists with the counts of warehouses and points of sale', async () => {
      await state.base.warehouse.create({ data: { companyId: state.companyId, branchId: state.annexId, code: `N-${state.run}`, name: 'Norte' } });
      const rows = await as().branches.list();
      expect(rows.map((b) => b.code)).toEqual([0, 1]);
      expect(rows.find((b) => b.code === 1)).toMatchObject({ warehouseCount: 1, pointOfSaleCount: 0, isHeadOffice: false });
      expect(rows.find((b) => b.code === 0)?.isHeadOffice).toBe(true);
      await state.base.warehouse.deleteMany({ where: { companyId: state.companyId } });
    });

    it('creates and edits a branch, audited; the SIN code is unique per company', async () => {
      const created = await as().branches.create({ code: 2, name: 'Sucursal Sur', city: 'Santa Cruz' });
      expect(created).toMatchObject({ code: 2, city: 'Santa Cruz', status: 'ACTIVE' });
      expect(await codeOf(as().branches.create({ code: 2, name: 'Repetida' }))).toBe('DUPLICATE_BRANCH_CODE');
      const edited = await as().branches.update(created.id, { name: 'Sucursal Sur II', latitude: '-17.783300', longitude: '-63.182100' });
      expect(edited).toMatchObject({ name: 'Sucursal Sur II', latitude: '-17.7833' });
      expect(await codeOf(as().branches.update('00000000-0000-0000-0000-000000000000', { name: 'x' }))).toBe('BRANCH_NOT_FOUND');
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: { startsWith: 'settings.branch.' } } })).toBe(2);
    });

    it('the head office cannot be deactivated; a branch with an open cash shift cannot either', async () => {
      expect(await codeOf(as().branches.deactivate(state.headOfficeId))).toBe('BRANCH_HEAD_OFFICE');
      const pos = await state.base.siatPointOfSale.create({ data: { companyId: state.companyId, branchId: state.annexId, code: 1, name: 'Caja Norte' } });
      const warehouse = await state.base.warehouse.create({ data: { companyId: state.companyId, branchId: state.annexId, code: `NC-${state.run}`, name: 'Norte caja' } });
      const register = await state.base.cashRegister.create({ data: { companyId: state.companyId, branchId: state.annexId, pointOfSaleId: pos.id, warehouseId: warehouse.id, name: 'Caja 1' } });
      const shift = await state.base.cashShift.create({ data: { companyId: state.companyId, registerId: register.id, number: `T-${state.run}`, openingFloat: 100, openedById: state.admin.userId } });
      expect(await codeOf(as().branches.deactivate(state.annexId))).toBe('BRANCH_HAS_OPEN_CASH');
      await state.base.cashShift.update({ where: { id: shift.id }, data: { status: 'CLOSED', closedAt: new Date() } });
      expect((await as().branches.deactivate(state.annexId)).status).toBe('INACTIVE');
      expect((await as().branches.reactivate(state.annexId)).status).toBe('ACTIVE');
      await state.base.cashShift.deleteMany({ where: { companyId: state.companyId } });
      await state.base.cashRegister.deleteMany({ where: { companyId: state.companyId } });
      await state.base.siatPointOfSale.deleteMany({ where: { companyId: state.companyId } });
      await state.base.warehouse.deleteMany({ where: { companyId: state.companyId } });
    });
  });

  describe('numbering (HU-CFG-04)', () => {
    it('lists every series with its default, plus the read-only ones with a link', async () => {
      const rows = await as().numbering.list();
      expect(rows.find((r) => r.key === 'SALE')).toMatchObject({ prefix: 'V-', padding: 6, last: 0, next: 1, example: 'V-000001', readOnly: false });
      expect(rows.filter((r) => r.readOnly).map((r) => r.link)).toEqual(['/invoicing', '/accounting/entries']);
    });

    it('a new prefix and digits apply to the next number a document takes', async () => {
      expect(await takeNumber()).toBe('V-000001');
      const saved = await as().numbering.update('SALE', { prefix: 'NV-HK-', padding: 4 });
      expect(saved).toMatchObject({ prefix: 'NV-HK-', padding: 4, last: 1, next: 2, example: 'NV-HK-0002' });
      expect(await takeNumber()).toBe('NV-HK-0002');
    });

    it('the next number can go forward but never backwards or stay on a used one', async () => {
      await takeNumber();
      await takeNumber();
      expect(await codeOf(as().numbering.update('SALE', { next: 2 }))).toBe('SEQUENCE_BACKWARDS');
      expect(await codeOf(as().numbering.update('SALE', { next: 1 }))).toBe('SEQUENCE_BACKWARDS');
      expect((await as().numbering.list()).find((r) => r.key === 'SALE')?.last).toBe(2);
      const forward = await as().numbering.update('SALE', { next: 100 });
      expect(forward).toMatchObject({ last: 99, next: 100 });
      expect(await takeNumber()).toBe('V-000100');
      const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'settings.numbering.update' }, orderBy: { id: 'asc' } });
      expect(audit.before).toMatchObject({ next: 3 });
      expect(audit.after).toMatchObject({ next: 100 });
    });

    it('a prefix another series already prints is refused, and one that is free is accepted', async () => {
      // the quote series prints COT- by default and the sale series V-
      expect(await codeOf(as().numbering.update('SALE', { prefix: 'COT-' }))).toBe('SEQUENCE_PREFIX_TAKEN');
      await as().numbering.update('QUOTE', { prefix: 'PRO-' });
      // COT- is free now, and PRO- is taken by the quotes
      expect((await as().numbering.update('SALE', { prefix: 'COT-' })).prefix).toBe('COT-');
      expect(await codeOf(as().numbering.update('ORDER', { prefix: 'PRO-' }))).toBe('SEQUENCE_PREFIX_TAKEN');
      // keeping its own prefix is not a clash
      expect((await as().numbering.update('SALE', { prefix: 'COT-', padding: 5 })).padding).toBe(5);
    });

    it('refuses an unknown series and a prefix or digits that are not valid', async () => {
      expect(await codeOf(as().numbering.update('NOPE', { prefix: 'A-' }))).toBe('SEQUENCE_NOT_FOUND');
      expect(await codeOf(as().numbering.update('SALE', { prefix: 'bad prefix' }))).toBe('SEQUENCE_INVALID');
      expect(await codeOf(as().numbering.update('SALE', { padding: 0 }))).toBe('SEQUENCE_INVALID');
      expect(await codeOf(as().numbering.update('SALE', { padding: 13 }))).toBe('SEQUENCE_INVALID');
    });

    it('two documents taking numbers while the series is edited never repeat one', async () => {
      const taken = await Promise.all([takeNumber(), takeNumber(), as().numbering.update('SALE', { prefix: 'Z-' }).then(() => takeNumber()), takeNumber()]);
      expect(new Set(taken.map((n) => n.replace(/^\D+/, ''))).size).toBe(4);
    });
  });

  describe('parameters', () => {
    it('lists every setting in sections with its default, and marks the ones that were changed', async () => {
      const before = await as().parameters.list();
      expect(before.sections.map((s) => s.title)).toEqual(['Inventario', 'Ventas y POS', 'CRM', 'Facturación', 'Compras', 'Contabilidad', 'Configuración']);
      const all = before.sections.flatMap((s) => s.items);
      expect(all.every((item) => item.isDefault)).toBe(true);
      expect(all.find((i) => i.key === 'sales.quoteValidityDays')).toMatchObject({ value: 7, defaultValue: 7, control: 'integer' });
      await as().parameters.update({ values: { 'sales.quoteValidityDays': 15 } });
      const after = (await as().parameters.list()).sections.flatMap((s) => s.items).find((i) => i.key === 'sales.quoteValidityDays');
      expect(after).toMatchObject({ value: 15, isDefault: false });
    });

    it('what is saved is what the modules read, audited with before and after', async () => {
      await as().parameters.update({ values: { 'sales.allowMixedPayment': false, 'sales.cashDifferenceTolerance': '5.50', 'crm.reminderChannels': ['EMAIL', 'IN_APP'] } });
      expect(await as().values.get('sales.allowMixedPayment')).toBe(false);
      expect(await as().values.get('sales.cashDifferenceTolerance')).toBe('5.50');
      expect(await as().values.get('crm.reminderChannels')).toEqual(['IN_APP', 'EMAIL']);
      const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'settings.parameters.update' } });
      expect(audit.before).toMatchObject({ 'sales.allowMixedPayment': true });
      expect(audit.after).toMatchObject({ 'sales.allowMixedPayment': false, 'sales.cashDifferenceTolerance': '5.50' });
    });

    it('"Restablecer" and null for a no-limit setting go back to the default', async () => {
      await as().parameters.update({ values: { 'sales.returnWindowDays': 30, 'sales.quoteValidityDays': 20 } });
      await as().parameters.update({ values: { 'sales.returnWindowDays': null }, reset: ['sales.quoteValidityDays'] });
      expect(await as().values.get('sales.returnWindowDays')).toBeNull();
      expect(await as().values.get('sales.quoteValidityDays')).toBe(7);
      expect(await state.base.companySetting.count({ where: { companyId: state.companyId } })).toBe(0);
    });

    it('writes nothing when one value of the batch is not valid', async () => {
      expect(await codeOf(as().parameters.update({ values: { 'sales.quoteValidityDays': 3, 'sales.receiptFormat': 'A4' } }))).toBe('SETTING_INVALID');
      expect(await as().values.get('sales.quoteValidityDays')).toBe(7);
      expect(await codeOf(as().parameters.update({ values: { 'nope.key': 1 } }))).toBe('SETTING_UNKNOWN');
      expect(await codeOf(as().parameters.update({ values: { 'invoicing.siatGateway': 'SOAP' } }))).toBe('SETTING_NOT_SUPPORTED');
      expect(await codeOf(as().parameters.update({ values: { 'accounting.accountCodeMask': [1, 2] } }))).toBe('SETTING_READONLY');
    });
  });

  describe('taxes and currencies (HU-CFG-03)', () => {
    const rates = () => {
      const cls = { get: (k: string) => (k === 'companyId' ? state.companyId : k === 'userId' ? state.admin.userId : null) } as never;
      return new ExchangeRatesService(fx.prisma, cls, new AuditService(fx.prisma, cls), as().values);
    };

    it('the rate the purchasing documents use is the effective one of Accounting, with the setting as fallback', async () => {
      const today = laPazToday(new Date());
      expect(await as().values.usdRate()).toBe('6.9600');
      await as().parameters.update({ values: { 'purchasing.usdExchangeRate': '7.00' } });
      expect(await as().values.usdRate()).toBe('7.0000');
      await rates().set(today, '6.9700');
      expect(await as().values.usdRate()).toBe('6.9700');
      expect((await rates().effective()).source).toBe('RATE');
    });

    it('the readiness overview reports the rate of the day', async () => {
      const pending = (await as().overview.get()).items.find((i) => i.key === 'exchange-rate');
      expect(pending?.status).toBe('PENDING');
      await rates().set(laPazToday(new Date()), '6.9600');
      expect((await as().overview.get()).items.find((i) => i.key === 'exchange-rate')?.status).toBe('COMPLETE');
    });
  });

  describe('overview', () => {
    it('lists what is pending in the company, with the screen that owns each item', async () => {
      const { items } = await as().overview.get();
      expect(items.map((i) => i.key)).toEqual(['company', 'branches', 'users', 'siat', 'accounting', 'exchange-rate', 'numbering']);
      expect(items.find((i) => i.key === 'company')).toMatchObject({ status: 'PENDING', link: '/settings/company' });
      expect(items.find((i) => i.key === 'branches')).toMatchObject({ status: 'ATTENTION', link: '/inventory/warehouses' });
      expect(items.find((i) => i.key === 'users')).toMatchObject({ status: 'COMPLETE' });
      expect(items.find((i) => i.key === 'siat')?.status).toBe('PENDING');
      await as().company.update({ phone: '1', email: 'a@b.co', address: 'x' });
      expect((await as().overview.get()).items.find((i) => i.key === 'company')?.status).toBe('COMPLETE');
    });
  });
});
