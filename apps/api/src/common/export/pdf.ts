/**
 * The letter-page PDF every report shares: the heading with the company, its NIT and the range, and "Página n de m" at the foot of each page.
 */
import PDFDocument from 'pdfkit';
import type { ExportHeader } from './xlsx';

export const PDF_MARGIN = 40;
export const PDF_PAGE_BOTTOM = 740;
const FOOTER_Y = 760;

export interface ReportPdfOptions {
  heading: string;
  infoTitle: string;
  header: ExportHeader;
}

/**
 * The heading, whatever `body` draws, and "Página n de m" at the foot of every page. The body uses `doc.y` as its cursor and calls `doc.addPage()`
 * itself when it reaches `PDF_PAGE_BOTTOM`. The pages are kept in memory to be numbered afterwards.
 */
export function createReportPdf(options: ReportPdfOptions, body: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  const { heading, infoTitle, header } = options;
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'LETTER', margin: PDF_MARGIN, bufferPages: true, info: { Title: infoTitle, Author: header.company } });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.font('Helvetica-Bold').fontSize(13).text(heading, PDF_MARGIN, PDF_MARGIN);
    doc.font('Helvetica').fontSize(9).text(`${header.company} · NIT ${header.nit}`);
    doc.text(`Del ${header.range} · Expresado en bolivianos`);
    doc.moveDown(0.6);
    doc.on('pageAdded', () => {
      doc.y = PDF_MARGIN;
    });

    try {
      body(doc);
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        // the bottom margin is lifted so writing the footer does not open a new page
        doc.page.margins.bottom = 0;
        doc.font('Helvetica').fontSize(8).text(`Página ${i + 1} de ${range.count}`, PDF_MARGIN, FOOTER_Y, { width: 532, align: 'right', lineBreak: false });
      }
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}
