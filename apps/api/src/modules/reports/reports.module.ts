import { Module } from '@nestjs/common';
import { ReportExportService } from './common/report-export.service';
import { ReportReader } from './common/report-reader.service';
import { ReportScopeService } from './common/report-scope.service';

/**
 * Reports and dashboard (HU-REP-01…07). Read-only: it never changes the state of a document. Block A holds the shared pieces; each
 * area adds its controllers and services (`GET /reports/<area>/<report>` and `/export`, guarded by `reports.<area>.view`).
 */
@Module({
  providers: [ReportScopeService, ReportReader, ReportExportService],
  exports: [ReportScopeService, ReportReader, ReportExportService],
})
export class ReportsModule {}
