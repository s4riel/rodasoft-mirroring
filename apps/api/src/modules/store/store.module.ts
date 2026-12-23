import { Module } from '@nestjs/common';
import { StorageService } from '../../common/storage/storage.service';
import { StoreCatalogController } from './store-catalog.controller';
import { StoreCatalogService } from './store-catalog.service';
import { StoreProductDetailService } from './store-product-detail.service';
import { StoreProductsService } from './store-products.service';
import { StoreTenantGuard } from './store-tenant.guard';
import { WebCatalogController } from './web-catalog.controller';
import { WebCatalogService } from './web-catalog.service';

@Module({
  controllers: [StoreCatalogController, WebCatalogController],
  providers: [StoreCatalogService, StoreProductsService, StoreProductDetailService, StoreTenantGuard, StorageService, WebCatalogService],
})
export class StoreModule {}
