import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AgingResponse, CollectionDetail, CollectionFormContext, CollectionsListResponse, ReceivablesResponse, StatementResponse, StoreCreditRefundDetail } from '@rodasoft/domain';
import type { Response } from 'express';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { accountingBodyPipe, accountingFilterPipe } from '../accounting-validation';
import type { BookFile } from '../books/book-pdf';
import { accountingErrors } from '../accounting.errors';
import { CollectionsService } from './collections.service';
import {
  AgingExportQueryDto,
  AgingQueryDto,
  CancelDto,
  CollectionsQueryDto,
  CollectionWriteDto,
  ReceivablesQueryDto,
  StatementEmailDto,
  StatementQueryDto,
  StoreCreditRefundDto,
} from './receivables.dto';
import { ReceivablesService } from './receivables.service';
import { StatementService } from './statement.service';
import { StoreCreditService } from './store-credit.service';

const customerIdPipe = new ParseUUIDPipe({ exceptionFactory: () => accountingErrors.customerNotFound() });
const collectionIdPipe = new ParseUUIDPipe({ exceptionFactory: () => accountingErrors.collectionNotFound() });
const refundIdPipe = new ParseUUIDPipe({ exceptionFactory: () => accountingErrors.storeCreditRefundNotFound() });

/** HU-CON-03, 14, 15 · Receivables: collections, aging, the customer statement and store credit. */
@ApiTags('accounting')
@ApiBearerAuth()
@Controller('accounting')
export class ReceivablesController {
  constructor(
    private readonly receivables: ReceivablesService,
    private readonly collections: CollectionsService,
    private readonly statement: StatementService,
    private readonly storeCredit: StoreCreditService,
  ) {}

  @Get('receivables')
  @RequirePermissions('accounting.receivables.view')
  list(@Query(accountingFilterPipe) query: ReceivablesQueryDto): Promise<ReceivablesResponse> {
    return this.receivables.list(query);
  }

  @Get('receivables/aging')
  @RequirePermissions('accounting.receivables.view')
  aging(@Query(accountingFilterPipe) query: AgingQueryDto): Promise<AgingResponse> {
    return this.receivables.aging(query);
  }

  @Get('receivables/aging/export')
  @RequirePermissions('accounting.receivables.view')
  async exportAging(@Query(accountingFilterPipe) query: AgingExportQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const { format, ...filters } = query;
    return this.file(res, await this.receivables.exportAging(filters, format));
  }

  @Get('customers/:id/open-items')
  @RequirePermissions('accounting.receivables.collect')
  openItems(@Param('id', customerIdPipe) id: string): Promise<CollectionFormContext> {
    return this.collections.formContext(id);
  }

  @Post('collections')
  @RequirePermissions('accounting.receivables.collect')
  createCollection(@Body(accountingBodyPipe) body: CollectionWriteDto): Promise<CollectionDetail> {
    return this.collections.create(body);
  }

  @Get('collections')
  @RequirePermissions('accounting.receivables.view')
  listCollections(@Query(accountingFilterPipe) query: CollectionsQueryDto): Promise<CollectionsListResponse> {
    return this.collections.list(query);
  }

  @Get('collections/:id')
  @RequirePermissions('accounting.receivables.view')
  getCollection(@Param('id', collectionIdPipe) id: string): Promise<CollectionDetail> {
    return this.collections.detail(id);
  }

  @Post('collections/:id/cancel')
  @HttpCode(200)
  @RequirePermissions('accounting.receivables.collect')
  cancelCollection(@Param('id', collectionIdPipe) id: string, @Body(accountingBodyPipe) body: CancelDto): Promise<CollectionDetail> {
    return this.collections.cancel(id, body);
  }

  @Get('customers/:id/statement')
  @RequirePermissions('accounting.receivables.view')
  getStatement(@Param('id', customerIdPipe) id: string, @Query(accountingFilterPipe) query: StatementQueryDto): Promise<StatementResponse> {
    return this.statement.get(id, query.from, query.to);
  }

  @Get('customers/:id/statement/pdf')
  @RequirePermissions('accounting.receivables.view')
  async statementPdf(@Param('id', customerIdPipe) id: string, @Query(accountingFilterPipe) query: StatementQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return this.file(res, await this.statement.pdf(id, query.from, query.to));
  }

  @Post('customers/:id/statement/email')
  @HttpCode(200)
  @RequirePermissions('accounting.receivables.view')
  emailStatement(@Param('id', customerIdPipe) id: string, @Body(accountingBodyPipe) body: StatementEmailDto): Promise<{ queued: true; to: string }> {
    return this.statement.email(id, body);
  }

  @Post('store-credit-refunds')
  @RequirePermissions('accounting.receivables.collect')
  refund(@Body(accountingBodyPipe) body: StoreCreditRefundDto): Promise<StoreCreditRefundDetail> {
    return this.storeCredit.refund(body);
  }

  @Post('store-credit-refunds/:id/cancel')
  @HttpCode(200)
  @RequirePermissions('accounting.receivables.collect')
  cancelRefund(@Param('id', refundIdPipe) id: string, @Body(accountingBodyPipe) body: CancelDto): Promise<StoreCreditRefundDetail> {
    return this.storeCredit.cancel(id, body);
  }

  private file(res: Response, file: BookFile): StreamableFile {
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.filename)}"`);
    return new StreamableFile(file.content);
  }
}
