/**
 * Demo purchasing data (HU-COM-01, 02): suppliers PR-001…005 (domestic and foreign, one with an observed NIT) and orders OC-0031…0034
 * in different states, the numbers of the Figma design (docs/purchasing/design-notes.md). Idempotent: a supplier or an order that
 * already exists is left as it is, and the sequences only ever move forward. Names are display data in Spanish; NITs starting with
 * 999 are the ones the simulated SIN does not know.
 */
import type { PrismaClient, Prisma } from '@prisma/client';
import { purchaseOrderTotals } from '@rodasoft/domain';

interface DemoSupplier {
  code: string;
  name: string;
  nit: string | null;
  nitStatus: 'VERIFIED' | 'OBSERVED' | 'NOT_APPLICABLE';
  countryCode?: string;
  countryName?: string;
  currency: 'BOB' | 'USD';
  paymentTermDays: number;
  advancePercent?: string;
  address: string;
  phone?: string;
  email?: string;
  categories: string[];
}

const SUPPLIERS: DemoSupplier[] = [
  { code: 'PR-001', name: 'Distribuidora Andina Demo S.R.L.', nit: '1020304110', nitStatus: 'VERIFIED', currency: 'BOB', paymentTermDays: 30, address: 'Av. Blanco Galindo km 4, Cochabamba', phone: '4 4400100', email: 'ventas@andina.demo', categories: ['Rodamientos'] },
  { code: 'PR-002', name: 'Transportes Demo Ltda.', nit: '1020304121', nitStatus: 'VERIFIED', currency: 'BOB', paymentTermDays: 0, address: 'Av. Petrolera 1200, Cochabamba', categories: ['Servicios'] },
  { code: 'PR-003', name: 'Embalajes Demo S.A.', nit: '9991234567', nitStatus: 'OBSERVED', currency: 'BOB', paymentTermDays: 15, address: 'Zona Sud, Cochabamba', categories: ['Accesorios'] },
  { code: 'PR-004', name: 'SKF Sweden AB (demo)', nit: null, nitStatus: 'NOT_APPLICABLE', countryCode: 'SE', countryName: 'Suecia', currency: 'USD', paymentTermDays: 0, advancePercent: '50.00', address: 'Gothenburg, Suecia', email: 'export@skf.demo', categories: ['Rodamientos', 'Retenes y sellos'] },
  { code: 'PR-005', name: 'NSK Japan Ltd. (demo)', nit: null, nitStatus: 'NOT_APPLICABLE', countryCode: 'JP', countryName: 'Japón', currency: 'USD', paymentTermDays: 0, advancePercent: '30.00', address: 'Tokio, Japón', categories: ['Rodamientos'] },
];

interface DemoOrder {
  number: string;
  supplierCode: string;
  status: 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'SENT' | 'RECEIVED';
  daysAgo: number;
  deliveryInDays: number;
  /** quantity and unit cost of the first products of the catalogue */
  lines: { quantity: number; unitCost: string }[];
}

const ORDERS: DemoOrder[] = [
  { number: 'OC-0031', supplierCode: 'PR-001', status: 'RECEIVED', daysAgo: 40, deliveryInDays: -30, lines: [{ quantity: 20, unitCost: '85.0000' }, { quantity: 10, unitCost: '120.5000' }] },
  { number: 'OC-0032', supplierCode: 'PR-004', status: 'SENT', daysAgo: 20, deliveryInDays: 25, lines: [{ quantity: 100, unitCost: '12.3000' }, { quantity: 60, unitCost: '18.7500' }] },
  { number: 'OC-0033', supplierCode: 'PR-001', status: 'PENDING_APPROVAL', daysAgo: 3, deliveryInDays: 10, lines: [{ quantity: 30, unitCost: '95.0000' }] },
  { number: 'OC-0034', supplierCode: 'PR-002', status: 'DRAFT', daysAgo: 1, deliveryInDays: 7, lines: [{ quantity: 5, unitCost: '240.0000' }] },
];

const DAY = 86_400_000;
const DEMO_RATE = '6.9600';

export async function seedPurchasing(prisma: PrismaClient, companyId: string, userId: string, now = new Date()): Promise<void> {
  for (const demo of SUPPLIERS) {
    const exists = await prisma.supplier.findUnique({ where: { companyId_code: { companyId, code: demo.code } }, select: { id: true } });
    if (exists) continue;
    const country = demo.countryCode
      ? await prisma.country.upsert({
          where: { companyId_code: { companyId, code: demo.countryCode } },
          update: {},
          create: { companyId, code: demo.countryCode, name: demo.countryName ?? demo.countryCode },
        })
      : null;
    await prisma.supplier.create({
      data: {
        companyId,
        code: demo.code,
        name: demo.name,
        origin: demo.nit ? 'DOMESTIC' : 'FOREIGN',
        nit: demo.nit,
        nitStatus: demo.nitStatus,
        nitVerifiedAt: demo.nitStatus === 'VERIFIED' ? now : null,
        nitVerifiedById: demo.nitStatus === 'VERIFIED' ? userId : null,
        countryId: country?.id ?? null,
        currency: demo.currency,
        paymentTermDays: demo.paymentTermDays,
        advancePercent: demo.advancePercent ?? null,
        address: demo.address,
        phone: demo.phone ?? null,
        email: demo.email ?? null,
        categories: demo.categories,
        createdById: userId,
      },
    });
  }

  const branch = await prisma.branch.findFirst({ where: { companyId, status: 'ACTIVE' }, orderBy: { code: 'asc' }, select: { id: true } });
  const warehouse = branch ? await prisma.warehouse.findFirst({ where: { companyId, branchId: branch.id, isMain: true, status: 'ACTIVE' }, select: { id: true } }) : null;
  const products = await prisma.product.findMany({ where: { companyId, status: 'ACTIVE' }, orderBy: { manufacturerCode: 'asc' }, take: 2, select: { id: true } });
  if (branch && warehouse && products.length > 0) {
    for (const demo of ORDERS) {
      const exists = await prisma.purchaseOrder.findUnique({ where: { companyId_number: { companyId, number: demo.number } }, select: { id: true } });
      if (exists) continue;
      const supplier = await prisma.supplier.findUniqueOrThrow({ where: { companyId_code: { companyId, code: demo.supplierCode } } });
      const lines = demo.lines.slice(0, products.length);
      const totals = purchaseOrderTotals(lines);
      const created = new Date(now.getTime() - demo.daysAgo * DAY);
      const submitted = demo.status === 'DRAFT' ? null : new Date(created.getTime() + DAY);
      const approved = ['APPROVED', 'SENT', 'RECEIVED'].includes(demo.status) ? new Date(created.getTime() + 2 * DAY) : null;
      const sent = ['SENT', 'RECEIVED'].includes(demo.status) ? new Date(created.getTime() + 3 * DAY) : null;
      const received = demo.status === 'RECEIVED' ? new Date(created.getTime() + 10 * DAY) : null;
      const data: Prisma.PurchaseOrderUncheckedCreateInput = {
        companyId,
        number: demo.number,
        supplierId: supplier.id,
        branchId: branch.id,
        warehouseId: warehouse.id,
        currency: supplier.currency,
        exchangeRate: supplier.currency === 'USD' ? DEMO_RATE : '1.0000',
        paymentTermDays: supplier.paymentTermDays,
        advancePercent: supplier.advancePercent,
        expectedAt: new Date(`${new Date(now.getTime() + demo.deliveryInDays * DAY).toISOString().slice(0, 10)}T00:00:00Z`),
        status: demo.status,
        total: totals.total,
        submittedAt: submitted,
        approvedAt: approved,
        sentAt: sent,
        receivedAt: received,
        createdById: userId,
        createdAt: created,
        items: {
          create: lines.map((line, position) => ({
            companyId,
            productId: products[position].id,
            position,
            quantity: line.quantity,
            unitCost: line.unitCost,
            subtotal: totals.subtotals[position],
            receivedQuantity: demo.status === 'RECEIVED' ? line.quantity : 0,
          })),
        },
      };
      const order = await prisma.purchaseOrder.create({ data });
      if (demo.status === 'PENDING_APPROVAL') {
        await prisma.approvalRequest.create({ data: { companyId, type: 'PURCHASE_ORDER', subjectId: order.id, requestedById: userId } });
      }
    }
  }

  // the numbers of the demo are taken: the next supplier is PR-006 and the next order OC-0035
  for (const [key, last] of [['SUPPLIER', 5], ['PURCHASE_ORDER', 34]] as const) {
    await prisma.$executeRaw`
      INSERT INTO document_sequences (id, company_id, key, last) VALUES (gen_random_uuid(), ${companyId}::uuid, ${key}, ${last})
      ON CONFLICT (company_id, key) DO UPDATE SET last = GREATEST(document_sequences.last, ${last})`;
  }
}
