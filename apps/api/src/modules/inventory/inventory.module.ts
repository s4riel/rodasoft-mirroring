import { Module } from '@nestjs/common';
import { AdjustmentDocumentsService } from './adjustment-documents.service';
import { EquivalencesController } from './equivalences.controller';
import { EquivalencesService } from './equivalences.service';
import { KardexController } from './kardex.controller';
import { KardexLedgerService } from './kardex-ledger.service';
import { KardexService } from './kardex.service';
import { OrderAllocationService } from './order-allocation.service';
import { ProductCommandsService } from './product-commands.service';
import { ProductImportController } from './product-import.controller';
import { ProductImportService } from './product-import.service';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';
import { StockAdjustmentController } from './stock-adjustment.controller';
import { StockAdjustmentService } from './stock-adjustment.service';
import { StockAdjustmentsController } from './stock-adjustments.controller';
import { StockAdjustmentsService } from './stock-adjustments.service';
import { StockMovementService } from './stock-movement.service';
import { StockReservationService } from './stock-reservation.service';
import { StockQueriesService } from './stock-queries.service';
import { StorageService } from '../../common/storage/storage.service';
import { TransferReceiptsService } from './transfer-receipts.service';
import { TransfersController } from './transfers.controller';
import { TransfersService } from './transfers.service';
import { UploadsController } from './uploads.controller';
import { WarehousesController } from './warehouses.controller';
import { WarehousesService } from './warehouses.service';

import { DashboardModule } from '../dashboard/dashboard.module';
import { InventoryDashboardProvider } from './inventory-dashboard.provider';

@Module({
  imports: [DashboardModule],
  controllers: [KardexController, ProductsController, ProductImportController, EquivalencesController, StockAdjustmentController, StockAdjustmentsController, WarehousesController, TransfersController, UploadsController],
  providers: [
    InventoryDashboardProvider,
    ProductsService,
    ProductCommandsService,
    ProductImportService,
    EquivalencesService,
    StockQueriesService,
    KardexService,
    KardexLedgerService,
    StockMovementService,
    StockReservationService,
    OrderAllocationService,
    StockAdjustmentService,
    StockAdjustmentsService,
    WarehousesService,
    TransfersService,
    TransferReceiptsService,
    AdjustmentDocumentsService,
    StorageService,
  ],
  // the POS offers the equivalents of an out-of-stock product (HU-VEN-03) and shows the product sheet (HU-VEN-04)
  // purchasing writes stock through the movements service and opens the pending adjustment of a receipt shortfall (HU-COM-03, 14)
  exports: [EquivalencesService, ProductsService, StockMovementService, StockReservationService, OrderAllocationService, AdjustmentDocumentsService, TransfersService],
})
export class InventoryModule {}
