import { Controller, Get, Header, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { StoreSearchResponse, StoreSuggestResponse } from '@rodasoft/domain';
import { Public } from '../../auth/decorators';
import { CACHE_CONTROL, queryPipe, VARY } from '../store-catalog.controller';
import { StoreTenantGuard } from '../store-tenant.guard';
import { StoreSearchQueryDto, StoreSuggestQueryDto } from './store-search.dto';
import { StoreSearchService } from './store-search.service';

/** Anonymous search of the online store. */
@ApiTags('store')
@Public()
@UseGuards(StoreTenantGuard)
@Controller('store/search')
export class StoreSearchController {
  constructor(private readonly searches: StoreSearchService) {}

  /** Generous, like the catalog: the server-side render of every visitor reaches the API from one address. */
  @Get()
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @Header('Cache-Control', CACHE_CONTROL)
  @Header('Vary', VARY)
  search(@Query(queryPipe) query: StoreSearchQueryDto): Promise<StoreSearchResponse> {
    return this.searches.search(query.q, query.page);
  }

  /** Only the browser calls it, once per pause in typing. */
  @Get('suggest')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Header('Cache-Control', CACHE_CONTROL)
  @Header('Vary', VARY)
  suggest(@Query(queryPipe) query: StoreSuggestQueryDto): Promise<StoreSuggestResponse> {
    return this.searches.suggest(query.q);
  }
}
