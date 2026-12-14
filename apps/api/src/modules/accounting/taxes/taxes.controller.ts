import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { BankingRiskResponse, TaxCalendarResponse, TaxReturnContext, TaxReturnDetail, WithholdingsResponse } from '@rodasoft/domain';
import type { Response } from 'express';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { accountingBodyPipe, accountingFilterPipe } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import type { BookFile } from '../books/book-pdf';
import { BankingRiskService } from './banking-risk.service';
import { TaxCalendarService } from './tax-calendar.service';
import { TaxReturnsService } from './tax-returns.service';
import { BankingRiskExportQueryDto, BankingRiskQueryDto, MonthQueryDto, TaxCalendarQueryDto, TaxReturnFileDto, TaxReturnPayDto, TaxReturnReopenDto, TaxReturnUpdateDto } from './taxes.dto';
import { WithholdingsService } from './withholdings.service';

const withholdingIdPipe = new ParseUUIDPipe({ exceptionFactory: () => accountingErrors.withholdingNotFound() });

/**
 * Taxes (HU-CON-24 to 28): the calendar, the returns (F-200, F-400, F-500, F-570, F-410, F-608), the withholdings of purchases without invoice and the banking
 * control. Reading needs `accounting.taxes.view`; filing, paying, reopening and provisioning need `accounting.taxes.manage`.
 */
@ApiTags('accounting')
@ApiBearerAuth()
@Controller('accounting')
export class TaxesController {
  constructor(
    private readonly calendar: TaxCalendarService,
    private readonly returns: TaxReturnsService,
    private readonly withholdings: WithholdingsService,
    private readonly risk: BankingRiskService,
  ) {}

  @Get('taxes/calendar')
  @RequirePermissions('accounting.taxes.view')
  getCalendar(@Query(accountingFilterPipe) query: TaxCalendarQueryDto): Promise<TaxCalendarResponse> {
    return this.calendar.calendar(query.year);
  }

  @Get('taxes/context')
  @RequirePermissions('accounting.taxes.view')
  getContext(): Promise<TaxReturnContext> {
    return this.returns.context();
  }

  @Get('tax-returns/:form/:period')
  @RequirePermissions('accounting.taxes.view')
  getReturn(@Param('form') form: string, @Param('period') period: string): Promise<TaxReturnDetail> {
    return this.returns.detail(form, period);
  }

  @Put('tax-returns/:form/:period')
  @RequirePermissions('accounting.taxes.manage')
  updateReturn(@Param('form') form: string, @Param('period') period: string, @Body(accountingBodyPipe) body: TaxReturnUpdateDto): Promise<TaxReturnDetail> {
    return this.returns.update(form, period, body);
  }

  @Post('tax-returns/F500/:period/provision')
  @HttpCode(200)
  @RequirePermissions('accounting.taxes.manage')
  provision(@Param('period') period: string): Promise<TaxReturnDetail> {
    return this.returns.provision(period);
  }

  @Post('tax-returns/:form/:period/file')
  @HttpCode(200)
  @RequirePermissions('accounting.taxes.manage')
  fileReturn(@Param('form') form: string, @Param('period') period: string, @Body(accountingBodyPipe) body: TaxReturnFileDto): Promise<TaxReturnDetail> {
    return this.returns.file(form, period, body);
  }

  @Post('tax-returns/:form/:period/pay')
  @HttpCode(200)
  @RequirePermissions('accounting.taxes.manage')
  payReturn(@Param('form') form: string, @Param('period') period: string, @Body(accountingBodyPipe) body: TaxReturnPayDto): Promise<TaxReturnDetail> {
    return this.returns.pay(form, period, body);
  }

  @Post('tax-returns/:form/:period/reopen')
  @HttpCode(200)
  @RequirePermissions('accounting.taxes.manage')
  reopenReturn(@Param('form') form: string, @Param('period') period: string, @Body(accountingBodyPipe) body: TaxReturnReopenDto): Promise<TaxReturnDetail> {
    return this.returns.reopen(form, period, body);
  }

  @Get('withholdings')
  @RequirePermissions('accounting.taxes.view')
  listWithholdings(@Query(accountingFilterPipe) query: MonthQueryDto): Promise<WithholdingsResponse> {
    return this.withholdings.list(query.month);
  }

  @Get('withholdings/export')
  @RequirePermissions('accounting.taxes.view')
  async exportWithholdings(@Query(accountingFilterPipe) query: MonthQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return this.file(res, await this.withholdings.exportMonth(query.month));
  }

  @Get('withholdings/:id/pdf')
  @RequirePermissions('accounting.taxes.view')
  async withholdingPdf(@Param('id', withholdingIdPipe) id: string, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return this.file(res, await this.withholdings.voucherPdf(id));
  }

  @Get('taxes/banking-risk')
  @RequirePermissions('accounting.taxes.view')
  bankingRisk(@Query(accountingFilterPipe) query: BankingRiskQueryDto): Promise<BankingRiskResponse> {
    return this.risk.report(query.from, query.to);
  }

  @Get('taxes/banking-risk/export')
  @RequirePermissions('accounting.taxes.view')
  async exportBankingRisk(@Query(accountingFilterPipe) query: BankingRiskExportQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return this.file(res, await this.risk.export(query.from, query.to));
  }

  private file(res: Response, file: BookFile): StreamableFile {
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.filename)}"`);
    return new StreamableFile(file.content);
  }
}
