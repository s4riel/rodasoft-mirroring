import { BadRequestException, Controller, Get, Header, NotFoundException, Param, Query, StreamableFile, UseGuards, ValidationError, ValidationPipe } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { StoreBrand, StoreCategory, StorePing, StoreProductList, StoreProductPage, StoreSector } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../common/cls';
import { StorageService } from '../../common/storage/storage.service';
import { Public } from '../auth/decorators';
import { StoreCatalogService } from './store-catalog.service';
import { StoreProductDetailService } from './store-product-detail.service';
import { StoreProductsQueryDto } from './store-products.dto';
import { StoreProductsService } from './store-products.service';
import { StoreTenantGuard } from './store-tenant.guard';

export const CACHE_CONTROL = 'public, max-age=60';
/** the company comes from these request headers, so a shared cache must keep one copy per value */
export const VARY = 'Host, X-Forwarded-Host, X-Company';

export const queryPipe = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
  exceptionFactory: (errors: ValidationError[]) =>
    new BadRequestException({
      code: 'INVALID_FILTER',
      message: 'Invalid filter',
      details: errors.map((e) => ({ field: e.property, constraints: e.constraints })),
    }),
});

const SLUG = /^[a-z0-9-]{1,200}$/;
const PHOTO_FILE = /^[A-Za-z0-9-]+_v\d+\.(jpg|png|webp)$/;
const DATASHEET_FILE = /^[A-Za-z0-9-]+_v\d+\.pdf$/;
const PHOTO_TYPES: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** Anonymous read-only endpoints of the online store. The company comes from the host or `X-Company` (see `StoreTenantGuard`). */
@ApiTags('store')
@Public()
@UseGuards(StoreTenantGuard)
// generous: the server-side render of every visitor reaches the API from the web server's one address
@Throttle({ default: { limit: 600, ttl: 60_000 } })
@Controller('store')
export class StoreCatalogController {
  constructor(
    private readonly catalog: StoreCatalogService,
    private readonly products: StoreProductsService,
    private readonly productPages: StoreProductDetailService,
    private readonly storage: StorageService,
    private readonly cls: ClsService<AppClsStore>,
  ) {}

  @Get('ping')
  @Header('Cache-Control', CACHE_CONTROL)
  @Header('Vary', VARY)
  ping(): Promise<StorePing> {
    return this.catalog.ping();
  }

  @Get('categories')
  @Header('Cache-Control', CACHE_CONTROL)
  @Header('Vary', VARY)
  categories(): Promise<StoreCategory[]> {
    return this.catalog.categories();
  }

  @Get('brands')
  @Header('Cache-Control', CACHE_CONTROL)
  @Header('Vary', VARY)
  brands(): Promise<StoreBrand[]> {
    return this.catalog.brands();
  }

  @Get('sectors')
  @Header('Cache-Control', CACHE_CONTROL)
  @Header('Vary', VARY)
  sectors(): Promise<StoreSector[]> {
    return this.catalog.sectors();
  }

  @Get('products')
  @Header('Cache-Control', CACHE_CONTROL)
  @Header('Vary', VARY)
  list(@Query(queryPipe) query: StoreProductsQueryDto): Promise<StoreProductList> {
    return this.products.list(query);
  }

  @Get('products/:slug')
  @Header('Cache-Control', CACHE_CONTROL)
  @Header('Vary', VARY)
  detail(@Param('slug') slug: string): Promise<StoreProductPage> {
    if (!SLUG.test(slug)) throw new NotFoundException({ code: 'PRODUCT_NOT_FOUND', message: 'The product does not exist or is not published' });
    return this.productPages.page(slug);
  }

  /** Photo of a published product. Anything else (a draft's image, a datasheet, another company's file) is a 404. */
  @Get('files/photo/:file')
  @Header('Cache-Control', 'public, max-age=3600')
  @Header('Vary', VARY)
  async photo(@Param('file') file: string): Promise<StreamableFile> {
    const type = PHOTO_TYPES[file.slice(file.lastIndexOf('.') + 1)];
    const companyId = this.cls.get('companyId');
    const missing = () => new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found' });
    if (!PHOTO_FILE.test(file) || !type || !companyId || !(await this.products.isPublishedPhoto(file))) throw missing();
    const bytes = await this.storage.read(`${companyId}/photo/${file}`);
    if (!bytes) throw missing();
    return new StreamableFile(bytes, { type });
  }

  /** Datasheet (PDF) of a published product; anything else is a 404. */
  @Get('files/datasheet/:file')
  @Header('Cache-Control', 'public, max-age=3600')
  @Header('Vary', VARY)
  async datasheet(@Param('file') file: string): Promise<StreamableFile> {
    const companyId = this.cls.get('companyId');
    const missing = () => new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found' });
    if (!DATASHEET_FILE.test(file) || !companyId || !(await this.productPages.isPublishedDatasheet(file))) throw missing();
    const bytes = await this.storage.read(`${companyId}/datasheet/${file}`);
    if (!bytes) throw missing();
    return new StreamableFile(bytes, { type: 'application/pdf', disposition: `inline; filename="${file}"` });
  }
}
