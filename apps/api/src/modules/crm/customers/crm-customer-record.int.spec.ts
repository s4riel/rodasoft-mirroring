/**
 * Integration test of the customer record of the CRM (HU-CRM-05, 07, 08, 12) against the real Postgres: the contacts and their single primary,
 * the credit conditions with their audit and DB checks, the 360° overview and history, the files and the Excel import.
 */
import { addDaysToDay, laPazToday } from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { randomUUID } from 'node:crypto';
import { codeOf, type Caller } from '../../sales/pos/pos.int-fixture';
import { createCrmFixture, SELLER_PERMISSIONS } from '../crm.int-fixture';

const fx = createCrmFixture('crmrec');
const { state } = fx;

let seller: Caller;
const manager = () => fx.crm(state.cashier);
const asSeller = () => fx.crm(seller, SELLER_PERMISSIONS);
const today = () => laPazToday(new Date());

/** An .xlsx as the importer reads it. */
async function sheet(rows: string[][], head = ['Razón social', 'NIT', 'Sector', 'Vendedor (correo)', 'Ciudad', 'Dirección', 'Correo', 'Teléfono']) {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Clientes');
  worksheet.addRow(head);
  for (const row of rows) worksheet.addRow(row);
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  return { buffer, size: buffer.length, originalname: 'clientes.xlsx' };
}

describe('CRM customer record (integration, real Postgres)', () => {
  beforeAll(async () => {
    await fx.setup();
    seller = await fx.newSeller('rec-seller');
  });
  afterAll(() => fx.teardown());
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(() => fx.cleanCustomers());

  describe('contacts (HU-CRM-07)', () => {
    const contact = (over: Record<string, unknown> = {}) => ({ name: 'Ana Rojas', role: 'Compras', phone: '71234567', whatsapp: '71234567', email: 'ana@minera.com', ...over }) as never;

    it('saves every field and makes the first contact the primary one', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const created = await manager().contacts.create(customer.id, contact({ note: 'Llamar por la mañana' }));
      expect(created).toMatchObject({ name: 'Ana Rojas', role: 'Compras', phone: '71234567', whatsapp: '71234567', email: 'ana@minera.com', note: 'Llamar por la mañana', isPrimary: true });
    });

    it('setting another primary clears the first one in the same transaction', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const first = await manager().contacts.create(customer.id, contact());
      const second = await manager().contacts.create(customer.id, contact({ name: 'Beto Gómez', isPrimary: true }));
      const list = await manager().contacts.list(customer.id);
      expect(list.filter((item) => item.isPrimary).map((item) => item.id)).toEqual([second.id]);
      await manager().contacts.setPrimary(customer.id, first.id);
      expect((await manager().contacts.list(customer.id)).filter((item) => item.isPrimary).map((item) => item.id)).toEqual([first.id]);
    });

    it('never leaves two primaries, whatever the order of parallel requests', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const created = await Promise.all(Array.from({ length: 3 }, (_, i) => manager().contacts.create(customer.id, contact({ name: `C${i}`, isPrimary: true }))));
      // each waiting request holds a pool connection while it waits for the customer row lock: three is enough to race and fits the small pool of CI
      expect(created).toHaveLength(3);
      expect(await state.base.customerContact.count({ where: { customerId: customer.id, isPrimary: true } })).toBe(1);
      // the requests wait on each other's row lock, which outlasts jest's 5 s default on the small CI runner
    }, 30_000);

    it('the database refuses a second primary on its own', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      await state.base.customerContact.create({ data: { companyId: state.companyId, customerId: customer.id, name: 'A', isPrimary: true } });
      await expect(state.base.customerContact.create({ data: { companyId: state.companyId, customerId: customer.id, name: 'B', isPrimary: true } })).rejects.toThrow();
    });

    it('deleting the primary promotes the oldest of the others', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const first = await manager().contacts.create(customer.id, contact({ name: 'Primero' }));
      const second = await manager().contacts.create(customer.id, contact({ name: 'Segundo' }));
      await manager().contacts.create(customer.id, contact({ name: 'Tercero' }));
      await manager().contacts.remove(customer.id, first.id);
      const list = await manager().contacts.list(customer.id);
      expect(list.map((item) => [item.name, item.isPrimary])).toEqual([['Segundo', true], ['Tercero', false]]);
      expect(list[0]?.id).toBe(second.id);
    });

    it('edits a contact and refuses one of another customer', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const other = await fx.newCustomer({ name: 'Agro' });
      const created = await manager().contacts.create(customer.id, contact());
      expect((await manager().contacts.update(customer.id, created.id, contact({ role: 'Gerente' }))).role).toBe('Gerente');
      expect(await codeOf(manager().contacts.update(other.id, created.id, contact()))).toBe('CONTACT_NOT_FOUND');
    });
  });

  describe('credit conditions (HU-CRM-05)', () => {
    const credit = (over: Record<string, unknown> = {}) => ({ mode: 'DAYS', termDays: 30, discountType: 'PERCENT', discountValue: '5', reason: 'Cliente antiguo', ...over }) as never;

    it('sets the term in days and the discount, and audits the change with its reason', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const saved = await manager().credit.set(customer.id, credit());
      expect(saved).toMatchObject({ creditEnabled: true, creditTermDays: 30, creditUntil: null, discount: { type: 'PERCENT', value: '5.00' } });
      const log = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'crm.customer.credit' } });
      expect(log.userId).toBe(state.cashier.userId);
      expect(log.before).toMatchObject({ creditEnabled: false, creditTermDays: null });
      expect(log.after).toMatchObject({ creditEnabled: true, creditTermDays: 30, reason: 'Cliente antiguo' });
    });

    it('sets a limit date instead of the days', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const until = addDaysToDay(today(), 20);
      const saved = await manager().credit.set(customer.id, credit({ mode: 'UNTIL', until, termDays: null }));
      expect(saved).toMatchObject({ creditEnabled: true, creditTermDays: null, creditUntil: until });
    });

    it('goes back to cash, clearing the term', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      await manager().credit.set(customer.id, credit());
      const saved = await manager().credit.set(customer.id, credit({ mode: 'CASH', termDays: null, discountType: 'NONE', discountValue: '0' }));
      expect(saved).toMatchObject({ creditEnabled: false, creditTermDays: null, creditUntil: null });
    });

    it.each([
      ['no reason', { reason: '' }, 'CREDIT_REASON_REQUIRED'],
      ['0 days', { termDays: 0 }, 'CREDIT_TERM_INVALID'],
      ['366 days', { termDays: 366 }, 'CREDIT_TERM_INVALID'],
      ['a limit date that is today', { mode: 'UNTIL', until: laPazToday(new Date()), termDays: null }, 'CREDIT_UNTIL_PAST'],
      ['a limit date that is not a day', { mode: 'UNTIL', until: '2026-02-31', termDays: null }, 'CREDIT_TERM_INVALID'],
      ['a 120 % discount', { discountValue: '120' }, 'INVALID_DISCOUNT'],
    ])('refuses %s', async (_label, over, code) => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      expect(await codeOf(manager().credit.set(customer.id, credit(over)))).toBe(code);
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'crm.customer.credit' } })).toBe(0);
    });

    it('the database keeps credit and its term together', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      await expect(state.base.customer.update({ where: { id: customer.id }, data: { creditEnabled: true } })).rejects.toThrow();
      await expect(
        state.base.customer.update({ where: { id: customer.id }, data: { creditEnabled: true, creditTermDays: 30, creditUntil: new Date(`${addDaysToDay(today(), 5)}T00:00:00.000Z`) } }),
      ).rejects.toThrow();
      await expect(state.base.customer.update({ where: { id: customer.id }, data: { creditEnabled: true, creditTermDays: 400 } })).rejects.toThrow();
    });

    it('the credit list shows the term, discount and status, and filters', async () => {
      await fx.newCustomer({ name: 'Con crédito', creditEnabled: true, creditTermDays: 15 });
      await fx.newCustomer({ name: 'Al contado' });
      const all = await manager().credit.list({});
      expect(all.items.map((item) => [item.name, item.creditStatus])).toEqual([
        ['Con crédito', 'UP_TO_DATE'],
        ['Al contado', 'CASH'],
      ]);
      expect((await manager().credit.list({ status: 'CASH' })).items.map((item) => item.name)).toEqual(['Al contado']);
      expect((await manager().credit.list({ term: '15' })).items.map((item) => item.name)).toEqual(['Con crédito']);
      expect((await manager().exporter.exportCredits({})).filename).toBe('creditos.xlsx');
    });
  });

  describe('the 360° view (HU-CRM-08)', () => {
    it('adds the year purchases net of returns, the balance and the next due day', async () => {
      const customer = await fx.newCustomer({ name: 'Minera', creditEnabled: true, creditTermDays: 30 });
      const product = await fx.newProduct({ price: '100.00', stock: { [state.centralId]: 20 } });
      const cashier = fx.as(state.cashier);
      await cashier.checkout.addItem({ productId: product.id, quantity: 2 });
      await cashier.checkout.setCustomer(customer.id);
      const { total } = await cashier.payment.pay();
      const { sale } = await cashier.payment.complete({ payments: [{ method: 'CREDIT', termDays: 10 }], expectedTotal: total, idempotencyKey: randomUUID() });

      const overview = await manager().overview.overview(customer.id);
      expect(overview).toMatchObject({ purchasesYear: '200.00', balance: '200.00', overdue: '0.00', openCreditSales: 1, creditStatus: 'UP_TO_DATE', nextDueDay: addDaysToDay(today(), 10), term: { kind: 'DAYS', days: 30 } });
      expect(overview.lastPurchaseDay).toBe(today());
      expect(overview.recentDocuments.some((item) => item.kind === 'SALE' && item.id === sale.saleId)).toBe(true);
    });

    it('pages the sales, invoices and quotes of the customer, newest first', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const product = await fx.newProduct({ price: '50.00', stock: { [state.centralId]: 20 } });
      const cashier = fx.as(state.cashier);
      await cashier.checkout.addItem({ productId: product.id, quantity: 1 });
      await cashier.checkout.setCustomer(customer.id);
      const { total } = await cashier.payment.pay();
      await cashier.payment.complete({ payments: [{ method: 'CASH', received: '100.00' }], expectedTotal: total, idempotencyKey: randomUUID() } as never);
      await state.base.quote.create({
        data: { companyId: state.companyId, number: `COT-${randomUUID().slice(0, 6)}`, customerId: customer.id, validUntil: new Date(`${addDaysToDay(today(), 7)}T00:00:00.000Z`), subtotal: '50.00', total: '50.00', createdById: state.cashier.userId },
      });
      const history = await manager().overview.history(customer.id, { page: 1, pageSize: 10 });
      expect(history.items.map((item) => item.kind).sort()).toEqual(['INVOICE', 'QUOTE', 'SALE']);
      expect(history.total).toBe(3);
      expect((await manager().overview.history(customer.id, { page: 1, pageSize: 1 })).items).toHaveLength(1);
    });

    it('does not show the record to a seller who cannot see the customer', async () => {
      await state.base.companySetting.create({ data: { companyId: state.companyId, key: 'crm.visibility', value: 'OWN' } });
      const theirs = await fx.newCustomer({ name: 'Ajeno', assignedUserId: state.second.userId });
      expect(await codeOf(asSeller().overview.overview(theirs.id))).toBe('CUSTOMER_NOT_FOUND');
      expect(await codeOf(asSeller().contacts.list(theirs.id))).toBe('CUSTOMER_NOT_FOUND');
    });
  });

  describe('files', () => {
    const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(64, 1)]);

    it('uploads, downloads and removes a file, checking its content and auditing it', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      const uploaded = await manager().documents.upload(customer.id, { buffer: pdf, originalname: 'rut.pdf' }, 'RUT');
      expect(uploaded.name).toBe('RUT');
      expect((await manager().overview.overview(customer.id)).files.map((file) => file.name)).toEqual(['RUT']);
      const downloaded = await manager().documents.download(customer.id, uploaded.id);
      expect(downloaded.contentType).toBe('application/pdf');
      expect(downloaded.content.equals(pdf)).toBe(true);
      const key = (await state.base.customerDocument.findUniqueOrThrow({ where: { id: uploaded.id } })).fileKey;
      await manager().documents.remove(customer.id, uploaded.id);
      // the stored file goes too, not only the row
      expect(await fx.storage.read(key)).toBeNull();
      expect(await state.base.customerDocument.count({ where: { customerId: customer.id } })).toBe(0);
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: { startsWith: 'crm.customer.document' } } })).toBe(2);
    });

    it('refuses a file that is not what it says, and a missing one', async () => {
      const customer = await fx.newCustomer({ name: 'Minera' });
      expect(await codeOf(manager().documents.upload(customer.id, { buffer: Buffer.from('MZ not a pdf'), originalname: 'virus.pdf' }))).toBe('UNSUPPORTED_FILE_TYPE');
      expect(await codeOf(manager().documents.upload(customer.id, undefined))).toBe('FILE_REQUIRED');
    });
  });

  describe('Excel import (HU-CRM-12)', () => {
    it('gives a template with the columns', async () => {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load((await manager().importer.template()) as unknown as ArrayBuffer);
      expect((workbook.worksheets[0]?.getRow(1).values as string[]).filter(Boolean)).toEqual(['Razón social', 'NIT', 'Sector', 'Vendedor (correo)', 'Ciudad', 'Dirección', 'Correo', 'Teléfono']);
    });

    it('previews the valid rows and the error of each bad one', async () => {
      const mining = await fx.sector('Minería-imp');
      await fx.newCustomer({ name: 'Ya existe', documentNumber: '1111111111' });
      const file = await sheet([
        ['Minera Andina', '1023456018', mining.name, '', 'Oruro', '', '', ''],
        ['', '2023456018', '', '', '', '', '', ''],
        ['NIT malo', '12', '', '', '', '', '', ''],
        ['Repetido', '1023456018', '', '', '', '', '', ''],
        ['Existe', '1111111111', '', '', '', '', '', ''],
        ['Sector malo', '3023456018', 'Nada', '', '', '', '', ''],
      ]);
      const preview = await manager().importer.preview(file);
      expect(preview.summary).toEqual({ total: 6, valid: 1, withErrors: 5 });
      expect(preview.rows.map((row) => row.errors)).toEqual([[], ['NAME_REQUIRED'], ['NIT_INVALID'], ['DUPLICATE_IN_FILE'], ['CUSTOMER_EXISTS'], ['SECTOR_NOT_FOUND']]);
      expect(await state.base.customer.count({ where: { companyId: state.companyId } })).toBe(1);
    });

    it('imports the valid rows with codes, in one audited operation', async () => {
      const file = await sheet([
        ['Minera Andina', '1023456018', '', '', 'Oruro', '', 'a@minera.com', '71234567'],
        ['Mal NIT', '12', '', '', '', '', '', ''],
        ['Agro Valles', '2023456018', '', '', '', '', '', ''],
      ]);
      const result = await manager().importer.commit(file);
      expect(result).toEqual({ created: 2, skipped: 1, failed: [] });
      const stored = await state.base.customer.findMany({ where: { companyId: state.companyId }, orderBy: { code: 'asc' } });
      expect(stored.map((row) => [row.code, row.name])).toEqual([['CL-001', 'Minera Andina'], ['CL-002', 'Agro Valles']]);
      const log = await state.base.auditLog.findFirstOrThrow({ where: { companyId: state.companyId, action: 'crm.customer.import' } });
      expect(log.after).toMatchObject({ file: 'clientes.xlsx', created: 2, skipped: 1 });
    });

    it('imports a large file in one operation, every customer with its code and the importer as seller', async () => {
      const rows = Array.from({ length: 400 }, (_, i) => [`Cliente masivo ${i}`, `8${String(1000000 + i)}`, '', '', '', '', '', '']);
      const result = await manager().importer.commit(await sheet(rows));
      expect(result).toEqual({ created: 400, skipped: 0, failed: [] });
      const stored = await state.base.customer.findMany({ where: { companyId: state.companyId }, select: { code: true, assignedUserId: true } });
      expect(new Set(stored.map((row) => row.code)).size).toBe(400);
      expect(stored.every((row) => row.assignedUserId === state.cashier.userId)).toBe(true);
    }, 120_000);

    it('two parallel imports of the same NIT: one wins and the other row is reported', async () => {
      const file = await sheet([['Minera Andina', '1023456018', '', '', '', '', '', '']]);
      const results = await Promise.all([manager().importer.commit(file), manager().importer.commit(file)]);
      expect(results.map((result) => result.created).sort()).toEqual([0, 1]);
      expect(await state.base.customer.count({ where: { companyId: state.companyId } })).toBe(1);
      const loser = results.find((result) => result.created === 0);
      expect(loser?.skipped === 1 || loser?.failed.length === 1).toBe(true);
    });

    it('refuses a file that is not an xlsx and a sheet without the required columns', async () => {
      expect(await codeOf(manager().importer.preview({ buffer: Buffer.from('a,b'), size: 3, originalname: 'x.xlsx' }))).toBe('UNSUPPORTED_FILE_TYPE');
      const file = await sheet([['x']], ['Otra cosa']);
      expect(await codeOf(manager().importer.preview(file))).toBe('IMPORT_INVALID_TEMPLATE');
    });

    it('builds an error report with the problems of each failed row', async () => {
      const file = await sheet([['Minera', '1023456018', '', '', '', '', '', ''], ['', '12', '', '', '', '', '', '']]);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load((await manager().importer.errorReport(file)) as unknown as ArrayBuffer);
      const rows = workbook.worksheets[0]?.getSheetValues() as unknown[][];
      expect(rows).toHaveLength(3);
      expect(String(rows[2]?.[9] ?? '')).toContain('Falta la razón social');
    });
  });
});
