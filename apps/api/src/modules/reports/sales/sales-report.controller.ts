import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ReportResult, ReportRow } from '@rodasoft/domain';
import type { Response } from 'express';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { reportFilterPipe } from '../common/report-controller';
import { ReportTableExporter } from '../common/report-table-exporter.service';
import { SalesOriginExportQueryDto, SalesOriginQueryDto, SalesSummaryExportQueryDto, SalesSummaryQueryDto } from './sales-report.dto';
import { SalesReportService } from './sales-report.service';

/** Sales reports (HU-REP-01, HU-REP-07). */
@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports/sales')
export class SalesReportController {
  constructor(
    private readonly reports: SalesReportService,
    private readonly files: ReportTableExporter,
  ) {}

  @Get('summary')
  @RequirePermissions('reports.sales.view')
  summary(@Query(reportFilterPipe) query: SalesSummaryQueryDto): Promise<ReportResult<ReportRow>> {
    return this.reports.summary(query);
  }

  @Get('summary/export')
  @RequirePermissions('reports.sales.view')
  exportSummary(@Query(reportFilterPipe) query: SalesSummaryExportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.files.export(res, query, { key: 'sales.summary', base: 'ventas-resumen', heading: 'Ventas · Resumen', load: () => this.reports.summary(query) });
  }

  @Get('payment-methods')
  @RequirePermissions('reports.sales.view')
  paymentMethods(@Query(reportFilterPipe) query: SalesOriginQueryDto): Promise<ReportResult<ReportRow>> {
    return this.reports.paymentMethods(query);
  }

  @Get('payment-methods/export')
  @RequirePermissions('reports.sales.view')
  exportPaymentMethods(@Query(reportFilterPipe) query: SalesOriginExportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.files.export(res, query, { key: 'sales.payment-methods', base: 'ventas-medios-de-pago', heading: 'Ventas · Por medio de pago', load: () => this.reports.paymentMethods(query) });
  }

  @Get('branch-month')
  @RequirePermissions('reports.sales.view')
  branchMonth(@Query(reportFilterPipe) query: SalesOriginQueryDto): Promise<ReportResult<ReportRow>> {
    return this.reports.branchMonth(query);
  }

  @Get('branch-month/export')
  @RequirePermissions('reports.sales.view')
  exportBranchMonth(@Query(reportFilterPipe) query: SalesOriginExportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.files.export(res, query, { key: 'sales.branch-month', base: 'ventas-sucursal-mes', heading: 'Ventas · Por sucursal y mes', load: () => this.reports.branchMonth(query) });
  }

  @Get('daily')
  @RequirePermissions('reports.sales.view')
  daily(@Query(reportFilterPipe) query: SalesOriginQueryDto): Promise<ReportResult<ReportRow>> {
    return this.reports.daily(query);
  }

  @Get('daily/export')
  @RequirePermissions('reports.sales.view')
  exportDaily(@Query(reportFilterPipe) query: SalesOriginExportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.files.export(res, query, { key: 'sales.daily', base: 'ventas-reporte-diario', heading: 'Ventas · Reporte diario', load: () => this.reports.daily(query) });
  }
}
