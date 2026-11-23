import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { GoodsReceiptDetail, GoodsReceiptFormContext, GoodsReceiptListResponse, ReceivableOrder } from '@rodasoft/domain';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { purchasingErrors } from '../purchasing.errors';
import { purchasingValidationPipe } from '../purchasing-validation.pipe';
import { GoodsReceiptConfirmationService } from './receipt-confirmation.service';
import { ListReceiptsQueryDto, ReceiptFormQueryDto, ReceiptWriteDto } from './receipts.dto';
import { GoodsReceiptsService } from './receipts.service';

/** A malformed id is simply a receipt that does not exist. */
const receiptIdPipe = new ParseUUIDPipe({ exceptionFactory: () => purchasingErrors.receiptNotFound() });

/** CO-09 · the receipts, CO-10 and CO-11 · a new receipt, CO-12 · a receipt (HU-COM-03, 13, 14). */
@ApiTags('purchasing')
@ApiBearerAuth()
@Controller('purchasing/receipts')
export class GoodsReceiptsController {
  constructor(
    private readonly receipts: GoodsReceiptsService,
    private readonly confirmation: GoodsReceiptConfirmationService,
  ) {}

  @Get()
  @RequirePermissions('purchasing.receipts.view')
  list(@Query(purchasingValidationPipe) query: ListReceiptsQueryDto): Promise<GoodsReceiptListResponse> {
    return this.receipts.list(query);
  }

  // fixed paths first: `receivable-orders` and `new` are not receipt ids
  /** The orders that can receive goods now, for the "Nueva recepción" picker. */
  @Get('receivable-orders')
  @RequirePermissions('purchasing.receipts.record')
  receivableOrders(): Promise<{ items: ReceivableOrder[] }> {
    return this.receipts.receivableOrders();
  }

  /** The form of a receipt for an order: what is still pending per line. */
  @Get('new')
  @RequirePermissions('purchasing.receipts.record')
  formContext(@Query(purchasingValidationPipe) query: ReceiptFormQueryDto): Promise<GoodsReceiptFormContext> {
    return this.receipts.formContext(query.orderId);
  }

  @Get(':id')
  @RequirePermissions('purchasing.receipts.view')
  detail(@Param('id', receiptIdPipe) id: string): Promise<GoodsReceiptDetail> {
    return this.receipts.detail(id);
  }

  /** Confirms the receipt in one shot: the pieces enter stock and the order moves on. */
  @Post()
  @HttpCode(201)
  @RequirePermissions('purchasing.receipts.record')
  create(@Body(purchasingValidationPipe) body: ReceiptWriteDto): Promise<GoodsReceiptDetail> {
    return this.confirmation.create(body);
  }
}
