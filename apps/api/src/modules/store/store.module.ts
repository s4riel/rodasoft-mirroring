import { Module } from '@nestjs/common';
import { StoreCatalogController } from './store-catalog.controller';
import { StoreCatalogService } from './store-catalog.service';
import { StoreTenantGuard } from './store-tenant.guard';

@Module({
  controllers: [StoreCatalogController],
  providers: [StoreCatalogService, StoreTenantGuard],
})
export class StoreModule {}
