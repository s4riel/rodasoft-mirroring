/**
 * Excel helpers shared by every export. Money is always written as decimal text, never as a float.
 */
import ExcelJS from 'exceljs';
import { PassThrough } from 'node:stream';
import { safeText } from './safe-text';

export interface ExportHeader {
  company: string;
  nit: string;
  /** "01/01/2026 al 31/12/2026". */
  range: string;
}

/** The title rows every Excel report opens with. A streaming sheet needs each row committed (`streaming`). */
export function addXlsxTitle(sheet: ExcelJS.Worksheet, heading: string, header: ExportHeader, streaming = false): void {
  const rows = [sheet.addRow([`${heading} · ${header.range}`]), sheet.addRow([`${safeText(header.company)} · NIT ${safeText(header.nit)}`]), sheet.addRow([])];
  rows[0].font = { bold: true };
  if (streaming) rows.forEach((row) => row.commit());
}

/**
 * An Excel workbook written row by row (exceljs streaming writer), so a report with tens of thousands of lines is never held as a cell model.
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
