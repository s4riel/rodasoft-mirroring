import { Injectable } from '@nestjs/common';
import type { PurchaseInvoiceListQuery, PurchaseInvoiceStatus } from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { AuditService } from '../../../common/audit/audit.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { day, invoiceWhere } from './invoices.service';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** A cell that would start a formula in a spreadsheet is written as text (supplier names and numbers are free text). */
const safeText = (value: string): string => (/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);

const STATUS_LABEL: Record<PurchaseInvoiceStatus, string> = { DRAFT: 'Borrador', REGISTERED: 'Registrada', OBSERVED: 'Observada', VOIDED: 'Anulada' };

/** The purchase invoice list as an XLSX with the filters of the screen (HU-COM-18). Audited. */
@Injectable()
export class PurchaseInvoicesExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async export(query: PurchaseInvoiceListQuery): Promise<{ filename: string; contentType: string; content: Buffer }> {
    const rows = await this.prisma.tenant.purchaseInvoice.findMany({
      where: invoiceWhere(query),
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      include: { supplier: { select: { name: true, nit: true } } },
    });
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Facturas de compra');
    sheet.addRow(['N.º de factura', 'Autorización', 'Proveedor', 'NIT', 'Fecha', 'Vencimiento', 'Moneda', 'Total', 'Crédito fiscal', 'Estado']).font = { bold: true };
    for (const row of rows) {
      sheet.addRow([
        safeText(row.invoiceNumber),
        safeText(row.authorizationCode),
        safeText(row.supplier.name),
        row.supplier.nit === null ? '' : safeText(row.supplier.nit),
        day(row.date),
        day(row.dueDate),
        row.currency,
        row.total.toFixed(2),
        row.vatCredit.toFixed(2),
        STATUS_LABEL[row.status],
      ]);
    }
    const content = Buffer.from(await workbook.xlsx.writeBuffer());
    await this.audit.log({ action: 'purchasing.invoice.export', entity: 'PurchaseInvoice', after: { rows: rows.length, filters: query } });
    return { filename: 'facturas-de-compra.xlsx', contentType: XLSX_TYPE, content };
  }
}
