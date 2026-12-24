import { Module } from '@nestjs/common';
import { StorageService } from '../../../common/storage/storage.service';
import { DashboardModule } from '../../dashboard/dashboard.module';
import { InventoryModule } from '../../inventory/inventory.module';
import { StoreTenantGuard } from '../store-tenant.guard';
import { WebOrderGatheringService } from './web-order-gathering.service';
import { StoreSettingsController, WebOrdersAdminController } from './store-admin.controller';
import { StoreCheckoutService } from './store-checkout.service';
import { StoreOrderService } from './store-order.service';
import { StoreOrdersController } from './store-orders.controller';
import { StoreOrdersDashboardProvider } from './store-orders-dashboard.provider';
import { StoreSettingsService } from './store-settings.service';
import { WebOrderExpiryScheduler } from './web-order-expiry.scheduler';
import { WebOrderPaymentService } from './web-order-payment.service';
import { WebOrdersAdminService } from './web-orders-admin.service';

/** Online store orders (block S5a): the public checkout, the ERP inbox and the store setup. */
@Module({
  imports: [InventoryModule, DashboardModule],
  controllers: [StoreOrdersController, WebOrdersAdminController, StoreSettingsController],
  providers: [
    StoreTenantGuard,
    StorageService,
    StoreCheckoutService,
    StoreOrderService,
    WebOrderPaymentService,
    WebOrderExpiryScheduler,
    WebOrdersAdminService,
    WebOrderGatheringService,
    StoreSettingsService,
    StoreOrdersDashboardProvider,
  ],
})
export class StoreOrdersModule {}
