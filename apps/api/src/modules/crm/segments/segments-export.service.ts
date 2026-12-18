import { Injectable } from '@nestjs/common';
import type { SegmentExportFormat } from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { AuditService } from '../../../common/audit/audit.service';
import { csvField, CSV_TYPE, termText } from '../crm-format';
import { SegmentsService } from './segments.service';
import { XLSX_TYPE, safeText } from '../../../common/export';

/** A leading byte order mark lets Excel read the accents of a UTF-8 file. */
const BOM = String.fromCharCode(0xfeff);

const HEADER = ['Cliente', 'Contacto principal', 'Teléfono', 'WhatsApp', 'Correo', 'Plazo de crédito', 'Descuento'];

const discountText = (discount: { type: string; value: string }): string =>
  discount.type === 'PERCENT' ? `${discount.value} %` : discount.type === 'AMOUNT' ? `Bs ${discount.value}` : '';

/**
 * A segment as an Excel or CSV file with name, primary contact, phone, WhatsApp, e-mail, term and discount (HU-CRM-11). Inactive customers are
 * never members. Nothing is sent from the system (decision #64): the file, the WhatsApp links and the BCC mail are for the person to use.
 */
@Injectable()
export class SegmentsExportService {
  constructor(
    private readonly audit: AuditService,
    private readonly segments: SegmentsService,
  ) {}

  async export(id: string, format: SegmentExportFormat): Promise<{ filename: string; contentType: string; content: Buffer }> {
    const { segment, members } = await this.segments.members(id);
    const lines = members.map((member) => [
      member.name,
      member.contactName ?? '',
      member.phone ?? '',
      member.whatsapp ?? '',
      member.email ?? '',
      termText(member.term),
      discountText(member.discount),
    ]);
    const base = `segmento-${segment.code.toLowerCase()}`;
    await this.audit.log({ action: 'crm.segment.export', entity: 'CustomerSegment', entityId: id, after: { format, rows: lines.length } });
    if (format === 'csv') {
      const text = [HEADER, ...lines.map((line) => line.map(safeText))].map((line) => line.map(csvField).join(',')).join('\r\n');
      return { filename: `${base}.csv`, contentType: CSV_TYPE, content: Buffer.from(`${BOM}${text}\r\n`, 'utf8') };
    }
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet(segment.code);
    sheet.addRow(HEADER).font = { bold: true };
    for (const line of lines) sheet.addRow(line.map(safeText));
    return { filename: `${base}.xlsx`, contentType: XLSX_TYPE, content: Buffer.from(await workbook.xlsx.writeBuffer()) };
  }
}
