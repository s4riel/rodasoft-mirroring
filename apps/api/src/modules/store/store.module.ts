import { Module } from '@nestjs/common';
import { StorageService } from '../../common/storage/storage.service';
import { StoreSearchController } from './search/store-search.controller';
import { StoreSearchService } from './search/store-search.service';
import { StoreCatalogController } from './store-catalog.controller';
import { StoreCatalogService } from './store-catalog.service';
import { StoreProductDetailService } from './store-product-detail.service';
import { StoreProductsService } from './store-products.service';
import { StoreTenantGuard } from './store-tenant.guard';
import { WebCatalogController } from './web-catalog.controller';
import { WebCatalogService } from './web-catalog.service';

@Module({
  controllers: [StoreCatalogController, StoreSearchController, WebCatalogController],
  providers: [
    StoreCatalogService,
    StoreProductsService,
    StoreProductDetailService,
    StoreSearchService,
    StoreTenantGuard,
    StorageService,
    WebCatalogService,
  ],
})
export class StoreModule {}
