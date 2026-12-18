import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ReportResult, ReportRow } from '@rodasoft/domain';
import type { Response } from 'express';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { reportFilterPipe } from '../common/report-controller';
import { ReportTableExporter } from '../common/report-table-exporter.service';
import { AgingExportQueryDto, AgingQueryDto, CashFlowExportQueryDto, CashFlowQueryDto, GrossProfitExportQueryDto, GrossProfitQueryDto } from './finance-report.dto';
import { FinanceReportService } from './finance-report.service';

/** Finance reports (HU-REP-04). Gross profit also needs `inventory.costs.view`: the service answers 403 `REPORT_COSTS_REQUIRED` without it. */
@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports/finance')
@RequirePermissions('reports.finance.view')
export class FinanceReportController {
  constructor(
    private readonly reports: FinanceReportService,
    private readonly files: ReportTableExporter,
  ) {}

  @Get('aging')
  aging(@Query(reportFilterPipe) query: AgingQueryDto): Promise<ReportResult<ReportRow>> {
    return this.reports.aging(query);
  }

  @Get('aging/export')
  exportAging(@Query(reportFilterPipe) query: AgingExportQueryDto, @Res({ passthrough: true }) res: Response) {
    const side = query.side ?? 'receivables';
    return this.files.export(res, query, {
      key: `finance.aging.${side}`,
      base: side === 'receivables' ? 'finanzas-antiguedad-cxc' : 'finanzas-antiguedad-cxp',
      heading: side === 'receivables' ? 'Finanzas · Antigüedad de cuentas por cobrar' : 'Finanzas · Antigüedad de cuentas por pagar',
      load: () => this.reports.aging(query),
    });
  }

  @Get('cash-flow')
  cashFlow(@Query(reportFilterPipe) query: CashFlowQueryDto): Promise<ReportResult<ReportRow>> {
    return this.reports.cashFlow(query);
  }

  @Get('cash-flow/export')
  exportCashFlow(@Query(reportFilterPipe) query: CashFlowExportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.files.export(res, query, { key: 'finance.cash-flow', base: 'finanzas-flujo-de-caja', heading: 'Finanzas · Flujo de caja', load: () => this.reports.cashFlow(query) });
  }

  @Get('gross-profit')
  grossProfit(@Query(reportFilterPipe) query: GrossProfitQueryDto): Promise<ReportResult<ReportRow>> {
    return this.reports.grossProfit(query);
  }

  @Get('gross-profit/export')
  exportGrossProfit(@Query(reportFilterPipe) query: GrossProfitExportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.files.export(res, query, { key: 'finance.gross-profit', base: 'finanzas-utilidad-bruta', heading: 'Finanzas · Utilidad bruta', load: () => this.reports.grossProfit(query) });
  }
}
