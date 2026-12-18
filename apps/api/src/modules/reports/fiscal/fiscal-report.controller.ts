import { Controller, Get, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { PurchasesBookResponse, ReportResult, ReportRow, SalesBookResponse } from '@rodasoft/domain';
import type { Response } from 'express';
import { AuditService } from '../../../common/audit/audit.service';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { VatBookExportQueryDto, VatBookQueryDto } from '../../invoicing/invoicing.dto';
import { VatBookExportService } from '../../invoicing/vat-book-export.service';
import { VatBooksService } from '../../invoicing/vat-books.service';
import { reportFilterPipe } from '../common/report-controller';
import { ReportTableExporter } from '../common/report-table-exporter.service';
import { FiscalExportQueryDto, FiscalQueryDto } from './fiscal-report.dto';
import { FiscalReportService } from './fiscal-report.service';

/** Fiscal reports (HU-REP-05). The VAT books are the invoicing module's: this controller only opens them under `reports.fiscal.view`. */
@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports/fiscal')
@RequirePermissions('reports.fiscal.view')
export class FiscalReportController {
  constructor(
    private readonly reports: FiscalReportService,
    private readonly files: ReportTableExporter,
    private readonly books: VatBooksService,
    private readonly bookFiles: VatBookExportService,
    private readonly audit: AuditService,
  ) {}

  @Get('vat-books/sales')
  salesBook(@Query(reportFilterPipe) query: VatBookQueryDto): Promise<SalesBookResponse> {
    return this.books.sales(query);
  }

  @Get('vat-books/purchases')
  purchasesBook(@Query(reportFilterPipe) query: VatBookQueryDto): Promise<PurchasesBookResponse> {
    return this.books.purchases(query);
  }

  /** The book as the invoicing module builds it; the report only records who downloaded it. */
  @Get('vat-books/export')
  async exportBook(@Query(reportFilterPipe) query: VatBookExportQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const file = await this.bookFiles.export(query);
    await this.audit.log({ action: 'reports.exported', entity: 'report', entityId: 'fiscal.vat-books', after: { report: 'fiscal.vat-books', book: query.book, period: query.period, format: query.format, filename: file.filename } });
    res.setHeader('X-Vat-Book-Draft', String(file.draft));
    res.setHeader('Access-Control-Expose-Headers', 'X-Vat-Book-Draft, Content-Disposition');
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.filename)}"`);
    return new StreamableFile(file.content);
  }

  @Get('cancelled')
  cancelled(@Query(reportFilterPipe) query: FiscalQueryDto): Promise<ReportResult<ReportRow>> {
    return this.reports.cancelled(query);
  }

  @Get('cancelled/export')
  exportCancelled(@Query(reportFilterPipe) query: FiscalExportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.files.export(res, query, { key: 'fiscal.cancelled', base: 'fiscal-anuladas', heading: 'Fiscal · Facturas anuladas', load: () => this.reports.cancelled(query) });
  }

  @Get('unissued')
  unissued(@Query(reportFilterPipe) query: FiscalQueryDto): Promise<ReportResult<ReportRow>> {
    return this.reports.unissued(query);
  }

  @Get('unissued/export')
  exportUnissued(@Query(reportFilterPipe) query: FiscalExportQueryDto, @Res({ passthrough: true }) res: Response) {
    return this.files.export(res, query, { key: 'fiscal.unissued', base: 'fiscal-no-emitidas', heading: 'Fiscal · Facturas no emitidas en SIAT', load: () => this.reports.unissued(query) });
  }
}
