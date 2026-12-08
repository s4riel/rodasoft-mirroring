import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { PurchaseOrderDetail, PurchaseOrderEditorContext, PurchaseOrderListResponse, PurchaseOrderProductResult } from '@rodasoft/domain';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { orderIdPipe, purchasingValidationPipe } from '../purchasing-validation.pipe';
import { PurchaseOrderDecisionService } from './order-decision.service';
import { PurchaseOrderLifecycleService } from './order-lifecycle.service';
import { PurchaseOrderSendService } from './order-send.service';
import { ListOrdersQueryDto, OrderCommandDto, OrderDecideDto, OrderProductSearchQueryDto, OrderSendDto, OrderUpdateDto, OrderWriteDto } from './orders.dto';
import { PurchaseOrdersService } from './orders.service';

/** CO-04 · the purchase orders, CO-05 · a new order and CO-06 · an order (HU-COM-02, 09, 10). */
@ApiTags('purchasing')
@ApiBearerAuth()
@Controller('purchasing/orders')
export class PurchaseOrdersController {
  constructor(
    private readonly orders: PurchaseOrdersService,
    private readonly lifecycle: PurchaseOrderLifecycleService,
    private readonly decision: PurchaseOrderDecisionService,
    private readonly sending: PurchaseOrderSendService,
  ) {}

  @Get()
  @RequirePermissions('purchasing.orders.view')
  list(@Query(purchasingValidationPipe) query: ListOrdersQueryDto): Promise<PurchaseOrderListResponse> {
    return this.orders.list(query);
  }

  // fixed paths first: `context` and `product-search` are not order ids
  /** The rate, the approval threshold and the branches the form offers. */
  @Get('context')
  @RequirePermissions('purchasing.orders.view')
  context(): Promise<PurchaseOrderEditorContext> {
    return this.orders.context();
  }

  @Get('product-search')
  @RequirePermissions('purchasing.orders.create')
  productSearch(@Query(purchasingValidationPipe) query: OrderProductSearchQueryDto): Promise<{ items: PurchaseOrderProductResult[] }> {
    return this.orders.searchProducts(query.q, query.warehouseId);
  }

  @Get(':id')
  @RequirePermissions('purchasing.orders.view')
  detail(@Param('id', orderIdPipe) id: string): Promise<PurchaseOrderDetail> {
    return this.orders.detail(id);
  }

  @Post()
  @RequirePermissions('purchasing.orders.create')
  create(@Body(purchasingValidationPipe) body: OrderWriteDto): Promise<PurchaseOrderDetail> {
    return this.orders.create(body);
  }

  @Patch(':id')
  @RequirePermissions('purchasing.orders.create')
  update(@Param('id', orderIdPipe) id: string, @Body(purchasingValidationPipe) body: OrderUpdateDto): Promise<PurchaseOrderDetail> {
    return this.orders.update(id, body);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @RequirePermissions('purchasing.orders.create')
  submit(@Param('id', orderIdPipe) id: string, @Body(purchasingValidationPipe) body: OrderCommandDto): Promise<PurchaseOrderDetail> {
    return this.lifecycle.submit(id, body.expectedUpdatedAt);
  }

  /** CO-07 · Management approves, queries or rejects an order that waits for a decision. */
  @Post(':id/decide')
  @HttpCode(200)
  @RequirePermissions('purchasing.orders.approve')
  decide(@Param('id', orderIdPipe) id: string, @Body(purchasingValidationPipe) body: OrderDecideDto): Promise<PurchaseOrderDetail> {
    return this.decision.decide(id, body);
  }

  /** CO-08 · sends an approved order to the supplier by e-mail, printed or both. */
  @Post(':id/send')
  @HttpCode(200)
  @RequirePermissions('purchasing.orders.create')
  send(@Param('id', orderIdPipe) id: string, @Body(purchasingValidationPipe) body: OrderSendDto): Promise<PurchaseOrderDetail> {
    return this.sending.send(id, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions('purchasing.orders.create')
  cancel(@Param('id', orderIdPipe) id: string, @Body(purchasingValidationPipe) body: OrderCommandDto): Promise<PurchaseOrderDetail> {
    return this.lifecycle.cancel(id, body.expectedUpdatedAt);
  }
}
