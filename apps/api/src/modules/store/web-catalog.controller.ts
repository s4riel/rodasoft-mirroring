import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, ValidationError, ValidationPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { WebCatalogBulkResponse, WebCatalogItem, WebCatalogListResponse } from '@rodasoft/domain';
import { RequirePermissions } from '../access/require-permissions.decorator';
import { WebCatalogBulkDto, WebCatalogQueryDto, WebCatalogUpdateDto } from './web-catalog.dto';
import { WebCatalogService } from './web-catalog.service';

const pipe = (code: string) =>
  new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    exceptionFactory: (errors: ValidationError[]) =>
      new BadRequestException({ code, message: 'Invalid request', details: errors.map((e) => ({ field: e.property, constraints: e.constraints })) }),
  });
const queryPipe = pipe('INVALID_FILTER');
const bodyPipe = pipe('VALIDATION_FAILED');
const idPipe = new ParseUUIDPipe({ exceptionFactory: () => new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Invalid id' }) });

/** ERP side of the online catalog (HU-TIE-02): publish, hide and feature products and set their visible stock. */
@ApiTags('store')
@ApiBearerAuth()
@Controller('inventory/web-catalog')
export class WebCatalogController {
  constructor(private readonly webCatalog: WebCatalogService) {}

  @Get()
  @RequirePermissions('store.catalog.manage')
  list(@Query(queryPipe) query: WebCatalogQueryDto): Promise<WebCatalogListResponse> {
    return this.webCatalog.list(query);
  }

  /** Declared before `:id`, so the path is not read as an id. */
  @Post('bulk')
  @HttpCode(200)
  @RequirePermissions('store.catalog.manage')
  bulk(@Body(bodyPipe) body: WebCatalogBulkDto): Promise<WebCatalogBulkResponse> {
    return this.webCatalog.bulk(body);
  }

  @Patch(':id')
  @RequirePermissions('store.catalog.manage')
  update(@Param('id', idPipe) id: string, @Body(bodyPipe) body: WebCatalogUpdateDto): Promise<WebCatalogItem> {
    return this.webCatalog.update(id, body);
  }
}
