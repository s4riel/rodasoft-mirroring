/**
 * Demo purchasing data (HU-COM-01, 02): suppliers PR-001…005 (domestic and foreign, one with an observed NIT) and orders OC-0031…0034
 * in different states, the numbers of the Figma design (docs/purchasing/design-notes.md). Idempotent: a supplier or an order that
 * already exists is left as it is, and the sequences only ever move forward. Names are display data in Spanish; NITs starting with
 * 999 are the ones the simulated SIN does not know.
 */
import type { PrismaClient, Prisma } from '@prisma/client';
import { Decimal, purchaseOrderTotals, purchaseVatCredit, receiptLineValue } from '@rodasoft/domain';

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
  status: 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'SENT' | 'IN_IMPORT' | 'RECEIVED';
  daysAgo: number;
  deliveryInDays: number;
  /** quantity and unit cost of the first products of the catalogue */
  lines: { quantity: number; unitCost: string }[];
}

const ORDERS: DemoOrder[] = [
  { number: 'OC-0031', supplierCode: 'PR-001', status: 'RECEIVED', daysAgo: 40, deliveryInDays: -30, lines: [{ quantity: 20, unitCost: '85.0000' }, { quantity: 10, unitCost: '120.5000' }] },
  { number: 'OC-0032', supplierCode: 'PR-004', status: 'IN_IMPORT', daysAgo: 20, deliveryInDays: 25, lines: [{ quantity: 100, unitCost: '12.3000' }, { quantity: 60, unitCost: '18.7500' }] },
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
      const approved = ['APPROVED', 'SENT', 'IN_IMPORT', 'RECEIVED'].includes(demo.status) ? new Date(created.getTime() + 2 * DAY) : null;
      const sent = ['SENT', 'IN_IMPORT', 'RECEIVED'].includes(demo.status) ? new Date(created.getTime() + 3 * DAY) : null;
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

  await seedPurchasingFlow(prisma, companyId, userId, now);

  // the numbers of the demo are taken: the next supplier is PR-006, the next order OC-0035, receipt RC-0014, file IMP-008 and payment PG-0010
  for (const [key, last] of [['SUPPLIER', 5], ['PURCHASE_ORDER', 34], ['GOODS_RECEIPT', 12], ['IMPORT_FILE', 7], ['SUPPLIER_PAYMENT', 9]] as const) {
    await prisma.$executeRaw`
      INSERT INTO document_sequences (id, company_id, key, last) VALUES (gen_random_uuid(), ${companyId}::uuid, ${key}, ${last})
      ON CONFLICT (company_id, key) WHERE branch_id IS NULL DO UPDATE SET last = GREATEST(document_sequences.last, ${last})`;
  }
}

/**
 * The rest of the purchasing flow of the demo (HU-COM-03…06, 15…20): the payment accounts, the receipts RC-0012 (OC-0031, whole), the import file IMP-007 (OC-0032, still in customs, nothing received), one registered purchase invoice with its entry in the purchases book, and the
 * payment PG-0009. The receipts are demo documents: they write no stock movement, the stock of the demo comes from its own seed.
 * Idempotent: whatever already exists is left as it is.
 */
async function seedPurchasingFlow(prisma: PrismaClient, companyId: string, userId: string, now: Date): Promise<void> {
  const accounts = [
    { name: 'Cuenta principal Bs', bankName: 'Banco Unión', accountNumber: '10000045211234', currency: 'BOB' as const },
    { name: 'Cuenta dólares', bankName: 'Banco Mercantil Santa Cruz', accountNumber: '20000099005678', currency: 'USD' as const },
  ];
  for (const account of accounts) {
    if (!(await prisma.paymentAccount.findFirst({ where: { companyId, name: account.name }, select: { id: true } }))) {
      await prisma.paymentAccount.create({ data: { companyId, ...account } });
    }
  }

  const done = await prisma.purchaseOrder.findUnique({ where: { companyId_number: { companyId, number: 'OC-0031' } }, include: { items: { orderBy: { position: 'asc' } } } });
  const imported = await prisma.purchaseOrder.findUnique({ where: { companyId_number: { companyId, number: 'OC-0032' } }, include: { items: { orderBy: { position: 'asc' } } } });
  // a database seeded before the imports existed has OC-0032 as SENT: it belongs to its file, so it is in import
  await prisma.purchaseOrder.updateMany({ where: { companyId, number: 'OC-0032', status: 'SENT' }, data: { status: 'IN_IMPORT' } });
  const receiptDemos = [
    { number: 'RC-0012', order: done, status: 'CONFIRMED' as const, received: (quantity: number) => quantity },
  ];
  for (const demo of receiptDemos) {
    if (!demo.order || (await prisma.goodsReceipt.findUnique({ where: { companyId_number: { companyId, number: demo.number } }, select: { id: true } }))) continue;
    const lines = demo.order.items.map((item, position) => ({ item, received: demo.received(item.quantity, position) })).filter((line) => line.received > 0);
    const total = lines.reduce((sum, line) => sum.add(Decimal.of(receiptLineValue(line.received, line.item.unitCost.toFixed(4)))), Decimal.zero()).toString();
    await prisma.goodsReceipt.create({
      data: {
        companyId,
        number: demo.number,
        purchaseOrderId: demo.order.id,
        branchId: demo.order.branchId,
        warehouseId: demo.order.warehouseId,
        currency: demo.order.currency,
        exchangeRate: demo.order.exchangeRate,
        total,
        status: demo.status,
        confirmedAt: demo.order.receivedAt ?? new Date(now.getTime() - 5 * DAY),
        confirmedById: userId,
        items: {
          create: lines.map((line, position) => ({
            companyId,
            orderItemId: line.item.id,
            productId: line.item.productId,
            position,
            pending: line.item.quantity,
            received: line.received,
            difference: line.received - line.item.quantity,
            unitCost: line.item.unitCost,
            subtotal: receiptLineValue(line.received, line.item.unitCost.toFixed(4)),
          })),
        },
      },
    });
  }

  if (imported && !(await prisma.importFile.findUnique({ where: { purchaseOrderId: imported.id }, select: { id: true } }))) {
    const file = await prisma.importFile.create({
      data: {
        companyId,
        number: 'IMP-007',
        purchaseOrderId: imported.id,
        supplierId: imported.supplierId,
        currency: imported.currency,
        exchangeRate: imported.exchangeRate,
        status: 'IN_CUSTOMS',
        shippedAt: new Date(now.getTime() - 12 * DAY),
        arrivedAt: new Date(now.getTime() - 6 * DAY),
        createdById: userId,
        createdAt: imported.createdAt,
        items: { create: imported.items.map((item) => ({ companyId, orderItemId: item.id, productId: item.productId, position: item.position, quantity: item.quantity, fobUnit: item.unitCost })) },
      },
    });
  }

  const supplier = await prisma.supplier.findUnique({ where: { companyId_code: { companyId, code: 'PR-001' } } });
  const receipt = await prisma.goodsReceipt.findUnique({ where: { companyId_number: { companyId, number: 'RC-0012' } } });
  if (supplier && done && receipt && !(await prisma.purchaseInvoice.findFirst({ where: { companyId, supplierId: supplier.id, invoiceNumber: '12345' }, select: { id: true } }))) {
    const date = new Date(`${new Date(now.getTime() - 15 * DAY).toISOString().slice(0, 10)}T00:00:00Z`);
    const dueDate = new Date(date.getTime() + supplier.paymentTermDays * DAY);
    const total = done.total.toFixed(2);
    const credit = purchaseVatCredit(total);
    const invoice = await prisma.purchaseInvoice.create({
      data: {
        companyId,
        supplierId: supplier.id,
        invoiceNumber: '12345',
        authorizationCode: '3004005001',
        date,
        purchaseOrderId: done.id,
        goodsReceiptId: receipt.id,
        currency: 'BOB',
        exchangeRate: '1.0000',
        total,
        withVatCredit: true,
        vatCredit: credit,
        status: 'REGISTERED',
        dueDate,
        paymentTermDays: supplier.paymentTermDays,
        registeredAt: date,
        createdById: userId,
      },
    });
    await prisma.purchaseBookEntry.create({
      data: {
        companyId,
        period: date.toISOString().slice(0, 7),
        date,
        supplierNit: supplier.nit ?? '',
        supplierName: supplier.name,
        authorizationCode: '3004005001',
        invoiceNumber: '12345',
        total,
        vatCredit: credit,
        status: 'VALID',
        nitVerifiedAt: supplier.nitVerifiedAt,
        source: 'PURCHASE_INVOICE',
        purchaseInvoiceId: invoice.id,
      },
    });
    await prisma.purchaseOrder.update({ where: { id: done.id }, data: { status: 'INVOICED' } });
    const account = await prisma.paymentAccount.findFirstOrThrow({ where: { companyId, currency: 'BOB' } });
    await prisma.supplierPayment.create({
      data: {
        companyId,
        number: 'PG-0009',
        supplierId: supplier.id,
        date: new Date(`${new Date(now.getTime() - 5 * DAY).toISOString().slice(0, 10)}T00:00:00Z`),
        currency: 'BOB',
        exchangeRate: '1.0000',
        paymentAccountId: account.id,
        method: 'TRANSFER',
        reference: 'TRF-0042',
        total: '1000.00',
        status: 'PAID',
        paidAt: new Date(now.getTime() - 5 * DAY),
        paidById: userId,
        createdById: userId,
        allocations: { create: [{ companyId, invoiceId: invoice.id, amount: '1000.00' }] },
      },
    });
  }
}
