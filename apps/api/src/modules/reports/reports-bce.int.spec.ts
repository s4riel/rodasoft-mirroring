/**
 * Blocks B, C and E of the reports · integration test against the real Postgres: sales, inventory, fiscal and audit. Two companies, two
 * branches, tenant isolation, branch scope, costs hidden without `inventory.costs.view`, and reconciliation with the owning tables.
 * Creates throw-away companies and removes them at the end.
 */
import { PrismaClient } from '@prisma/client';
import { Decimal } from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../common/audit/audit.service';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { tenantExtension } from '../../common/prisma/tenant.extension';
import type { MembershipService } from '../access/membership.service';
import type { SiatCatalogsService } from '../invoicing/siat-catalogs.service';
import { AuditReportService } from './audit/audit-report.service';
import { ReportExportService } from './common/report-export.service';
import { ReportReader } from './common/report-reader.service';
import { ReportScopeService } from './common/report-scope.service';
import { ReportTableExporter } from './common/report-table-exporter.service';
import { ReportUserService } from './common/report-user.service';
import { FiscalReportService } from './fiscal/fiscal-report.service';
import { InventoryReportService } from './inventory/inventory-report.service';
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
const sales = new SalesReportService(reader, scopeService, users);
const inventory = new InventoryReportService(reader, scopeService, users);
const catalogs = { cancellationReasons: async () => [{ code: 1, description: 'Factura mal emitida' }] } as unknown as SiatCatalogsService;
const fiscal = new FiscalReportService(reader, scopeService, catalogs);
const auditReports = new AuditReportService(reader, scopeService);
const exporter = new ReportTableExporter(new ReportExportService(new AuditService(prisma, cls), prisma), scopeService, cls);

/** An instant on a La Paz business day. */
const at = (day: string, hour = 12) => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00-04:00`);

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
  /** The open cash shift of each branch: a POS sale needs a checkout and a shift. */
  shifts: Record<string, string>;
  sales: Record<string, string>;
}

async function purgeMovements(companyId: string) {
  await base.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
    await tx.stockMovement.deleteMany({ where: { companyId } });
  });
}

async function movement(
  f: Fixture,
  m: { product: string; warehouse: string; type: 'INITIAL' | 'SALE' | 'RETURN'; quantity: number; balance: number; cost: string; at: Date; refType?: string; refId?: string },
) {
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
  origin?: 'POS' | 'ORDER';
  status?: 'COMPLETED' | 'CANCELLED';
  subtotal: string;
  total: string;
  at: Date;
  items: { product: string; qty: number; price: string }[];
  pay: { method: 'CASH' | 'QR' | 'CREDIT'; amount: string; change?: string }[];
}

async function sale(f: Fixture, s: SaleSpec) {
  const pos = (s.origin ?? 'POS') === 'POS';
  const checkout = pos ? await base.posCheckout.create({ data: { companyId: f.companyId, cashierId: s.seller, shiftId: f.shifts[s.branch] as string, status: 'COMPLETED' } }) : null;
  const created = await base.sale.create({
    data: {
      ...(checkout ? { checkoutId: checkout.id, shiftId: f.shifts[s.branch] } : {}),
      companyId: f.companyId,
      number: s.number,
      origin: s.origin ?? 'POS',
      branchId: s.branch,
      warehouseId: s.warehouse,
      status: s.status ?? 'COMPLETED',
      subtotal: s.subtotal,
      total: s.total,
      createdById: s.seller,
      createdAt: s.at,
      items: { create: s.items.map((i, index) => ({ companyId: f.companyId, productId: i.product, quantity: i.qty, unitPrice: i.price, lineTotal: (Number(i.price) * i.qty).toFixed(2), sortOrder: index })) },
      payments: { create: s.pay.map((p) => ({ companyId: f.companyId, method: p.method, amount: p.amount, change: p.change ?? '0', ...(p.method === 'CREDIT' ? { dueDate: new Date('2027-01-15') } : {}) })) },
    },
  });
  f.sales[s.key] = created.id;
}

async function invoice(f: Fixture, saleKey: string, branch: string, status: 'PENDING' | 'REJECTED' | 'CANCELLED', extra: Record<string, unknown> = {}) {
  await base.invoice.create({
    data: {
      companyId: f.companyId,
      saleId: f.sales[saleKey] as string,
      branchId: branch,
      status,
      total: '10.00',
      customerTaxName: `Cliente ${saleKey}`,
      customerDocumentType: 1,
      customerDocumentNumber: '123',
      createdAt: at('2026-12-04'),
      ...extra,
    },
  });
}

async function createCompany(tag: string): Promise<Fixture> {
  const company = await base.company.create({ data: { slug: `zbce-${tag}-${run}`, legalName: `Legal ${tag}`, tradeName: `Trade ${tag}`, nit: `${Date.now()}${tag.charCodeAt(0)}`.slice(-10) } });
  const [b0, b1] = await Promise.all([0, 1].map((code) => base.branch.create({ data: { companyId: company.id, code, name: `Sucursal ${tag}${code}` } })));
  const [w0, w1] = await Promise.all([b0, b1].map((br, i) => base.warehouse.create({ data: { companyId: company.id, branchId: br.id, code: `W${tag}${i}`, name: `Almacén ${tag}${i}` } })));
  const [u1, u2] = await Promise.all(['Ana', 'Beto'].map((n) => base.user.create({ data: { email: `${n}-${tag}-${run}@example.test`, name: `${n} ${tag}` } })));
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
  return { companyId: company.id, b0: b0.id, b1: b1.id, w0: w0.id, w1: w1.id, p1: p1.id, p2: p2.id, p3: p3.id, u1: u1.id, u2: u2.id, shifts, sales: {} };
}

let a: Fixture;
let b: Fixture;

beforeAll(async () => {
  a = await createCompany('a');
  b = await createCompany('b');

  // company A · December sales; S3 is cancelled, S4 belongs to November
  await sale(a, { key: 'S1', number: 'V-1', branch: a.b0, warehouse: a.w0, seller: a.u1, subtotal: '40.00', total: '40.00', at: at('2026-12-03'), items: [{ product: a.p1, qty: 2, price: '20.00' }], pay: [{ method: 'CASH', amount: '50.00', change: '10.00' }] });
  await sale(a, { key: 'S2', number: 'V-2', branch: a.b1, warehouse: a.w1, seller: a.u2, origin: 'ORDER', subtotal: '32.00', total: '30.00', at: at('2026-12-04'), items: [{ product: a.p2, qty: 4, price: '8.00' }], pay: [{ method: 'QR', amount: '30.00' }] });
  await sale(a, { key: 'S3', number: 'V-3', branch: a.b0, warehouse: a.w0, seller: a.u1, status: 'CANCELLED', subtotal: '20.00', total: '20.00', at: at('2026-12-06'), items: [{ product: a.p1, qty: 1, price: '20.00' }], pay: [{ method: 'CREDIT', amount: '20.00' }] });
  await sale(a, { key: 'S4', number: 'V-4', branch: a.b0, warehouse: a.w0, seller: a.u1, subtotal: '20.00', total: '20.00', at: at('2026-11-10'), items: [{ product: a.p1, qty: 1, price: '20.00' }], pay: [{ method: 'CASH', amount: '20.00' }] });

  // one unit of S1 taken back (approved on Dec 5) and put on the shelf again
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

  // stock: the kardex (movements with the balance after each) and the levels it ends in
  await movement(a, { product: a.p1, warehouse: a.w0, type: 'INITIAL', quantity: 12, balance: 12, cost: '10', at: at('2026-11-01') });
  await movement(a, { product: a.p1, warehouse: a.w0, type: 'SALE', quantity: -2, balance: 10, cost: '10', at: at('2026-12-03'), refType: 'SALE', refId: a.sales['S1'] });
  await movement(a, { product: a.p1, warehouse: a.w0, type: 'RETURN', quantity: 1, balance: 11, cost: '10', at: at('2026-12-05'), refType: 'SALE_RETURN', refId: ret.id });
  await movement(a, { product: a.p1, warehouse: a.w1, type: 'INITIAL', quantity: 5, balance: 5, cost: '10', at: at('2026-11-01') });
  await movement(a, { product: a.p2, warehouse: a.w1, type: 'INITIAL', quantity: 4, balance: 4, cost: '5', at: at('2026-11-01') });
  await movement(a, { product: a.p2, warehouse: a.w1, type: 'SALE', quantity: -4, balance: 0, cost: '5', at: at('2026-12-04'), refType: 'SALE', refId: a.sales['S2'] });
  await movement(a, { product: a.p3, warehouse: a.w0, type: 'INITIAL', quantity: 20, balance: 20, cost: '2', at: at('2026-06-01') });
  await base.stockLevel.createMany({
    data: [
      { companyId: a.companyId, productId: a.p1, warehouseId: a.w0, quantity: 11 },
      { companyId: a.companyId, productId: a.p1, warehouseId: a.w1, quantity: 5 },
      { companyId: a.companyId, productId: a.p2, warehouseId: a.w1, quantity: 0 },
      { companyId: a.companyId, productId: a.p3, warehouseId: a.w0, quantity: 20 },
    ],
  });
  await base.stockThreshold.createMany({
    data: [
      { companyId: a.companyId, productId: a.p2, warehouseId: a.w1, minStock: 5 },
      { companyId: a.companyId, productId: a.p1, warehouseId: a.w1, minStock: 8 },
    ],
  });
  // 10 ordered of P2 for warehouse 1, 3 already received: 7 still to come
  const supplier = await base.supplier.create({
    data: { companyId: a.companyId, code: 'PRV-1', name: 'Proveedor', origin: 'DOMESTIC', nitStatus: 'NOT_APPLICABLE', currency: 'BOB', paymentTermDays: 0, categories: [], createdById: a.u1 },
  });
  const order = await base.purchaseOrder.create({
    data: { companyId: a.companyId, number: `OC-${run}`, supplierId: supplier.id, branchId: a.b1, warehouseId: a.w1, currency: 'BOB', exchangeRate: '1', paymentTermDays: 0, expectedAt: new Date('2026-12-28'), status: 'SENT', total: '50.00', createdById: a.u1 },
  });
  await base.purchaseOrderItem.create({ data: { companyId: a.companyId, purchaseOrderId: order.id, productId: a.p2, position: 1, quantity: 10, unitCost: '5', subtotal: '50.00', receivedQuantity: 3 } });

  // fiscal: S3's invoice cancelled (approved by Ana), S2's not issued yet, S1's rejected by the SIAT
  await invoice(a, 'S3', a.b0, 'CANCELLED', { cancelledAt: at('2026-12-10'), cancellationReasonCode: 1 });
  await invoice(a, 'S2', a.b1, 'PENDING');
  await invoice(a, 'S1', a.b0, 'REJECTED', { rejectionMessage: 'NIT inválido', lastAttemptAt: at('2026-12-04', 13) });
  await base.auditLog.createMany({
    data: [
      { companyId: a.companyId, userId: a.u1, action: 'sales.sale.cancellation-approve', entity: 'Sale', entityId: a.sales['S3'], before: { status: 'CANCELLATION_PENDING', passwordHash: 'secret' }, after: { status: 'CANCELLED' }, createdAt: at('2026-12-10') },
      { companyId: a.companyId, userId: a.u2, action: 'sales.sale.created', entity: 'Sale', entityId: a.sales['S2'], createdAt: at('2026-12-04') },
      { companyId: a.companyId, userId: a.u2, action: 'auth.login', createdAt: at('2026-12-02') },
    ],
  });

  // company B: a sale, a stock level and an audit row that must never show in A
  await sale(b, { key: 'B1', number: 'V-9', branch: b.b0, warehouse: b.w0, seller: b.u1, subtotal: '999.00', total: '999.00', at: at('2026-12-03'), items: [{ product: b.p1, qty: 1, price: '999.00' }], pay: [{ method: 'CASH', amount: '999.00' }] });
  await invoice(b, 'B1', b.b0, 'PENDING');
  await base.stockLevel.create({ data: { companyId: b.companyId, productId: b.p1, warehouseId: b.w0, quantity: 500 } });
  await base.auditLog.create({ data: { companyId: b.companyId, userId: b.u1, action: 'b.only', createdAt: at('2026-12-03') } });

  grants.set('full', ['inventory.costs.view']);
  grants.set('nocost', []);
  grants.set('limited', []);
  scopes.set('full', null);
  scopes.set('nocost', null);
  scopes.set('limited', [a.b0]);
});

async function removeCompany(f: Fixture) {
  await purgeMovements(f.companyId);
  await base.auditLog.deleteMany({ where: { companyId: f.companyId } });
  await base.saleReturn.deleteMany({ where: { companyId: f.companyId } });
  await base.invoice.deleteMany({ where: { companyId: f.companyId } });
  await base.sale.deleteMany({ where: { companyId: f.companyId } });
  await base.posCheckout.deleteMany({ where: { companyId: f.companyId } });
  await base.cashShift.deleteMany({ where: { companyId: f.companyId } });
  await base.cashRegister.deleteMany({ where: { companyId: f.companyId } });
  await base.siatPointOfSale.deleteMany({ where: { companyId: f.companyId } });
  await base.purchaseOrder.deleteMany({ where: { companyId: f.companyId } });
  await base.supplier.deleteMany({ where: { companyId: f.companyId } });
  await base.stockThreshold.deleteMany({ where: { companyId: f.companyId } });
  await base.stockLevel.deleteMany({ where: { companyId: f.companyId } });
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
  membershipId = 'full';
});

const DEC = { from: '2026-12-01', to: '2026-12-31' };
type Cells = Record<string, string | number | null>;
const rowOf = (rows: { id: string }[], id: string) => rows.find((r) => r.id === id) as unknown as Cells;
const kpi = (result: { kpis: { key: string; value: string }[] }, key: string) => result.kpis.find((k) => k.key === key)?.value;

describe('sales summary (HU-REP-01)', () => {
  it('net sales = sales − approved returns, cancelled sales left out, and it matches the sales table', async () => {
    const result = await sales.summary({ ...DEC, groupBy: 'branch' });

    expect(kpi(result, 'net-sales')).toBe('50.00'); // 40 + 30 − 20
    expect(kpi(result, 'sales-count')).toBe('2');
    expect(result.totals).toMatchObject({ gross: '70.00', returns: '20.00', net: '50.00' });
    // reconciliation: the same filter over the sales themselves gives the same total
    const history = await base.sale.aggregate({ where: { companyId: a.companyId, status: { not: 'CANCELLED' }, createdAt: { gte: at('2026-12-01', 0), lt: at('2027-01-01', 0) } }, _sum: { total: true } });
    expect(history._sum.total?.toFixed(2)).toBe(result.totals?.['gross']);
  });

  it('groups by branch, seller, product, brand, customer and sector, and each grouping adds up to the net total', async () => {
    const byBranch = await sales.summary({ ...DEC, groupBy: 'branch' });
    expect(rowOf(byBranch.rows, a.b0)).toMatchObject({ gross: '40.00', returns: '20.00', net: '20.00' });
    expect(rowOf(byBranch.rows, a.b1)).toMatchObject({ gross: '30.00', net: '30.00' });

    for (const groupBy of ['seller', 'product', 'brand', 'customer', 'sector'] as const) {
      const result = await sales.summary({ ...DEC, groupBy });
      const total = result.rows.reduce((acc, r) => acc.add(Decimal.of(String(r['net']))), Decimal.zero());
      expect(total.toString()).toBe('50.00');
    }
    const byProduct = await sales.summary({ ...DEC, groupBy: 'product' });
    expect(rowOf(byProduct.rows, a.p2)).toMatchObject({ gross: '30.00' }); // the discount of the sale is shared in proportion
  });

  it('filters by origin', async () => {
    const result = await sales.summary({ ...DEC, groupBy: 'branch', origin: 'ORDER' });

    expect(kpi(result, 'net-sales')).toBe('30.00');
    expect(result.rows.map((r) => r.id)).toEqual([a.b1]);
  });

  it('compares with the previous period', async () => {
    const result = await sales.summary({ ...DEC, groupBy: 'branch', compare: true });

    expect(result.comparison).toEqual({ from: '2026-10-31', to: '2026-11-30' });
    expect(result.kpis.find((k) => k.key === 'net-sales')?.previous).toBe('20.00');
    expect(rowOf(result.rows, a.b0)).toMatchObject({ previous: '20.00', delta: '0.00' });
  });

  it('shows cost of sales and margin only with inventory.costs.view', async () => {
    const withCosts = await sales.summary({ ...DEC, groupBy: 'branch' });
    expect(withCosts.totals).toMatchObject({ cost: '30.00', margin: '20.00' }); // 2×10 + 4×5 − 1×10 taken back
    expect(kpi(withCosts, 'gross-margin')).toBe('20.00');

    membershipId = 'nocost';
    const without = await sales.summary({ ...DEC, groupBy: 'branch' });
    expect(JSON.stringify(without)).not.toMatch(/cost|margin/i);
  });

  it('never sees another company and respects the branch of a limited user', async () => {
    expect(JSON.stringify(await sales.summary({ ...DEC, groupBy: 'customer' }))).not.toContain('999');

    membershipId = 'limited';
    const limited = await sales.summary({ ...DEC, groupBy: 'branch' });
    expect(kpi(limited, 'net-sales')).toBe('20.00');
    expect(limited.rows.map((r) => r.id)).toEqual([a.b0]);

    current = b.companyId;
    membershipId = 'full';
    expect(kpi(await sales.summary({ ...DEC, groupBy: 'branch' }), 'net-sales')).toBe('999.00');
  });

  it('rejects a range of more than 366 days', async () => {
    await expect(sales.summary({ from: '2025-01-01', to: '2026-12-31', groupBy: 'branch' })).rejects.toMatchObject({ response: { code: 'REPORT_RANGE_TOO_LARGE' } });
  });
});

describe('payment methods, branch × month and the daily report (HU-REP-07)', () => {
  it('splits cash (net of the change), digital and credit', async () => {
    const result = await sales.paymentMethods(DEC);

    expect(kpi(result, 'cash')).toBe('40.00');
    expect(kpi(result, 'digital')).toBe('30.00');
    expect(kpi(result, 'credit')).toBe('0.00'); // the credit sale was cancelled
  });

  it('compares each branch with the same days of the previous month', async () => {
    const result = await sales.branchMonth(DEC);

    expect(result.comparison).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(rowOf(result.rows, a.b0)).toMatchObject({ current: '20.00', previous: '20.00', delta: '0.00' });
    expect(rowOf(result.rows, a.b1)).toMatchObject({ current: '30.00', previous: '0.00' });
  });

  it('lists the sales of one day', async () => {
    const result = await sales.daily({ from: '2026-12-03', to: '2026-12-03' });

    expect(result.rows.map((r) => r['number'])).toEqual(['V-1']);
    expect(kpi(result, 'cash')).toBe('40.00');
    expect(result.totals).toMatchObject({ total: '40.00' });
  });
});

describe('inventory (HU-REP-02)', () => {
  it('values stock at the average cost and the total reconciles with the kardex', async () => {
    const result = await inventory.valuation({ ...DEC, groupBy: 'warehouse' });

    expect(kpi(result, 'stock-value')).toBe('200.00'); // 16 × 10 + 20 × 2
    expect(rowOf(result.rows, a.w0)).toMatchObject({ quantity: 31, value: '150.00' });
    expect(rowOf(result.rows, a.w1)).toMatchObject({ quantity: 5, value: '50.00' });

    // the kardex: the balance after the last movement of each product and warehouse
    const last = await base.$queryRaw<{ qty: number }[]>`
      SELECT DISTINCT ON (product_id, warehouse_id) balance_after AS qty FROM stock_movements WHERE company_id = ${a.companyId}::uuid ORDER BY product_id, warehouse_id, created_at DESC, id DESC`;
    expect(last.reduce((sum, r) => sum + r.qty, 0)).toBe(Number(kpi(result, 'units')));
  });

  it('groups by category, brand and product', async () => {
    for (const groupBy of ['category', 'brand', 'product'] as const) {
      const result = await inventory.valuation({ ...DEC, groupBy });
      expect(result.totals).toMatchObject({ value: '200.00', quantity: 36 });
    }
  });

  it('hides the values without inventory.costs.view and keeps the quantities', async () => {
    membershipId = 'nocost';
    const result = await inventory.valuation({ ...DEC, groupBy: 'warehouse' });

    expect(result.columns?.map((c) => c.key)).not.toContain('value');
    expect(result.kpis.map((k) => k.key)).not.toContain('stock-value');
    expect(result.totals).toMatchObject({ quantity: 36 });
    const turnover = await inventory.turnover(DEC);
    expect(turnover.columns?.map((c) => c.key)).not.toContain('costOfSales');
  });

  it('computes turnover and days of inventory per product', async () => {
    const result = await inventory.turnover(DEC);

    expect(rowOf(result.rows, a.p2)).toMatchObject({ sold: 4, average: '2.0', turnover: '2.00', days: '15.5' });
    expect(rowOf(result.rows, a.p1)).toMatchObject({ sold: 1 }); // 2 sold, 1 taken back
  });

  it('lists the products with no movement for N days (default 90)', async () => {
    expect((await inventory.noMovement(DEC)).rows.map((r) => r.id)).toEqual([a.p3]);
    expect((await inventory.noMovement({ ...DEC, days: 10 })).rows.map((r) => r.id).sort()).toEqual([a.p1, a.p3].sort());
  });

  it('lists stock-outs and what is still to be received', async () => {
    const result = await inventory.stockouts(DEC);

    expect(rowOf(result.rows, `${a.p2}:${a.w1}`)).toMatchObject({ stock: 0, minimum: 5, incoming: 7 });
    expect(rowOf(result.rows, `${a.p1}:${a.w1}`)).toMatchObject({ stock: 5, minimum: 8, incoming: 0 });
    expect(result.rows).toHaveLength(2);
  });

  it('is isolated per company', async () => {
    current = b.companyId;
    const result = await inventory.valuation({ ...DEC, groupBy: 'warehouse' });

    expect(kpi(result, 'units')).toBe('500');
    expect(JSON.stringify(result)).not.toContain(a.w0);
  });
});

describe('fiscal (HU-REP-05)', () => {
  it('lists cancelled invoices with the reason and who approved', async () => {
    const result = await fiscal.cancelled(DEC);

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ reason: 'Factura mal emitida', user: 'Ana a', customer: 'Cliente S3' });
  });

  it('lists the invoices the SIAT has not accepted', async () => {
    const result = await fiscal.unissued(DEC);

    expect(result.rows.map((r) => r['customer']).sort()).toEqual(['Cliente S1', 'Cliente S2']);
    expect(result.rows.find((r) => r['customer'] === 'Cliente S1')).toMatchObject({ status: 'Rechazada por el SIAT', error: 'NIT inválido' });
    expect(kpi(result, 'unissued-rejected')).toBe('1');
  });

  it('is isolated per company and respects the branch', async () => {
    membershipId = 'limited';
    expect((await fiscal.unissued(DEC)).rows.map((r) => r['customer'])).toEqual(['Cliente S1']);

    current = b.companyId;
    membershipId = 'full';
    expect((await fiscal.unissued(DEC)).rows.map((r) => r['customer'])).toEqual(['Cliente B1']);
  });
});

describe('audit log (HU-REP-06)', () => {
  it('filters by user, entity and action and paginates', async () => {
    expect((await auditReports.list(DEC)).page?.total).toBe(3);
    expect((await auditReports.list({ ...DEC, entity: 'Sale' })).page?.total).toBe(2);
    expect((await auditReports.list({ ...DEC, action: 'auth.login' })).rows).toHaveLength(1);
    expect((await auditReports.list({ ...DEC, userId: a.u1 })).page?.total).toBe(1);
    expect((await auditReports.list({ ...DEC, size: 2, page: 2 })).rows).toHaveLength(1);
  });

  it('shows before and after with credentials redacted', async () => {
    const row = (await auditReports.list({ ...DEC, action: 'sales.sale.cancellation-approve' })).rows[0] as { id: string };
    const detail = await auditReports.detail(row.id);

    expect(detail.before).toEqual({ status: 'CANCELLATION_PENDING', passwordHash: '[REDACTED]' });
    expect(detail.after).toEqual({ status: 'CANCELLED' });
  });

  it('never returns another company, by list or by id', async () => {
    expect(JSON.stringify(await auditReports.list(DEC))).not.toContain('b.only');

    current = b.companyId;
    const own = await auditReports.list(DEC);
    expect(own.rows.map((r) => r['action'])).toEqual(['b · only']);
    const idOfB = (own.rows[0] as { id: string }).id;

    current = a.companyId;
    await expect(auditReports.detail(idOfB)).rejects.toMatchObject({ response: { code: 'AUDIT_ENTRY_NOT_FOUND' } });
  });

  it('offers the filters seen in the range', async () => {
    const filters = await auditReports.filters(DEC);

    expect(filters.actions).toEqual(['auth.login', 'sales.sale.cancellation-approve', 'sales.sale.created']);
    expect(filters.users.map((u) => u.name).sort()).toEqual(['Ana a', 'Beto a']);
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
    const { res, headers } = response();
    const file = await exporter.export(res, { ...DEC, format: 'xlsx' }, { key: 'sales.summary', base: 'ventas-resumen', heading: 'Ventas · Resumen', load: () => sales.summary({ ...DEC, groupBy: 'branch' }) });

    expect(headers['Content-Disposition']).toContain('ventas-resumen-2026-12-01-2026-12-31.xlsx');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load((await bytesOf(file as never)) as never);
    const rows: string[][] = [];
    workbook.worksheets[0].eachRow((row) => rows.push((row.values as unknown[]).slice(1).map(String)));
    expect(rows.find((r) => r[0] === 'Total')?.[1]).toBe('70.00'); // "Ventas" of the total row
    const logged = await base.auditLog.findFirst({ where: { companyId: a.companyId, action: 'reports.exported' } });
    expect(logged?.entityId).toBe('sales.summary');
  });

  it('builds a PDF', async () => {
    const { res } = response();
    const file = await exporter.export(res, { ...DEC, format: 'pdf' }, { key: 'sales.payment-methods', base: 'ventas-medios', heading: 'Ventas · Por medio de pago', load: () => sales.paymentMethods(DEC) });

    expect((await bytesOf(file as never)).subarray(0, 4).toString()).toBe('%PDF');
  });
});
