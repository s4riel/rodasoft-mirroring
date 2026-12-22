import { Module } from '@nestjs/common';
import { StorageService } from '../../common/storage/storage.service';
import { StoreTenantGuard } from '../store/store-tenant.guard';
import { PublicContentController } from './public-content.controller';
import { PublicContentService } from './public-content.service';
import { WebContentController } from './web-content.controller';
import { WebContentService } from './web-content.service';

@Module({
  controllers: [PublicContentController, WebContentController],
  providers: [PublicContentService, WebContentService, StorageService, StoreTenantGuard],
})
export class SiteContentModule {}
