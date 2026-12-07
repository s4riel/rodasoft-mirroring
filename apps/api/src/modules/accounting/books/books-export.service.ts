import { Injectable } from '@nestjs/common';
import { BOOK_EXPORT_FORMATS, Decimal, balanceOf, type BookExportFormat, type LedgerQuery,
  type LedgerRow, type TrialBalanceQuery, type TrialBalanceResponse } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { accountingErrors } from '../accounting.errors';
import { XLSX_TYPE, safeText } from '../accounting-validation';
import { loadBookHeader } from './book-header';
import {
  BOOK_MARGIN,
  BOOK_PAGE_BOTTOM,
  addStreamedRow,
  addXlsxTitle,
  bookFilename,
  createBookPdf,
  createStreamingWorkbook,
  dmy,
  type BookFile,
  type BookHeader,
} from './book-pdf';
import { LedgerService, type LedgerScope } from './ledger.service';
import { TrialBalanceService } from './trial-balance.service';

/** Rows read from Postgres per round trip while a ledger is written to a file. */
const EXPORT_PAGE = 2000;
const MARGIN = BOOK_MARGIN;

const checkFormat = (text: string): BookExportFormat => {
  if (!(BOOK_EXPORT_FORMATS as readonly string[]).includes(text)) throw accountingErrors.formatInvalid();
  return text as BookExportFormat;
};

/**
 * The legal files of the ledger (HU-CON-05) and the trial balance (HU-CON-18), as Excel or as a numbered PDF. They share the layout of the journal book
 * (`book-pdf.ts`): company, NIT and range at the top, "Folio n" at the foot and "BORRADOR" while a month of the range is open. Every export is audited.
 */
@Injectable()
export class BooksExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly ledger: LedgerService,
    private readonly trialBalance: TrialBalanceService,
    private readonly audit: AuditService,
  ) {}

  async exportLedger(query: LedgerQuery, formatText: string): Promise<BookFile> {
    const format = checkFormat(formatText);
    const scope = await this.ledger.scope(query);
    const header = await loadBookHeader(this.prisma, this.companyId(), scope.from, scope.to);
    const [opening, totals] = await Promise.all([this.ledger.opening(scope), this.ledger.totals(scope)]);
    const closing = opening.add(balanceOf(scope.account.nature, totals.debit, totals.credit));
    const lines = this.ledgerLines(scope, opening);
    const content =
      format === 'xlsx' ? await ledgerXlsx(scope, header, opening, totals, closing, lines) : await ledgerPdf(scope, header, opening, totals, closing, lines);
    const filename = bookFilename(`libro-mayor-${scope.account.code}-${scope.from}-${scope.to}`, format, header.draft);
    await this.audit.log({
      action: 'accounting.ledger.export',
      entity: 'Account',
      entityId: scope.account.id,
      after: { format, account: scope.account.code, from: scope.from, to: scope.to, movements: totals.count, draft: header.draft },
    });
    return { filename, contentType: format === 'xlsx' ? XLSX_TYPE : 'application/pdf', content, draft: header.draft };
  }

  async exportTrialBalance(query: TrialBalanceQuery, formatText: string): Promise<BookFile> {
    const format = checkFormat(formatText);
    const report = await this.trialBalance.get(query);
    const header = await loadBookHeader(this.prisma, this.companyId(), report.from, report.to);
    const content = format === 'xlsx' ? await trialBalanceXlsx(report, header) : await trialBalancePdf(report, header);
    const filename = bookFilename(`sumas-y-saldos-${report.fromPeriod}-${report.toPeriod}-n${report.level}`, format, header.draft);
    await this.audit.log({
      action: 'accounting.trial-balance.export',
      entity: 'TrialBalance',
      after: { format, fromPeriod: report.fromPeriod, toPeriod: report.toPeriod, level: report.level, accounts: report.rows.length, balanced: report.balanced, draft: header.draft },
    });
    return { filename, contentType: format === 'xlsx' ? XLSX_TYPE : 'application/pdf', content, draft: header.draft };
  }

  private companyId(): string {
    const companyId = this.cls.get('companyId');
    if (!companyId) throw new Error('The book export needs a company in the request context');
    return companyId;
  }

  /** Every movement of the range, a page of Postgres at a time, with the balance after it. */
  private async *ledgerLines(scope: LedgerScope, opening: Decimal): AsyncGenerator<LedgerRow> {
    for (let skip = 0; ; skip += EXPORT_PAGE) {
      const page = await this.ledger.rows(scope, skip, EXPORT_PAGE);
      for (const row of page) yield this.ledger.withBalance(row, opening);
      if (page.length < EXPORT_PAGE) return;
    }
  }
}

type Lines = AsyncGenerator<LedgerRow>;
type Totals = { debit: Decimal; credit: Decimal; count: number };

const ledgerTitle = (scope: LedgerScope): string => `LIBRO MAYOR · ${scope.account.code} ${scope.account.name}`;

async function ledgerXlsx(scope: LedgerScope, header: BookHeader, opening: Decimal, totals: Totals, closing: Decimal, lines: Lines): Promise<Buffer> {
  const { sheet, finish } = createStreamingWorkbook('Libro mayor');
  addXlsxTitle(sheet, safeText(ledgerTitle(scope)), header, true);
  addStreamedRow(sheet, ['Fecha', 'Comprobante', 'Glosa', 'Cuenta', 'Tercero', 'Debe (Bs)', 'Haber (Bs)', 'Saldo (Bs)'], true);
  addStreamedRow(sheet, ['', '', 'Saldo inicial', '', '', '', '', opening.toString()], true);
  for await (const line of lines) {
    addStreamedRow(sheet, [dmy(line.date), line.entryNumber, safeText(line.gloss), line.accountCode, safeText(line.partyName ?? ''), line.debit, line.credit, line.balance]);
  }
  addStreamedRow(sheet, ['', '', 'TOTAL', '', '', totals.debit.toString(), totals.credit.toString(), closing.toString()], true);
  return finish();
}

async function ledgerPdf(scope: LedgerScope, header: BookHeader, opening: Decimal, totals: Totals, closing: Decimal, lines: Lines): Promise<Buffer> {
  // pdfkit draws synchronously, so the movements are read first (a page of Postgres at a time) and then written
  const all: LedgerRow[] = [];
  for await (const line of lines) all.push(line);
  return createBookPdf({ heading: 'LIBRO MAYOR', infoTitle: 'Libro Mayor', header }, (doc) => {
    const x = { date: MARGIN, number: MARGIN + 52, gloss: MARGIN + 120, party: MARGIN + 270, debit: 360, credit: 420, balance: 480 };
    doc.font('Helvetica-Bold').fontSize(10).text(`${scope.account.code} · ${scope.account.name}`, MARGIN, doc.y);
    doc.moveDown(0.3);
    const head = (): void => {
      const y = doc.y;
      doc.font('Helvetica-Bold').fontSize(8);
      doc.text('Fecha', x.date, y, { width: 50, lineBreak: false });
      doc.text('Comprobante', x.number, y, { width: 66, lineBreak: false });
      doc.text('Glosa', x.gloss, y, { width: 146, lineBreak: false });
      doc.text('Tercero', x.party, y, { width: 86, lineBreak: false });
      doc.text('Debe', x.debit, y, { width: 56, align: 'right', lineBreak: false });
      doc.text('Haber', x.credit, y, { width: 56, align: 'right', lineBreak: false });
      doc.text('Saldo', x.balance, y, { width: 90, align: 'right', lineBreak: false });
      doc.y = y + 13;
    };
    head();
    const row = (cells: { date?: string; number?: string; gloss: string; party?: string; debit?: string; credit?: string; balance: string }, bold = false): void => {
      if (doc.y > BOOK_PAGE_BOTTOM - 20) {
        doc.addPage();
        head();
      }
      const y = doc.y;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
      doc.text(cells.date ?? '', x.date, y, { width: 50, lineBreak: false });
      doc.text(cells.number ?? '', x.number, y, { width: 66, lineBreak: false });
      doc.text(cells.gloss, x.gloss, y, { width: 146, lineBreak: false });
      doc.text(cells.party ?? '', x.party, y, { width: 86, lineBreak: false });
      doc.text(cells.debit ?? '', x.debit, y, { width: 56, align: 'right', lineBreak: false });
      doc.text(cells.credit ?? '', x.credit, y, { width: 56, align: 'right', lineBreak: false });
      doc.text(cells.balance, x.balance, y, { width: 90, align: 'right', lineBreak: false });
      doc.y = y + 11;
    };
    row({ gloss: 'Saldo inicial', balance: opening.toString() }, true);
    for (const line of all) {
      row({
        date: dmy(line.date),
        number: line.entryNumber,
        gloss: line.gloss,
        party: line.partyName ?? '',
        debit: Decimal.of(line.debit).isZero() ? '' : line.debit,
        credit: Decimal.of(line.credit).isZero() ? '' : line.credit,
        balance: line.balance,
      });
    }
    row({ gloss: 'TOTAL', debit: totals.debit.toString(), credit: totals.credit.toString(), balance: closing.toString() }, true);
    if (all.length === 0) doc.font('Helvetica').text('No hay movimientos en el rango.', MARGIN, doc.y + 6);
  });
}

async function trialBalanceXlsx(report: TrialBalanceResponse, header: BookHeader): Promise<Buffer> {
  const { sheet, finish } = createStreamingWorkbook('Sumas y saldos');
  addXlsxTitle(sheet, `SUMAS Y SALDOS · NIVEL ${report.level}`, header, true);
  addStreamedRow(sheet, ['Código', 'Cuenta', 'Sumas Debe (Bs)', 'Sumas Haber (Bs)', 'Saldo Deudor (Bs)', 'Saldo Acreedor (Bs)'], true);
  for (const row of report.rows) addStreamedRow(sheet, [row.code, safeText(row.name), row.debit, row.credit, row.debtor, row.creditor], row.level === 1);
  const { totals } = report;
  addStreamedRow(sheet, ['', 'TOTAL', totals.debit, totals.credit, totals.debtor, totals.creditor], true);
  addStreamedRow(sheet, ['', report.balanced ? 'Cuadrado' : 'Descuadrado'], true);
  return finish();
}

function trialBalancePdf(report: TrialBalanceResponse, header: BookHeader): Promise<Buffer> {
  return createBookPdf({ heading: `SUMAS Y SALDOS · NIVEL ${report.level}`, infoTitle: 'Balance de comprobación de sumas y saldos', header }, (doc) => {
    const x = { code: MARGIN, name: MARGIN + 56, debit: 290, credit: 350, debtor: 410, creditor: 475 };
    const head = (): void => {
      const y = doc.y;
      doc.font('Helvetica-Bold').fontSize(8);
      doc.text('Código', x.code, y, { width: 54, lineBreak: false });
      doc.text('Cuenta', x.name, y, { width: 190, lineBreak: false });
      doc.text('Sumas Debe', x.debit, y, { width: 58, align: 'right', lineBreak: false });
      doc.text('Sumas Haber', x.credit, y, { width: 58, align: 'right', lineBreak: false });
      doc.text('Saldo Deudor', x.debtor, y, { width: 62, align: 'right', lineBreak: false });
      doc.text('Saldo Acreedor', x.creditor, y, { width: 68, align: 'right', lineBreak: false });
      doc.y = y + 13;
    };
    head();
    const line = (cells: { code: string; name: string; debit: string; credit: string; debtor: string; creditor: string }, bold: boolean): void => {
      if (doc.y > BOOK_PAGE_BOTTOM - 20) {
        doc.addPage();
        head();
      }
      const y = doc.y;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
      doc.text(cells.code, x.code, y, { width: 54, lineBreak: false });
      doc.text(cells.name, x.name, y, { width: 190, lineBreak: false });
      doc.text(cells.debit, x.debit, y, { width: 58, align: 'right', lineBreak: false });
      doc.text(cells.credit, x.credit, y, { width: 58, align: 'right', lineBreak: false });
      doc.text(cells.debtor, x.debtor, y, { width: 62, align: 'right', lineBreak: false });
      doc.text(cells.creditor, x.creditor, y, { width: 68, align: 'right', lineBreak: false });
      doc.y = y + 11;
    };
    for (const row of report.rows) line({ code: row.code, name: row.name, debit: row.debit, credit: row.credit, debtor: row.debtor, creditor: row.creditor }, row.level === 1);
    line({ code: '', name: 'TOTAL', ...report.totals }, true);
    line({ code: '', name: report.balanced ? 'Cuadrado' : 'Descuadrado', debit: '', credit: '', debtor: '', creditor: '' }, true);
    if (report.rows.length === 0) doc.font('Helvetica').text('No hay movimientos en el rango.', MARGIN, doc.y + 6);
  });
}
