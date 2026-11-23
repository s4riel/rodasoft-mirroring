import { Injectable } from '@nestjs/common';
import type { PurchaseOrderPrintData } from '@rodasoft/domain';
import PDFDocument from 'pdfkit';

const MARGIN = 40;
const money = (amount: string): string => Number(amount).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * The printed purchase order (HU-COM-12, CO-08): company, supplier, delivery, lines and the total in the currency of the order
 * (`Bs …` or `USD …`). Rendered on the server so the e-mail attachment and the print page carry the same figures. It never shows
 * costs of the catalog, only what was ordered.
 */
@Injectable()
export class PurchaseOrderPdfService {
  /** `compress: false` keeps the page streams readable, for the tests. */
  render(input: PurchaseOrderPrintData, options: { compress?: boolean } = {}): Promise<Buffer> {
    const prefix = input.currency === 'USD' ? 'USD' : 'Bs';
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'LETTER', margin: MARGIN, info: { Title: `Orden de compra ${input.number}`, Author: input.company }, compress: options.compress ?? true });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const width = doc.page.width - MARGIN * 2;
      doc.font('Helvetica-Bold').fontSize(18).text('ORDEN DE COMPRA', { align: 'center' });
      doc.font('Helvetica').fontSize(10).text(input.number, { align: 'center' });
      doc.moveDown();

      const top = doc.y;
      doc.font('Helvetica-Bold').fontSize(11).text(input.company, MARGIN, top, { width: width / 2 });
      doc.font('Helvetica').fontSize(9).text(`Recepción en: ${input.branch}`, { width: width / 2 });
      doc.text(`Entrega esperada: ${input.expectedAt}`, MARGIN + width / 2, top, { width: width / 2, align: 'right' });
      doc.text(`Condición: ${input.termLabel}`, { width: width / 2, align: 'right' });

      doc.y = Math.max(doc.y, top + 40) + 10;
      doc.font('Helvetica-Bold').fontSize(10).text(`Proveedor: ${input.supplier.name}`, MARGIN, doc.y, { width });
      if (input.supplier.nit) doc.font('Helvetica').fontSize(9).text(`NIT: ${input.supplier.nit}`, { width });
      doc.moveDown();

      const columns = { code: MARGIN, description: MARGIN + width * 0.16, quantity: MARGIN + width * 0.56, unitCost: MARGIN + width * 0.68, subtotal: MARGIN + width * 0.84 };
      const header = doc.y;
      doc.font('Helvetica-Bold').fontSize(9);
      doc.text('Código', columns.code, header, { width: width * 0.15 });
      doc.text('Producto', columns.description, header, { width: width * 0.38 });
      doc.text('Cant.', columns.quantity, header, { width: width * 0.1, align: 'right' });
      doc.text(`Costo (${prefix})`, columns.unitCost, header, { width: width * 0.14, align: 'right' });
      doc.text(`Subtotal (${prefix})`, columns.subtotal, header, { width: width * 0.16, align: 'right' });
      doc.moveTo(MARGIN, header + 14).lineTo(MARGIN + width, header + 14).strokeColor('#999').stroke();
      doc.y = header + 20;

      doc.font('Helvetica').fontSize(9);
      for (const line of input.lines) {
        if (doc.y > doc.page.height - 120) doc.addPage();
        const rowTop = doc.y;
        doc.text(line.code, columns.code, rowTop, { width: width * 0.15 });
        const codeBottom = doc.y;
        doc.text(line.name, columns.description, rowTop, { width: width * 0.38 });
        const rowBottom = Math.max(doc.y, codeBottom);
        doc.text(String(line.quantity), columns.quantity, rowTop, { width: width * 0.1, align: 'right' });
        doc.text(money(line.unitCost), columns.unitCost, rowTop, { width: width * 0.14, align: 'right' });
        doc.text(money(line.subtotal), columns.subtotal, rowTop, { width: width * 0.16, align: 'right' });
        doc.y = Math.max(rowBottom, rowTop + 12) + 4;
      }

      doc.moveTo(MARGIN, doc.y).lineTo(MARGIN + width, doc.y).strokeColor('#999').stroke();
      doc.y += 8;
      doc.font('Helvetica-Bold').fontSize(11).text(`TOTAL ${prefix} ${money(input.total)}`, MARGIN, doc.y, { width, align: 'right' });
      if (input.notes) {
        doc.moveDown();
        doc.font('Helvetica').fontSize(9).text(`Observaciones: ${input.notes}`, MARGIN, doc.y, { width });
      }
      doc.end();
    });
  }
}
