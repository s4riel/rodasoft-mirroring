import { Injectable } from '@nestjs/common';
import type { CrmCreditListQuery, CrmCustomerListQuery } from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { AuditService } from '../../../common/audit/audit.service';
import { CREDIT_STATUS_TEXT, termText } from '../crm-format';
import { CreditService } from '../credit/credit.service';
import { CrmCustomersService } from './crm-customers.service';
import { XLSX_TYPE, safeText } from '../../../common/export';

export interface ExportedFile {
  filename: string;
  contentType: string;
  content: Buffer;
}

const discountText = (discount: { type: string; value: string }): string =>
  discount.type === 'PERCENT' ? `${discount.value} %` : discount.type === 'AMOUNT' ? `Bs ${discount.value}` : '';

/** The customer list and the credit list as XLSX files, with the filters of the screen and the visibility of the caller (HU-CRM-01, 05). Audited. */
@Injectable()
export class CustomersExportService {
  constructor(
    private readonly audit: AuditService,
    private readonly customers: CrmCustomersService,
    private readonly credits: CreditService,
  ) {}

  async exportCustomers(query: CrmCustomerListQuery): Promise<ExportedFile> {
    const rows = await this.customers.listAll(query);
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Clientes');
    sheet.addRow(['Código', 'Cliente', 'NIT', 'Sector', 'Descuento', 'Saldo por cobrar', 'Plazo de crédito', 'Estado de crédito', 'Vendedor', 'Estado']).font = { bold: true };
    for (const row of rows) {
      sheet.addRow([
        row.code,
        safeText(row.name),
        safeText(row.documentNumber),
        safeText(row.sectorName),
        discountText(row.discount),
        row.balance,
        termText(row.term),
        CREDIT_STATUS_TEXT[row.creditStatus],
        safeText(row.assignedUserName),
        row.status === 'ACTIVE' ? 'Activo' : 'Inactivo',
      ]);
    }
    const content = Buffer.from(await workbook.xlsx.writeBuffer());
    await this.audit.log({ action: 'crm.customer.export', entity: 'Customer', after: { rows: rows.length, filters: query } });
    return { filename: 'clientes.xlsx', contentType: XLSX_TYPE, content };
  }

  async exportCredits(query: CrmCreditListQuery): Promise<ExportedFile> {
    const rows = await this.credits.listAll(query);
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Créditos');
    sheet.addRow(['Código', 'Cliente', 'Plazo', 'Descuento', 'Saldo por cobrar', 'Saldo vencido', 'Estado', 'Vendedor']).font = { bold: true };
    for (const row of rows) {
      sheet.addRow([row.code, safeText(row.name), termText(row.term), discountText(row.discount), row.balance, row.overdue, CREDIT_STATUS_TEXT[row.creditStatus], safeText(row.assignedUserName)]);
    }
    const content = Buffer.from(await workbook.xlsx.writeBuffer());
    await this.audit.log({ action: 'crm.credit.export', entity: 'Customer', after: { rows: rows.length, filters: query } });
    return { filename: 'creditos.xlsx', contentType: XLSX_TYPE, content };
  }
}
