import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ReportResult, ReportRow } from '@rodasoft/domain';
import type { Response } from 'express';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { reportFilterPipe } from '../common/report-controller';
import { ReportTableExporter } from '../common/report-table-exporter.service';
import { InventoryExportQueryDto, InventoryQueryDto, NoMovementExportQueryDto, NoMovementQueryDto, ValuationExportQueryDto, ValuationQueryDto } from './inventory-report.dto';
import { InventoryReportService } from './inventory-report.service';

/** Inventory reports (HU-REP-02). */
@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports/inventory')
@RequirePermissions('reports.inventory.view')
export class InventoryReportController {
  constructor(
    private readonly reports: InventoryReportService,
    private readonly files: ReportTableExporter,
  ) {}

  @Get('valuation')
  valuation(@Query(reportFilterPipe) query: ValuationQueryDto): Promise<ReportResult<ReportRow>> {
    return this.reports.valuation(query);
  }

  @Get('valuation/export')
  exportValuation(@Query(reportFilterPipe) query: ValuationExportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.files.export(res, query, { key: 'inventory.valuation', base: 'inventario-valorizado', heading: 'Inventario · Stock valorizado', load: () => this.reports.valuation(query) });
  }

  @Get('turnover')
  turnover(@Query(reportFilterPipe) query: InventoryQueryDto): Promise<ReportResult<ReportRow>> {
    return this.reports.turnover(query);
  }

  @Get('turnover/export')
  exportTurnover(@Query(reportFilterPipe) query: InventoryExportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.files.export(res, query, { key: 'inventory.turnover', base: 'inventario-rotacion', heading: 'Inventario · Rotación', load: () => this.reports.turnover(query) });
  }

  @Get('no-movement')
  noMovement(@Query(reportFilterPipe) query: NoMovementQueryDto): Promise<ReportResult<ReportRow>> {
    return this.reports.noMovement(query);
  }

  @Get('no-movement/export')
  exportNoMovement(@Query(reportFilterPipe) query: NoMovementExportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.files.export(res, query, { key: 'inventory.no-movement', base: 'inventario-sin-movimiento', heading: 'Inventario · Sin movimiento', load: () => this.reports.noMovement(query) });
  }

  @Get('stockouts')
  stockouts(@Query(reportFilterPipe) query: InventoryQueryDto): Promise<ReportResult<ReportRow>> {
    return this.reports.stockouts(query);
  }

  @Get('stockouts/export')
  exportStockouts(@Query(reportFilterPipe) query: InventoryExportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.files.export(res, query, { key: 'inventory.stockouts', base: 'inventario-quiebres', heading: 'Inventario · Quiebres', load: () => this.reports.stockouts(query) });
  }
}
