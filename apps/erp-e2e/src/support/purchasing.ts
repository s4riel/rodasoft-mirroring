import type { PrismaClient } from '@prisma/client';

/**
 * Data helpers of the purchasing E2E flows (HU-COM-11…20). The screens under test are driven through the UI; what is only a starting
 * point (a supplier, an order already sent) is written straight into the database, and `cleanPurchasing` removes everything a flow
 * created, in the order the foreign keys allow, by the prefix of the supplier names.
 */

export const E2E_PREFIX = 'E2E Flujo';

export interface Scope {
  companyId: string;
  userId: string;
  branchId: string;
  warehouseId: string;
  productId: string;
  productCode: string;
}

/** The company, the administrator, the first branch with its main warehouse and one active product of the demo data. */
export async function scope(prisma: PrismaClient, email: string): Promise<Scope> {
  const membership = await prisma.membership.findFirstOrThrow({ where: { user: { email }, company: { slug: 'rodalaser' } }, select: { companyId: true, userId: true } });
  const branch = await prisma.branch.findFirstOrThrow({ where: { companyId: membership.companyId, status: 'ACTIVE' }, orderBy: { code: 'asc' }, select: { id: true } });
  const warehouse = await prisma.warehouse.findFirstOrThrow({ where: { companyId: membership.companyId, branchId: branch.id, isMain: true, status: 'ACTIVE' }, select: { id: true } });
  const product = await prisma.product.findFirstOrThrow({ where: { companyId: membership.companyId, status: 'ACTIVE' }, orderBy: { manufacturerCode: 'asc' }, select: { id: true, manufacturerCode: true } });
  return { companyId: membership.companyId, userId: membership.userId, branchId: branch.id, warehouseId: warehouse.id, productId: product.id, productCode: product.manufacturerCode };
}

export async function createSupplier(prisma: PrismaClient, s: Scope, name: string, opts: { foreign?: boolean; email?: string } = {}) {
  const suffix = String(Date.now()).slice(-6);
  return prisma.supplier.create({
    data: {
      companyId: s.companyId,
      code: `E2E-${suffix}`,
      name: `${E2E_PREFIX} ${name}`,
      origin: opts.foreign ? 'FOREIGN' : 'DOMESTIC',
      nit: opts.foreign ? null : `1${String(Date.now()).slice(-9)}`,
      // a NIT the simulated SIN knows (it only refuses the ones that start with 999)
      nitStatus: opts.foreign ? 'NOT_APPLICABLE' : 'VERIFIED',
      nitVerifiedAt: opts.foreign ? null : new Date(),
      currency: opts.foreign ? 'USD' : 'BOB',
      paymentTermDays: 30,
      email: opts.email ?? null,
      createdById: s.userId,
    },
  });
}

/** An order of one product, `quantity` pieces at `unitCost`, in the given status (the dates are filled for what it went through). */
export async function createOrder(
  prisma: PrismaClient,
  s: Scope,
  supplier: { id: string; currency: 'BOB' | 'USD' },
  opts: { status: 'DRAFT' | 'SENT'; quantity: number; unitCost: string; number: string },
) {
  const total = (opts.quantity * Number(opts.unitCost)).toFixed(2);
  const now = new Date();
  return prisma.purchaseOrder.create({
    data: {
      companyId: s.companyId,
      number: opts.number,
      supplierId: supplier.id,
      branchId: s.branchId,
      warehouseId: s.warehouseId,
      currency: supplier.currency,
      exchangeRate: supplier.currency === 'USD' ? '6.9600' : '1.0000',
      paymentTermDays: 30,
      expectedAt: new Date(`${new Date(now.getTime() + 7 * 86_400_000).toISOString().slice(0, 10)}T00:00:00Z`),
      status: opts.status,
      total,
      submittedAt: opts.status === 'SENT' ? now : null,
      approvedAt: opts.status === 'SENT' ? now : null,
      sentAt: opts.status === 'SENT' ? now : null,
      createdById: s.userId,
      items: { create: [{ companyId: s.companyId, productId: s.productId, position: 0, quantity: opts.quantity, unitCost: opts.unitCost, subtotal: total }] },
    },
    include: { items: true },
  });
}

/** Removes the suppliers of the flows and everything that hangs from them, and the sequences' side effects that must not stay. */
export async function cleanPurchasing(prisma: PrismaClient, companyId: string) {
  if (!companyId) return;
  const suppliers = await prisma.supplier.findMany({ where: { companyId, name: { startsWith: E2E_PREFIX } }, select: { id: true } });
  const ids = suppliers.map((supplier) => supplier.id);
  const orders = await prisma.purchaseOrder.findMany({ where: { companyId, supplierId: { in: ids } }, select: { id: true } });
  const orderIds = orders.map((order) => order.id);
  const invoices = await prisma.purchaseInvoice.findMany({ where: { companyId, supplierId: { in: ids } }, select: { id: true } });
  await prisma.purchaseBookEntry.deleteMany({ where: { companyId, purchaseInvoiceId: { in: invoices.map((invoice) => invoice.id) } } });
  await prisma.supplierPayment.deleteMany({ where: { companyId, supplierId: { in: ids } } });
  await prisma.purchaseInvoice.deleteMany({ where: { companyId, supplierId: { in: ids } } });
  await prisma.importFile.deleteMany({ where: { companyId, purchaseOrderId: { in: orderIds } } });
  await prisma.stockAdjustment.deleteMany({ where: { companyId, goodsReceipt: { purchaseOrderId: { in: orderIds } } } });
  await prisma.goodsReceipt.deleteMany({ where: { companyId, purchaseOrderId: { in: orderIds } } });
  await prisma.approvalRequest.deleteMany({ where: { companyId, type: 'PURCHASE_ORDER', subjectId: { in: orderIds } } });
  await prisma.purchaseOrder.deleteMany({ where: { companyId, id: { in: orderIds } } });
  await prisma.supplierDocument.deleteMany({ where: { companyId, supplierId: { in: ids } } });
  await prisma.supplier.deleteMany({ where: { companyId, id: { in: ids } } });
  await prisma.outboxEvent.deleteMany({ where: { companyId, type: { in: ['purchase-order.email', 'goods-receipt.confirmed', 'purchase-invoice.registered', 'supplier-payment.paid', 'import-file.confirmed'] } } });
}
