import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { UPLOAD_LIMITS, type PickupPointRow, type ShippingZoneRow, type StorePaymentSettingsView, type WebOrderDetail, type WebOrderListResponse } from '@rodasoft/domain';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { UploadLimitInterceptor } from '../../inventory/uploads.controller';
import { StoreSettingsService } from './store-settings.service';
import { WebOrderGatheringService } from './web-order-gathering.service';
import { WebOrderPaymentService } from './web-order-payment.service';
import { webOrderErrors } from './web-order.errors';
import { ConfirmPaymentDto, ListWebOrdersQueryDto, PaymentSettingsDto, PickupPointDto, RejectPaymentDto, ShippingZoneDto } from './web-orders-admin.dto';
import { WebOrdersAdminService } from './web-orders-admin.service';

const orderId = new ParseUUIDPipe({ exceptionFactory: () => webOrderErrors.notFound() });
const zoneId = new ParseUUIDPipe({ exceptionFactory: () => webOrderErrors.zoneNotFound() });
const branchId = new ParseUUIDPipe({ exceptionFactory: () => webOrderErrors.branchNotFound() });

/** HU-TIE-01 · the web orders inbox: review the receipt, confirm or reject the payment. */
@ApiTags('store')
@ApiBearerAuth()
@Controller('store/admin/orders')
@RequirePermissions('store.orders.manage')
export class WebOrdersAdminController {
  constructor(
    private readonly orders: WebOrdersAdminService,
    private readonly payments: WebOrderPaymentService,
    private readonly gathering: WebOrderGatheringService,
  ) {}

  @Get()
  list(@Query() query: ListWebOrdersQueryDto): Promise<WebOrderListResponse> {
    return this.orders.list(query);
  }

  @Get(':id')
  detail(@Param('id', orderId) id: string): Promise<WebOrderDetail> {
    return this.orders.detail(id);
  }

  @Get(':id/proof')
  @Header('Cache-Control', 'private, no-store')
  async proof(@Param('id', orderId) id: string): Promise<StreamableFile> {
    const { bytes, contentType, fileName } = await this.orders.proof(id);
    return new StreamableFile(bytes, { type: contentType, disposition: `inline; filename="${fileName}"` });
  }

  @Post(':id/confirm-payment')
  @HttpCode(200)
  async confirm(@Param('id', orderId) id: string, @Body() body: ConfirmPaymentDto): Promise<WebOrderDetail> {
    await this.payments.confirm(id, body.reference ?? null);
    return this.orders.detail(id);
  }

  @Post(':id/reject-payment')
  @HttpCode(200)
  async reject(@Param('id', orderId) id: string, @Body() body: RejectPaymentDto): Promise<WebOrderDetail> {
    await this.payments.reject(id, body.reason);
    return this.orders.detail(id);
  }

  /** Drafts in the transfers module, one per branch that holds goods of the order; they also need `inventory.transfers.create`. */
  @Post(':id/transfers')
  @HttpCode(200)
  async createTransfers(@Param('id', orderId) id: string): Promise<WebOrderDetail> {
    await this.gathering.createTransfers(id);
    return this.orders.detail(id);
  }

  @Post(':id/find-stock')
  @HttpCode(200)
  async findStock(@Param('id', orderId) id: string): Promise<WebOrderDetail> {
    await this.gathering.findMissing(id);
    return this.orders.detail(id);
  }
}

/** HU-TIE-05 · shipping zones, pickup points and how buyers pay. */
@ApiTags('store')
@ApiBearerAuth()
@Controller('store/admin')
@RequirePermissions('store.settings.manage')
export class StoreSettingsController {
  constructor(private readonly settings: StoreSettingsService) {}

  @Get('shipping-zones')
  zones(): Promise<ShippingZoneRow[]> {
    return this.settings.zones();
  }

  @Post('shipping-zones')
  createZone(@Body() body: ShippingZoneDto): Promise<ShippingZoneRow> {
    return this.settings.saveZone(null, body);
  }

  @Put('shipping-zones/:id')
  updateZone(@Param('id', zoneId) id: string, @Body() body: ShippingZoneDto): Promise<ShippingZoneRow> {
    return this.settings.saveZone(id, body);
  }

  @Delete('shipping-zones/:id')
  @HttpCode(204)
  deleteZone(@Param('id', zoneId) id: string): Promise<void> {
    return this.settings.deleteZone(id);
  }

  @Get('pickup-points')
  pickupPoints(): Promise<PickupPointRow[]> {
    return this.settings.pickupPoints();
  }

  @Put('pickup-points/:branchId')
  savePickupPoint(@Param('branchId', branchId) id: string, @Body() body: PickupPointDto): Promise<PickupPointRow[]> {
    return this.settings.savePickupPoint(id, body);
  }

  @Get('payment-settings')
  payment(): Promise<StorePaymentSettingsView> {
    return this.settings.payment();
  }

  @Put('payment-settings')
  savePayment(@Body() body: PaymentSettingsDto): Promise<StorePaymentSettingsView> {
    return this.settings.savePayment(body);
  }

  /** The uploaded image, also while the QR method is off: to check it before offering it. */
  @Get('payment-settings/qr')
  @Header('Cache-Control', 'private, no-store')
  async qr(): Promise<StreamableFile> {
    const { bytes, contentType } = await this.settings.qr();
    return new StreamableFile(bytes, { type: contentType });
  }

  @Post('payment-settings/qr')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(UploadLimitInterceptor, FileInterceptor('file', { limits: { fileSize: UPLOAD_LIMITS['payment-qr'].maxBytes, files: 1, fields: 0 } }))
  saveQr(@UploadedFile() file: { buffer: Buffer } | undefined): Promise<StorePaymentSettingsView> {
    return this.settings.saveQr(file);
  }

  @Delete('payment-settings/qr')
  removeQr(): Promise<StorePaymentSettingsView> {
    return this.settings.removeQr();
  }
}
