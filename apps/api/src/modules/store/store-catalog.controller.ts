import { Controller, Get, Header, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/decorators';
import { StoreCatalogService } from './store-catalog.service';
import { StoreTenantGuard } from './store-tenant.guard';

const CACHE_CONTROL = 'public, max-age=60';
/** the company comes from these request headers, so a shared cache must keep one copy per value */
const VARY = 'Host, X-Forwarded-Host, X-Company';

/** Anonymous read-only endpoints of the online store. The company comes from the host or `X-Company` (see `StoreTenantGuard`). */
@ApiTags('store')
@Public()
@UseGuards(StoreTenantGuard)
// generous: the server-side render of every visitor reaches the API from the web server's one address
@Throttle({ default: { limit: 600, ttl: 60_000 } })
@Controller('store')
export class StoreCatalogController {
  constructor(private readonly catalog: StoreCatalogService) {}

  @Get('ping')
  @Header('Cache-Control', CACHE_CONTROL)
  @Header('Vary', VARY)
  ping() {
    return this.catalog.ping();
  }

  @Get('categories')
  @Header('Cache-Control', CACHE_CONTROL)
  @Header('Vary', VARY)
  categories() {
    return this.catalog.categories();
  }
}
