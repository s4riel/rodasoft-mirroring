import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { PurchaseInvoiceDetail, PurchaseInvoiceFormContext, PurchaseInvoiceListResponse, PurchaseInvoiceNitCheck } from '@rodasoft/domain';
import type { Response } from 'express';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { purchasingErrors } from '../purchasing.errors';
import { purchasingValidationPipe } from '../purchasing-validation.pipe';
import { PurchaseInvoiceRegistrationService } from './invoice-registration.service';
import { InvoiceCommandDto, InvoiceFormQueryDto, InvoiceWriteDto, ListInvoicesQueryDto, VerifyInvoiceNitDto } from './invoices.dto';
import { PurchaseInvoicesExportService } from './invoices-export.service';
import { PurchaseInvoicesService } from './invoices.service';

/** A malformed id is simply an invoice that does not exist. */
const invoiceIdPipe = new ParseUUIDPipe({ exceptionFactory: () => purchasingErrors.invoiceNotFound() });

/** CO-18 · the purchase invoices, CO-19 · registering one and CO-20 · an observed NIT (HU-COM-05, 18, 19). */
@ApiTags('purchasing')
@ApiBearerAuth()
@Controller('purchasing/invoices')
export class PurchaseInvoicesController {
  constructor(
    private readonly invoices: PurchaseInvoicesService,
    private readonly registration: PurchaseInvoiceRegistrationService,
    private readonly exporter: PurchaseInvoicesExportService,
  ) {}

  @Get()
  @RequirePermissions('purchasing.invoices.view')
  list(@Query(purchasingValidationPipe) query: ListInvoicesQueryDto): Promise<PurchaseInvoiceListResponse> {
    return this.invoices.list(query);
  }

  // fixed paths first: `export` and `new` are not invoice ids
  @Get('export')
  @RequirePermissions('purchasing.invoices.view')
  async export(@Query(purchasingValidationPipe) query: ListInvoicesQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const file = await this.exporter.export(query);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.filename)}"`);
    return new StreamableFile(file.content);
  }

  /** What the form starts from when it is opened from a receipt or an order. */
  @Get('new')
  @RequirePermissions('purchasing.invoices.record')
  formContext(@Query(purchasingValidationPipe) query: InvoiceFormQueryDto): Promise<PurchaseInvoiceFormContext> {
    return this.invoices.formContext(query);
  }

  @Get(':id')
  @RequirePermissions('purchasing.invoices.view')
  detail(@Param('id', invoiceIdPipe) id: string): Promise<PurchaseInvoiceDetail> {
    return this.invoices.detail(id);
  }

  /** Saves a draft or registers the invoice, according to `draft`. */
  @Post()
  @RequirePermissions('purchasing.invoices.record')
  create(@Body(purchasingValidationPipe) body: InvoiceWriteDto): Promise<PurchaseInvoiceDetail> {
    return this.registration.create(body);
  }

  @Patch(':id')
  @RequirePermissions('purchasing.invoices.record')
  update(@Param('id', invoiceIdPipe) id: string, @Body(purchasingValidationPipe) body: InvoiceWriteDto): Promise<PurchaseInvoiceDetail> {
    return this.registration.update(id, body);
  }

  /** Registers a saved draft as it is. */
  @Post(':id/register')
  @HttpCode(200)
  @RequirePermissions('purchasing.invoices.record')
  register(@Param('id', invoiceIdPipe) id: string, @Body(purchasingValidationPipe) body: InvoiceCommandDto): Promise<PurchaseInvoiceDetail> {
    return this.registration.register(id, body.expectedUpdatedAt);
  }

  /** "Corregir NIT": asks the SIN again (optionally with a corrected NIT of the supplier). */
  @Post(':id/verify-nit')
  @HttpCode(200)
  @RequirePermissions('purchasing.invoices.record')
  verifyNit(@Param('id', invoiceIdPipe) id: string, @Body(purchasingValidationPipe) body: VerifyInvoiceNitDto): Promise<PurchaseInvoiceNitCheck> {
    return this.registration.verifyNit(id, body);
  }
}
