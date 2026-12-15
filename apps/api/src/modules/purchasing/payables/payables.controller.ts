import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { PayablesResponse, PaymentAccountOption, PaymentFormContext, SupplierPaymentDetail, SupplierStatement, WithholdingPreviewResponse } from '@rodasoft/domain';
import type { Response } from 'express';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { SupplierPaymentsService } from '../payments/payments.service';
import { ListPayablesQueryDto, PaymentCommandDto, PaymentFormQueryDto, PaymentWriteDto, WithholdingPreviewDto } from '../payments/payments.dto';
import { purchasingErrors } from '../purchasing.errors';
import { purchasingValidationPipe, supplierIdPipe } from '../purchasing-validation.pipe';
import { PayablesExportService } from './payables-export.service';
import { PayablesService } from './payables.service';

/** A malformed id is simply a payment that does not exist. */
const paymentIdPipe = new ParseUUIDPipe({ exceptionFactory: () => purchasingErrors.paymentNotFound() });

/** CO-21 · accounts payable, CO-22 · a payment, CO-23 · a payment made and CO-24 · the statement of a supplier (HU-COM-06, 20). */
@ApiTags('purchasing')
@ApiBearerAuth()
@Controller('purchasing')
export class PayablesController {
  constructor(
    private readonly payables: PayablesService,
    private readonly exporter: PayablesExportService,
    private readonly payments: SupplierPaymentsService,
  ) {}

  @Get('payables')
  @RequirePermissions('purchasing.payables.view')
  list(@Query(purchasingValidationPipe) query: ListPayablesQueryDto): Promise<PayablesResponse> {
    return this.payables.list(query);
  }

  @Get('payables/export')
  @RequirePermissions('purchasing.payables.view')
  async export(@Query(purchasingValidationPipe) query: ListPayablesQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const file = await this.exporter.export(query);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.filename)}"`);
    return new StreamableFile(file.content);
  }

  /** CO-24 · the invoices and payments of a supplier and what it is owed. */
  @Get('suppliers/:id/statement')
  @RequirePermissions('purchasing.payables.view')
  statement(@Param('id', supplierIdPipe) id: string): Promise<SupplierStatement> {
    return this.payables.statement(id);
  }

  @Get('payment-accounts')
  @RequirePermissions('purchasing.payables.view')
  accounts(): Promise<PaymentAccountOption[]> {
    return this.payables.accounts();
  }

  // fixed paths first: `new` is not a payment id
  /** What the form of a payment offers: the accounts and, for a supplier, the invoices that can still be paid. */
  @Get('payments/new')
  @RequirePermissions('purchasing.payments.manage')
  formContext(@Query(purchasingValidationPipe) query: PaymentFormQueryDto): Promise<PaymentFormContext> {
    return this.payables.formContext(query.supplierId);
  }

  /** What the payment would withhold on its purchases without invoice (HU-CON-27). */
  @Post('payments/withholding-preview')
  @HttpCode(200)
  @RequirePermissions('purchasing.payments.manage')
  previewWithholdings(@Body(purchasingValidationPipe) body: WithholdingPreviewDto): Promise<WithholdingPreviewResponse> {
    return this.payments.previewWithholdings(body);
  }

  @Get('payments/:id')
  @RequirePermissions('purchasing.payables.view')
  detail(@Param('id', paymentIdPipe) id: string): Promise<SupplierPaymentDetail> {
    return this.payments.detail(id);
  }

  /** Pays now (`schedule: false`) or schedules the payment. */
  @Post('payments')
  @RequirePermissions('purchasing.payments.manage')
  create(@Body(purchasingValidationPipe) body: PaymentWriteDto): Promise<SupplierPaymentDetail> {
    return this.payments.create(body);
  }

  @Post('payments/:id/pay')
  @HttpCode(200)
  @RequirePermissions('purchasing.payments.manage')
  pay(@Param('id', paymentIdPipe) id: string, @Body(purchasingValidationPipe) body: PaymentCommandDto): Promise<SupplierPaymentDetail> {
    return this.payments.pay(id, body.expectedUpdatedAt);
  }

  @Post('payments/:id/cancel')
  @HttpCode(200)
  @RequirePermissions('purchasing.payments.manage')
  cancel(@Param('id', paymentIdPipe) id: string, @Body(purchasingValidationPipe) body: PaymentCommandDto): Promise<SupplierPaymentDetail> {
    return this.payments.cancel(id, body.expectedUpdatedAt);
  }
}
