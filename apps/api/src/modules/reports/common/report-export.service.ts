import { Injectable } from '@nestjs/common';
import type { ReportFormat } from '@rodasoft/domain';
import type { Response } from 'express';
import { AuditService } from '../../../common/audit/audit.service';
import { dmy, sendFile, type ExportFile, type ExportHeader } from '../../../common/export';
import { PrismaService } from '../../../common/prisma/prisma.service';
import type { ReportScope } from './report-scope.service';

export interface ReportExportRequest {
  /** The report, e.g. `sales.summary`. */
  key: string;
  format: ReportFormat;
  scope: ReportScope;
}

/** Builds the file of a report, audits the export (`reports.exported`) and sends it. */
@Injectable()
export class ReportExportService {
  constructor(
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
  ) {}

  async export(res: Response, request: ReportExportRequest, build: () => Promise<ExportFile>) {
    const file = await build();
    const { key, format, scope } = request;
    await this.audit.log({
      action: 'reports.exported',
      entity: 'report',
      entityId: key,
      after: { report: key, format, from: scope.from, to: scope.to, branchIds: scope.branchIds, filename: file.filename },
    });
    return sendFile(res, file);
  }

  /** The heading data of the file: the company, its NIT and the range in words. */
  async header(companyId: string, scope: Pick<ReportScope, 'from' | 'to'>): Promise<ExportHeader> {
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { legalName: true, nit: true } });
    return { company: company?.legalName ?? '', nit: company?.nit ?? '', range: `${dmy(scope.from)} al ${dmy(scope.to)}` };
  }
}
