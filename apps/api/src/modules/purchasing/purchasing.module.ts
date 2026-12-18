import { Module } from '@nestjs/common';
import { StorageService } from '../../common/storage/storage.service';
import { InventoryModule } from '../inventory/inventory.module';
import { ImportCommandsService } from './imports/import-commands.service';
import { ImportFilesService } from './imports/import-files.service';
import { ImportsController } from './imports/imports.controller';
import { PurchaseInvoiceRegistrationService } from './invoices/invoice-registration.service';
import { PurchaseInvoicesController } from './invoices/invoices.controller';
import { PurchaseInvoicesExportService } from './invoices/invoices-export.service';
import { PurchaseInvoicesService } from './invoices/invoices.service';
import { PayablesController } from './payables/payables.controller';
import { PayablesExportService } from './payables/payables-export.service';
import { PayablesService } from './payables/payables.service';
import { SupplierPaymentsService } from './payments/payments.service';
import { PurchaseOrderDecisionService } from './orders/order-decision.service';
import { PurchaseOrderLifecycleService } from './orders/order-lifecycle.service';
import { PurchaseOrderSendService } from './orders/order-send.service';
import { PurchaseOrdersController } from './orders/orders.controller';
import { PurchaseOrdersService } from './orders/orders.service';
import { PurchaseOrderPdfService } from './orders/purchase-order-pdf.service';
import { ProductCostService } from './product-cost.service';
import { GoodsReceiptConfirmationService } from './receipts/receipt-confirmation.service';
import { GoodsReceiptsController } from './receipts/receipts.controller';
import { GoodsReceiptsService } from './receipts/receipts.service';
import { SupplierDocumentsService } from './suppliers/supplier-documents.service';
import { SuppliersController } from './suppliers/suppliers.controller';
import { SuppliersExportService } from './suppliers/suppliers-export.service';
import { SuppliersService } from './suppliers/suppliers.service';

import { DashboardModule } from '../dashboard/dashboard.module';
import { PayablesDashboardProvider } from './payables/payables-dashboard.provider';

/**
 * Purchasing. HU-COM-01, 07 and 08 add the suppliers (`suppliers/`): the form with the SIAT check of the NIT, the list, the file and its
 * documents. HU-COM-02, 09 and 10 add the purchase orders up to "Por aprobar" (`orders/`). Approving them (HU-COM-11), sending them to the
 * supplier (HU-COM-12), receiving, importing, invoicing and paying come with the next stories, in their own sub-folders.
 */
@Module({
  imports: [InventoryModule, DashboardModule],
  controllers: [SuppliersController, PurchaseOrdersController, GoodsReceiptsController, PurchaseInvoicesController, PayablesController, ImportsController],
  providers: [
    StorageService,
    SuppliersService,
    SupplierDocumentsService,
    SuppliersExportService,
    PurchaseOrdersService,
    PurchaseOrderLifecycleService,
    PurchaseOrderDecisionService,
    PurchaseOrderSendService,
    PurchaseOrderPdfService,
    ProductCostService,
    GoodsReceiptsService,
    GoodsReceiptConfirmationService,
    PurchaseInvoicesService,
    PurchaseInvoiceRegistrationService,
    PurchaseInvoicesExportService,
    PayablesService,
    PayablesDashboardProvider,
    PayablesExportService,
    SupplierPaymentsService,
    ImportFilesService,
    ImportCommandsService,
  ],
  exports: [PayablesService],
})
export class PurchasingModule {}
