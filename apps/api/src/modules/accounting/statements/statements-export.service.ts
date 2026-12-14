import { Injectable } from '@nestjs/common';
import { BOOK_EXPORT_FORMATS, type BalanceSheetQuery, type BookExportFormat, type IncomeStatementQuery } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { accountingErrors } from '../accounting.errors';
import { XLSX_TYPE } from '../accounting-validation';
import { loadBookHeader } from '../books/book-header';
import { bookFilename, dmy, type BookFile, type BookHeader } from '../books/book-pdf';
import { tablesToPdf, tablesToXlsx, type TableSpec } from '../books/table-files';
import { StatementsService } from './statements.service';
import { balanceSheetTable, cashFlowTable, equityTable, incomeStatementTable } from './statements-tables';

const checkFormat = (text: string): BookExportFormat => {
  if (!(BOOK_EXPORT_FORMATS as readonly string[]).includes(text)) throw accountingErrors.formatInvalid();
  return text as BookExportFormat;
};

interface StatementFile {
  base: string;
  sheetName: string;
  heading: string;
  infoTitle: string;
  periodLabel: string;
  header: BookHeader;
  table: TableSpec;
  audit: { action: string; after: Record<string, unknown> };
}

/**
 * The legal files of the statements (HU-CON-19, 20, 21): Excel or PDF with the signature block of the legal representative and the accountant. They share
 * the layout of the books (`book-pdf.ts`): company, NIT and period at the top, "Folio n" at the foot and "BORRADOR" while a month of the period is open.
 * Every export is audited.
 */
@Injectable()
export class StatementsExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly statements: StatementsService,
    private readonly audit: AuditService,
  ) {}

  private companyId(): string {
    const companyId = this.cls.get('companyId');
    if (!companyId) throw new Error('The statement export needs a company in the request context');
    return companyId;
  }

  async exportBalanceSheet(query: BalanceSheetQuery, formatText: string): Promise<BookFile> {
    const format = checkFormat(formatText);
    const sheet = await this.statements.balanceSheet(query);
    const header = await loadBookHeader(this.prisma, this.companyId(), sheet.fiscalYearStart, sheet.date);
    return this.write(format, {
      base: `balance-general-${sheet.date}`,
      sheetName: 'Balance General',
      heading: 'BALANCE GENERAL',
      infoTitle: 'Balance General',
      periodLabel: `Al ${dmy(sheet.date)}`,
      header: { ...header, range: `Al ${dmy(sheet.date)}` },
      table: balanceSheetTable(sheet),
      audit: { action: 'accounting.balance-sheet.export', after: { format, date: sheet.date, level: sheet.level, compare: sheet.previousDate !== null, balanced: sheet.balanced, draft: sheet.draft } },
    });
  }

  async exportIncomeStatement(query: IncomeStatementQuery, formatText: string): Promise<BookFile> {
    const format = checkFormat(formatText);
    const statement = await this.statements.incomeStatement(query);
    const header = await loadBookHeader(this.prisma, this.companyId(), statement.from, statement.to);
    return this.write(format, {
      base: `estado-de-resultados-${statement.from}-${statement.to}${statement.costCenter ? `-${statement.costCenter.code}` : ''}`,
      sheetName: 'Estado de Resultados',
      heading: 'ESTADO DE RESULTADOS',
      infoTitle: 'Estado de Resultados',
      periodLabel: `Del ${header.range}${statement.costCenter ? ` · ${statement.costCenter.name}` : ' · Consolidado'}`,
      header,
      table: incomeStatementTable(statement),
      audit: {
        action: 'accounting.income-statement.export',
        after: { format, from: statement.from, to: statement.to, costCenter: statement.costCenter?.code ?? null, compare: statement.previousFrom !== null, draft: statement.draft },
      },
    });
  }

  async exportEquityChanges(fiscalYearId: string | undefined, formatText: string): Promise<BookFile> {
    const format = checkFormat(formatText);
    const matrix = await this.statements.equityChanges(fiscalYearId);
    const header = await loadBookHeader(this.prisma, this.companyId(), matrix.from, matrix.to);
    return this.write(format, {
      base: `evolucion-del-patrimonio-${matrix.fiscalYear}`,
      sheetName: 'Evolución del Patrimonio',
      heading: 'ESTADO DE EVOLUCIÓN DEL PATRIMONIO',
      infoTitle: 'Estado de Evolución del Patrimonio',
      periodLabel: `Gestión ${matrix.fiscalYear}, del ${header.range}`,
      header,
      table: equityTable(matrix),
      audit: { action: 'accounting.equity-changes.export', after: { format, fiscalYear: matrix.fiscalYear, balanced: matrix.balanced, draft: matrix.draft } },
    });
  }

  async exportCashFlow(fiscalYearId: string | undefined, formatText: string): Promise<BookFile> {
    const format = checkFormat(formatText);
    const flow = await this.statements.cashFlow(fiscalYearId);
    const header = await loadBookHeader(this.prisma, this.companyId(), flow.from, flow.to);
    return this.write(format, {
      base: `flujo-de-efectivo-${flow.fiscalYear}`,
      sheetName: 'Flujo de Efectivo',
      heading: 'ESTADO DE FLUJO DE EFECTIVO',
      infoTitle: 'Estado de Flujo de Efectivo',
      periodLabel: `Gestión ${flow.fiscalYear}, del ${header.range} · Método indirecto`,
      header,
      table: cashFlowTable(flow),
      audit: { action: 'accounting.cash-flow.export', after: { format, fiscalYear: flow.fiscalYear, difference: flow.difference, draft: flow.draft } },
    });
  }

  private async write(format: BookExportFormat, file: StatementFile): Promise<BookFile> {
    const signatures = await this.statements.signatures();
    const options = { sheetName: file.sheetName, heading: file.heading, infoTitle: file.infoTitle, header: file.header, periodLabel: file.periodLabel, tables: [file.table], signatures };
    const content = format === 'xlsx' ? await tablesToXlsx(options) : await tablesToPdf(options);
    await this.audit.log({ action: file.audit.action, entity: 'Statement', after: file.audit.after });
    return { filename: bookFilename(file.base, format, file.header.draft), contentType: format === 'xlsx' ? XLSX_TYPE : 'application/pdf', content, draft: file.header.draft };
  }
}
