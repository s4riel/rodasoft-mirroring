/**
 * Integration test of the entries of the taxes (HU-CON-25, 26, 27) against the real Postgres: the settlement of a filed F-200 and F-400, its mirror when the return is
 * reopened, the payment of a return, the IUE provision, the supplier payment with the withholding of a purchase without invoice (taken out, or assumed by the company),
 * every event booking once, a missing account parking the event, and the e-mail reminder of the due dates (once per obligation and recipient).
 */
import { cleanup as baseCleanup, entriesOf, isBalancedEntry, linesByRole, nextOutbox, prisma, seed, service, today, type Seed } from './accounting-posting.int-fixture';
import { TaxReminderService } from './tax-reminder.service';
import type { PrismaService } from '../common/prisma.service';

const handle = (s: Seed, event: string, payload: Record<string, unknown>, outbox: string | null = nextOutbox()) => service.handle(event, s.company.id, outbox, payload);
const reminder = new TaxReminderService(prisma as unknown as PrismaService);
const dayDate = () => new Date(`${today()}T00:00:00.000Z`);
let seq = 0;

/** The roles the taxes add to the posting fixture. */
async function taxRoles(s: Seed, skip: string[] = []) {
  const roles: [string, string, 'LIABILITY' | 'EXPENSE' | 'ASSET', 'CREDIT' | 'DEBIT'][] = [
    ['vat.payable', '2.1.2.06', 'LIABILITY', 'CREDIT'],
    ['withholdings.payable', '2.1.2.07', 'LIABILITY', 'CREDIT'],
    ['withholdings.assumed', '5.2.4.03', 'EXPENSE', 'DEBIT'],
    ['iue.receivable', '1.1.2.04', 'ASSET', 'DEBIT'],
    ['iue.payable', '2.1.2.03', 'LIABILITY', 'CREDIT'],
    ['iue.expense', '5.2.4.02', 'EXPENSE', 'DEBIT'],
    ['iue.compensation', '5.2.4.04', 'EXPENSE', 'DEBIT'],
  ];
  for (const [role, code, type, nature] of roles.filter(([role]) => !skip.includes(role))) {
    const account = await prisma.account.create({ data: { companyId: s.company.id, code, name: role, level: 4, type, nature } });
    s.accounts.set(role, account.id);
    await prisma.accountMapping.create({ data: { companyId: s.company.id, role, accountId: account.id } });
  }
}

async function taxReturn(s: Seed, over: Record<string, unknown> = {}) {
  return prisma.taxReturn.create({
    data: { companyId: s.company.id, form: 'F200', period: today().slice(0, 7), status: 'FILED', filingCycle: 1, filedAt: new Date(), filedOn: dayDate(), amountToPay: '65.00', figures: { fiscalDebit: '130.00', creditUsed: '65.00', toPay: '65.00' }, ...over } as never,
  });
}

/** A purchase without invoice and the payment that pays it, with its withholding. */
async function withholdingPayment(s: Seed, grossedUp: boolean) {
  seq += 1;
  const supplier = await prisma.supplier.create({ data: { companyId: s.company.id, code: `PR-W${seq}`, name: 'Proveedor sin factura', origin: 'DOMESTIC', nit: `9${seq}`, nitStatus: 'VERIFIED', currency: 'BOB', paymentTermDays: 30, createdById: s.user.id } });
  const invoice = await prisma.purchaseInvoice.create({
    data: {
      companyId: s.company.id, supplierId: supplier.id, invoiceNumber: `RC-${seq}`, date: dayDate(), currency: 'BOB', exchangeRate: '1.0000', total: '1000.00', withVatCredit: false, vatCredit: '0.00',
      status: 'REGISTERED', dueDate: dayDate(), paymentTermDays: 30, registeredAt: new Date(), createdById: s.user.id, documentKind: 'NO_INVOICE', withholdingKind: 'GOODS',
    } as never,
  });
  const account = await prisma.paymentAccount.create({ data: { companyId: s.company.id, name: 'Cuenta', bankName: 'Banco', accountNumber: `10${seq}`, currency: 'BOB' } });
  const payment = await prisma.supplierPayment.create({
    data: {
      companyId: s.company.id, number: `PG-W${seq}`, supplierId: supplier.id, date: dayDate(), currency: 'BOB', exchangeRate: '1.0000', paymentAccountId: account.id, method: 'TRANSFER', total: '1000.00', status: 'PAID',
      paidAt: new Date(), paidById: s.user.id, createdById: s.user.id, allocations: { create: [{ companyId: s.company.id, invoiceId: invoice.id, amount: '1000.00' }] },
    },
  });
  await prisma.withholding.create({
    data: grossedUp
      ? { companyId: s.company.id, number: `RT-W${seq}`, paymentId: payment.id, invoiceId: invoice.id, kind: 'GOODS', base: '1086.96', iueAmount: '54.35', itAmount: '32.61', iueRate: '5.00', itRate: '3.00', grossedUp: true }
      : { companyId: s.company.id, number: `RT-W${seq}`, paymentId: payment.id, invoiceId: invoice.id, kind: 'GOODS', base: '1000.00', iueAmount: '50.00', itAmount: '30.00', iueRate: '5.00', itRate: '3.00', grossedUp: false },
  });
  return { payment, account };
}

describe('Tax entries (integration, real Postgres)', () => {
  afterAll(async () => {
    await prisma.taxReminder.deleteMany({});
    await baseCleanup();
  });

  it('settles the IVA of a filed F-200 once, dated the last day of its month', async () => {
    const s = await seed('tx1');
    await taxRoles(s);
    const row = await taxReturn(s);
    const id = nextOutbox();
    expect((await handle(s, 'tax-return.filed', { returnId: row.id, cycle: 1 }, id)).status).toBe('POSTED');
    expect((await handle(s, 'tax-return.filed', { returnId: row.id, cycle: 1 }, id)).status).toBe('ALREADY_POSTED');
    const entries = await entriesOf(s);
    expect(entries).toHaveLength(1);
    expect(isBalancedEntry(entries[0])).toBe(true);
    expect(linesByRole(s, entries[0])).toEqual({ 'vat.debit': { debit: '130.00', credit: '0.00' }, 'vat.credit': { debit: '0.00', credit: '65.00' }, 'vat.payable': { debit: '0.00', credit: '65.00' } });
    expect(entries[0]).toMatchObject({ sourceType: 'TAX_RETURN', sourceEvent: 'tax-return.filed:1' });
    expect(entries[0]?.date.toISOString().slice(0, 10)).toBe(`${today().slice(0, 7)}-${String(new Date(Number(today().slice(0, 4)), Number(today().slice(5, 7)), 0).getDate())}`);
  });

  it('mirrors the settlement when the return is reopened, and books it again under a new cycle', async () => {
    const s = await seed('tx2');
    await taxRoles(s);
    const row = await taxReturn(s);
    await handle(s, 'tax-return.filed', { returnId: row.id, cycle: 1 });
    expect((await handle(s, 'tax-return.reopened', { returnId: row.id, cycle: 1 })).status).toBe('POSTED');
    await handle(s, 'tax-return.filed', { returnId: row.id, cycle: 2 });
    const entries = await entriesOf(s);
    expect(entries).toHaveLength(3);
    expect(entries.every(isBalancedEntry)).toBe(true);
    expect(linesByRole(s, entries[1])['vat.debit']).toEqual({ debit: '0.00', credit: '130.00' });
  });

  it('settles the IT against the IUE credit', async () => {
    const s = await seed('tx3');
    await taxRoles(s);
    const row = await taxReturn(s, { form: 'F400', figures: { itDue: '300.00', iueCompensated: '100.00', toPay: '200.00' }, amountToPay: '200.00' });
    expect((await handle(s, 'tax-return.filed', { returnId: row.id, cycle: 1 })).status).toBe('POSTED');
    expect(linesByRole(s, (await entriesOf(s))[0])).toEqual({ 'it.payable': { debit: '100.00', credit: '0.00' }, 'iue.receivable': { debit: '0.00', credit: '100.00' } });
  });

  it('books the payment of a return from its bank account, and the IUE paid becomes credit', async () => {
    const s = await seed('tx4');
    await taxRoles(s);
    const account = await prisma.paymentAccount.create({ data: { companyId: s.company.id, name: 'Cuenta', bankName: 'Banco', accountNumber: '10000', currency: 'BOB' } });
    const vat = await taxReturn(s, { status: 'PAID', paidOn: dayDate(), paidAt: new Date(), paidAmount: '65.00', paymentAccountId: account.id });
    expect((await handle(s, 'tax-return.paid', { returnId: vat.id })).status).toBe('POSTED');
    const iue = await taxReturn(s, { form: 'F500', period: today().slice(0, 4), status: 'PAID', paidOn: dayDate(), paidAt: new Date(), paidAmount: '250.00', amountToPay: '250.00', paymentAccountId: account.id });
    expect((await handle(s, 'tax-return.paid', { returnId: iue.id })).status).toBe('POSTED');
    const [first, second] = await entriesOf(s);
    expect(linesByRole(s, first)['vat.payable']).toEqual({ debit: '65.00', credit: '0.00' });
    expect(first?.lines.some((line) => line.bankAccountId === account.id && line.credit.toFixed(2) === '65.00')).toBe(true);
    expect(linesByRole(s, second)).toMatchObject({ 'iue.payable': { debit: '250.00', credit: '0.00' }, 'iue.receivable': { debit: '250.00', credit: '0.00' }, 'iue.compensation': { debit: '0.00', credit: '250.00' } });
  });

  it('books the provision of the IUE on the last day of the fiscal year', async () => {
    const s = await seed('tx5');
    await taxRoles(s);
    const year = today().slice(0, 4);
    if (today().slice(5, 7) !== '12') {
      const fiscalYear = await prisma.fiscalYear.findFirstOrThrow({ where: { companyId: s.company.id } });
      await prisma.accountingPeriod.create({ data: { companyId: s.company.id, fiscalYearId: fiscalYear.id, period: `${year}-12`, startDate: new Date(`${year}-12-01`), endDate: new Date(`${year}-12-31`) } });
    }
    const row = await taxReturn(s, { form: 'F500', period: today().slice(0, 4), status: 'DRAFT', filingCycle: 0, provisionAmount: '250.00', provisionedAt: new Date(), figures: { iue: '250.00' } });
    expect((await handle(s, 'iue.provisioned', { returnId: row.id })).status).toBe('POSTED');
    const entry = (await entriesOf(s))[0];
    expect(linesByRole(s, entry)).toEqual({ 'iue.expense': { debit: '250.00', credit: '0.00' }, 'iue.payable': { debit: '0.00', credit: '250.00' } });
    expect(entry?.date.toISOString().slice(0, 10)).toBe(`${today().slice(0, 4)}-12-31`);
  });

  it('parks the event when the account of the role is missing', async () => {
    const s = await seed('tx6');
    await taxRoles(s, ['vat.payable']);
    const row = await taxReturn(s);
    const outcome = await handle(s, 'tax-return.filed', { returnId: row.id, cycle: 1 });
    expect(outcome.status).toBe('PENDING');
    expect(await entriesOf(s)).toHaveLength(0);
  });

  it('pays a supplier without invoice net of the withholding', async () => {
    const s = await seed('tx7');
    await taxRoles(s);
    const { payment } = await withholdingPayment(s, false);
    expect((await handle(s, 'supplier-payment.paid', { paymentId: payment.id })).status).toBe('POSTED');
    const entry = (await entriesOf(s))[0];
    expect(isBalancedEntry(entry)).toBe(true);
    expect(linesByRole(s, entry)).toMatchObject({ 'ap.suppliers': { debit: '1000.00', credit: '0.00' }, 'withholdings.payable': { debit: '0.00', credit: '80.00' }, 'bank.bob': { debit: '0.00', credit: '920.00' } });
  });

  it('pays the whole amount when the company assumes the withholding, and books the tax as an expense', async () => {
    const s = await seed('tx8');
    await taxRoles(s);
    const { payment } = await withholdingPayment(s, true);
    expect((await handle(s, 'supplier-payment.paid', { paymentId: payment.id })).status).toBe('POSTED');
    const entry = (await entriesOf(s))[0];
    expect(isBalancedEntry(entry)).toBe(true);
    expect(linesByRole(s, entry)).toMatchObject({ 'ap.suppliers': { debit: '1000.00', credit: '0.00' }, 'withholdings.assumed': { debit: '86.96', credit: '0.00' }, 'withholdings.payable': { debit: '0.00', credit: '86.96' }, 'bank.bob': { debit: '0.00', credit: '1000.00' } });
  });

  describe('reminder', () => {
    // 17 Nov 2026, 11:00 in La Paz: the obligations of October fall on the 18th for a NIT ending in 5 (13 + 5)
    const NOW = new Date('2026-11-17T15:00:00Z');

    async function manager(s: Seed) {
      await prisma.permission.upsert({ where: { key: 'accounting.taxes.manage' }, create: { key: 'accounting.taxes.manage', description: 'Gestionar impuestos', module: 'accounting' }, update: {} });
      const role = await prisma.role.create({ data: { companyId: s.company.id, key: 'tax-manager', name: 'Contador' } });
      await prisma.rolePermission.create({ data: { roleId: role.id, permissionKey: 'accounting.taxes.manage' } });
      const plain = await prisma.role.create({ data: { companyId: s.company.id, key: 'plain', name: 'Cajero' } });
      const other = await prisma.user.create({ data: { email: `tax-other-${s.company.slug}@test.local`, name: 'Sin permiso', passwordHash: 'x' } });
      await prisma.membership.create({ data: { companyId: s.company.id, userId: s.user.id, roleId: role.id } });
      await prisma.membership.create({ data: { companyId: s.company.id, userId: other.id, roleId: plain.id } });
      return other;
    }

    afterAll(async () => {
      await prisma.membership.deleteMany({ where: { company: { slug: { startsWith: 'acc-rm' } } } });
      await prisma.role.deleteMany({ where: { company: { slug: { startsWith: 'acc-rm' } } } });
      await prisma.user.deleteMany({ where: { email: { startsWith: 'tax-other-' } } });
    });

    it('writes one e-mail per due obligation and user who can manage taxes, once', async () => {
      const s = await seed('rm5'); // the NIT ends in 5: due on the 18th
      await manager(s);
      await reminder.remindDue(NOW);
      const first = await prisma.outboxEvent.findMany({ where: { companyId: s.company.id, type: 'tax.reminder' } });
      expect(first.length).toBeGreaterThan(0);
      expect(new Set(first.map((event) => (event.payload as { email: string }).email))).toEqual(new Set([s.user.email]));
      expect(first.every((event) => (event.payload as { dueDate: string }).dueDate === '2026-11-18')).toBe(true);
      await reminder.remindDue(NOW);
      expect(await prisma.outboxEvent.count({ where: { companyId: s.company.id, type: 'tax.reminder' } })).toBe(first.length);
      expect(await prisma.taxReminder.count({ where: { companyId: s.company.id } })).toBe(first.length);
    });

    it('does not remind an obligation that is already filed, nor one that is far away', async () => {
      const s = await seed('rm6');
      await manager(s);
      await prisma.taxReturn.create({ data: { companyId: s.company.id, form: 'F200', period: '2026-10', status: 'FILED', filingCycle: 1, filedAt: new Date() } as never });
      await reminder.remindDue(NOW);
      const forms = (await prisma.taxReminder.findMany({ where: { companyId: s.company.id } })).map((row) => row.form).sort();
      expect(forms).not.toContain('F200');
      // ten days before the due date nothing more is reminded
      await reminder.remindDue(new Date('2026-11-08T15:00:00Z'));
      expect(await prisma.taxReminder.count({ where: { companyId: s.company.id, period: '2026-10' } })).toBe(forms.length);
    });
  });
});
