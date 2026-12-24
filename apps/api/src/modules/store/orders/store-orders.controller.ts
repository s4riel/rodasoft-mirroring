import { Body, Controller, Get, Header, Headers, HttpCode, Param, Post, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiHeader, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  IDEMPOTENCY_KEY_MAX,
  IDEMPOTENCY_KEY_MIN,
  ORDER_TOKEN_HEADER,
  UPLOAD_LIMITS,
  type StoreCheckoutQuote,
  type StoreOrderCreated,
  type StoreOrderView,
} from '@rodasoft/domain';
import { Public } from '../../auth/decorators';
import { UploadLimitInterceptor } from '../../inventory/uploads.controller';
import { StoreTenantGuard } from '../store-tenant.guard';
import { CheckoutQuoteDto, CreateStoreOrderDto } from './store-checkout.dto';
import { StoreCheckoutService } from './store-checkout.service';
import { StoreOrderService } from './store-order.service';
import { webOrderErrors } from './web-order.errors';

const perMinute = (limit: number) => ({ default: { limit, ttl: 60_000 } });
const QR_TYPES: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** Anonymous checkout endpoints of the store. Orders are read with their own token; nothing here is cached. */
@ApiTags('store')
@Public()
@UseGuards(StoreTenantGuard)
@Controller('store')
export class StoreOrdersController {
  constructor(
    private readonly checkout: StoreCheckoutService,
    private readonly orders: StoreOrderService,
  ) {}

  @Post('checkout/quote')
  @HttpCode(200)
  @Throttle(perMinute(60))
  quote(@Body() body: CheckoutQuoteDto): Promise<StoreCheckoutQuote> {
    return this.checkout.quote(body.items, body.pickupBranchId);
  }

  @Post('orders')
  @Throttle(perMinute(10))
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @Header('Cache-Control', 'no-store')
  create(@Body() body: CreateStoreOrderDto, @Headers('idempotency-key') idempotencyKey?: string): Promise<StoreOrderCreated> {
    const key = idempotencyKey?.trim() ?? '';
    if (key.length < IDEMPOTENCY_KEY_MIN || key.length > IDEMPOTENCY_KEY_MAX) throw webOrderErrors.idempotencyKeyRequired();
    return this.orders.create(body, key);
  }

  @Get('orders/:code')
  @Throttle(perMinute(60))
  @ApiHeader({ name: ORDER_TOKEN_HEADER, required: true })
  @Header('Cache-Control', 'no-store')
  view(@Param('code') code: string, @Headers(ORDER_TOKEN_HEADER) token?: string): Promise<StoreOrderView> {
    return this.orders.view(code, token ?? '');
  }

  @Post('orders/:code/payment-proof')
  @Throttle(perMinute(10))
  @ApiHeader({ name: ORDER_TOKEN_HEADER, required: true })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(UploadLimitInterceptor, FileInterceptor('file', { limits: { fileSize: UPLOAD_LIMITS['payment-proof'].maxBytes, files: 1, fields: 0 } }))
  uploadProof(
    @Param('code') code: string,
    @UploadedFile() file: { buffer: Buffer } | undefined,
    @Headers(ORDER_TOKEN_HEADER) token?: string,
  ): Promise<StoreOrderView> {
    return this.orders.uploadProof(code, token ?? '', file);
  }

  @Get('payment-qr')
  @Throttle(perMinute(60))
  @Header('Cache-Control', 'no-cache')
  @Header('Vary', 'Host, X-Forwarded-Host, X-Company')
  // the store web page is another origin in development: helmet's default same-origin policy would block the image
  @Header('Cross-Origin-Resource-Policy', 'same-site')
  async paymentQr(): Promise<StreamableFile> {
    const { bytes, file } = await this.checkout.paymentQr();
    return new StreamableFile(bytes, { type: QR_TYPES[file.slice(file.lastIndexOf('.') + 1)] ?? 'application/octet-stream' });
  }
}
