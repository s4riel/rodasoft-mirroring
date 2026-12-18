/**
 * Block D of the reports (HU-REP-03 purchasing, HU-REP-04 finance) · integration test against the real Postgres. Two companies, two branches,
 * tenant isolation, branch scope, costs hidden without `inventory.costs.view`, reconciliation with the owners (aging, block B/C sales and cost of
 * sales) and the cash flow counting each peso once. Creates throw-away companies and removes them at the end.
 */
import { PrismaClient } from '@prisma/client';
import { Decimal } from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../common/audit/audit.service';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { tenantExtension } from '../../common/prisma/tenant.extension';
import type { SettingsService } from '../../common/settings/settings.service';
import type { MembershipService } from '../access/membership.service';
import { ReceivablesService } from '../accounting/receivables/receivables.service';
import { PayablesService } from '../purchasing/payables/payables.service';
import { ReportExportService } from './common/report-export.service';
import { ReportReader } from './common/report-reader.service';
import { ReportScopeService } from './common/report-scope.service';
import { ReportTableExporter } from './common/report-table-exporter.service';
import { ReportUserService } from './common/report-user.service';
import { FinanceReportService } from './finance/finance-report.service';
import { InventoryReportService } from './inventory/inventory-report.service';
import { PurchasingReportService } from './purchasing/purchasing-report.service';
import { SalesReportService } from './sales/sales-report.service';

const run = randomUUID().slice(0, 8);

let current: string | null = null;
let membershipId: string | null = null;
class TestPrisma extends PrismaClient {
  readonly tenant = this.$extends(tenantExtension(() => current));
}
const base = new TestPrisma();
const prisma = base as unknown as PrismaService;
const cls = { get: (k: string) => (k === 'companyId' ? current : k === 'membershipId' ? membershipId : null) } as never;

const grants = new Map<string, string[]>();
const scopes = new Map<string, string[] | null>();
const membership = {
  permissions: async (id: string) => new Set(grants.get(id) ?? []),
  operableBranchIds: async (id: string) => (scopes.has(id) ? scopes.get(id) : []),
} as unknown as MembershipService;

const scopeService = new ReportScopeService(prisma, membership, cls);
const reader = new ReportReader(prisma, cls);
const users = new ReportUserService(cls, membership);
const audit = new AuditService(prisma, cls);
const sales = new SalesReportService(reader, scopeService, users);
const inventory = new InventoryReportService(reader, scopeService, users);
const receivables = new ReceivablesService(prisma, cls, audit);
const payables = new PayablesService(prisma, cls, { get: async () => 7 } as unknown as SettingsService);
const purchasing = new PurchasingReportService(reader, scopeService, users);
const finance = new FinanceReportService(reader, scopeService, users, sales, receivables, payables);
const exporter = new ReportTableExporter(new ReportExportService(audit, prisma), scopeService, cls);

/** An instant on a La Paz business day. */
const at = (day: string, hour = 12) => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00-04:00`);
const onDay = (day: string) => new Date(`${day}T00:00:00Z`);

interface Fixture {
  companyId: string;
  b0: string;
  b1: string;
  w0: string;
  w1: string;
  p1: string;
  p2: string;
  p3: string;
  u1: string;
  u2: string;
  shifts: Record<string, string>;
  sales: Record<string, string>;
  customer: string;
  supplier1: string;
  supplier2: string;
  account: string;
}

async function purgeMovements(companyId: string) {
  await base.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
    await tx.stockMovement.deleteMany({ where: { companyId } });
  });
}

async function movement(f: Fixture, m: { product: string; warehouse: string; type: 'INITIAL' | 'SALE' | 'RETURN'; quantity: number; balance: number; cost: string; at: Date; refType?: string; refId?: string }) {
  await base.stockMovement.create({
    data: { companyId: f.companyId, productId: m.product, warehouseId: m.warehouse, type: m.type, quantity: m.quantity, balanceAfter: m.balance, unitCost: m.cost, refType: m.refType, refId: m.refId, createdAt: m.at },
  });
}

interface SaleSpec {
  key: string;
  number: string;
  branch: string;
  warehouse: string;
  seller: string;
  status?: 'COMPLETED' | 'CANCELLED';
  customer?: string;
  total: string;
  at: Date;
  items: { product: string; qty: number; price: string }[];
  pay: { method: 'CASH' | 'QR' | 'CREDIT'; amount: string; change?: string }[];
}

async function sale(f: Fixture, s: SaleSpec) {
  const checkout = await base.posCheckout.create({ data: { companyId: f.companyId, cashierId: s.seller, shiftId: f.shifts[s.branch] as string, status: 'COMPLETED' } });
  const created = await base.sale.create({
    data: {
      checkoutId: checkout.id,
      shiftId: f.shifts[s.branch],
      companyId: f.companyId,
      number: s.number,
      branchId: s.branch,
      warehouseId: s.warehouse,
      status: s.status ?? 'COMPLETED',
      customerId: s.customer,
      subtotal: s.total,
      total: s.total,
      createdById: s.seller,
      createdAt: s.at,
      items: { create: s.items.map((i, index) => ({ companyId: f.companyId, productId: i.product, quantity: i.qty, unitPrice: i.price, lineTotal: (Number(i.price) * i.qty).toFixed(2), sortOrder: index })) },
      payments: { create: s.pay.map((p) => ({ companyId: f.companyId, method: p.method, amount: p.amount, change: p.change ?? '0', ...(p.method === 'CREDIT' ? { dueDate: new Date('2027-01-15') } : {}) })) },
    },
  });
  f.sales[s.key] = created.id;
}

async function createCompany(tag: string): Promise<Fixture> {
  const company = await base.company.create({ data: { slug: `zd-${tag}-${run}`, legalName: `Legal ${tag}`, tradeName: `Trade ${tag}`, nit: `${Date.now()}${tag.charCodeAt(0)}`.slice(-10) } });
  const [b0, b1] = await Promise.all([0, 1].map((code) => base.branch.create({ data: { companyId: company.id, code, name: `Sucursal ${tag}${code}` } })));
  const [w0, w1] = await Promise.all([b0, b1].map((br, i) => base.warehouse.create({ data: { companyId: company.id, branchId: br.id, code: `W${tag}${i}`, name: `Almacén ${tag}${i}` } })));
  const [u1, u2] = await Promise.all(['Ana', 'Beto'].map((n) => base.user.create({ data: { email: `${n}-${tag}-${run}-d@example.test`, name: `${n} ${tag}` } })));
  const brand = await base.brand.create({ data: { companyId: company.id, name: `Marca ${tag}` } });
  const category = await base.category.create({ data: { companyId: company.id, name: `Categoría ${tag}` } });
  const product = (code: string, cost: string) =>
    base.product.create({ data: { companyId: company.id, sku: `RL-${tag}${code}`, manufacturerCode: `${tag}${code}`, brandId: brand.id, categoryId: category.id, name: `Producto ${tag}${code}`, salePrice: '20.00', cost } });
  const [p1, p2, p3] = await Promise.all([product('1', '10'), product('2', '5'), product('3', '2')]);
  const shifts: Record<string, string> = {};
  for (const [index, [branch, warehouse]] of [[b0, w0], [b1, w1]].entries()) {
    const pointOfSale = await base.siatPointOfSale.create({ data: { companyId: company.id, branchId: branch.id, code: index, name: `PV ${tag}${index}` } });
    const register = await base.cashRegister.create({ data: { companyId: company.id, branchId: branch.id, pointOfSaleId: pointOfSale.id, warehouseId: warehouse.id, name: `Caja ${tag}${index}` } });
    shifts[branch.id] = (await base.cashShift.create({ data: { companyId: company.id, registerId: register.id, number: `T-${tag}${index}`, openingFloat: '0', openedById: (index === 0 ? u1 : u2).id } })).id;
  }
  const customer = await base.customer.create({ data: { companyId: company.id, name: `Cliente ${tag}`, documentType: 1, documentNumber: `${Date.now()}`.slice(-8), creditEnabled: true, creditTermDays: 30 } });
  const supplierOf = (code: string, name: string) =>
    base.supplier.create({ data: { companyId: company.id, code, name: `${name} ${tag}`, origin: 'DOMESTIC', nitStatus: 'NOT_APPLICABLE', currency: 'BOB', paymentTermDays: 0, categories: [], createdById: u1.id } });
  const [supplier1, supplier2] = await Promise.all([supplierOf(`PRV-${tag}1`, 'Alfa'), supplierOf(`PRV-${tag}2`, 'Beta')]);
  const account = await base.paymentAccount.create({ data: { companyId: company.id, name: `Cuenta ${tag}`, bankName: 'Banco', accountNumber: `0000${tag}1234`, currency: 'BOB' } });
  return { companyId: company.id, b0: b0.id, b1: b1.id, w0: w0.id, w1: w1.id, p1: p1.id, p2: p2.id, p3: p3.id, u1: u1.id, u2: u2.id, shifts, sales: {}, customer: customer.id, supplier1: supplier1.id, supplier2: supplier2.id, account: account.id };
}

async function invoiceOf(f: Fixture, i: { supplier: string; number: string; day: string; currency?: 'BOB' | 'USD'; rate?: string; total: string; status?: 'REGISTERED' | 'VOIDED' | 'DRAFT'; order?: string }) {
  await base.purchaseInvoice.create({
    data: {
      companyId: f.companyId,
      supplierId: i.supplier,
      invoiceNumber: i.number,
      date: onDay(i.day),
      currency: i.currency ?? 'BOB',
      exchangeRate: i.rate ?? '1',
      total: i.total,
      withVatCredit: false,
      vatCredit: '0',
      status: i.status ?? 'REGISTERED',
      dueDate: onDay(i.day),
      paymentTermDays: 0,
      createdById: f.u1,
      ...(i.order ? { purchaseOrderId: i.order } : {}),
    },
  });
}

async function orderOf(f: Fixture, o: { number: string; supplier: string; branch: string; warehouse: string; status: 'SENT' | 'CANCELLED' | 'RECEIVED' | 'PARTIALLY_RECEIVED'; currency?: 'BOB' | 'USD'; rate?: string; expected: string; items: { product: string; qty: number; received: number; cost: string }[] }) {
  return base.purchaseOrder.create({
    data: {
      companyId: f.companyId,
      number: `${o.number}-${run}`,
      supplierId: o.supplier,
      branchId: o.branch,
      warehouseId: o.warehouse,
      currency: o.currency ?? 'BOB',
      exchangeRate: o.rate ?? '1',
      paymentTermDays: 0,
      expectedAt: onDay(o.expected),
      status: o.status,
      total: '1.00',
      createdById: f.u1,
      items: { create: o.items.map((i, index) => ({ companyId: f.companyId, productId: i.product, position: index + 1, quantity: i.qty, receivedQuantity: i.received, unitCost: i.cost, subtotal: '1.00' })) },
    },
  });
}

let a: Fixture;
let b: Fixture;
let poOpen: string;

beforeAll(async () => {
  a = await createCompany('a');
  b = await createCompany('b');

  // ── sales (December): S1 cash with change, S2 QR, S5 on credit; S3 cancelled; S4 in November
  await sale(a, { key: 'S1', number: 'V-1', branch: a.b0, warehouse: a.w0, seller: a.u1, total: '40.00', at: at('2026-12-03'), items: [{ product: a.p1, qty: 2, price: '20.00' }], pay: [{ method: 'CASH', amount: '50.00', change: '10.00' }] });
  await sale(a, { key: 'S2', number: 'V-2', branch: a.b1, warehouse: a.w1, seller: a.u2, total: '30.00', at: at('2026-12-04'), items: [{ product: a.p2, qty: 4, price: '7.50' }], pay: [{ method: 'QR', amount: '30.00' }] });
  await sale(a, { key: 'S3', number: 'V-3', branch: a.b0, warehouse: a.w0, seller: a.u1, status: 'CANCELLED', total: '20.00', at: at('2026-12-06'), items: [{ product: a.p1, qty: 1, price: '20.00' }], pay: [{ method: 'CASH', amount: '20.00' }] });
  await sale(a, { key: 'S4', number: 'V-4', branch: a.b0, warehouse: a.w0, seller: a.u1, total: '20.00', at: at('2026-11-10'), items: [{ product: a.p1, qty: 1, price: '20.00' }], pay: [{ method: 'CASH', amount: '20.00' }] });
  await sale(a, { key: 'S5', number: 'V-5', branch: a.b0, warehouse: a.w0, seller: a.u1, customer: a.customer, total: '100.00', at: at('2026-12-06'), items: [{ product: a.p3, qty: 5, price: '20.00' }], pay: [{ method: 'CREDIT', amount: '100.00' }] });

  const s1Item = await base.saleItem.findFirstOrThrow({ where: { saleId: a.sales['S1'] as string } });
  const ret = await base.saleReturn.create({
    data: {
      companyId: a.companyId,
      saleId: a.sales['S1'] as string,
      number: 'DEV-1',
      status: 'APPROVED',
      reason: 'DEFECT',
      refundMethod: 'CASH',
      total: '20.00',
      createdById: a.u1,
      approvedAt: at('2026-12-05'),
      items: { create: [{ companyId: a.companyId, saleItemId: s1Item.id, quantity: 1, condition: 'RESTOCK', refundAmount: '20.00' }] },
    },
  });

  // kardex: cost of sales = 2×10 − 1×10 (return) + 4×5 + 5×2 = 40
  await movement(a, { product: a.p1, warehouse: a.w0, type: 'INITIAL', quantity: 12, balance: 12, cost: '10', at: at('2026-11-01') });
  await movement(a, { product: a.p1, warehouse: a.w0, type: 'SALE', quantity: -2, balance: 10, cost: '10', at: at('2026-12-03'), refType: 'SALE', refId: a.sales['S1'] });
  await movement(a, { product: a.p1, warehouse: a.w0, type: 'RETURN', quantity: 1, balance: 11, cost: '10', at: at('2026-12-05'), refType: 'SALE_RETURN', refId: ret.id });
  await movement(a, { product: a.p2, warehouse: a.w1, type: 'INITIAL', quantity: 4, balance: 4, cost: '5', at: at('2026-11-01') });
  await movement(a, { product: a.p2, warehouse: a.w1, type: 'SALE', quantity: -4, balance: 0, cost: '5', at: at('2026-12-04'), refType: 'SALE', refId: a.sales['S2'] });
  await movement(a, { product: a.p3, warehouse: a.w0, type: 'INITIAL', quantity: 20, balance: 20, cost: '2', at: at('2026-06-01') });
  await movement(a, { product: a.p3, warehouse: a.w0, type: 'SALE', quantity: -5, balance: 15, cost: '2', at: at('2026-12-06'), refType: 'SALE', refId: a.sales['S5'] });

  // ── cash movements of the b0 shift: only the expense and the return's refund are real outflows
  const cash = (type: 'INCOME' | 'EXPENSE' | 'SALE_PAYMENT' | 'REFUND', amount: string, day: string, extra: { status?: 'PENDING' | 'POSTED'; refType?: string; refId?: string } = {}) =>
    base.cashMovement.create({ data: { companyId: a.companyId, shiftId: a.shifts[a.b0] as string, type, amount, userId: a.u1, createdAt: at(day), ...extra } });
  await cash('EXPENSE', '15.00', '2026-12-08');
  await cash('EXPENSE', '99.00', '2026-12-08', { status: 'PENDING' }); // waiting for approval: not paid yet
  await cash('EXPENSE', '300.00', '2026-12-08', { refType: 'BANK_DEPOSIT' }); // cash going to the bank: not an outflow of the company
  await cash('SALE_PAYMENT', '40.00', '2026-12-03', { refType: 'SALE', refId: a.sales['S1'] }); // the sale payment, already counted
  await cash('INCOME', '50.00', '2026-12-08');
  await cash('REFUND', '20.00', '2026-12-05', { refType: 'SALE_RETURN', refId: ret.id });
  await cash('REFUND', '7.00', '2026-12-06', { refType: 'SALE', refId: a.sales['S3'] }); // cancellation of S3: S3 is out of the flow

  // ── collections: 25 in cash, 5 with store credit (no money); a cancelled one and one of November
  const collection = (number: string, day: string, status: 'REGISTERED' | 'CANCELLED', tenders: { method: 'CASH' | 'STORE_CREDIT'; amount: string }[], total: string) =>
    base.collection.create({
      data: { companyId: a.companyId, number, customerId: a.customer, date: onDay(day), total, status, shiftId: a.shifts[a.b0], createdById: a.u1, tenders: { create: tenders.map((t) => ({ companyId: a.companyId, method: t.method, amount: t.amount })) } },
    });
  await collection('COB-1', '2026-12-09', 'REGISTERED', [{ method: 'CASH', amount: '25.00' }, { method: 'STORE_CREDIT', amount: '5.00' }], '30.00');
  await collection('COB-2', '2026-12-09', 'CANCELLED', [{ method: 'CASH', amount: '77.00' }], '77.00');
  await collection('COB-3', '2026-11-12', 'REGISTERED', [{ method: 'CASH', amount: '10.00' }], '10.00');

  // ── supplier payments: Bs 60 and USD 10 at 6.96 paid; a scheduled and a cancelled one never moved money
  const payment = (number: string, day: string, status: 'PAID' | 'SCHEDULED' | 'CANCELLED', total: string, currency: 'BOB' | 'USD' = 'BOB', rate = '1') =>
    base.supplierPayment.create({ data: { companyId: a.companyId, number, supplierId: a.supplier1, date: onDay(day), currency, exchangeRate: rate, paymentAccountId: a.account, method: 'TRANSFER', total, status, createdById: a.u1 } });
  await payment('PAG-1', '2026-12-10', 'PAID', '60.00');
  await payment('PAG-2', '2026-12-11', 'PAID', '10.00', 'USD', '6.96');
  await payment('PAG-3', '2026-12-11', 'SCHEDULED', '500.00');
  await payment('PAG-4', '2026-12-11', 'CANCELLED', '400.00');

  // ── bank: a fee, interest and the ITF of a USD movement count; deposits (from the cash shift or not) are other documents' money
  const bank = (number: string, type: 'CHARGE' | 'INTEREST' | 'DEPOSIT' | 'ITF', amount: string, day: string, extra: { shiftId?: string; currency?: 'BOB' | 'USD'; exchangeRate?: string } = {}) =>
    base.bankMovement.create({ data: { companyId: a.companyId, number, type, bankAccountId: a.account, date: onDay(day), amount, currency: extra.currency ?? 'BOB', exchangeRate: extra.exchangeRate, gloss: number, createdById: a.u1, shiftId: extra.shiftId } });
  await bank('MB-1', 'CHARGE', '3.00', '2026-12-12');
  await bank('MB-2', 'INTEREST', '2.00', '2026-12-13');
  await bank('MB-3', 'ITF', '1.00', '2026-12-12', { currency: 'USD', exchangeRate: '6.96' });
  await bank('MB-4', 'DEPOSIT', '300.00', '2026-12-08', { shiftId: a.shifts[a.b0] }); // the cash deposit whose expense is skipped above
  await bank('MB-5', 'DEPOSIT', '400.00', '2026-12-08');

  // ── purchasing: orders and invoices
  poOpen = (await orderOf(a, { number: 'OC-1', supplier: a.supplier1, branch: a.b1, warehouse: a.w1, status: 'SENT', expected: '2026-12-28', items: [{ product: a.p2, qty: 10, received: 3, cost: '5' }] })).id;
  await orderOf(a, { number: 'OC-2', supplier: a.supplier1, branch: a.b1, warehouse: a.w1, status: 'CANCELLED', expected: '2026-12-29', items: [{ product: a.p1, qty: 5, received: 0, cost: '10' }] });
  await orderOf(a, { number: 'OC-3', supplier: a.supplier2, branch: a.b1, warehouse: a.w1, status: 'RECEIVED', expected: '2026-12-02', items: [{ product: a.p1, qty: 4, received: 4, cost: '10' }] });
  await orderOf(a, { number: 'OC-4', supplier: a.supplier2, branch: a.b0, warehouse: a.w0, status: 'PARTIALLY_RECEIVED', currency: 'USD', rate: '6.96', expected: '2026-12-20', items: [{ product: a.p3, qty: 10, received: 4, cost: '2' }] });

  await invoiceOf(a, { supplier: a.supplier1, number: 'F-1', day: '2026-12-01', total: '200.00', order: poOpen });
  await invoiceOf(a, { supplier: a.supplier2, number: 'F-2', day: '2026-12-10', currency: 'USD', rate: '6.96', total: '100.00' });
  await invoiceOf(a, { supplier: a.supplier2, number: 'F-3', day: '2026-12-11', total: '999.00', status: 'VOIDED' });
  await invoiceOf(a, { supplier: a.supplier2, number: 'F-4', day: '2026-12-11', total: '888.00', status: 'DRAFT' });
  await invoiceOf(a, { supplier: a.supplier1, number: 'F-5', day: '2026-11-15', total: '100.00' }); // the previous period of December

  // company B: things that must never show in A
  await sale(b, { key: 'B1', number: 'V-9', branch: b.b0, warehouse: b.w0, seller: b.u1, total: '999.00', at: at('2026-12-03'), items: [{ product: b.p1, qty: 1, price: '999.00' }], pay: [{ method: 'CASH', amount: '999.00' }] });
  await invoiceOf(b, { supplier: b.supplier1, number: 'F-9', day: '2026-12-05', total: '5000.00' });
  await orderOf(b, { number: 'OC-9', supplier: b.supplier1, branch: b.b0, warehouse: b.w0, status: 'SENT', expected: '2026-12-30', items: [{ product: b.p1, qty: 50, received: 0, cost: '10' }] });

  grants.set('full', ['inventory.costs.view']);
  grants.set('nocost', []);
  grants.set('b0only', ['inventory.costs.view']);
  grants.set('b1only', ['inventory.costs.view']);
  scopes.set('full', null);
  scopes.set('nocost', null);
  scopes.set('b0only', [a.b0]);
  scopes.set('b1only', [a.b1]);
});

async function removeCompany(f: Fixture) {
  await purgeMovements(f.companyId);
  await base.auditLog.deleteMany({ where: { companyId: f.companyId } });
  await base.bankMovement.deleteMany({ where: { companyId: f.companyId } });
  await base.supplierPayment.deleteMany({ where: { companyId: f.companyId } });
  await base.purchaseInvoice.deleteMany({ where: { companyId: f.companyId } });
  await base.purchaseOrder.deleteMany({ where: { companyId: f.companyId } });
  await base.collection.deleteMany({ where: { companyId: f.companyId } });
  await base.cashMovement.deleteMany({ where: { companyId: f.companyId } });
  await base.saleReturn.deleteMany({ where: { companyId: f.companyId } });
  await base.sale.deleteMany({ where: { companyId: f.companyId } });
  await base.posCheckout.deleteMany({ where: { companyId: f.companyId } });
  await base.cashShift.deleteMany({ where: { companyId: f.companyId } });
  await base.cashRegister.deleteMany({ where: { companyId: f.companyId } });
  await base.siatPointOfSale.deleteMany({ where: { companyId: f.companyId } });
  await base.customer.deleteMany({ where: { companyId: f.companyId } });
  await base.supplier.deleteMany({ where: { companyId: f.companyId } });
  await base.paymentAccount.deleteMany({ where: { companyId: f.companyId } });
  await base.product.deleteMany({ where: { companyId: f.companyId } });
  await base.category.deleteMany({ where: { companyId: f.companyId } });
  await base.brand.deleteMany({ where: { companyId: f.companyId } });
  await base.warehouse.deleteMany({ where: { companyId: f.companyId } });
  await base.branch.deleteMany({ where: { companyId: f.companyId } });
  await base.user.deleteMany({ where: { id: { in: [f.u1, f.u2] } } });
  await base.documentSequence.deleteMany({ where: { companyId: f.companyId } }); // the customer code trigger writes the counter
  await base.company.delete({ where: { id: f.companyId } });
}

afterAll(async () => {
  current = null;
  await removeCompany(a);
  await removeCompany(b);
  await base.$disconnect();
});

beforeEach(() => {
  current = a.companyId;
  membershipId = 'full';
});

const DEC = { from: '2026-12-01', to: '2026-12-31' };
type Cells = Record<string, string | number | null>;
const rowOf = (rows: { id: string }[], id: string) => rows.find((r) => r.id === id) as unknown as Cells;
const kpi = (result: { kpis: { key: string; value: string; previous?: string }[] }, key: string) => result.kpis.find((k) => k.key === key)?.value;

describe('purchases by supplier (HU-REP-03)', () => {
  it('counts registered invoices in Bs (USD at its own rate), leaves out drafts and voided ones, and excludes the other company', async () => {
    const result = await purchasing.bySupplier(DEC);

    expect(kpi(result, 'total-purchased')).toBe('896.00'); // 200 + 100 × 6.96
    expect(kpi(result, 'purchase-invoices')).toBe('2');
    expect(kpi(result, 'suppliers')).toBe('2');
    expect(rowOf(result.rows, a.supplier2)).toMatchObject({ total: '696.00', invoices: 1 });
    expect(result.totals).toMatchObject({ total: '896.00', invoices: 2 });
    expect(result.series?.[0].points.length).toBeLessThanOrEqual(10);
    expect(result.rows.every((r) => r.id !== b.supplier1)).toBe(true);
  });

  it('adds the previous period and the change when asked', async () => {
    const result = await purchasing.bySupplier({ ...DEC, compare: true });

    expect(result.comparison).toEqual({ from: '2026-10-31', to: '2026-11-30' });
    expect(rowOf(result.rows, a.supplier1)).toMatchObject({ total: '200.00', previous: '100.00', delta: '100.00', deltaPct: '100.00' });
    expect(result.kpis.find((k) => k.key === 'total-purchased')?.previous).toBe('100.00');
  });

  it('keeps the branch of the order: a branch-limited user only sees what belongs to it, never the company-level invoices', async () => {
    membershipId = 'b1only';
    const b1 = await purchasing.bySupplier(DEC);
    expect(kpi(b1, 'total-purchased')).toBe('200.00'); // F-1 came with an order of branch 1; F-2 has no branch
    membershipId = 'b0only';
    expect((await purchasing.bySupplier(DEC)).rows).toHaveLength(0);
  });

  it('is isolated by company', async () => {
    current = b.companyId;
    expect(kpi(await purchasing.bySupplier(DEC), 'total-purchased')).toBe('5000.00');
  });
});

describe('goods to be received (HU-REP-03)', () => {
  it('lists only the open orders with ordered − received, and the value with costs', async () => {
    const result = await purchasing.toReceive(DEC);

    expect(result.rows).toHaveLength(2); // the cancelled and the received orders are out
    expect(result.rows.map((r) => r['order'])).toEqual([`OC-4-${run}`, `OC-1-${run}`]); // ordered by expected date: Dec 20, then Dec 28
    const open = result.rows.find((r) => r['order'] === `OC-1-${run}`) as Cells;
    expect(open).toMatchObject({ ordered: 10, received: 3, pending: 7, expectedAt: '2026-12-28', value: '35.00' });
    expect(result.rows.find((r) => r['order'] === `OC-4-${run}`)).toMatchObject({ pending: 6, value: '83.52' }); // 6 × 2 × 6.96
    expect(kpi(result, 'pending-items')).toBe('13');
    expect(kpi(result, 'pending-value')).toBe('118.52');
    expect(kpi(result, 'open-orders')).toBe('2');
  });

  it('has no value columns without inventory.costs.view', async () => {
    membershipId = 'nocost';
    const result = await purchasing.toReceive(DEC);

    expect(result.columns?.some((c) => c.key === 'value')).toBe(false);
    expect(result.kpis.some((k) => k.key === 'pending-value')).toBe(false);
    expect(result.rows.every((r) => !('value' in r))).toBe(true);
  });

  it('follows the branch of the warehouse and the company', async () => {
    membershipId = 'b0only';
    expect((await purchasing.toReceive(DEC)).rows.map((r) => r['order'])).toEqual([`OC-4-${run}`]);
    current = b.companyId;
    membershipId = 'full';
    expect((await purchasing.toReceive(DEC)).rows).toHaveLength(1);
  });
});

describe('aging (HU-REP-04)', () => {
  it('receivables reuse ReceivablesService.aging: same buckets as the accounting screen', async () => {
    const report = await finance.aging({ ...DEC, side: 'receivables' });
    const owner = await receivables.aging({});

    expect(owner.totals.total).toBe('100.00');
    expect(report.totals).toMatchObject({ total: owner.totals.total, CURRENT: owner.totals.CURRENT, DAYS_1_30: owner.totals.DAYS_1_30, OVER_90: owner.totals.OVER_90 });
    expect(report.rows).toHaveLength(owner.rows.length);
    expect(kpi(report, 'receivables-total')).toBe(owner.totals.total);
  });

  it('payables reuse payablesAging: same buckets as the payables screen, USD at its own rate', async () => {
    const report = await finance.aging({ ...DEC, side: 'payables' });
    const owner = await payables.list({});

    expect(report.totals).toMatchObject({ total: owner.aging.total, bucket0to30: owner.aging.bucket0to30, bucket31to60: owner.aging.bucket31to60, bucket61to90: owner.aging.bucket61to90, over90: owner.aging.over90 });
    expect(owner.aging.total).toBe('996.00'); // 200 + 696 + 100
    expect(rowOf(report.rows, a.supplier2)).toMatchObject({ total: '696.00' });
  });

  it('is isolated by company', async () => {
    current = b.companyId;
    expect((await finance.aging({ ...DEC, side: 'receivables' })).rows).toHaveLength(0);
    expect(kpi(await finance.aging({ ...DEC, side: 'payables' }), 'payables-total')).toBe('5000.00');
  });
});

describe('cash flow (HU-REP-04)', () => {
  it('counts each source once: documents in, documents out, and nothing a second row already holds', async () => {
    const result = await finance.cashFlow({ ...DEC, granularity: 'month' });

    // in: cash sale 40 (net of the change) + QR 30 + collection 25 (store credit moves no money) + interest 2
    expect(kpi(result, 'cash-inflows')).toBe('97.00');
    // out: supplier payments 60 + 69.60, expense 15, return refund 20, bank fee 3 + ITF 6.96
    expect(kpi(result, 'cash-outflows')).toBe('174.56');
    expect(kpi(result, 'cash-net')).toBe('-77.56');
    const byConcept = (concept: string) => (rowOf(result.rows, concept) as Cells)['total'];
    expect(byConcept('Ventas al contado')).toBe('70.00');
    expect(byConcept('Cobranzas')).toBe('25.00');
    expect(byConcept('Pagos a proveedores')).toBe('129.60');
    expect(byConcept('Gastos de caja')).toBe('15.00');
    expect(byConcept('Devoluciones en efectivo')).toBe('20.00');
    expect(byConcept('Otros ingresos bancarios')).toBe('2.00');
    expect(byConcept('Otros egresos bancarios')).toBe('9.96');
  });

  it('does not count the cash-register mirror of a sale, the bank deposit pair, a pending expense, a cancelled sale or a scheduled payment', async () => {
    const result = await finance.cashFlow({ ...DEC, granularity: 'month' });
    const outflow = Decimal.of(kpi(result, 'cash-outflows') as string);

    // were any of these counted the outflow would grow by 99 (pending), 300 (deposit expense), 7 (cancellation refund), 500 and 400 (payments)
    expect(outflow.toString()).toBe('174.56');
    expect(Decimal.of(kpi(result, 'cash-inflows') as string).toString()).toBe('97.00'); // the 40 of SALE_PAYMENT, the 50 income, the 300/400 deposits and S3's 20 are out
  });

  it('groups by Monday-based week with empty weeks kept', async () => {
    const result = await finance.cashFlow({ from: '2026-12-01', to: '2026-12-20', granularity: 'week' });
    const periods = (result.columns ?? []).filter((c) => c.key.startsWith('p'));

    expect(periods.map((c) => c.key)).toEqual(['p2026-11-30', 'p2026-12-07', 'p2026-12-14']);
    const net = rowOf(result.rows, 'net');
    // week of Nov 30: sales 40 + 30, return refund −20; week of Dec 7: collection 25, expense −15, supplier −129.60, bank −9.96 + 2; Dec 14: nothing
    expect(net['p2026-11-30']).toBe('50.00');
    expect(net['p2026-12-07']).toBe('-127.56');
    expect(net['p2026-12-14']).toBe('0.00');
  });

  it('shows only the company-level movements to a user who sees every branch', async () => {
    membershipId = 'b1only';
    const result = await finance.cashFlow({ ...DEC, granularity: 'month' });

    // branch 1: only the QR sale of S2; the cash shift, collection, supplier payments and bank are branch 0 or company-level
    expect(kpi(result, 'cash-inflows')).toBe('30.00');
    expect(kpi(result, 'cash-outflows')).toBe('0.00');
    membershipId = 'b0only';
    const b0 = await finance.cashFlow({ ...DEC, granularity: 'month' });
    expect(kpi(b0, 'cash-inflows')).toBe('65.00'); // cash sale 40 + collection 25
    expect(kpi(b0, 'cash-outflows')).toBe('35.00'); // expense 15 + return refund 20
  });

  it('is isolated by company', async () => {
    current = b.companyId;
    const result = await finance.cashFlow({ ...DEC, granularity: 'month' });
    expect(kpi(result, 'cash-inflows')).toBe('999.00');
    expect(kpi(result, 'cash-outflows')).toBe('0.00');
  });
});

describe('gross profit (HU-REP-04)', () => {
  it('equals block B net sales and the cost of sales of block C for the same range', async () => {
    const result = await finance.grossProfit({ ...DEC, groupBy: 'month' });
    const summary = await sales.summary({ ...DEC, groupBy: 'branch' });
    const turnover = await inventory.turnover(DEC);

    expect(kpi(result, 'net-sales')).toBe(kpi(summary, 'net-sales')); // 40 + 30 + 100 − 20
    expect(kpi(result, 'net-sales')).toBe('150.00');
    expect(kpi(result, 'cost-of-sales')).toBe(kpi(turnover, 'cost-of-sales')); // 40
    expect(kpi(result, 'cost-of-sales')).toBe('40.00');
    expect(kpi(result, 'gross-profit')).toBe('110.00');
    expect(kpi(result, 'gross-margin-pct')).toBe('73.33');
    expect(kpi(result, 'gross-profit')).toBe(kpi(summary, 'gross-margin'));
  });

  it('groups by month, branch and category, and every grouping adds up to the total', async () => {
    const months = await finance.grossProfit({ from: '2026-11-01', to: '2026-12-31', groupBy: 'month' });
    expect(months.rows.map((r) => [r['name'], r['net']])).toEqual([['noviembre 2026', '20.00'], ['diciembre 2026', '150.00']]);
    expect(months.totals?.['net']).toBe('170.00');

    const branches = await finance.grossProfit({ ...DEC, groupBy: 'branch' });
    expect(branches.rows.map((r) => [r['name'], r['net'], r['cost']])).toEqual([[`Sucursal a0`, '120.00', '20.00'], [`Sucursal a1`, '30.00', '20.00']]);

    const categories = await finance.grossProfit({ ...DEC, groupBy: 'category' });
    expect(categories.rows).toHaveLength(1);
    expect(categories.rows[0]).toMatchObject({ name: 'Categoría a', net: '150.00', cost: '40.00', profit: '110.00', marginPct: '73.33' });
  });

  it('answers REPORT_COSTS_REQUIRED without inventory.costs.view', async () => {
    membershipId = 'nocost';
    await expect(finance.grossProfit({ ...DEC })).rejects.toMatchObject({ response: { code: 'REPORT_COSTS_REQUIRED' } });
  });

  it('follows the branch scope and the company', async () => {
    membershipId = 'b1only';
    expect(kpi(await finance.grossProfit({ ...DEC }), 'net-sales')).toBe('30.00');
    current = b.companyId;
    membershipId = 'full';
    expect(kpi(await finance.grossProfit({ ...DEC }), 'net-sales')).toBe('999.00');
  });
});

describe('exports', () => {
  const response = () => {
    const headers: Record<string, string> = {};
    return { res: { setHeader: (k: string, v: string) => (headers[k] = v) } as never, headers };
  };
  async function bytesOf(file: { getStream(): NodeJS.ReadableStream }): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of file.getStream()) chunks.push(Buffer.from(chunk as Buffer));
    return Buffer.concat(chunks);
  }

  it('the Excel total is the API total, and the export is audited', async () => {
    const { res } = response();
    const file = await exporter.export(res, { ...DEC, format: 'xlsx' }, { key: 'purchasing.by-supplier', base: 'compras-por-proveedor', heading: 'Compras · Por proveedor', load: () => purchasing.bySupplier(DEC) });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load((await bytesOf(file as never)) as never);
    const rows: string[][] = [];
    workbook.worksheets[0].eachRow((row) => rows.push((row.values as unknown[]).slice(1).map(String)));

    expect(rows.find((r) => r[0] === 'Total')?.[2]).toBe('896.00');
    const logged = await base.auditLog.findFirst({ where: { companyId: a.companyId, action: 'reports.exported', entityId: 'purchasing.by-supplier' } });
    expect(logged).not.toBeNull();
  });

  it('builds the PDF of the cash flow', async () => {
    const { res } = response();
    const file = await exporter.export(res, { ...DEC, format: 'pdf' }, { key: 'finance.cash-flow', base: 'finanzas-flujo-de-caja', heading: 'Finanzas · Flujo de caja', load: () => finance.cashFlow({ ...DEC }) });
    expect((await bytesOf(file as never)).subarray(0, 4).toString()).toBe('%PDF');
  });
});
