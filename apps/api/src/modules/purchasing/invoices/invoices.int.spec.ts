/**
 * Integration test of the purchase invoices (HU-COM-05, 18, 19) against the real Postgres: the VAT credit and the purchases book
 * entry it writes (in Bs), the due date, drafts, the links with the order and the receipt, the closed period, the observed NIT and
 * its fix, the list with its totals and observed count, the export, and tenant isolation.
 */
import { laPazToday } from '@rodasoft/domain';
import { codeOf } from '../../sales/pos/pos.int-fixture';
import { createPurchasingFixture, KNOWN_NIT, UNKNOWN_NIT } from '../purchasing.int-fixture';

const fx = createPurchasingFixture('invoices');
const { state } = fx;

const today = () => laPazToday(new Date());
const tomorrow = () => new Date(Date.now() - 4 * 3_600_000 + 86_400_000).toISOString().slice(0, 10);
const knownNit = (n: number) => `${KNOWN_NIT.slice(0, 6)}${String(4000 + n)}`;

describe('Purchase invoices (integration, real Postgres)', () => {
  beforeAll(() => fx.setup(), 60_000);
  afterAll(() => fx.teardown());
  beforeEach(async () => {
    fx.useCompany(state.companyId);
    await fx.setSetting('purchasing.approvalThreshold', '1000000');
  });
  afterEach(() => fx.clean());

  const accountant = () => fx.as(state.cashier, { permissions: ['purchasing.invoices.record', 'purchasing.invoices.view'] });
  const buyer = () => fx.as(state.cashier, { permissions: ['purchasing.orders.create'] });
  const warehouse = () => fx.as(state.cashier, { permissions: ['purchasing.receipts.record'] });
  let seq = 0;

  const supplier = async (overrides: Record<string, unknown> = {}) => {
    seq += 1;
    return state.base.supplier.create({
      data: {
        companyId: state.companyId,
        code: `PR-I${seq}`,
        name: `Proveedor ${seq}`,
        origin: 'DOMESTIC',
        nit: knownNit(seq),
        nitStatus: 'VERIFIED',
        currency: 'BOB',
        paymentTermDays: 30,
        createdById: state.cashier.userId,
        ...overrides,
      },
    });
  };

  /** A closed VAT period, with the snapshot of totals a closed row must carry. */
  const closePeriod = (period: string) =>
    state.base.vatPeriod.create({
      data: { companyId: state.companyId, period, status: 'CLOSED', closedAt: new Date(), salesTotal: '0.00', fiscalDebit: '0.00', purchasesTotal: '0.00', vatCredit: '0.00' },
    });

  const write = async (overrides: Record<string, unknown> = {}) => ({
    supplierId: (await supplier()).id,
    invoiceNumber: '12345',
    authorizationCode: '3004005001',
    date: today(),
    currency: 'BOB' as const,
    total: '4800.00',
    withVatCredit: true,
    draft: false,
    ...overrides,
  });

  /** A received order (sent and received in full) of a supplier. */
  const receivedOrder = async (supplierId: string) => {
    const product = await fx.newProduct({ stock: { [state.centralId]: 1 } });
    const draft = await buyer().orders.create({ supplierId, currency: 'BOB', branchId: state.branchId, expectedAt: tomorrow(), lines: [{ productId: product.id, quantity: 4, unitCost: '25.0000' }] });
    const approved = await buyer().lifecycle.submit(draft.id, draft.updatedAt);
    const sent = await buyer().sending.send(approved.id, { via: 'PRINT', expectedUpdatedAt: approved.updatedAt });
    const receipt = await warehouse().receiptConfirmation.create({ purchaseOrderId: sent.id, lines: [{ orderItemId: sent.lines[0].id, received: 4 }] });
    return { order: sent, receipt };
  };

  describe('register (HU-COM-05)', () => {
    it('gives the 13 % credit of a domestic invoice and writes the purchases book in Bs with the La Paz period of the date', async () => {
      const input = await write({ date: '2026-10-13' });
      const invoice = await accountant().invoiceRegistration.create(input);
      expect(invoice).toMatchObject({ status: 'REGISTERED', total: '4800.00', vatCredit: '624.00', withVatCredit: true, currency: 'BOB', exchangeRate: '1.0000', dueDate: '2026-11-12', paymentTermDays: 30, balance: '4800.00' });
      expect(invoice.book).toEqual({ period: '2026-10', status: 'VALID', total: '4800.00', vatCredit: '624.00' });
      const entry = await state.base.purchaseBookEntry.findFirstOrThrow({ where: { purchaseInvoiceId: invoice.id } });
      expect(entry).toMatchObject({ source: 'PURCHASE_INVOICE', period: '2026-10', invoiceNumber: '12345', authorizationCode: '3004005001', status: 'VALID', supplierName: invoice.supplier.name });
      expect(entry.total.toFixed(2)).toBe('4800.00');
      expect(entry.vatCredit.toFixed(2)).toBe('624.00');
      expect(entry.supplierNit).toBe(invoice.supplier.nit);
      const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'purchasing.invoice.register', entityId: invoice.id } });
      expect(audit.after).toMatchObject({ status: 'REGISTERED', vatCredit: '624.00', bookStatus: 'VALID', period: '2026-10' });
      const event = await state.base.outboxEvent.findFirstOrThrow({ where: { companyId: state.companyId, type: 'purchase-invoice.registered' } });
      expect(event.payload).toMatchObject({ invoiceId: invoice.id, total: '4800.00', totalInBob: '4800.00', vatCredit: '624.00', dueDate: '2026-11-12' });
    });

    it('is listed by the purchases VAT book of the invoicing module', async () => {
      const invoice = await accountant().invoiceRegistration.create(await write({ date: '2026-10-13' }));
      const book = await accountant().vatBooks.purchases({ period: '2026-10' });
      expect(book.rows.map((row) => row.invoiceNumber)).toContain('12345');
      expect(book.rows.find((row) => row.invoiceNumber === '12345')).toMatchObject({ total: '4800.00', vatCredit: '624.00' });
      expect(invoice.status).toBe('REGISTERED');
    });

    it('converts a USD invoice to Bs with its rate: the book holds Bs and the credit is 13 % of them', async () => {
      await fx.setSetting('purchasing.usdExchangeRate', '6.9600');
      const invoice = await accountant().invoiceRegistration.create(await write({ currency: 'USD', total: '1000.00', invoiceNumber: 'U-1' }));
      expect(invoice).toMatchObject({ currency: 'USD', exchangeRate: '6.9600', vatCredit: '130.00' });
      expect(invoice.book).toMatchObject({ total: '6960.00', vatCredit: '904.80' });
    });

    it('takes no credit without "con crédito fiscal", and a foreign supplier has none and writes no entry', async () => {
      const without = await accountant().invoiceRegistration.create(await write({ withVatCredit: false }));
      expect(without.vatCredit).toBe('0.00');
      expect(without.book).toMatchObject({ status: 'VALID', vatCredit: '0.00' });

      const foreign = await supplier({ origin: 'FOREIGN', nit: null, nitStatus: 'NOT_APPLICABLE', currency: 'USD', paymentTermDays: 0 });
      const invoice = await accountant().invoiceRegistration.create({ ...(await write({ supplierId: foreign.id, currency: 'USD', total: '900.00', authorizationCode: null, invoiceNumber: 'F-77' })) });
      expect(invoice).toMatchObject({ status: 'REGISTERED', vatCredit: '0.00', book: null, dueDate: invoice.date });
      expect(await state.base.purchaseBookEntry.count({ where: { purchaseInvoiceId: invoice.id } })).toBe(0);
    });

    it('opens the due date as the date plus the term of the supplier', async () => {
      const cash = await supplier({ paymentTermDays: 0 });
      const sixty = await supplier({ paymentTermDays: 60 });
      expect((await accountant().invoiceRegistration.create(await write({ supplierId: cash.id, date: '2026-10-13' }))).dueDate).toBe('2026-10-13');
      expect((await accountant().invoiceRegistration.create(await write({ supplierId: sixty.id, date: '2026-10-13' }))).dueDate).toBe('2026-12-12');
    });

    it('validates the required data and refuses a duplicate', async () => {
      const sup = await supplier();
      await expect(codeOf(accountant().invoiceRegistration.create(await write({ supplierId: sup.id, invoiceNumber: '  ' })))).resolves.toBe('VALIDATION_FAILED');
      await expect(codeOf(accountant().invoiceRegistration.create(await write({ supplierId: sup.id, authorizationCode: '' })))).resolves.toBe('VALIDATION_FAILED');
      await expect(codeOf(accountant().invoiceRegistration.create(await write({ supplierId: sup.id, total: '0.00' })))).resolves.toBe('VALIDATION_FAILED');
      await expect(codeOf(accountant().invoiceRegistration.create(await write({ supplierId: sup.id, date: '2026-02-30' })))).resolves.toBe('VALIDATION_FAILED');
      await expect(codeOf(accountant().invoiceRegistration.create(await write({ supplierId: '00000000-0000-7000-8000-000000000000' })))).resolves.toBe('SUPPLIER_NOT_FOUND');
      await accountant().invoiceRegistration.create(await write({ supplierId: sup.id }));
      await expect(codeOf(accountant().invoiceRegistration.create(await write({ supplierId: sup.id })))).resolves.toBe('PURCHASE_INVOICE_DUPLICATE');
      // the same number from another supplier, or with another authorization, is another invoice
      await expect(accountant().invoiceRegistration.create(await write({ supplierId: sup.id, authorizationCode: '99' }))).resolves.toMatchObject({ status: 'REGISTERED' });
    });

    it('refuses a closed VAT period (409), for a domestic invoice only', async () => {
      await closePeriod('2026-09');
      await expect(codeOf(accountant().invoiceRegistration.create(await write({ date: '2026-09-15' })))).resolves.toBe('PERIOD_CLOSED');
      // a draft touches no book: it may be saved in a closed period
      await expect(accountant().invoiceRegistration.create(await write({ date: '2026-09-15', draft: true }))).resolves.toMatchObject({ status: 'DRAFT' });
      const foreign = await supplier({ origin: 'FOREIGN', nit: null, nitStatus: 'NOT_APPLICABLE', currency: 'USD' });
      await expect(accountant().invoiceRegistration.create(await write({ supplierId: foreign.id, date: '2026-09-15', currency: 'USD', authorizationCode: null }))).resolves.toMatchObject({ status: 'REGISTERED' });
      expect(await state.base.purchaseBookEntry.count({ where: { companyId: state.companyId, source: 'PURCHASE_INVOICE' } })).toBe(0);
    });

    it('is refused for an inactive supplier, and by who cannot see the supplier in another company', async () => {
      const inactive = await supplier({ status: 'INACTIVE' });
      await expect(codeOf(accountant().invoiceRegistration.create(await write({ supplierId: inactive.id })))).resolves.toBe('SUPPLIER_INACTIVE');
      const theirs = await state.base.supplier.create({
        data: { companyId: state.otherCompanyId, code: 'PR-X9', name: 'Ajeno', origin: 'FOREIGN', nitStatus: 'NOT_APPLICABLE', currency: 'USD', paymentTermDays: 0, createdById: state.other.userId },
      });
      await expect(codeOf(accountant().invoiceRegistration.create(await write({ supplierId: theirs.id })))).resolves.toBe('SUPPLIER_NOT_FOUND');
    });
  });

  describe('drafts', () => {
    it('write nothing to the book or the balance; registering one writes them', async () => {
      const draft = await accountant().invoiceRegistration.create(await write({ draft: true }));
      expect(draft).toMatchObject({ status: 'DRAFT', vatCredit: '0.00', book: null, balance: '0.00', canEdit: true, canRegister: true });
      expect(await state.base.purchaseBookEntry.count({ where: { companyId: state.companyId, source: 'PURCHASE_INVOICE' } })).toBe(0);
      expect(await state.base.outboxEvent.count({ where: { companyId: state.companyId, type: 'purchase-invoice.registered' } })).toBe(0);

      const edited = await accountant().invoiceRegistration.update(draft.id, { ...(await writeLike(draft)), total: '5000.00', expectedUpdatedAt: draft.updatedAt });
      expect(edited).toMatchObject({ status: 'DRAFT', total: '5000.00' });
      const registered = await accountant().invoiceRegistration.register(draft.id, edited.updatedAt);
      expect(registered).toMatchObject({ status: 'REGISTERED', total: '5000.00', vatCredit: '650.00', canEdit: false });
      expect(registered.book).toMatchObject({ status: 'VALID', total: '5000.00' });
      expect(await state.base.purchaseBookEntry.count({ where: { purchaseInvoiceId: draft.id } })).toBe(1);
    });

    it('can only be edited while they are drafts, and not from a stale read', async () => {
      const draft = await accountant().invoiceRegistration.create(await write({ draft: true }));
      const body = await writeLike(draft);
      await expect(codeOf(accountant().invoiceRegistration.update(draft.id, { ...body, expectedUpdatedAt: '2020-01-01T00:00:00.000Z' }))).resolves.toBe('PURCHASE_INVOICE_MODIFIED');
      const registered = await accountant().invoiceRegistration.register(draft.id, draft.updatedAt);
      await expect(codeOf(accountant().invoiceRegistration.update(draft.id, { ...body, expectedUpdatedAt: registered.updatedAt }))).resolves.toBe('PURCHASE_INVOICE_NOT_EDITABLE');
      await expect(codeOf(accountant().invoiceRegistration.register(draft.id, registered.updatedAt))).resolves.toBe('PURCHASE_INVOICE_NOT_EDITABLE');
    });

    /** The request that saves the same invoice again (what the editor sends). */
    async function writeLike(detail: { supplier: { id: string }; invoiceNumber: string; authorizationCode: string; date: string; currency: 'BOB' | 'USD'; total: string; withVatCredit: boolean }) {
      return { supplierId: detail.supplier.id, invoiceNumber: detail.invoiceNumber, authorizationCode: detail.authorizationCode, date: detail.date, currency: detail.currency, total: detail.total, withVatCredit: detail.withVatCredit, draft: true };
    }
  });

  describe('links with the order and the receipt', () => {
    it('moves a received order to INVOICED when the invoice is registered, not when it is a draft', async () => {
      const sup = await supplier();
      const { order, receipt } = await receivedOrder(sup.id);
      expect(order.status).toBe('SENT');
      expect((await buyer().orders.detail(order.id)).status).toBe('RECEIVED');

      const draft = await accountant().invoiceRegistration.create(await write({ supplierId: sup.id, goodsReceiptId: receipt.id, total: '100.00', draft: true }));
      expect(draft.receipt?.number).toBe(receipt.number);
      expect(draft.order?.id).toBe(order.id);
      expect((await buyer().orders.detail(order.id)).status).toBe('RECEIVED');

      await accountant().invoiceRegistration.register(draft.id, draft.updatedAt);
      expect((await buyer().orders.detail(order.id)).status).toBe('INVOICED');
    });

    it('refuses a receipt of another order and an order of another supplier', async () => {
      const sup = await supplier();
      const other = await supplier();
      const mine = await receivedOrder(sup.id);
      const theirs = await receivedOrder(other.id);
      await expect(codeOf(accountant().invoiceRegistration.create(await write({ supplierId: sup.id, purchaseOrderId: mine.order.id, goodsReceiptId: theirs.receipt.id })))).resolves.toBe('PURCHASE_INVOICE_LINK_MISMATCH');
      await expect(codeOf(accountant().invoiceRegistration.create(await write({ supplierId: sup.id, purchaseOrderId: theirs.order.id })))).resolves.toBe('PURCHASE_INVOICE_LINK_MISMATCH');
      expect(await state.base.purchaseInvoice.count({ where: { companyId: state.companyId } })).toBe(0);
    });

    it('may have no order at all, and an order not received yet stays as it is until its receipt arrives', async () => {
      await expect(accountant().invoiceRegistration.create(await write())).resolves.toMatchObject({ order: null, receipt: null });
      const sup = await supplier();
      const product = await fx.newProduct({ stock: { [state.centralId]: 1 } });
      const draft = await buyer().orders.create({ supplierId: sup.id, currency: 'BOB', branchId: state.branchId, expectedAt: tomorrow(), lines: [{ productId: product.id, quantity: 10, unitCost: '1.0000' }] });
      const approved = await buyer().lifecycle.submit(draft.id, draft.updatedAt);
      const sent = await buyer().sending.send(approved.id, { via: 'PRINT', expectedUpdatedAt: approved.updatedAt });
      await accountant().invoiceRegistration.create(await write({ supplierId: sup.id, purchaseOrderId: sent.id, invoiceNumber: 'P-1' }));
      expect((await buyer().orders.detail(sent.id)).status).toBe('SENT');
      // the receipt brings the whole order, which is invoiced already: it becomes INVOICED instead of staying RECEIVED
      await warehouse().receiptConfirmation.create({ purchaseOrderId: sent.id, lines: [{ orderItemId: sent.lines[0].id, received: 10 }] });
      expect((await buyer().orders.detail(sent.id)).status).toBe('INVOICED');
    });

    it('prefills the form from a receipt or an order', async () => {
      const sup = await supplier();
      const { order, receipt } = await receivedOrder(sup.id);
      const fromReceipt = await accountant().invoices.formContext({ receiptId: receipt.id });
      expect(fromReceipt).toMatchObject({ currency: 'BOB', suggestedTotal: '100.00', receipt: { id: receipt.id }, order: { id: order.id }, supplier: { id: sup.id } });
      expect(await accountant().invoices.formContext({ orderId: order.id })).toMatchObject({ suggestedTotal: '100.00', receipt: null });
      expect(await accountant().invoices.formContext({})).toMatchObject({ supplier: null, usdExchangeRate: '6.9600' });
      await expect(codeOf(accountant().invoices.formContext({ receiptId: '00000000-0000-7000-8000-000000000000' }))).resolves.toBe('GOODS_RECEIPT_NOT_FOUND');
    });
  });

  describe('observed NIT (HU-COM-19)', () => {
    it('keeps the invoice OBSERVED with credit 0 and an OBSERVED entry, and it can still be saved', async () => {
      const observed = await supplier({ nit: UNKNOWN_NIT, nitStatus: 'OBSERVED' });
      const invoice = await accountant().invoiceRegistration.create(await write({ supplierId: observed.id }));
      expect(invoice).toMatchObject({ status: 'OBSERVED', vatCredit: '0.00', withVatCredit: true, canFixNit: true, balance: '4800.00' });
      expect(invoice.book).toMatchObject({ status: 'OBSERVED', vatCredit: '0.00' });
      expect(await state.base.purchaseBookEntry.findFirstOrThrow({ where: { purchaseInvoiceId: invoice.id } })).toMatchObject({ status: 'OBSERVED', observation: expect.any(String) });
    });

    it('"Corregir NIT" with a NIT the SIN knows registers the invoice, validates the entry and gives the credit that was asked for', async () => {
      const observed = await supplier({ nit: UNKNOWN_NIT, nitStatus: 'OBSERVED' });
      const withCredit = await accountant().invoiceRegistration.create(await write({ supplierId: observed.id, invoiceNumber: 'A-1' }));
      const result = await accountant().invoiceRegistration.verifyNit(withCredit.id, { nit: knownNit(90) });
      expect(result.verified).toBe(true);
      expect(result.invoice).toMatchObject({ status: 'REGISTERED', vatCredit: '624.00', canFixNit: false });
      expect(result.invoice.book).toMatchObject({ status: 'VALID', vatCredit: '624.00' });
      expect(result.invoice.supplier).toMatchObject({ nit: knownNit(90), nitStatus: 'VERIFIED' });
      const entry = await state.base.purchaseBookEntry.findFirstOrThrow({ where: { purchaseInvoiceId: withCredit.id } });
      expect(entry).toMatchObject({ status: 'VALID', observation: null, supplierNit: knownNit(90) });
      expect(entry.nitVerifiedAt).not.toBeNull();
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'purchasing.invoice.fix-nit', entityId: withCredit.id } })).toBe(1);
    });

    it('gives no credit when none was asked for, stays observed while the SIN does not know the NIT, and only an observed invoice is fixed', async () => {
      const observed = await supplier({ nit: UNKNOWN_NIT, nitStatus: 'OBSERVED' });
      const noCredit = await accountant().invoiceRegistration.create(await write({ supplierId: observed.id, withVatCredit: false, invoiceNumber: 'B-1' }));
      const still = await accountant().invoiceRegistration.verifyNit(noCredit.id, {});
      expect(still).toMatchObject({ verified: false, invoice: { status: 'OBSERVED' } });
      const fixed = await accountant().invoiceRegistration.verifyNit(noCredit.id, { nit: knownNit(91) });
      expect(fixed.invoice).toMatchObject({ status: 'REGISTERED', vatCredit: '0.00' });
      await expect(codeOf(accountant().invoiceRegistration.verifyNit(noCredit.id, {}))).resolves.toBe('PURCHASE_INVOICE_NOT_OBSERVED');
      await expect(codeOf(accountant().invoiceRegistration.verifyNit(noCredit.id, { nit: '12' }))).resolves.toBe('PURCHASE_INVOICE_NOT_OBSERVED');
    });

    it('refuses an invalid or repeated corrected NIT, and a closed period', async () => {
      const taken = await supplier();
      const observed = await supplier({ nit: UNKNOWN_NIT, nitStatus: 'OBSERVED' });
      const invoice = await accountant().invoiceRegistration.create(await write({ supplierId: observed.id, invoiceNumber: 'C-1' }));
      await expect(codeOf(accountant().invoiceRegistration.verifyNit(invoice.id, { nit: 'abc' }))).resolves.toBe('SUPPLIER_NIT_INVALID');
      await expect(codeOf(accountant().invoiceRegistration.verifyNit(invoice.id, { nit: taken.nit }))).resolves.toBe('SUPPLIER_NIT_DUPLICATE');
      await closePeriod(today().slice(0, 7));
      await expect(codeOf(accountant().invoiceRegistration.verifyNit(invoice.id, { nit: knownNit(92) }))).resolves.toBe('PERIOD_CLOSED');
      expect((await accountant().invoices.detail(invoice.id)).status).toBe('OBSERVED');
      expect((await accountant().invoices.detail(invoice.id)).canFixNit).toBe(false);
    });

    it('is synced by the verification of its entry in the VAT book of the invoicing module', async () => {
      const observed = await supplier({ nit: knownNit(93), nitStatus: 'OBSERVED' });
      const invoice = await accountant().invoiceRegistration.create(await write({ supplierId: observed.id, invoiceNumber: 'D-1' }));
      expect(invoice.status).toBe('OBSERVED');
      const entry = await state.base.purchaseBookEntry.findFirstOrThrow({ where: { purchaseInvoiceId: invoice.id } });
      const result = await accountant().vatBooks.verifyPurchaseNit(entry.id, {});
      expect(result.valid).toBe(true);
      const after = await accountant().invoices.detail(invoice.id);
      expect(after).toMatchObject({ status: 'REGISTERED', vatCredit: '624.00' });
      expect((await state.base.purchaseBookEntry.findFirstOrThrow({ where: { id: entry.id } })).vatCredit.toFixed(2)).toBe('624.00');
    });
  });

  describe('list, detail and export (HU-COM-18)', () => {
    it('lists the invoices with the total per currency, how many are observed, and the filters', async () => {
      const a = await supplier({ name: 'Andina' });
      const b = await supplier({ name: 'Boliviana', nit: UNKNOWN_NIT, nitStatus: 'OBSERVED' });
      const c = await supplier({ name: 'Cóndor', origin: 'FOREIGN', nit: null, nitStatus: 'NOT_APPLICABLE', currency: 'USD' });
      await accountant().invoiceRegistration.create(await write({ supplierId: a.id, invoiceNumber: 'N-1', date: '2026-10-13', total: '1000.00' }));
      await accountant().invoiceRegistration.create(await write({ supplierId: b.id, invoiceNumber: 'N-2', date: '2026-11-02', total: '500.50' }));
      await accountant().invoiceRegistration.create(await write({ supplierId: c.id, invoiceNumber: 'N-3', date: '2026-11-03', currency: 'USD', total: '300.00', authorizationCode: null }));
      await accountant().invoiceRegistration.create(await write({ supplierId: a.id, invoiceNumber: 'N-4', date: '2026-11-04', total: '99.00', draft: true }));

      const all = await accountant().invoices.list({});
      expect(all).toMatchObject({ total: 4, observedCount: 1, empty: false });
      // the draft is listed but owes nothing
      expect(all.totals).toEqual({ BOB: '1500.50', USD: '300.00' });
      expect(all.items.map((item) => item.invoiceNumber)).toEqual(['N-4', 'N-3', 'N-2', 'N-1']);

      expect((await accountant().invoices.list({ q: 'bolivi' })).items.map((item) => item.invoiceNumber)).toEqual(['N-2']);
      expect((await accountant().invoices.list({ q: 'N-3' })).items.map((item) => item.invoiceNumber)).toEqual(['N-3']);
      expect((await accountant().invoices.list({ supplierId: a.id })).total).toBe(2);
      expect((await accountant().invoices.list({ period: '2026-10' })).items.map((item) => item.invoiceNumber)).toEqual(['N-1']);
      expect((await accountant().invoices.list({ status: 'OBSERVED' })).items.map((item) => item.invoiceNumber)).toEqual(['N-2']);
      expect(await accountant().invoices.list({ period: '2026-11', status: 'OBSERVED' })).toMatchObject({ total: 1, observedCount: 1 });
      await expect(codeOf(accountant().invoices.list({ period: '2026-13' }))).resolves.toBe('INVALID_FILTER');
      expect(await accountant().invoices.list({ q: 'zzz' })).toMatchObject({ total: 0, empty: false });
    });

    it('is empty only when the company has no invoice, and hides the invoices of another company', async () => {
      expect((await accountant().invoices.list({})).empty).toBe(true);
      const invoice = await accountant().invoiceRegistration.create(await write());
      const theirs = fx.as(state.other, { companyId: state.otherCompanyId });
      expect(await theirs.invoices.list({})).toMatchObject({ total: 0, empty: true });
      await expect(codeOf(theirs.invoices.detail(invoice.id))).resolves.toBe('PURCHASE_INVOICE_NOT_FOUND');
      fx.useCompany(state.companyId);
    });

    it('exports the filtered list as an XLSX and audits it', async () => {
      await accountant().invoiceRegistration.create(await write({ invoiceNumber: '=SUM(A1)' }));
      const file = await accountant().invoiceExport.export({ status: 'REGISTERED' });
      expect(file.filename).toBe('facturas-de-compra.xlsx');
      expect(file.contentType).toContain('spreadsheetml');
      expect(file.content.subarray(0, 2).toString()).toBe('PK');
      const audit = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'purchasing.invoice.export' } });
      expect(audit.after).toMatchObject({ rows: 1, filters: { status: 'REGISTERED' } });
    });
  });
});
