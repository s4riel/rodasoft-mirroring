import { Injectable } from '@nestjs/common';
import { BadRequestException } from '@nestjs/common';
import { Decimal, ENTRY_TYPE_LABELS, laPazToday, type EntryDetail, type EntryListQuery } from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { ClsService } from 'nestjs-cls';
import PDFDocument from 'pdfkit';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { XLSX_TYPE, safeText } from '../accounting-validation';
import { EntriesService } from './entries.service';

export const JOURNAL_EXPORT_FORMATS = ['xlsx', 'pdf'] as const;
export type JournalExportFormat = (typeof JOURNAL_EXPORT_FORMATS)[number];

export interface JournalFile {
  filename: string;
  contentType: string;
  content: Buffer;
  draft: boolean;
}

const DRAFT_MARK = 'BORRADOR';
const MARGIN = 40;
const PAGE_BOTTOM = 740;
const dmy = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;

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
    const company = await this.prisma.company.findUnique({ where: { id: this.cls.get('companyId') ?? '' }, select: { legalName: true, nit: true } });
    const today = laPazToday(new Date());
    const from = query.from ?? '';
    const to = query.to ?? today;
    const draft = (await this.prisma.tenant.accountingPeriod.count({ where: { status: 'OPEN', endDate: { gte: from ? new Date(`${from}T00:00:00Z`) : new Date(0) }, startDate: { lte: new Date(`${to}T00:00:00Z`) } } })) > 0;
    const range = `${from ? dmy(from) : 'Inicio'} al ${dmy(to)}`;
    const header = { company: company?.legalName ?? '', nit: company?.nit ?? '', range, draft };
    const content = format === 'xlsx' ? await toXlsx(book, header) : await toPdf(book, header);
    const filename = `libro-diario-${from || 'inicio'}-${to}${draft ? `-${DRAFT_MARK}` : ''}.${format}`;
    await this.audit.log({ action: 'accounting.journal.export', entity: 'JournalEntry', after: { format, from: from || null, to, entries: book.length, draft } });
    return { filename, contentType: format === 'xlsx' ? XLSX_TYPE : 'application/pdf', content, draft };
  }
}

interface Header {
  company: string;
  nit: string;
  range: string;
  draft: boolean;
}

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
  sheet.addRow([`LIBRO DIARIO · ${header.range}${header.draft ? ` · ${DRAFT_MARK}` : ''}`]).font = { bold: true };
  sheet.addRow([`${safeText(header.company)} · NIT ${safeText(header.nit)}`]);
  sheet.addRow([]);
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
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'LETTER', margin: MARGIN, bufferPages: true, info: { Title: 'Libro Diario', Author: header.company } });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const x = { code: MARGIN, account: MARGIN + 62, party: MARGIN + 250, debit: 400, credit: 480 };
    const heading = (): void => {
      doc.font('Helvetica-Bold').fontSize(13).text(`LIBRO DIARIO${header.draft ? ` · ${DRAFT_MARK}` : ''}`, MARGIN, MARGIN);
      doc.font('Helvetica').fontSize(9).text(`${header.company} · NIT ${header.nit}`);
      doc.text(`Del ${header.range} · Expresado en bolivianos`);
      doc.moveDown(0.6);
    };
    heading();
    doc.on('pageAdded', () => {
      doc.y = MARGIN;
    });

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

    // "Folio n" at the foot of every page; the bottom margin is lifted so writing there does not open a new page
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(8).text(`Folio ${i + 1}`, MARGIN, 760, { width: 532, align: 'right', lineBreak: false });
    }
    doc.end();
  });
}
