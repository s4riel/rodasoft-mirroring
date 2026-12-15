import { Injectable } from '@nestjs/common';
import { BOOK_EXPORT_FORMATS, type BookExportFormat, type YearOpeningDocument } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { XLSX_TYPE } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { loadBookHeader } from '../books/book-header';
import { bookFilename, dmy, type BookFile } from '../books/book-pdf';
import { tablesToPdf, tablesToXlsx, type TableSpec } from '../books/table-files';
import { StatementsService } from '../statements/statements.service';
import { YearOpeningService } from './year-opening.service';

/** The table of the opening document, shared by the file and the legal books. */
export function yearOpeningTable(document: YearOpeningDocument): TableSpec {
  return {
    title: `ASIENTO DE APERTURA de la gestión ${document.nextYear} al ${dmy(document.date)} (saldos al cierre de la gestión ${document.fiscalYear})`,
    columns: [
      { header: 'Cuenta', width: 0 },
      { header: 'Debe', width: 100 },
      { header: 'Haber', width: 100 },
    ],
    rows: [
      ...document.lines.map((line) => ({ cells: [`${line.code} ${line.name}`, line.debit === '0.00' ? '' : line.debit, line.credit === '0.00' ? '' : line.credit] })),
      { cells: ['TOTAL', document.debit, document.credit], bold: true },
    ],
    notes: document.lines.length === 0 ? ['La gestión cerrada no tiene saldos que trasladar.'] : [],
  };
}

/** Excel or PDF of the opening of the year after a closed one, with the signature block of the legal books. Every export is audited. */
@Injectable()
export class YearOpeningExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly opening: YearOpeningService,
    private readonly statements: StatementsService,
    private readonly audit: AuditService,
  ) {}

  async export(fiscalYearId: string, formatText: string): Promise<BookFile> {
    if (!(BOOK_EXPORT_FORMATS as readonly string[]).includes(formatText)) throw accountingErrors.formatInvalid();
    const format = formatText as BookExportFormat;
    const companyId = this.cls.get('companyId');
    if (!companyId) throw new Error('The opening export needs a company in the request context');
    const document = await this.opening.forClosedYear(fiscalYearId);
    const closed = await this.prisma.tenant.fiscalYear.findFirstOrThrow({ where: { id: fiscalYearId }, select: { startDate: true, endDate: true } });
    const header = await loadBookHeader(this.prisma, companyId, closed.startDate.toISOString().slice(0, 10), closed.endDate.toISOString().slice(0, 10));
    const periodLabel = `Apertura de la gestión ${document.nextYear} · saldos al cierre de la gestión ${document.fiscalYear}`;
    const options = {
      sheetName: 'Asiento de apertura',
      heading: 'ASIENTO DE APERTURA DE LA GESTIÓN',
      infoTitle: 'Asiento de apertura',
      header,
      periodLabel,
      tables: [yearOpeningTable(document)],
      signatures: await this.statements.signatures(),
    };
    const content = format === 'xlsx' ? await tablesToXlsx(options) : await tablesToPdf(options);
    await this.audit.log({ action: 'accounting.year-opening.export', entity: 'FiscalYear', entityId: fiscalYearId, after: { format, fiscalYear: document.fiscalYear, nextYear: document.nextYear, balanced: document.balanced } });
    return { filename: bookFilename(`apertura-gestion-${document.nextYear}`, format, header.draft), contentType: format === 'xlsx' ? XLSX_TYPE : 'application/pdf', content, draft: header.draft };
  }
}
