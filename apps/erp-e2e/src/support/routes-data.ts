import type { PrismaClient } from '@prisma/client';
import type { RouteModule } from './routes';
import { scope, Scope } from './purchasing';

/**
 * The real rows behind the `:name` placeholders of `support/routes.ts`, per module. A detail page opened with an id that does not exist
 * only shows its "not found" state, which proves nothing about the layout, so each placeholder resolves to a document:
 *
 * - a row the demo seed already has (customer, supplier, purchase order…) is read with Prisma;
 * - one the seed does not have (a sale, a quote, a draft transfer…) is created with the prefix `E2E-RESP` in its number or name, found
 *   again by that prefix on the next run, and removed by `cleanRouteData` when the module's sweep ends.
 *
 * The documents are minimal (no lines): enough for the screen to render its header, its summary and its actions.
 */

export const PREFIX = 'E2E-RESP';
const ADMIN_EMAIL = process.env['SEED_ADMIN_EMAIL'] ?? 'admin@rodalaser.local';

export type RouteIds = Record<string, string>;

interface Context extends Scope {
  prisma: PrismaClient;
  customerId: string;
}

async function context(prisma: PrismaClient): Promise<Context> {
  const s = await scope(prisma, ADMIN_EMAIL);
  const customer = await prisma.customer.findFirstOrThrow({ where: { companyId: s.companyId }, orderBy: { name: 'asc' }, select: { id: true } });
  return { ...s, prisma, customerId: customer.id };
}

/** A period `YYYY-MM` of La Paz, as the accounting screens name them. */
const currentPeriod = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/La_Paz' }).slice(0, 7);

/** The invoice a sale needs to show in the history (the detail answers 404 for a sale that was never invoiced). */
async function ensureInvoice(c: Context, saleId: string, number: number) {
  return (
    (await c.prisma.invoice.findFirst({ where: { companyId: c.companyId, saleId } })) ??
    c.prisma.invoice.create({
      data: { companyId: c.companyId, saleId, branchId: c.branchId, number, status: 'VALID', total: '100.00', customerTaxName: 'Cliente E2E', customerDocumentType: 1, customerDocumentNumber: '1234567', issuedAt: new Date() },
    })
  );
}

// ── sales ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

async function salesIds(c: Context): Promise<RouteIds> {
  const { prisma, companyId } = c;
  const register = await prisma.cashRegister.findFirstOrThrow({ where: { companyId }, select: { id: true } });
  const quote =
    (await prisma.quote.findFirst({ where: { companyId, number: `${PREFIX}-Q1` } })) ??
    (await prisma.quote.create({
      data: { companyId, number: `${PREFIX}-Q1`, customerId: c.customerId, status: 'DRAFT', validUntil: new Date(Date.now() + 7 * 86_400_000), subtotal: '100.00', total: '100.00', createdById: c.userId },
    }));
  const salesOrder =
    (await prisma.salesOrder.findFirst({ where: { companyId, number: `${PREFIX}-O1` } })) ??
    (await prisma.salesOrder.create({
      data: { companyId, number: `${PREFIX}-O1`, customerId: c.customerId, branchId: c.branchId, warehouseId: c.warehouseId, subtotal: '100.00', total: '100.00', createdById: c.userId },
    }));
  // a closed shift: it is not the open shift of the administrator, so the opening and closing screens keep their usual state
  const shift =
    (await prisma.cashShift.findFirst({ where: { companyId, number: `${PREFIX}-T1` } })) ??
    (await prisma.cashShift.create({
      data: { companyId, registerId: register.id, number: `${PREFIX}-T1`, status: 'CLOSED', openingFloat: '100.00', openedById: c.userId, closedById: c.userId, closedAt: new Date(), expectedAmount: '100.00', countedAmount: '100.00', differenceAmount: '0.00' },
    }));
  const cashMovement =
    (await prisma.cashMovement.findFirst({ where: { companyId, shiftId: shift.id } })) ??
    (await prisma.cashMovement.create({
      data: { companyId, shiftId: shift.id, type: 'EXPENSE', amount: '20.00', concept: 'Egreso E2E', status: 'PENDING', userId: c.userId },
    }));
  const sale = await ensureSale(c, 'V1', 'COMPLETED');
  const cancelling = await ensureSale(c, 'V2', 'CANCELLATION_PENDING');
  await ensureInvoice(c, sale.id, 9_000_001);
  await ensureInvoice(c, cancelling.id, 9_000_002);
  if (!(await prisma.approvalRequest.findFirst({ where: { companyId, type: 'CANCELLATION', subjectId: cancelling.id } }))) {
    await prisma.approvalRequest.create({ data: { companyId, type: 'CANCELLATION', subjectId: cancelling.id, requestedById: c.userId, reason: 'E2E' } });
  }
  const saleReturn =
    (await prisma.saleReturn.findFirst({ where: { companyId, number: `${PREFIX}-D1` } })) ??
    (await prisma.saleReturn.create({
      data: { companyId, saleId: sale.id, number: `${PREFIX}-D1`, reason: 'Producto equivocado', refundMethod: 'CASH', total: '10.00', createdById: c.userId },
    }));
  return { quote: quote.id, salesOrder: salesOrder.id, shift: shift.id, cashMovement: cashMovement.id, sale: sale.id, cancellingSale: cancelling.id, saleReturn: saleReturn.id };
}

// a sale born from an order needs neither a checkout nor a shift (the check constraint sales_pos_origin_ck asks for both only at the POS)
async function ensureSale(c: Context, suffix: string, status: 'COMPLETED' | 'CANCELLATION_PENDING') {
  const number = `${PREFIX}-${suffix}`;
  return (
    (await c.prisma.sale.findFirst({ where: { companyId: c.companyId, number } })) ??
    c.prisma.sale.create({
      data: { companyId: c.companyId, number, customerId: c.customerId, branchId: c.branchId, warehouseId: c.warehouseId, origin: 'ORDER', status, subtotal: '100.00', total: '100.00', createdById: c.userId },
    })
  );
}

// ── the rest of the modules ──────────────────────────────────────────────────────────────────────────────────────────────

async function inventoryIds(c: Context): Promise<RouteIds> {
  const { prisma, companyId } = c;
  const category = await prisma.category.findFirstOrThrow({ where: { companyId }, orderBy: { name: 'asc' }, select: { id: true } });
  const brand = await prisma.brand.findFirstOrThrow({ where: { companyId }, select: { id: true } });
  const draftProduct =
    (await prisma.product.findFirst({ where: { companyId, sku: `${PREFIX}-P1` } })) ??
    (await prisma.product.create({
      data: { companyId, sku: `${PREFIX}-P1`, manufacturerCode: `${PREFIX}-P1`, brandId: brand.id, categoryId: category.id, name: 'Borrador E2E', salePrice: '10.00', status: 'DRAFT' },
    }));
  const [origin, destination] = await prisma.warehouse.findMany({ where: { companyId, status: 'ACTIVE' }, orderBy: { code: 'asc' }, take: 2, select: { id: true } });
  const transfer =
    (await prisma.transfer.findFirst({ where: { companyId, number: `${PREFIX}-T1` } })) ??
    (await prisma.transfer.create({
      data: { companyId, number: `${PREFIX}-T1`, originWarehouseId: origin.id, destinationWarehouseId: destination.id, createdById: c.userId },
    }));
  const adjustment =
    (await prisma.stockAdjustment.findFirst({ where: { companyId, number: `${PREFIX}-A1` } })) ??
    (await prisma.stockAdjustment.create({
      data: { companyId, number: `${PREFIX}-A1`, source: 'MANUAL', warehouseId: c.warehouseId, reason: 'Merma', status: 'APPROVED', createdById: c.userId },
    }));
  return { product: c.productId, category: category.id, draftProduct: draftProduct.id, warehouse: c.warehouseId, draftTransfer: transfer.id, transfer: transfer.id, adjustment: adjustment.id };
}

async function crmIds(c: Context): Promise<RouteIds> {
  const { prisma, companyId } = c;
  const opportunity = await prisma.opportunity.findFirstOrThrow({ where: { companyId }, select: { id: true } });
  const segment = await prisma.customerSegment.findFirstOrThrow({ where: { companyId }, select: { id: true } });
  return { customer: c.customerId, opportunity: opportunity.id, segment: segment.id };
}

async function invoicingIds(c: Context): Promise<RouteIds> {
  const { prisma, companyId } = c;
  const sale = await ensureSale(c, 'V1', 'COMPLETED');
  const invoice = await ensureInvoice(c, sale.id, 9_000_001);
  const creditNote =
    (await prisma.creditNote.findFirst({ where: { companyId, invoiceId: invoice.id } })) ??
    (await prisma.creditNote.create({
      data: { companyId, invoiceId: invoice.id, branchId: c.branchId, number: 9_000_001, status: 'VALID', total: '10.00', vatAdjusted: '1.30', reasonCode: 1, customerTaxName: 'Cliente E2E', customerDocumentType: 1, customerDocumentNumber: '1234567', issuedAt: new Date() },
    }));
  const purchaseEntry = await prisma.purchaseBookEntry.findFirstOrThrow({ where: { companyId }, select: { id: true } });
  return { invoice: invoice.id, creditNote: creditNote.id, purchaseEntry: purchaseEntry.id };
}

async function purchasingIds(c: Context): Promise<RouteIds> {
  const { prisma, companyId } = c;
  const supplier = await prisma.supplier.findFirstOrThrow({ where: { companyId }, orderBy: { code: 'asc' }, select: { id: true, currency: true } });
  const purchaseOrder = await prisma.purchaseOrder.findFirstOrThrow({ where: { companyId, status: { not: 'DRAFT' } }, select: { id: true } });
  const draftPurchaseOrder =
    (await prisma.purchaseOrder.findFirst({ where: { companyId, number: `${PREFIX}-C1` } })) ??
    (await prisma.purchaseOrder.create({
      data: { companyId, number: `${PREFIX}-C1`, supplierId: supplier.id, branchId: c.branchId, warehouseId: c.warehouseId, currency: supplier.currency, exchangeRate: '1.00', paymentTermDays: 30, expectedAt: new Date(Date.now() + 7 * 86_400_000), total: '100.00', createdById: c.userId },
    }));
  const receipt = await prisma.goodsReceipt.findFirstOrThrow({ where: { companyId }, select: { id: true } });
  const importFile = await prisma.importFile.findFirstOrThrow({ where: { companyId }, select: { id: true } });
  const purchaseInvoice = await prisma.purchaseInvoice.findFirstOrThrow({ where: { companyId }, select: { id: true } });
  const payment = await prisma.supplierPayment.findFirstOrThrow({ where: { companyId }, select: { id: true } });
  return { supplier: supplier.id, purchaseOrder: purchaseOrder.id, draftPurchaseOrder: draftPurchaseOrder.id, receipt: receipt.id, importFile: importFile.id, purchaseInvoice: purchaseInvoice.id, payment: payment.id };
}

async function accountingIds(c: Context): Promise<RouteIds> {
  const { prisma, companyId } = c;
  const period = currentPeriod();
  const year = await prisma.fiscalYear.findFirstOrThrow({ where: { companyId }, orderBy: { startDate: 'desc' } });
  const expense = await prisma.account.findFirstOrThrow({ where: { companyId, code: '5.2.2.01' } });
  const cash = await prisma.account.findFirstOrThrow({ where: { companyId, code: '1.1.1.01' } });
  const lines = (amount: string) => ({
    create: [
      { companyId, lineNo: 1, accountId: expense.id, debit: amount, credit: '0.00' },
      { companyId, lineNo: 2, accountId: cash.id, debit: '0.00', credit: amount },
    ],
  });
  const entry =
    (await prisma.journalEntry.findFirst({ where: { companyId, gloss: `${PREFIX} asiento`, status: 'POSTED' } })) ??
    (await prisma.journalEntry.create({
      data: { companyId, fiscalYearId: year.id, type: 'EXPENSE', number: 900_001, date: new Date(), period, gloss: `${PREFIX} asiento`, status: 'POSTED', total: '100.00', postedAt: new Date(), lines: lines('100.00') },
    }));
  const draftEntry =
    (await prisma.journalEntry.findFirst({ where: { companyId, gloss: `${PREFIX} borrador`, status: 'DRAFT' } })) ??
    (await prisma.journalEntry.create({
      data: { companyId, type: 'EXPENSE', date: new Date(), period, gloss: `${PREFIX} borrador`, status: 'DRAFT', total: '100.00', lines: lines('100.00') },
    }));
  const collection =
    (await prisma.collection.findFirst({ where: { companyId, number: `${PREFIX}-R1` } })) ??
    (await prisma.collection.create({ data: { companyId, number: `${PREFIX}-R1`, customerId: c.customerId, date: new Date(), total: '50.00', createdById: c.userId } }));
  const bank =
    (await prisma.paymentAccount.findFirst({ where: { companyId } })) ??
    (await prisma.paymentAccount.create({ data: { companyId, name: `${PREFIX} banco`, bankName: 'Banco Unión', accountNumber: '10000123', currency: 'BOB' } }));
  const assetCategory = await prisma.assetCategory.findFirstOrThrow({ where: { companyId }, select: { id: true } });
  const asset =
    (await prisma.fixedAsset.findFirst({ where: { companyId, number: `${PREFIX}-F1` } })) ??
    (await prisma.fixedAsset.create({
      data: { companyId, number: `${PREFIX}-F1`, name: 'Activo E2E', categoryId: assetCategory.id, branchId: c.branchId, acquisitionSource: 'EXISTING', acquisitionDate: new Date(), acquisitionValue: '1000.00', depreciationStartPeriod: period, createdById: c.userId },
    }));
  return { entry: entry.id, draftEntry: draftEntry.id, collection: collection.id, customer: c.customerId, bank: bank.id, period, asset: asset.id };
}

const BUILDERS: Partial<Record<RouteModule, (c: Context) => Promise<RouteIds>>> = {
  sales: salesIds,
  inventory: inventoryIds,
  crm: crmIds,
  invoicing: invoicingIds,
  purchasing: purchasingIds,
  accounting: accountingIds,
};

/** The ids of the placeholders of one module (settings has none). */
export async function routeIds(prisma: PrismaClient, module: RouteModule): Promise<RouteIds> {
  const build = BUILDERS[module];
  return build ? build(await context(prisma)) : {};
}

/** Replaces each `:name` of the path with its id; a placeholder with no id is a bug of the data, not something to skip silently. */
export function fillRoute(path: string, ids: RouteIds): string {
  return path.replace(/:([A-Za-z]+)/g, (_match, name: string) => {
    const id = ids[name];
    if (!id) throw new Error(`No id for :${name} in ${path}`);
    return id;
  });
}

/** Removes the documents `routeIds` created (the ones carrying the prefix), children first. Errors are ignored: a later run finds the rest. */
export async function cleanRouteData(prisma: PrismaClient): Promise<void> {
  const like = { startsWith: PREFIX };
  const attempt = async (work: () => Promise<unknown>) => {
    try {
      await work();
    } catch {
      // something else still points at the row: it stays for the next run, which finds it by its prefix
    }
  };
  await attempt(() => prisma.creditNote.deleteMany({ where: { invoice: { sale: { number: like } } } }));
  await attempt(() => prisma.invoice.deleteMany({ where: { sale: { number: like } } }));
  await attempt(() => prisma.saleReturn.deleteMany({ where: { number: like } }));
  await attempt(() => prisma.approvalRequest.deleteMany({ where: { reason: 'E2E', type: 'CANCELLATION' } }));
  await attempt(() => prisma.sale.deleteMany({ where: { number: like } }));
  await attempt(() => prisma.quote.deleteMany({ where: { number: like } }));
  await attempt(() => prisma.salesOrder.deleteMany({ where: { number: like } }));
  await attempt(() => prisma.cashMovement.deleteMany({ where: { shift: { number: like } } }));
  await attempt(() => prisma.cashShift.deleteMany({ where: { number: like } }));
  await attempt(() => prisma.product.deleteMany({ where: { sku: like } }));
  await attempt(() => prisma.transfer.deleteMany({ where: { number: like } }));
  await attempt(() => prisma.stockAdjustment.deleteMany({ where: { number: like } }));
  await attempt(() => prisma.purchaseOrder.deleteMany({ where: { number: like } }));
  await attempt(() => prisma.journalEntry.deleteMany({ where: { gloss: like } }));
  await attempt(() => prisma.collection.deleteMany({ where: { number: like } }));
  await attempt(() => prisma.fixedAsset.deleteMany({ where: { number: like } }));
}
