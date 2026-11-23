/**
 * Shared setup of the purchasing integration specs (HU-COM-01, 02, 07…10) against the real Postgres: it reuses the two companies,
 * branches, warehouses, products and users of the POS fixture and builds the purchasing services for one caller at a time.
 */
import { createPosFixture, type Caller } from '../sales/pos/pos.int-fixture';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import { SettingsService } from '../../common/settings/settings.service';
import { SiatGatewayFactory } from '../../common/siat/siat-gateway.factory';
import { VatPeriodGuard } from '../../common/siat/vat-period.guard';
import { VatBooksService } from '../invoicing/vat-books.service';
import { StorageService } from '../../common/storage/storage.service';
import { StockMovementService } from '../inventory/stock-movement.service';
import { ApprovalsInboxService } from '../sales/approvals/approvals-inbox.service';
import { SaleVisibilityService } from '../sales/sales/sale-visibility.service';
import { PurchaseInvoiceRegistrationService } from './invoices/invoice-registration.service';
import { PurchaseInvoicesExportService } from './invoices/invoices-export.service';
import { PurchaseInvoicesService } from './invoices/invoices.service';
import { PayablesExportService } from './payables/payables-export.service';
import { PayablesService } from './payables/payables.service';
import { SupplierPaymentsService } from './payments/payments.service';
import { ImportCommandsService } from './imports/import-commands.service';
import { ImportFilesService } from './imports/import-files.service';
import { PurchaseOrderDecisionService } from './orders/order-decision.service';
import { PurchaseOrderLifecycleService } from './orders/order-lifecycle.service';
import { PurchaseOrderSendService } from './orders/order-send.service';
import { PurchaseOrdersService } from './orders/orders.service';
import { PurchaseOrderPdfService } from './orders/purchase-order-pdf.service';
import { ProductCostService } from './product-cost.service';
import { GoodsReceiptConfirmationService } from './receipts/receipt-confirmation.service';
import { GoodsReceiptsService } from './receipts/receipts.service';
import { SupplierDocumentsService } from './suppliers/supplier-documents.service';
import { SuppliersExportService } from './suppliers/suppliers-export.service';
import { SuppliersService } from './suppliers/suppliers.service';

/** Valid domestic NITs of the simulated SIN, and one it does not know (prefix 999). */
export const KNOWN_NIT = '1020304110';
export const UNKNOWN_NIT = '9991234567';

export function createPurchasingFixture(prefix: string) {
  const pos = createPosFixture(prefix);
  const { state } = pos;
  const prisma = state.base as unknown as PrismaService;
  const settings = new SettingsService(prisma);
  const storage = new StorageService({ get: (key: string) => (key === 'STORAGE_LOCAL_DIR' ? pos.storageDir : 'local') } as never);

  /** The purchasing services as one caller sees them, in the current company. */
  function as(caller: Caller, opts: { operableBranchIds?: string[] | null; companyId?: string; permissions?: string[] } = {}) {
    const companyId = opts.companyId ?? state.companyId;
    pos.useCompany(companyId);
    const cls = { get: (k: string) => (k === 'companyId' ? companyId : k === 'membershipId' ? caller.membershipId : k === 'userId' ? caller.userId : null) } as never;
    const operable = opts.operableBranchIds === undefined ? null : opts.operableBranchIds;
    const membership = { permissions: async () => new Set<string>(opts.permissions ?? []), operableBranchIds: async () => operable } as never;
    const audit = new AuditService(prisma, cls);
    const gateways = new SiatGatewayFactory(prisma, settings, cls);
    const orders = new PurchaseOrdersService(prisma, cls, settings, audit, membership);
    const outbox = new OutboxService(prisma, cls);
    const receipts = new GoodsReceiptsService(prisma, cls, settings, membership);
    const suppliers = new SuppliersService(prisma, cls, audit, gateways, membership);
    const guard = new VatPeriodGuard(prisma);
    const payables = new PayablesService(prisma, cls, settings);
    const cost = new ProductCostService(cls, audit);
    const importFiles = new ImportFilesService(prisma, cls, membership);
    const importCommands = new ImportCommandsService(prisma, cls, audit, outbox, cost, importFiles, membership);
    const invoices = new PurchaseInvoicesService(prisma, cls, settings, guard, membership);
    return {
      suppliers,
      invoices,
      invoiceRegistration: new PurchaseInvoiceRegistrationService(prisma, cls, settings, guard, audit, outbox, invoices, suppliers),
      invoiceExport: new PurchaseInvoicesExportService(prisma, audit),
      payables,
      payablesExport: new PayablesExportService(payables, audit),
      payments: new SupplierPaymentsService(prisma, cls, settings, audit, outbox),
      vatBooks: new VatBooksService(prisma, cls, audit, settings, gateways, guard),
      documents: new SupplierDocumentsService(prisma, cls, audit, storage),
      exporter: new SuppliersExportService(prisma, audit),
      orders,
      lifecycle: new PurchaseOrderLifecycleService(prisma, cls, settings, audit, orders),
      decision: new PurchaseOrderDecisionService(prisma, cls, audit, orders),
      sending: new PurchaseOrderSendService(prisma, cls, audit, outbox, new PurchaseOrderPdfService(), orders, importCommands),
      imports: importFiles,
      importCommands,
      receipts,
      receiptConfirmation: new GoodsReceiptConfirmationService(
        prisma,
        cls,
        settings,
        new StockMovementService(cls, settings),
        audit,
        outbox,
        cost,
        orders,
        receipts,
      ),
      approvals: new ApprovalsInboxService(
        prisma,
        cls,
        { permissions: async () => new Set(['sales.cancellations.approve', 'sales.returns.approve', 'purchasing.orders.approve']), operableBranchIds: async () => null } as never,
        new SaleVisibilityService(cls, membership),
      ),
    };
  }

  async function setSetting(key: string, value: unknown, companyId = state.companyId) {
    await state.base.companySetting.upsert({ where: { companyId_key: { companyId, key } }, create: { companyId, key, value: value as never }, update: { value: value as never } });
  }

  async function setup() {
    await pos.setup();
    // the receiving warehouse of an order is the main one of the branch
    await state.base.warehouse.update({ where: { id: state.centralId }, data: { isMain: true } });
    await state.base.warehouse.update({ where: { id: state.otherCentralId }, data: { isMain: true } });
  }

  /** Removes what the purchasing specs create, in the order the foreign keys allow. */
  async function clean() {
    const companies = [state.companyId, state.otherCompanyId];
    await state.base.outboxEvent.deleteMany({ where: { companyId: { in: companies }, type: { in: ['purchase-order.email', 'goods-receipt.confirmed', 'purchase-invoice.registered', 'supplier-payment.paid', 'import-file.confirmed', 'inventory.adjustment.pending'] } } });
    await state.base.supplierPayment.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.importFile.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.paymentAccount.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.purchaseBookEntry.deleteMany({ where: { companyId: { in: companies }, source: 'PURCHASE_INVOICE' } });
    await state.base.purchaseInvoice.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.vatPeriod.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.stockAdjustment.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.goodsReceipt.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.purchaseOrder.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.supplierDocument.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.supplier.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.approvalRequest.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.documentSequence.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.companySetting.deleteMany({ where: { companyId: { in: companies } } });
    await state.base.auditLog.deleteMany({ where: { companyId: { in: companies } } });
  }

  async function teardown() {
    await clean();
    await state.base.country.deleteMany({ where: { companyId: { in: [state.companyId, state.otherCompanyId] } } });
    await pos.teardown();
  }

  return { ...pos, as, setup, teardown, clean, setSetting };
}
