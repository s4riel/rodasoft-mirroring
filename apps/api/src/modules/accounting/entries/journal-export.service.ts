import { BadRequestException, Injectable } from '@nestjs/common';
import { Decimal, ENTRY_TYPE_LABELS, laPazToday, type EntryDetail, type EntryListQuery } from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { XLSX_TYPE, safeText } from '../accounting-validation';
import { BOOK_MARGIN, BOOK_PAGE_BOTTOM, addXlsxTitle, bookFilename, createBookPdf, dmy, type BookFile, type BookHeader } from '../books/book-pdf';
import { loadBookHeader } from '../books/book-header';
import { EntriesService } from './entries.service';

export const JOURNAL_EXPORT_FORMATS = ['xlsx', 'pdf'] as const;
export type JournalExportFormat = (typeof JOURNAL_EXPORT_FORMATS)[number];

export type JournalFile = BookFile;

const MARGIN = BOOK_MARGIN;
const PAGE_BOTTOM = BOOK_PAGE_BOTTOM;

/** One flat row of the book: a line of a voucher, or its totals. */
interface BookEntry {
  number: string;
  date: string;
  type: string;
  gloss: string;
  status: string;
  lines: { code: string; account: string; party: string; gloss: string; debit: string; credit: string }[];
  debit: string;
  credit: string;
}

/**
 * The legal layout of the journal book (HU-CON-12, Código de Comercio): every numbered voucher of the range in date order with its lines and totals,
 * as Excel or as a PDF with the company, its NIT, the period and a "Folio n" at the foot of each page. While any month of the range is still open the file
 * is a draft and says "BORRADOR" in its title and name, like the VAT books. Money is written as decimal text, never as a float.
 */
@Injectable()
export class JournalExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly entries: EntriesService,
    private readonly audit: AuditService,
  ) {}

  async export(query: EntryListQuery, formatText: string): Promise<JournalFile> {
    if (!(JOURNAL_EXPORT_FORMATS as readonly string[]).includes(formatText)) throw new BadRequestException({ code: 'FORMAT_INVALID', message: 'The format is not valid' });
    const format = formatText as JournalExportFormat;
    const details = (await this.entries.listAll(query)).filter((entry) => entry.number !== null);
    const book = details.map(toBookEntry);
    const today = laPazToday(new Date());
    const from = query.from ?? '';
    const to = query.to ?? today;
    const header = await loadBookHeader(this.prisma, this.cls.get('companyId') ?? '', from || null, to);
    const draft = header.draft;
    const content = format === 'xlsx' ? await toXlsx(book, header) : await toPdf(book, header);
    const filename = bookFilename(`libro-diario-${from || 'inicio'}-${to}`, format, draft);
    await this.audit.log({ action: 'accounting.journal.export', entity: 'JournalEntry', after: { format, from: from || null, to, entries: book.length, draft } });
    return { filename, contentType: format === 'xlsx' ? XLSX_TYPE : 'application/pdf', content, draft };
  }
}

type Header = BookHeader;

function toBookEntry(entry: EntryDetail): BookEntry {
  return {
    number: entry.number ?? '',
    date: entry.date,
    type: ENTRY_TYPE_LABELS[entry.type],
    gloss: entry.gloss,
    status: entry.status === 'REVERSED' ? 'Revertido' : entry.status === 'VOID' ? 'Anulado' : 'Contabilizado',
    lines: entry.lines.map((line) => ({ code: line.accountCode, account: line.accountName, party: line.partyName ?? '', gloss: line.gloss ?? '', debit: line.debit, credit: line.credit })),
    debit: entry.totals.debit,
    credit: entry.totals.credit,
  };
}

const totalsOf = (book: readonly BookEntry[]): { debit: string; credit: string } => ({
  debit: book.reduce((acc, entry) => acc.add(Decimal.of(entry.debit)), Decimal.zero()).toString(),
  credit: book.reduce((acc, entry) => acc.add(Decimal.of(entry.credit)), Decimal.zero()).toString(),
});

async function toXlsx(book: readonly BookEntry[], header: Header): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Libro diario');
  addXlsxTitle(sheet, 'LIBRO DIARIO', header);
  sheet.addRow(['Comprobante', 'Fecha', 'Tipo', 'Glosa', 'Código', 'Cuenta', 'Tercero', 'Detalle', 'Debe (Bs)', 'Haber (Bs)']).font = { bold: true };
  for (const entry of book) {
    for (const [index, line] of entry.lines.entries()) {
      sheet.addRow([
        index === 0 ? entry.number : '',
        index === 0 ? dmy(entry.date) : '',
        index === 0 ? entry.type : '',
        index === 0 ? safeText(entry.gloss) : '',
        line.code,
        safeText(line.account),
        safeText(line.party),
        safeText(line.gloss),
        line.debit,
        line.credit,
      ]);
    }
    sheet.addRow(['', '', '', '', '', '', '', `Total ${entry.number}`, entry.debit, entry.credit]).font = { bold: true };
  }
  const totals = totalsOf(book);
  sheet.addRow(['', '', '', '', '', '', '', 'TOTAL', totals.debit, totals.credit]).font = { bold: true };
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function toPdf(book: readonly BookEntry[], header: Header): Promise<Buffer> {
  return createBookPdf({ heading: 'LIBRO DIARIO', infoTitle: 'Libro Diario', header }, (doc) => {
    const x = { code: MARGIN, account: MARGIN + 62, party: MARGIN + 250, debit: 400, credit: 480 };

    for (const entry of book) {
      if (doc.y > PAGE_BOTTOM - 70) doc.addPage();
      doc.font('Helvetica-Bold').fontSize(9).text(`${entry.number} · ${dmy(entry.date)} · ${entry.type}${entry.status === 'Contabilizado' ? '' : ` · ${entry.status}`}`, MARGIN, doc.y);
      doc.font('Helvetica').text(entry.gloss, MARGIN, doc.y, { width: 520 });
      for (const line of entry.lines) {
        if (doc.y > PAGE_BOTTOM - 20) doc.addPage();
        const y = doc.y;
        doc.fontSize(8).text(line.code, x.code, y, { width: 60 });
        doc.text(line.account, x.account, y, { width: 185, lineBreak: false });
        doc.text(line.party, x.party, y, { width: 100, lineBreak: false });
        doc.text(Decimal.of(line.debit).isZero() ? '' : line.debit, x.debit, y, { width: 70, align: 'right' });
        doc.text(Decimal.of(line.credit).isZero() ? '' : line.credit, x.credit, y, { width: 70, align: 'right' });
        doc.y = y + 11;
      }
      doc.font('Helvetica-Bold').fontSize(8);
      const y = doc.y;
      doc.text('Total del comprobante', x.party - 40, y, { width: 140, lineBreak: false });
      doc.text(entry.debit, x.debit, y, { width: 70, align: 'right' });
      doc.text(entry.credit, x.credit, y, { width: 70, align: 'right' });
      doc.y = y + 16;
    }

    const totals = totalsOf(book);
    if (doc.y > PAGE_BOTTOM - 30) doc.addPage();
    const y = doc.y + 4;
    doc.font('Helvetica-Bold').fontSize(9).text('TOTAL GENERAL', x.party - 40, y, { width: 140, lineBreak: false });
    doc.text(totals.debit, x.debit, y, { width: 70, align: 'right' });
    doc.text(totals.credit, x.credit, y, { width: 70, align: 'right' });
    if (book.length === 0) doc.font('Helvetica').text('No hay comprobantes contabilizados en el rango.', MARGIN, y + 20);
  });
}
