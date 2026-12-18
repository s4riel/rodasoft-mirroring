import { Injectable } from '@nestjs/common';
import type { ReportResult, ReportRow } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { Response } from 'express';
import type { AppClsStore } from '../../../common/cls';
import type { ExportFile } from '../../../common/export';
import type { ReportExportQueryDto } from './report-query.dto';
import { ReportExportService } from './report-export.service';
import { ReportScopeService } from './report-scope.service';
import { buildTableFile } from './report-table-file';

export interface TableExportSpec {
  /** The report (`sales.summary`), kept in the audit log. */
  key: string;
  /** File name stem. */
  base: string;
  heading: string;
  /** The same result the screen shows, so the file total is the API total. */
  load: () => Promise<ReportResult<ReportRow>>;
}

/** The export of a report that is a table: Excel or PDF from the columns and rows of its result, audited as `reports.exported`. */
@Injectable()
export class ReportTableExporter {
  constructor(
    private readonly exporter: ReportExportService,
    private readonly scopes: ReportScopeService,
    private readonly cls: ClsService<AppClsStore>,
  ) {}

  async export(res: Response, query: ReportExportQueryDto, spec: TableExportSpec) {
    const scope = await this.scopes.resolve({ from: query.from, to: query.to, branchId: query.branchId });
    const result = await spec.load();
    return this.exporter.export(res, { key: spec.key, format: query.format, scope }, async (): Promise<ExportFile> => {
      const header = await this.exporter.header(this.cls.get('companyId') as string, scope);
      return buildTableFile(query.format, { base: spec.base, heading: spec.heading, from: scope.from, to: scope.to, header, columns: result.columns ?? [], rows: result.rows, totals: result.totals, kpis: [] });
    });
  }
}
