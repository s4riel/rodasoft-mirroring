import { Module } from '@nestjs/common';
import { StorageService } from '../../common/storage/storage.service';
import { PurchaseOrderLifecycleService } from './orders/order-lifecycle.service';
import { PurchaseOrdersController } from './orders/orders.controller';
import { PurchaseOrdersService } from './orders/orders.service';
import { SupplierDocumentsService } from './suppliers/supplier-documents.service';
import { SuppliersController } from './suppliers/suppliers.controller';
import { SuppliersExportService } from './suppliers/suppliers-export.service';
import { SuppliersService } from './suppliers/suppliers.service';

/**
 * Purchasing. HU-COM-01, 07 and 08 add the suppliers (`suppliers/`): the form with the SIAT check of the NIT, the list, the file and its
 * documents. HU-COM-02, 09 and 10 add the purchase orders up to "Por aprobar" (`orders/`). Approving them (HU-COM-11), sending them to the
 * supplier (HU-COM-12), receiving, importing, invoicing and paying come with the next stories, in their own sub-folders.
 */
@Module({
  controllers: [SuppliersController, PurchaseOrdersController],
  providers: [StorageService, SuppliersService, SupplierDocumentsService, SuppliersExportService, PurchaseOrdersService, PurchaseOrderLifecycleService],
})
export class PurchasingModule {}
