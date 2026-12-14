/**
 * Integration test of the purchases without invoice and the banking control (HU-CON-27, 28) against the real Postgres: registering a receipt (no authorization code,
 * no VAT credit, Bs only, a withholding kind), the withholding of its payment taken out of the amount or assumed by the company, the numbered vouchers, the preview, the
 * monthly report and its export, the cancellation with the payment, the "crédito fiscal en riesgo" report and tenant isolation.
 */
import { AuditService } from '../../../common/audit/audit.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { BankingRiskService } from '../../accounting/taxes/banking-risk.service';
import { WithholdingsService } from '../../accounting/taxes/withholdings.service';
import { codeOf } from '../../sales/pos/pos.int-fixture';
import { createPurchasingFixture, KNOWN_NIT } from '../purchasing.int-fixture';
import { addDays } from './payments.int-helpers';

const fx = createPurchasingFixture('withholdings');
const { state } = fx;

const todayIso = () => new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);
const knownNit = (n: number) => `${KNOWN_NIT.slice(0, 6)}${String(6000 + n)}`;

describe('Withholdings and banking control (integration, real Postgres)', () => {
  beforeAll(() => fx.setup(), 60_000);
  afterAll(() => fx.teardown());
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(async () => {
    await state.base.withholding.deleteMany({ where: { companyId: { in: [state.companyId, state.otherCompanyId] } } });
    await state.base.documentSequence.deleteMany({ where: { companyId: { in: [state.companyId, state.otherCompanyId] }, key: 'WITHHOLDING' } });
    await state.base.companySetting.deleteMany({ where: { companyId: state.companyId, key: { startsWith: 'accounting.' } } });
    await fx.clean();
  });

  const accountant = () => fx.as(state.cashier, { permissions: ['purchasing.invoices.record', 'purchasing.invoices.view', 'purchasing.payments.manage', 'purchasing.payables.view'] });
  const taxes = (companyId: string = state.companyId) => {
    const caller = companyId === state.companyId ? state.cashier : state.other;
    fx.useCompany(companyId);
    const cls = { get: (k: string) => (k === 'companyId' ? companyId : k === 'membershipId' ? caller.membershipId : k === 'userId' ? caller.userId : null) } as never;
    const prisma = state.base as never;
    const audit = new AuditService(prisma, cls);
    return { withholdings: new WithholdingsService(prisma, cls, audit), bankingRisk: new BankingRiskService(prisma, cls, new SettingsService(prisma), audit) };
  };
  let seq = 0;

  const supplier = async () => {
    seq += 1;
    return state.base.supplier.create({
      data: { companyId: state.companyId, code: `PR-W${seq}`, name: `Proveedor ${seq}`, origin: 'DOMESTIC', nit: knownNit(seq), nitStatus: 'VERIFIED', currency: 'BOB', paymentTermDays: 30, createdById: state.cashier.userId },
    });
  };
  const account = () => state.base.paymentAccount.create({ data: { companyId: state.companyId, name: 'Cuenta principal', bankName: 'Banco Unión', accountNumber: '10000045211234', currency: 'BOB' } });

  /** A purchase without invoice (a receipt). */
  const receipt = async (supplierId: string, over: Record<string, unknown> = {}) => {
    seq += 1;
    return accountant().invoiceRegistration.create({
      supplierId,
      invoiceNumber: `RC-${seq}`,
      date: todayIso(),
      currency: 'BOB',
      total: '1000.00',
      withVatCredit: false,
      documentKind: 'NO_INVOICE',
      withholdingKind: 'GOODS',
      draft: false,
      ...over,
    } as never);
  };

  const invoice = async (supplierId: string, total: string, over: Record<string, unknown> = {}) => {
    seq += 1;
    return accountant().invoiceRegistration.create({
      supplierId,
      invoiceNumber: `F-${seq}`,
      authorizationCode: '3004005001',
      date: todayIso(),
      currency: 'BOB',
      total,
      withVatCredit: true,
      draft: false,
      ...over,
    } as never);
  };

  const pay = async (supplierId: string, allocations: { invoiceId: string; amount: string }[], over: Record<string, unknown> = {}) =>
    accountant().payments.create({ supplierId, date: todayIso(), paymentAccountId: (await account()).id, method: 'TRANSFER', reference: 'TRF-001', allocations, schedule: false, ...over } as never);

  describe('purchase without invoice', () => {
    it('registers a receipt with no authorization code, no VAT credit and no book entry', async () => {
      const sup = await supplier();
      const created = await receipt(sup.id);
      expect(created).toMatchObject({ documentKind: 'NO_INVOICE', withholdingKind: 'GOODS', status: 'REGISTERED', withVatCredit: false, vatCredit: '0.00', authorizationCode: '' });
      expect(await state.base.purchaseBookEntry.count({ where: { companyId: state.companyId } })).toBe(0);
    });

    it('needs a withholding kind and is registered in bolivianos', async () => {
      const sup = await supplier();
      expect(await codeOf(receipt(sup.id, { withholdingKind: undefined }))).toBe('WITHHOLDING_KIND_REQUIRED');
      expect(await codeOf(receipt(sup.id, { currency: 'USD', exchangeRate: '6.96' }))).toBe('NO_INVOICE_CURRENCY');
    });
  });

  describe('paying a purchase without invoice', () => {
    it('takes the withholding out of the amount and numbers its voucher', async () => {
      const sup = await supplier();
      const rc = await receipt(sup.id);
      const payment = await pay(sup.id, [{ invoiceId: rc.id, amount: '1000.00' }]);
      expect(payment).toMatchObject({ status: 'PAID', total: '1000.00', bankTotal: '920.00' });
      expect(payment.withholdings).toEqual([expect.objectContaining({ number: 'RT-0001', kind: 'GOODS', base: '1000.00', iueAmount: '50.00', itAmount: '30.00', total: '80.00', grossedUp: false })]);
      const event = await state.base.outboxEvent.findFirstOrThrow({ where: { companyId: state.companyId, type: 'supplier-payment.paid' } });
      expect(event.payload).toMatchObject({ paymentId: payment.id });
      expect(JSON.stringify(event.payload)).toContain('"iueAmount":"50.00"');
    });

    it('assumes the withholding: the supplier gets the whole amount and the base is grossed up', async () => {
      const sup = await supplier();
      const rc = await receipt(sup.id, { withholdingKind: 'SERVICES' });
      const payment = await pay(sup.id, [{ invoiceId: rc.id, amount: '1000.00' }], { assumeWithholding: true });
      expect(payment.bankTotal).toBe('1000.00');
      expect(payment.withholdings[0]).toMatchObject({ kind: 'SERVICES', base: '1183.43', total: '183.43', grossedUp: true });
    });

    it('pays an invoice and a receipt together: only the receipt is withheld', async () => {
      const sup = await supplier();
      const rc = await receipt(sup.id, { total: '500.00' });
      const inv = await invoice(sup.id, '300.00');
      const payment = await pay(sup.id, [{ invoiceId: rc.id, amount: '500.00' }, { invoiceId: inv.id, amount: '300.00' }]);
      expect(payment.withholdings).toHaveLength(1);
      expect(payment.bankTotal).toBe('760.00');
    });

    it('previews what the payment would withhold, with and without assuming it', async () => {
      const sup = await supplier();
      const rc = await receipt(sup.id);
      const net = await accountant().payments.previewWithholdings({ supplierId: sup.id, assume: false, allocations: [{ invoiceId: rc.id, amount: '1000.00' }] });
      expect(net).toMatchObject({ total: '80.00', rows: [expect.objectContaining({ invoiceId: rc.id, netToSupplier: '920.00' })] });
      const assumed = await accountant().payments.previewWithholdings({ supplierId: sup.id, assume: true, allocations: [{ invoiceId: rc.id, amount: '1000.00' }] });
      expect(assumed).toMatchObject({ total: '86.96', rows: [expect.objectContaining({ netToSupplier: '1000.00' })] });
    });

    it('uses the rates of the settings', async () => {
      await state.base.companySetting.create({ data: { companyId: state.companyId, key: 'accounting.withholdingGoodsIueRate', value: '10' } });
      const sup = await supplier();
      const rc = await receipt(sup.id);
      const preview = await accountant().payments.previewWithholdings({ supplierId: sup.id, assume: false, allocations: [{ invoiceId: rc.id, amount: '1000.00' }] });
      expect(preview.rows[0]).toMatchObject({ iueAmount: '100.00', itAmount: '30.00', total: '130.00' });
    });

    it('a scheduled payment is not reported until it is paid; cancelling it cancels its vouchers', async () => {
      const sup = await supplier();
      const rc = await receipt(sup.id);
      const month = todayIso().slice(0, 7);
      const scheduled = await pay(sup.id, [{ invoiceId: rc.id, amount: '1000.00' }], { schedule: true });
      expect((await taxes().withholdings.list(month)).rows).toEqual([]);
      const paid = await accountant().payments.pay(scheduled.id, scheduled.updatedAt);
      expect(paid.withholdings).toHaveLength(1);
      expect((await taxes().withholdings.list(month)).rows).toHaveLength(1);

      const other = await receipt(sup.id, { total: '200.00' });
      const second = await pay(sup.id, [{ invoiceId: other.id, amount: '200.00' }], { schedule: true });
      await accountant().payments.cancel(second.id, second.updatedAt);
      expect(await state.base.withholding.count({ where: { companyId: state.companyId, paymentId: second.id, status: 'CANCELLED' } })).toBe(1);
      expect((await accountant().payments.detail(second.id)).withholdings).toEqual([]);
    });
  });

  describe('monthly report', () => {
    it('lists the vouchers of the month with their totals and exports them', async () => {
      const sup = await supplier();
      const a = await receipt(sup.id);
      const b = await receipt(sup.id, { withholdingKind: 'SERVICES' });
      await pay(sup.id, [{ invoiceId: a.id, amount: '1000.00' }]);
      await pay(sup.id, [{ invoiceId: b.id, amount: '1000.00' }]);
      const month = todayIso().slice(0, 7);
      const report = await taxes().withholdings.list(month);
      expect(report.rows.map((row) => row.number)).toEqual(['RT-0001', 'RT-0002']);
      expect(report.totals).toMatchObject({ iue: '175.00', it: '60.00', total: '235.00' });
      expect((await taxes().withholdings.exportMonth(month)).filename).toContain(month);
      expect((await taxes().withholdings.voucherPdf(report.rows[0]?.id as string)).content.length).toBeGreaterThan(100);
      expect(await codeOf(taxes().withholdings.list('2026-13'))).toBe('TAX_MONTH_INVALID');
    });

    it('does not show the vouchers of another company', async () => {
      const sup = await supplier();
      const rc = await receipt(sup.id);
      await pay(sup.id, [{ invoiceId: rc.id, amount: '1000.00' }]);
      expect((await taxes(state.otherCompanyId).withholdings.list(todayIso().slice(0, 7))).rows).toEqual([]);
    });
  });

  describe('banking control', () => {
    const range = () => ({ from: addDays(todayIso(), -5), to: todayIso() });

    it('reports the invoices at or above the threshold that were not paid through the bank, with their VAT credit', async () => {
      const sup = await supplier();
      const big = await invoice(sup.id, '60000.00');
      const paid = await invoice(sup.id, '70000.00');
      const small = await invoice(sup.id, '4000.00');
      await pay(sup.id, [{ invoiceId: paid.id, amount: '70000.00' }]);
      await pay(sup.id, [{ invoiceId: big.id, amount: '20000.00' }]);
      const { from, to } = range();
      const report = await taxes().bankingRisk.report(from, to);
      expect(report.threshold).toBe('50000');
      expect(report.rows.map((row) => [row.reference, row.unbanked])).toEqual([[big.invoiceNumber, '40000.00']]);
      expect(report.rows.map((row) => row.reference)).not.toContain(small.invoiceNumber);
      expect(Number(report.rows[0]?.vatCredit)).toBeGreaterThan(0);
      expect((await taxes().bankingRisk.export(from, to)).filename).toBeTruthy();
    });

    it('follows the threshold setting', async () => {
      await state.base.companySetting.create({ data: { companyId: state.companyId, key: 'accounting.bankingThreshold', value: '3000' } });
      const sup = await supplier();
      const small = await invoice(sup.id, '4000.00');
      const { from, to } = range();
      expect((await taxes().bankingRisk.report(from, to)).rows.map((row) => row.reference)).toEqual([small.invoiceNumber]);
    });

    it('refuses an inverted range', async () => {
      expect(await codeOf(taxes().bankingRisk.report('2026-12-31', '2026-01-01'))).toBe('RANGE_INVALID');
    });
  });
});
