import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ReportResult, ReportRow } from '@rodasoft/domain';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { reportFilterPipe } from '../common/report-controller';
import { AuditLogQueryDto, AuditRangeQueryDto } from './audit-report.dto';
import { AuditReportService, type AuditFilters, type AuditLogDetail } from './audit-report.service';

/** The audit viewer (HU-REP-06): read only, `audit.view`. There is no route that writes. */
@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports/audit')
@RequirePermissions('audit.view')
export class AuditReportController {
  constructor(private readonly audit: AuditReportService) {}

  @Get('log')
  list(@Query(reportFilterPipe) query: AuditLogQueryDto): Promise<ReportResult<ReportRow>> {
    return this.audit.list(query);
  }

  @Get('filters')
  filters(@Query(reportFilterPipe) query: AuditRangeQueryDto): Promise<AuditFilters> {
    return this.audit.filters(query);
  }

  @Get('log/:id')
  detail(@Param('id') id: string): Promise<AuditLogDetail> {
    return this.audit.detail(id);
  }
}
