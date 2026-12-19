/**
 * Block F1 · integration test against the real Postgres: every provider of the Home and the alerts, with two companies and two branches. Permission
 * absent → nothing, branch scope, tenant isolation, the Home figure of today's sales equals the block B report, and a provider that throws does not
 * take the others down. Creates throw-away companies and removes them at the end.
 */
import { Logger } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { addDaysToDay, laPazToday, type Permission } from '@rodasoft/domain';
import { randomUUID } from 'node:crypto';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { tenantExtension } from '../../common/prisma/tenant.extension';
import type { MembershipService } from '../access/membership.service';
import { ReceivablesDashboardProvider } from '../accounting/receivables/receivables-dashboard.provider';
import { InventoryDashboardProvider } from '../inventory/inventory-dashboard.provider';
import { InvoicingDashboardProvider } from '../invoicing/invoicing-dashboard.provider';
import { PayablesDashboardProvider } from '../purchasing/payables/payables-dashboard.provider';
import { ReportReader } from '../reports/common/report-reader.service';
import { ReportScopeService } from '../reports/common/report-scope.service';
import { ReportUserService } from '../reports/common/report-user.service';
import { SalesDashboardProvider } from '../reports/sales/sales-dashboard.provider';
import { SalesReportService } from '../reports/sales/sales-report.service';
import { ApprovalsDashboardProvider } from '../sales/approvals/approvals-dashboard.provider';
import { CashDashboardProvider } from '../sales/cash/cash-dashboard.provider';
import { OrdersDashboardProvider } from '../sales/orders/orders-dashboard.provider';
import { SaleVisibilityService } from '../sales/sales/sale-visibility.service';
import { DashboardProviderRegistry } from './dashboard-registry';
import { DashboardService } from './dashboard.service';
import type { DashboardProvider } from './dashboard.types';

const run = randomUUID().slice(0, 8);

let current: string | null = null;
let membershipId: string | null = null;
class TestPrisma extends PrismaClient {
  readonly tenant = this.$extends(tenantExtension(() => current));
}
const base = new TestPrisma();
const prisma = base as unknown as PrismaService;
const cls = { get: (k: string) => (k === 'companyId' ? current : k === 'membershipId' ? membershipId : k === 'userId' ? userId : null) } as never;
let userId: string | null = null;

const grants = new Map<string, string[]>();
const scopes = new Map<string, string[] | null>();
const membership = {
  permissions: async (id: string) => new Set(grants.get(id) ?? []),
  operableBranchIds: async (id: string) => (scopes.has(id) ? scopes.get(id) : []),
} as unknown as MembershipService;

let pendingApprovals = 0;
let approvalScope: string[] | null | undefined;
const registry = new DashboardProviderRegistry();
const reader = new ReportReader(prisma, cls);
const sales = new SalesReportService(reader, new ReportScopeService(prisma, membership, cls), new ReportUserService(cls, membership));
new SalesDashboardProvider(registry, reader, sales);
new CashDashboardProvider(registry, prisma);
new InventoryDashboardProvider(registry, prisma, cls);
new InvoicingDashboardProvider(registry, prisma, new SaleVisibilityService(cls, membership));
new ApprovalsDashboardProvider(registry, { summary: async (scope?: string[] | null) => ((approvalScope = scope), { pending: pendingApprovals }) } as never);
new OrdersDashboardProvider(registry, prisma);
new ReceivablesDashboardProvider(registry, prisma);
new PayablesDashboardProvider(registry, prisma);
const dashboard = new DashboardService(registry, prisma, membership, cls, { home: 1000, tasks: 3000 });

const today = laPazToday(new Date());
const at = (day: string, hour = 12) => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00-04:00`);

interface Fixture {
  companyId: string;
  b0: string;
  b1: string;
  w0: string;
  w1: string;
  u1: string;
  u2: string;
  p1: string;
  p2: string;
  customer: string;
}

async function createCompany(tag: string): Promise<Fixture> {
  const company = await base.company.create({ data: { slug: `zdash-${tag}-${run}`, legalName: `Legal ${tag}`, tradeName: `Trade ${tag}`, nit: `${Date.now()}${tag.charCodeAt(0)}`.slice(-10) } });
  const [b0, b1] = await Promise.all([0, 1].map((code) => base.branch.create({ data: { companyId: company.id, code, name: `Sucursal ${tag}${code}` } })));
  const [w0, w1] = await Promise.all([b0, b1].map((br, i) => base.warehouse.create({ data: { companyId: company.id, branchId: br.id, code: `W${tag}${i}`, name: `Almacén ${tag}${i}` } })));
  const [u1, u2] = await Promise.all(['Ana', 'Beto'].map((n) => base.user.create({ data: { email: `${n}-${tag}-${run}@example.test`, name: `${n} ${tag}` } })));
  const brand = await base.brand.create({ data: { companyId: company.id, name: `Marca ${tag}` } });
  const category = await base.category.create({ data: { companyId: company.id, name: `Categoría ${tag}` } });
  const product = (code: string) =>
    base.product.create({ data: { companyId: company.id, sku: `RL-${tag}${code}`, manufacturerCode: `${tag}${code}`, brandId: brand.id, categoryId: category.id, name: `Producto ${tag}${code}`, salePrice: '20.00', cost: '5' } });
  const [p1, p2] = await Promise.all([product('1'), product('2')]);
  const customer = await base.customer.create({ data: { companyId: company.id, code: `C-${tag}`, name: `Cliente ${tag}`, documentType: 1, documentNumber: `${tag}123`, creditEnabled: true, creditTermDays: 30 } });
  return { companyId: company.id, b0: b0.id, b1: b1.id, w0: w0.id, w1: w1.id, u1: u1.id, u2: u2.id, p1: p1.id, p2: p2.id, customer: customer.id };
}

interface SaleSpec {
  number: string;
  branch: string;
  warehouse: string;
  total: string;
  at: Date;
  status?: 'COMPLETED' | 'CANCELLED';
  customer?: string;
  credit?: { amount: string; dueDate: string };
}

async function sale(f: Fixture, s: SaleSpec) {
  return base.sale.create({
    data: {
      companyId: f.companyId,
      number: s.number,
      origin: 'ORDER',
      branchId: s.branch,
      warehouseId: s.warehouse,
      status: s.status ?? 'COMPLETED',
      subtotal: s.total,
      total: s.total,
      createdById: f.u1,
      createdAt: s.at,
      ...(s.customer ? { customerId: s.customer } : {}),
      items: { create: [{ companyId: f.companyId, productId: f.p1, quantity: 1, unitPrice: s.total, lineTotal: s.total, sortOrder: 0 }] },
      payments: { create: [s.credit ? { companyId: f.companyId, method: 'CREDIT', amount: s.credit.amount, dueDate: new Date(s.credit.dueDate) } : { companyId: f.companyId, method: 'CASH', amount: s.total }] },
    },
  });
}

let a: Fixture;
let b: Fixture;
let todaySales: { branch0: string; branch1: string };

beforeAll(async () => {
  a = await createCompany('a');
  b = await createCompany('b');

  // company A · sales: 40 today in branch 0, 30 today in branch 1, a cancelled one, 20 yesterday, and an approved return of 10 today
  const s1 = await sale(a, { number: 'V-1', branch: a.b0, warehouse: a.w0, total: '40.00', at: at(today) });
  await sale(a, { number: 'V-2', branch: a.b1, warehouse: a.w1, total: '30.00', at: at(today) });
  await sale(a, { number: 'V-3', branch: a.b0, warehouse: a.w0, total: '99.00', at: at(today), status: 'CANCELLED' });
  await sale(a, { number: 'V-4', branch: a.b0, warehouse: a.w0, total: '20.00', at: at(addDaysToDay(today, -1)) });
  todaySales = { branch0: s1.id, branch1: '' };
  const item = await base.saleItem.findFirstOrThrow({ where: { saleId: s1.id } });
  await base.saleReturn.create({
    data: { companyId: a.companyId, saleId: s1.id, number: 'DEV-1', status: 'APPROVED', reason: 'DEFECT', refundMethod: 'CASH', total: '10.00', createdById: a.u1, approvedAt: at(today), items: { create: [{ companyId: a.companyId, saleItemId: item.id, quantity: 1, condition: 'RESTOCK', refundAmount: '10.00' }] } },
  });

  // cash: Ana has an open shift in branch 0; a closed shift in branch 1 waits for review
  for (const [index, [branch, warehouse, opener, status]] of (
    [
      [a.b0, a.w0, a.u1, 'OPEN'],
      [a.b1, a.w1, a.u2, 'CLOSED'],
    ] as const
  ).entries()) {
    const pos = await base.siatPointOfSale.create({ data: { companyId: a.companyId, branchId: branch, code: index, name: `PV ${index}` } });
    const register = await base.cashRegister.create({ data: { companyId: a.companyId, branchId: branch, pointOfSaleId: pos.id, warehouseId: warehouse, name: `Caja ${index}` } });
    await base.cashShift.create({ data: { companyId: a.companyId, registerId: register.id, number: `T-${index}`, openingFloat: '0', openedById: opener, status } });
  }

  // invoices: one pending in branch 0 (V-1), one rejected in branch 1 (V-2)
  const v2 = await base.sale.findFirstOrThrow({ where: { companyId: a.companyId, number: 'V-2' } });
  todaySales.branch1 = v2.id;
  const invoiceOf = (saleId: string, branchId: string, status: 'PENDING' | 'REJECTED') =>
    base.invoice.create({ data: { companyId: a.companyId, saleId, branchId, status, total: '10.00', customerTaxName: 'Cliente', customerDocumentType: 1, customerDocumentNumber: '1', createdAt: at(today) } });
  await invoiceOf(s1.id, a.b0, 'PENDING');
  await invoiceOf(v2.id, a.b1, 'REJECTED');

  // stock: two products under their minimum in warehouse 1, none in warehouse 0
  await base.stockLevel.createMany({
    data: [
      { companyId: a.companyId, productId: a.p1, warehouseId: a.w1, quantity: 5 },
      { companyId: a.companyId, productId: a.p2, warehouseId: a.w1, quantity: 0 },
      { companyId: a.companyId, productId: a.p1, warehouseId: a.w0, quantity: 50 },
    ],
  });
  await base.stockThreshold.createMany({
    data: [
      { companyId: a.companyId, productId: a.p1, warehouseId: a.w1, minStock: 8 },
      { companyId: a.companyId, productId: a.p2, warehouseId: a.w1, minStock: 5 },
      { companyId: a.companyId, productId: a.p1, warehouseId: a.w0, minStock: 10 },
    ],
  });

  // transfers: one on its way to warehouse 1, one already received at warehouse 0
  await base.transfer.create({ data: { companyId: a.companyId, number: `TR-${run}-1`, status: 'IN_TRANSIT', originWarehouseId: a.w0, destinationWarehouseId: a.w1 } });
  await base.transfer.create({ data: { companyId: a.companyId, number: `TR-${run}-2`, status: 'RECEIVED', originWarehouseId: a.w1, destinationWarehouseId: a.w0 } });

  // orders: one open for branch 0, one dispatched
  const order = (number: string, branchId: string, warehouseId: string, status: 'OPEN' | 'DISPATCHED') =>
    base.salesOrder.create({ data: { companyId: a.companyId, number, customerId: a.customer, branchId, warehouseId, status, subtotal: '10.00', total: '10.00', createdById: a.u1 } });
  await order(`PED-${run}-1`, a.b0, a.w0, 'OPEN');
  await order(`PED-${run}-2`, a.b1, a.w1, 'DISPATCHED');

  // receivables: 1 overdue, 1 due in 5 days, 1 due in 20 days
  await sale(a, { number: 'C-1', branch: a.b0, warehouse: a.w0, total: '100.00', at: at(addDaysToDay(today, -30)), customer: a.customer, credit: { amount: '100.00', dueDate: addDaysToDay(today, -3) } });
  await sale(a, { number: 'C-2', branch: a.b0, warehouse: a.w0, total: '100.00', at: at(addDaysToDay(today, -10)), customer: a.customer, credit: { amount: '100.00', dueDate: addDaysToDay(today, 5) } });
  await sale(a, { number: 'C-3', branch: a.b0, warehouse: a.w0, total: '100.00', at: at(addDaysToDay(today, -2)), customer: a.customer, credit: { amount: '100.00', dueDate: addDaysToDay(today, 20) } });

  // payables: 1 overdue, 1 due in 5 days, 1 due in 20 days
  const supplier = await base.supplier.create({
    data: { companyId: a.companyId, code: 'PRV-1', name: 'Proveedor', origin: 'DOMESTIC', nitStatus: 'NOT_APPLICABLE', currency: 'BOB', paymentTermDays: 0, categories: [], createdById: a.u1 },
  });
  for (const [index, offset] of [-3, 5, 20].entries()) {
    await base.purchaseInvoice.create({
      data: {
        companyId: a.companyId,
        supplierId: supplier.id,
        invoiceNumber: `F-${index}`,
        date: new Date(addDaysToDay(today, -30)),
        currency: 'BOB',
        exchangeRate: '1',
        total: '100.00',
        withVatCredit: false,
        vatCredit: '0',
        status: 'REGISTERED',
        dueDate: new Date(addDaysToDay(today, offset)),
        paymentTermDays: 30,
        createdById: a.u1,
      },
    });
  }

  // company B: everything that must never show in A
  await sale(b, { number: 'B-1', branch: b.b0, warehouse: b.w0, total: '999.00', at: at(today) });
  await base.transfer.create({ data: { companyId: b.companyId, number: `TR-${run}-9`, status: 'IN_TRANSIT', originWarehouseId: b.w1, destinationWarehouseId: b.w0 } });
  await base.stockLevel.create({ data: { companyId: b.companyId, productId: b.p1, warehouseId: b.w0, quantity: 0 } });
  await base.stockThreshold.create({ data: { companyId: b.companyId, productId: b.p1, warehouseId: b.w0, minStock: 3 } });

  const everything: Permission[] = [
    'reports.sales.view',
    'sales.cash-register.open',
    'sales.cash-register.review',
    'inventory.products.view',
    'inventory.transfers.receive',
    'invoicing.invoices.view',
    'sales.orders.manage',
    'accounting.receivables.view',
    'purchasing.payables.view',
  ];
  grants.set('manager', everything);
  grants.set('cashier', ['sales.cash-register.open']);
  grants.set('nobody', []);
  scopes.set('manager', null);
  scopes.set('cashier', [a.b0]);
  scopes.set('nobody', null);
});

async function removeCompany(f: Fixture) {
  await base.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
    await tx.stockMovement.deleteMany({ where: { companyId: f.companyId } });
  });
  await base.saleReturn.deleteMany({ where: { companyId: f.companyId } });
  await base.invoice.deleteMany({ where: { companyId: f.companyId } });
  await base.salesOrder.deleteMany({ where: { companyId: f.companyId } });
  await base.sale.deleteMany({ where: { companyId: f.companyId } });
  await base.cashShift.deleteMany({ where: { companyId: f.companyId } });
  await base.cashRegister.deleteMany({ where: { companyId: f.companyId } });
  await base.siatPointOfSale.deleteMany({ where: { companyId: f.companyId } });
  await base.transfer.deleteMany({ where: { companyId: f.companyId } });
  await base.purchaseInvoice.deleteMany({ where: { companyId: f.companyId } });
  await base.supplier.deleteMany({ where: { companyId: f.companyId } });
  await base.stockThreshold.deleteMany({ where: { companyId: f.companyId } });
  await base.stockLevel.deleteMany({ where: { companyId: f.companyId } });
  await base.customer.deleteMany({ where: { companyId: f.companyId } });
  await base.product.deleteMany({ where: { companyId: f.companyId } });
  await base.category.deleteMany({ where: { companyId: f.companyId } });
  await base.brand.deleteMany({ where: { companyId: f.companyId } });
  await base.warehouse.deleteMany({ where: { companyId: f.companyId } });
  await base.branch.deleteMany({ where: { companyId: f.companyId } });
  await base.user.deleteMany({ where: { id: { in: [f.u1, f.u2] } } });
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
  membershipId = 'manager';
  userId = a.u1;
  pendingApprovals = 0;
});

const widget = async (key: string, branchId?: string) => (await dashboard.home(branchId)).widgets.find((w) => w.key === key);
const taskCount = async (key: string, branchId?: string) => (await dashboard.tasks(branchId)).tasks.find((t) => t.key === key)?.count;

describe('Home widgets (HU-BC-05)', () => {
  it('"Ventas de hoy" is the net sales of today with yesterday as the comparison, and equals the sales report of today', async () => {
    const card = await widget('sales-today');
    expect(card).toMatchObject({ value: '60.00', previous: '20.00', previousLabel: 'ayer', unit: 'BOB' }); // 40 + 30 − 10 return; the cancelled sale is out
    const report = await sales.summary({ from: today, to: today, groupBy: 'branch' });
    expect(card?.value).toBe(report.kpis.find((k) => k.key === 'net-sales')?.value);
    expect((await widget('sales-count'))?.value).toBe(report.kpis.find((k) => k.key === 'sales-count')?.value);
  });

  it('draws the last 14 days with zeros on the quiet ones', async () => {
    const series = (await widget('sales-last-14-days'))?.series ?? [];
    expect(series).toHaveLength(14);
    expect(series.at(-1)).toEqual({ day: today, value: '60.00' });
    expect(series.at(-2)).toEqual({ day: addDaysToDay(today, -1), value: '20.00' });
    expect(series[0].value).toBe('0.00');
  });

  it('follows the active branch', async () => {
    expect((await widget('sales-today', a.b0))?.value).toBe('30.00'); // 40 − 10
    expect((await widget('sales-today', a.b1))?.value).toBe('30.00');
    expect((await widget('low-stock', a.b0))?.value).toBe('0');
    expect((await widget('low-stock', a.b1))?.value).toBe('2');
    // out of stock: in b0 only p2, which was never brought there; in b1 p2 sits at 0
    expect((await widget('out-of-stock', a.b0))?.value).toBe('1');
    expect((await widget('out-of-stock', a.b1))?.value).toBe('1');
    expect((await widget('invoices-pending', a.b1))?.value).toBe('0');
    expect((await widget('invoices-pending', a.b0))?.value).toBe('1');
  });

  it('counts the products under their minimum over every branch and ignores the other company', async () => {
    expect((await widget('low-stock'))?.value).toBe('2');
    expect((await widget('out-of-stock'))?.value).toBe('1'); // p1 has stock somewhere; p2 has none in any branch
    current = b.companyId;
    expect((await widget('low-stock'))?.value).toBe('1');
    expect((await widget('out-of-stock'))?.value).toBe('2');
    expect((await widget('sales-today'))?.value).toBe('999.00');
  });

  it('shows each widget only with the permission of its source screen', async () => {
    membershipId = 'cashier';
    const keys = (await dashboard.home()).widgets.map((w) => w.key);
    expect(keys).toEqual(['cash-open']);
    membershipId = 'nobody';
    expect((await dashboard.home()).widgets).toEqual([]);
  });

  it('a cashier sees their own open shift, a reviewer every open one', async () => {
    membershipId = 'cashier';
    expect(await widget('cash-open')).toMatchObject({ label: 'Mi caja abierta', value: '1' });
    userId = a.u2;
    expect((await widget('cash-open'))?.value).toBe('0');
    membershipId = 'manager';
    expect(await widget('cash-open')).toMatchObject({ label: 'Cajas abiertas', value: '1' });
  });

  it('refuses a branch the user does not operate or that belongs to another company', async () => {
    membershipId = 'cashier';
    await expect(dashboard.home(a.b1)).rejects.toMatchObject({ response: { code: 'DASHBOARD_BRANCH_FORBIDDEN' } });
    membershipId = 'manager';
    await expect(dashboard.home(b.b0)).rejects.toMatchObject({ response: { code: 'DASHBOARD_BRANCH_FORBIDDEN' } });
  });
});

describe('alerts and tasks (HU-BC-08)', () => {
  it('lists one task per source with its count and link, danger first', async () => {
    pendingApprovals = 4;
    const { tasks, total } = await dashboard.tasks();
    const byKey = Object.fromEntries(tasks.map((t) => [t.key, t]));
    expect(byKey['invoices-rejected']).toMatchObject({ count: 1, severity: 'danger', href: '/invoicing' });
    expect(byKey['invoices-pending']).toMatchObject({ count: 1, severity: 'warning' });
    expect(byKey['transfers-to-receive']).toMatchObject({ count: 1, href: '/inventory/transfers' });
    expect(byKey['cash-shifts-to-review']).toMatchObject({ count: 1, href: '/sales/cash-register/history' });
    expect(byKey['orders-to-dispatch']).toMatchObject({ count: 1, href: '/sales/orders' });
    expect(byKey['approvals']).toMatchObject({ count: 4, href: '/sales/approvals' });
    expect(byKey['receivables-overdue']).toMatchObject({ count: 1, severity: 'danger' });
    expect(byKey['receivables-due-soon']).toMatchObject({ count: 1, severity: 'warning' });
    expect(byKey['payables-overdue']).toMatchObject({ count: 1, severity: 'danger' });
    expect(byKey['payables-due-soon']).toMatchObject({ count: 1, severity: 'warning' });
    expect(total).toBe(tasks.reduce((sum, t) => sum + t.count, 0));
    expect(tasks.slice(0, 3).every((t) => t.severity === 'danger')).toBe(true);
  });

  it('counts only what the user can resolve', async () => {
    membershipId = 'cashier';
    expect((await dashboard.tasks()).tasks).toEqual([]);
    membershipId = 'nobody';
    expect((await dashboard.tasks()).total).toBe(0);
  });

  it('follows the branch for transfers, shifts and orders; receivables and payables belong to the company', async () => {
    expect(await taskCount('transfers-to-receive', a.b1)).toBe(1);
    expect(await taskCount('transfers-to-receive', a.b0)).toBeUndefined();
    expect(await taskCount('cash-shifts-to-review', a.b1)).toBe(1);
    expect(await taskCount('cash-shifts-to-review', a.b0)).toBeUndefined();
    expect(await taskCount('orders-to-dispatch', a.b0)).toBe(1);
    expect(await taskCount('orders-to-dispatch', a.b1)).toBeUndefined();
    expect(await taskCount('receivables-due-soon', a.b1)).toBe(1);
  });

  it('asks the approvals inbox for the branch in scope', async () => {
    await dashboard.tasks(a.b1);
    expect(approvalScope).toEqual([a.b1]);
    await dashboard.tasks();
    expect(approvalScope).toBeNull();
  });

  it('does not leak the other company', async () => {
    current = b.companyId;
    const { tasks } = await dashboard.tasks();
    expect(tasks.map((t) => t.key)).toEqual(['transfers-to-receive']);
  });

  it('skips a provider that throws and still answers with the rest, logging its key', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const broken: DashboardProvider = {
      key: 'broken',
      widgets: async () => {
        throw new Error('boom');
      },
      tasks: async () => {
        throw new Error('boom');
      },
    };
    const registryWithBroken = new DashboardProviderRegistry();
    registry.all().forEach((p) => registryWithBroken.register(p));
    registryWithBroken.register(broken);
    const resilient = new DashboardService(registryWithBroken, prisma, membership, cls, { home: 1000, tasks: 3000 });
    const home = await resilient.home();
    expect(home.widgets.find((w) => w.key === 'sales-today')?.value).toBe('60.00');
    expect((await resilient.tasks()).tasks.length).toBeGreaterThan(0);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('broken'), expect.any(String));
    error.mockRestore();
  });
});
