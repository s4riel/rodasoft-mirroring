/**
 * The layout every legal book shares (journal HU-CON-12, ledger HU-CON-05, trial balance HU-CON-18, and the statements later): the header with the company,
 * its NIT and the range, a "Folio n" at the foot of each page, the "BORRADOR" mark while any month of the range is still open, and the Excel helpers.
 * Money is always written as decimal text, never as a float.
 */
import ExcelJS from 'exceljs';
import { PassThrough } from 'node:stream';
import PDFDocument from 'pdfkit';
import { safeText } from '../accounting-validation';

export const BOOK_DRAFT_MARK = 'BORRADOR';
export const BOOK_MARGIN = 40;
export const BOOK_PAGE_BOTTOM = 740;
const FOLIO_Y = 760;

/** `2026-12-31` as `31/12/2026`. */
export const dmy = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;

export interface BookHeader {
  company: string;
  nit: string;
  /** "01/01/2026 al 31/12/2026". */
  range: string;
  /** A month of the range is still open: the file is a draft. */
  draft: boolean;
}

export interface BookFile {
  filename: string;
  contentType: string;
  content: Buffer;
  draft: boolean;
}

/** The file name of a book: `libro-diario-2026-01-01-2026-12-31`, with the draft mark while it is one. */
export const bookFilename = (base: string, format: string, draft: boolean): string => `${base}${draft ? `-${BOOK_DRAFT_MARK}` : ''}.${format}`;

/** Who signs the statements and the inventory book (settings `accounting.signatures.*`); an empty value prints a blank line. */
export interface BookSignatures {
  legalRepName: string;
  legalRepId: string;
  accountantName: string;
  accountantRegistration: string;
}

interface BookPdfOptions {
  heading: string;
  infoTitle: string;
  header: BookHeader;
  /** Replaces the "Del 01/01/2026 al 31/12/2026" line, for a statement at one date ("Al 31/12/2026"). */
  periodLabel?: string;
  /** The number the first page carries; the legal books continue the numbering of the previous export. */
  firstFolio?: number;
  /** Printed after the body, on a page of its own if it does not fit. */
  signatures?: BookSignatures;
}

function drawHeading(doc: PDFKit.PDFDocument, options: BookPdfOptions): void {
  const { heading, header } = options;
  doc.font('Helvetica-Bold').fontSize(13).text(`${heading}${header.draft ? ` · ${BOOK_DRAFT_MARK}` : ''}`, BOOK_MARGIN, BOOK_MARGIN);
  doc.font('Helvetica').fontSize(9).text(`${header.company} · NIT ${header.nit}`);
  doc.text(`${options.periodLabel ?? `Del ${header.range}`} · Expresado en bolivianos`);
  doc.moveDown(0.6);
}

/** The signature block: two lines, the legal representative and the accountant. */
export function drawSignatures(doc: PDFKit.PDFDocument, signatures: BookSignatures): void {
  const need = 90;
  if (doc.y > BOOK_PAGE_BOTTOM - need) doc.addPage();
  const y = Math.max(doc.y + 50, BOOK_MARGIN);
  const block = (x: number, role: string, name: string, detail: string): void => {
    doc.moveTo(x, y).lineTo(x + 200, y).lineWidth(0.5).stroke();
    doc.font('Helvetica-Bold').fontSize(8).text(name || ' ', x, y + 4, { width: 200, align: 'center', lineBreak: false });
    doc.font('Helvetica').fontSize(8).text(role, x, y + 16, { width: 200, align: 'center', lineBreak: false });
    doc.text(detail || ' ', x, y + 27, { width: 200, align: 'center', lineBreak: false });
  };
  block(BOOK_MARGIN + 10, 'Representante legal', signatures.legalRepName, signatures.legalRepId ? `C.I. ${signatures.legalRepId}` : '');
  block(BOOK_MARGIN + 290, 'Contador', signatures.accountantName, signatures.accountantRegistration ? `Matrícula ${signatures.accountantRegistration}` : '');
  doc.y = y + 40;
}

/**
 * A letter page PDF: the heading, whatever `body` draws, and "Folio n" at the foot of every page. The body uses `doc.y` as its cursor and calls
 * `doc.addPage()` itself when it reaches `BOOK_PAGE_BOTTOM`. The pages are kept in memory to number them afterwards: use `createStreamingBookPdf` for a book
 * that can be long.
 */
export function createBookPdf(options: BookPdfOptions, body: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  const { infoTitle, header } = options;
  const firstFolio = options.firstFolio ?? 1;
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'LETTER', margin: BOOK_MARGIN, bufferPages: true, info: { Title: infoTitle, Author: header.company } });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    drawHeading(doc, options);
    doc.on('pageAdded', () => {
      doc.y = BOOK_MARGIN;
    });

    try {
      body(doc);
      if (options.signatures) drawSignatures(doc, options.signatures);
      // "Folio n" at the foot of every page; the bottom margin is lifted so writing there does not open a new page
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        doc.page.margins.bottom = 0;
        doc.font('Helvetica').fontSize(8).text(`Folio ${firstFolio + i}`, BOOK_MARGIN, FOLIO_Y, { width: 532, align: 'right', lineBreak: false });
      }
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

export interface StreamingBookPdf {
  doc: PDFKit.PDFDocument;
  /** Pages written so far. */
  pages: () => number;
  /** The folio the last page written carries. */
  lastFolio: () => number;
}

/**
 * The same layout as `createBookPdf`, for a book that can be long (the legal books of a whole year): nothing is buffered. The folio is drawn when each page
 * is added, so the caller can pipe `doc` to the response and write the body page by page. The caller ends the document.
 */
export function createStreamingBookPdf(options: BookPdfOptions): StreamingBookPdf {
  const firstFolio = options.firstFolio ?? 1;
  const doc = new PDFDocument({ size: 'LETTER', margin: BOOK_MARGIN, bufferPages: false, info: { Title: options.infoTitle, Author: options.header.company } });
  let pages = 1;
  const stamp = (): void => {
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(8).text(`Folio ${firstFolio + pages - 1}`, BOOK_MARGIN, FOLIO_Y, { width: 532, align: 'right', lineBreak: false });
  };
  stamp();
  drawHeading(doc, options);
  doc.on('pageAdded', () => {
    pages += 1;
    stamp();
    doc.y = BOOK_MARGIN;
  });
  return { doc, pages: () => pages, lastFolio: () => firstFolio + pages - 1 };
}

/** The title rows every Excel book opens with. A streaming sheet needs each row committed (`streaming`). */
export function addXlsxTitle(sheet: ExcelJS.Worksheet, heading: string, header: BookHeader, streaming = false): void {
  const rows = [
    sheet.addRow([`${heading} · ${header.range}${header.draft ? ` · ${BOOK_DRAFT_MARK}` : ''}`]),
    sheet.addRow([`${safeText(header.company)} · NIT ${safeText(header.nit)}`]),
    sheet.addRow([]),
  ];
  rows[0].font = { bold: true };
  if (streaming) rows.forEach((row) => row.commit());
}

/**
 * An Excel workbook written row by row (exceljs streaming writer), so a ledger with tens of thousands of lines is never held as a cell model.
 * `finish()` commits the sheet and resolves with the file.
 */
export function createStreamingWorkbook(sheetName: string): { sheet: ExcelJS.Worksheet; finish: () => Promise<Buffer> } {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    stream.on('data', (chunk: Buffer) => chunks.push(chunk));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream, useStyles: true, useSharedStrings: false });
  const sheet = workbook.addWorksheet(sheetName);
  return {
    sheet,
    finish: async () => {
      sheet.commit();
      await workbook.commit();
      return done;
    },
  };
}

/** In a streaming sheet a row is written once `commit()` is called on it. */
export function addStreamedRow(sheet: ExcelJS.Worksheet, values: (string | number | null)[], bold = false): void {
  const row = sheet.addRow(values);
  if (bold) row.font = { bold: true };
  row.commit();
}
