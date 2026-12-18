import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ReportResult, ReportRow } from '@rodasoft/domain';
import type { Response } from 'express';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { reportFilterPipe } from '../common/report-controller';
import { ReportTableExporter } from '../common/report-table-exporter.service';
import { PurchasesBySupplierExportQueryDto, PurchasesBySupplierQueryDto, ToReceiveExportQueryDto, ToReceiveQueryDto } from './purchasing-report.dto';
import { PurchasingReportService } from './purchasing-report.service';

/** Purchasing reports (HU-REP-03). */
@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports/purchasing')
@RequirePermissions('reports.purchasing.view')
export class PurchasingReportController {
  constructor(
    private readonly reports: PurchasingReportService,
    private readonly files: ReportTableExporter,
  ) {}

  @Get('by-supplier')
  bySupplier(@Query(reportFilterPipe) query: PurchasesBySupplierQueryDto): Promise<ReportResult<ReportRow>> {
    return this.reports.bySupplier(query);
  }

  @Get('by-supplier/export')
  exportBySupplier(@Query(reportFilterPipe) query: PurchasesBySupplierExportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.files.export(res, query, { key: 'purchasing.by-supplier', base: 'compras-por-proveedor', heading: 'Compras · Por proveedor', load: () => this.reports.bySupplier(query) });
  }

  @Get('to-receive')
  toReceive(@Query(reportFilterPipe) query: ToReceiveQueryDto): Promise<ReportResult<ReportRow>> {
    return this.reports.toReceive(query);
  }

  @Get('to-receive/export')
  exportToReceive(@Query(reportFilterPipe) query: ToReceiveExportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.files.export(res, query, { key: 'purchasing.to-receive', base: 'compras-por-recibir', heading: 'Compras · Por recibir', load: () => this.reports.toReceive(query) });
  }
}
