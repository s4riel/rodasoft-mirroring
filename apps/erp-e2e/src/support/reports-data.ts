import type { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';

/** Marks everything the reports specs write, so a cleanup (and a crashed earlier run) can find it. */
export const RS_PREFIX = 'E2E-RS';
/** A month with no demo data (the seed starts in October 2026), so the figures of the reports are exactly the ones written here. */
export const MONTH = { from: '2026-03-01', to: '2026-03-31', previousFrom: '2026-02-01', previousTo: '2026-02-28' };
export const DAY = '2026-03-03';

/** An instant on a La Paz business day. */
export const at = (day: string, hour = 12) => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00-04:00`);

export interface ReportsFixture {
  companyId: string;
  userId: string;
  userName: string;
  /** Huayna Kapac (first branch) and the second branch, with the main warehouse of each. */
  b0: { id: string; name: string; warehouseId: string };
  b1: { id: string; name: string; warehouseId: string };
  p1: { id: string; code: string; cost: string };
  p2: { id: string; code: string; cost: string };
  sales: Record<'S1' | 'S2' | 'S3' | 'S4', string>;
  /** Unit cost of the two products, to compute the expected margin. */
  expected: { gross: string; returns: string; net: string; cost: string; margin: string };
}

const money = (value: number) => value.toFixed(2);

/**
 * Four sales and one return of the demo company in March 2026: S1 (branch 0, POS, 2 × P1 for Bs 40, paid Bs 50 in cash, Bs 10 of change),
 * S2 (branch 1, an order, 4 × P2, Bs 32 less a Bs 2 discount = Bs 30, paid by QR), S3 (branch 0, cancelled: it never counts) and S4 (February,
 * branch 0, Bs 20). The return takes one unit of S1 back (Bs 20). So March has gross 70, returns 20, net 50; February has net 20.
 * Invoices, audit rows and stock are written by the specs that need them.
 */
export async function createSalesFixture(prisma: PrismaClient, email: string): Promise<ReportsFixture> {
  const membership = await prisma.membership.findFirstOrThrow({ where: { user: { email }, company: { slug: 'rodalaser' } }, select: { companyId: true, userId: true, user: { select: { name: true } } } });
  const companyId = membership.companyId;
  const branches = await prisma.branch.findMany({ where: { companyId, status: 'ACTIVE' }, orderBy: { code: 'asc' }, take: 2, select: { id: true, name: true } });
  const withWarehouse = await Promise.all(
    branches.map(async (b) => ({ ...b, warehouseId: (await prisma.warehouse.findFirstOrThrow({ where: { companyId, branchId: b.id, isMain: true, status: 'ACTIVE' }, select: { id: true } })).id })),
  );
  const [b0, b1] = withWarehouse as [(typeof withWarehouse)[number], (typeof withWarehouse)[number]];
  const products = await prisma.product.findMany({ where: { companyId, status: 'ACTIVE', cost: { gt: 0 } }, orderBy: { manufacturerCode: 'asc' }, take: 2, select: { id: true, manufacturerCode: true, cost: true } });
  const [pa, pb] = products as [(typeof products)[number], (typeof products)[number]];
  const p1 = { id: pa.id, code: pa.manufacturerCode, cost: pa.cost?.toFixed(2) ?? '0.00' };
  const p2 = { id: pb.id, code: pb.manufacturerCode, cost: pb.cost?.toFixed(2) ?? '0.00' };

  await cleanSalesFixture(prisma, companyId);

  // a POS sale needs a checkout and a shift: one closed shift per branch, on the register the seed made for it
  const shiftOf = new Map<string, string>();
  for (const [index, branch] of [b0, b1].entries()) {
    const register = await prisma.cashRegister.findFirstOrThrow({ where: { companyId, branchId: branch.id }, select: { id: true } });
    const shift = await prisma.cashShift.create({
      data: { companyId, registerId: register.id, number: `${RS_PREFIX}-T${index}`, status: 'CLOSED', openingFloat: '0', openedById: membership.userId, openedAt: at('2026-02-01', 8), closedById: membership.userId, closedAt: at('2026-02-01', 20) },
    });
    shiftOf.set(branch.id, shift.id);
  }

  const sales = {} as ReportsFixture['sales'];
  const make = async (key: keyof typeof sales, s: { branch: typeof b0; origin?: 'POS' | 'ORDER'; status?: 'COMPLETED' | 'CANCELLED'; subtotal: string; total: string; day: string; hour?: number; items: { product: string; qty: number; price: string }[]; pay: { method: 'CASH' | 'QR' | 'CREDIT'; amount: string; change?: string }[] }) => {
    const pos = (s.origin ?? 'POS') === 'POS';
    const checkout = pos ? await prisma.posCheckout.create({ data: { companyId, cashierId: membership.userId, shiftId: shiftOf.get(s.branch.id) as string, status: 'COMPLETED' } }) : null;
    const sale = await prisma.sale.create({
      data: {
        companyId,
        number: `${RS_PREFIX}-${key}`,
        origin: s.origin ?? 'POS',
        branchId: s.branch.id,
        warehouseId: s.branch.warehouseId,
        status: s.status ?? 'COMPLETED',
        subtotal: s.subtotal,
        total: s.total,
        createdById: membership.userId,
        createdAt: at(s.day, s.hour ?? 12),
        ...(checkout ? { checkoutId: checkout.id, shiftId: shiftOf.get(s.branch.id) } : {}),
        items: { create: s.items.map((i, index) => ({ companyId, productId: i.product, quantity: i.qty, unitPrice: i.price, lineTotal: money(Number(i.price) * i.qty), sortOrder: index })) },
        payments: { create: s.pay.map((p) => ({ companyId, method: p.method, amount: p.amount, change: p.change ?? '0', ...(p.method === 'CREDIT' ? { dueDate: new Date('2026-04-15') } : {}) })) },
      },
    });
    sales[key] = sale.id;
  };
  await make('S1', { branch: b0, subtotal: '40.00', total: '40.00', day: DAY, items: [{ product: p1.id, qty: 2, price: '20.00' }], pay: [{ method: 'CASH', amount: '50.00', change: '10.00' }] });
  await make('S2', { branch: b1, origin: 'ORDER', subtotal: '32.00', total: '30.00', day: '2026-03-04', items: [{ product: p2.id, qty: 4, price: '8.00' }], pay: [{ method: 'QR', amount: '30.00' }] });
  await make('S3', { branch: b0, status: 'CANCELLED', subtotal: '20.00', total: '20.00', day: '2026-03-06', items: [{ product: p1.id, qty: 1, price: '20.00' }], pay: [{ method: 'CREDIT', amount: '20.00' }] });
  await make('S4', { branch: b0, subtotal: '20.00', total: '20.00', day: '2026-02-10', items: [{ product: p1.id, qty: 1, price: '20.00' }], pay: [{ method: 'CASH', amount: '20.00' }] });

  const item = await prisma.saleItem.findFirstOrThrow({ where: { saleId: sales.S1 } });
  await prisma.saleReturn.create({
    data: {
      companyId,
      saleId: sales.S1,
      number: `${RS_PREFIX}-DEV`,
      status: 'APPROVED',
      reason: 'DEFECT',
      refundMethod: 'CASH',
      total: '20.00',
      createdById: membership.userId,
      approvedAt: at('2026-03-05'),
      items: { create: [{ companyId, saleItemId: item.id, quantity: 1, condition: 'RESTOCK', refundAmount: '20.00' }] },
    },
  });

  // no stock movements are written, so the cost of sales falls back to the cost of the product: 2 × P1 + 4 × P2 − 1 × P1
  const cost = Number(p1.cost) * 2 + Number(p2.cost) * 4 - Number(p1.cost);
  return {
    companyId,
    userId: membership.userId,
    userName: membership.user.name,
    b0,
    b1,
    p1,
    p2,
    sales,
    expected: { gross: '70.00', returns: '20.00', net: '50.00', cost: money(cost), margin: money(50 - cost) },
  };
}

/** Removes what `createSalesFixture` and the specs that build on it wrote, in the order the foreign keys need. */
export async function cleanSalesFixture(prisma: PrismaClient, companyId: string): Promise<void> {
  const where = { companyId, number: { startsWith: RS_PREFIX } };
  const sales = await prisma.sale.findMany({ where, select: { id: true } });
  const ids = sales.map((s) => s.id);
  // the demo data starts in October 2026, so the audit rows of March 2026 are the ones the specs wrote
  await prisma.auditLog.deleteMany({ where: { companyId, OR: [{ entityId: { in: ids } }, { createdAt: { gte: at('2026-03-01', 0), lt: at('2026-04-01', 0) } }] } });
  await prisma.saleReturn.deleteMany({ where: { companyId, number: { startsWith: RS_PREFIX } } });
  await prisma.invoice.deleteMany({ where: { companyId, saleId: { in: ids } } });
  await prisma.sale.deleteMany({ where });
  await prisma.posCheckout.deleteMany({ where: { companyId, shift: { number: { startsWith: RS_PREFIX } } } });
  await prisma.cashShift.deleteMany({ where: { companyId, number: { startsWith: RS_PREFIX } } });
}

export const LIMITED_PASSWORD = 'Clave.E2E.2026';

export interface LimitedUser {
  id: string;
  email: string;
  name: string;
  roleKey: string;
}

/** A throwaway person whose role holds only `permissions`, to see what the reports menu hides from them. */
export async function createLimitedUser(prisma: PrismaClient, companyId: string, tag: string, permissions: string[]): Promise<LimitedUser> {
  const suffix = String(Date.now()).slice(-6);
  const roleKey = `e2e-rs-${tag}`;
  await removeLimitedUser(prisma, companyId, tag);
  const role = await prisma.role.create({ data: { companyId, key: roleKey, name: `E2E reportes ${tag}` } });
  await prisma.rolePermission.createMany({ data: permissions.map((permissionKey) => ({ roleId: role.id, permissionKey })) });
  const email = `e2e-rs-${tag}-${suffix}@rodalaser.test`;
  const name = `E2E Reportes ${tag}`;
  const user = await prisma.user.create({ data: { email, name, passwordHash: await hash(LIMITED_PASSWORD) } });
  await prisma.membership.create({ data: { companyId, userId: user.id, roleId: role.id, allBranches: true, status: 'ACTIVE' } });
  return { id: user.id, email, name, roleKey };
}

export async function removeLimitedUser(prisma: PrismaClient, companyId: string, tag: string): Promise<void> {
  const users = await prisma.user.findMany({ where: { email: { startsWith: `e2e-rs-${tag}-` } }, select: { id: true } });
  for (const user of users) {
    await prisma.refreshToken.deleteMany({ where: { userId: user.id } });
    await prisma.membership.deleteMany({ where: { userId: user.id } });
    await prisma.auditLog.deleteMany({ where: { userId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
  }
  await prisma.role.deleteMany({ where: { companyId, key: `e2e-rs-${tag}` } });
}
