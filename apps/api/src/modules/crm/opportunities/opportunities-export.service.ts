import { Injectable } from '@nestjs/common';
import type { OpportunityBoardQuery } from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { AuditService } from '../../../common/audit/audit.service';
import { dayLabel, STAGE_TEXT } from '../crm-format';
import { OpportunitiesService } from './opportunities.service';
import { XLSX_TYPE, safeText } from '../../../common/export';

/** The board as an XLSX with its filters and the visibility of the caller (HU-CRM-02). Audited. */
@Injectable()
export class OpportunitiesExportService {
  constructor(
    private readonly audit: AuditService,
    private readonly opportunities: OpportunitiesService,
  ) {}

  async export(query: OpportunityBoardQuery): Promise<{ filename: string; contentType: string; content: Buffer }> {
    const rows = await this.opportunities.listAll(query);
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Oportunidades');
    sheet.addRow(['Oportunidad', 'Cliente', 'Cotización', 'Etapa', 'Monto (Bs)', 'Cierre estimado', 'Vendedor', 'Probabilidad']).font = { bold: true };
    for (const row of rows) {
      sheet.addRow([row.number, safeText(row.customerName), row.quoteNumber ?? '', STAGE_TEXT[row.stage], row.amount, dayLabel(row.expectedCloseDate), safeText(row.ownerName), `${row.probability} %`]);
    }
    const content = Buffer.from(await workbook.xlsx.writeBuffer());
    await this.audit.log({ action: 'crm.opportunity.export', entity: 'Opportunity', after: { rows: rows.length, filters: query } });
    return { filename: 'oportunidades.xlsx', contentType: XLSX_TYPE, content };
  }
}
