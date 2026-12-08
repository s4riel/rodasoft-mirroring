import { Injectable } from '@nestjs/common';
import type { PayableStatus, PayablesQuery } from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { AuditService } from '../../../common/audit/audit.service';
import { PayablesService } from './payables.service';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** A cell that would start a formula in a spreadsheet is written as text (supplier names and numbers are free text). */
const safeText = (value: string): string => (/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);

const STATUS_LABEL: Record<PayableStatus, string> = { CURRENT: 'Vigente', DUE_SOON: 'Por vencer', OVERDUE: 'Vencida', PAID: 'Pagada' };

/** The payables as an XLSX with the filters of the screen (HU-COM-20). Audited. */
@Injectable()
export class PayablesExportService {
  constructor(
    private readonly payables: PayablesService,
    private readonly audit: AuditService,
  ) {}

  async export(query: PayablesQuery): Promise<{ filename: string; contentType: string; content: Buffer }> {
    const rows = await this.payables.allRows(query);
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Cuentas por pagar');
    sheet.addRow(['Documento', 'Proveedor', 'Fecha', 'Vencimiento', 'Días', 'Moneda', 'Total', 'Saldo', 'Estado']).font = { bold: true };
    for (const row of rows) {
      sheet.addRow([safeText(row.invoiceNumber), safeText(row.supplierName), row.date, row.dueDate, row.daysToDue, row.currency, row.total, row.balance, STATUS_LABEL[row.status]]);
    }
    const content = Buffer.from(await workbook.xlsx.writeBuffer());
    await this.audit.log({ action: 'purchasing.payables.export', entity: 'PurchaseInvoice', after: { rows: rows.length, filters: query } });
    return { filename: 'cuentas-por-pagar.xlsx', contentType: XLSX_TYPE, content };
  }
}
