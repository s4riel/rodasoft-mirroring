import { Controller, Get, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { BalanceSheetResponse, CashFlowResponse, EquityChangesResponse, IncomeStatementResponse } from '@rodasoft/domain';
import type { Response } from 'express';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { accountingFilterPipe } from '../accounting-validation';
import type { BookFile } from '../books/book-pdf';
import {
  BalanceSheetExportQueryDto,
  BalanceSheetQueryDto,
  FiscalYearStatementExportQueryDto,
  FiscalYearStatementQueryDto,
  IncomeStatementExportQueryDto,
  IncomeStatementQueryDto,
} from './statements.dto';
import { StatementsExportService } from './statements-export.service';
import { StatementsService } from './statements.service';

/** HU-CON-19, 20, 21 · The balance sheet, the income statement, the statement of changes in equity and the cash flow, with their Excel / PDF files. */
@ApiTags('accounting')
@ApiBearerAuth()
@Controller('accounting/statements')
export class StatementsController {
  constructor(
    private readonly statements: StatementsService,
    private readonly exporter: StatementsExportService,
  ) {}

  @Get('balance-sheet')
  @RequirePermissions('accounting.reports.view')
  balanceSheet(@Query(accountingFilterPipe) query: BalanceSheetQueryDto): Promise<BalanceSheetResponse> {
    return this.statements.balanceSheet(query);
  }

  @Get('balance-sheet/export')
  @RequirePermissions('accounting.reports.view')
  async exportBalanceSheet(@Query(accountingFilterPipe) query: BalanceSheetExportQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const { format, ...filters } = query;
    return this.file(res, await this.exporter.exportBalanceSheet(filters, format));
  }

  @Get('income-statement')
  @RequirePermissions('accounting.reports.view')
  incomeStatement(@Query(accountingFilterPipe) query: IncomeStatementQueryDto): Promise<IncomeStatementResponse> {
    return this.statements.incomeStatement(query);
  }

  @Get('income-statement/export')
  @RequirePermissions('accounting.reports.view')
  async exportIncomeStatement(@Query(accountingFilterPipe) query: IncomeStatementExportQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const { format, ...filters } = query;
    return this.file(res, await this.exporter.exportIncomeStatement(filters, format));
  }

  @Get('equity-changes')
  @RequirePermissions('accounting.reports.view')
  equityChanges(@Query(accountingFilterPipe) query: FiscalYearStatementQueryDto): Promise<EquityChangesResponse> {
    return this.statements.equityChanges(query.fiscalYearId);
  }

  @Get('equity-changes/export')
  @RequirePermissions('accounting.reports.view')
  async exportEquityChanges(@Query(accountingFilterPipe) query: FiscalYearStatementExportQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return this.file(res, await this.exporter.exportEquityChanges(query.fiscalYearId, query.format));
  }

  @Get('cash-flow')
  @RequirePermissions('accounting.reports.view')
  cashFlow(@Query(accountingFilterPipe) query: FiscalYearStatementQueryDto): Promise<CashFlowResponse> {
    return this.statements.cashFlow(query.fiscalYearId);
  }

  @Get('cash-flow/export')
  @RequirePermissions('accounting.reports.view')
  async exportCashFlow(@Query(accountingFilterPipe) query: FiscalYearStatementExportQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return this.file(res, await this.exporter.exportCashFlow(query.fiscalYearId, query.format));
  }

  private file(res: Response, file: BookFile): StreamableFile {
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.filename)}"`);
    return new StreamableFile(file.content);
  }
}
