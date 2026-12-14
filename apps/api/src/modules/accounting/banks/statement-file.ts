import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { BANK_STATEMENT_FILE_MAX_BYTES, BANK_STATEMENT_MAX_LINES } from '@rodasoft/domain';
import ExcelJS from 'exceljs';

export interface StatementUpload {
  buffer: Buffer;
  size: number;
  originalname: string;
}

const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const COLUMNS = 50;
const ROW_CEILING = BANK_STATEMENT_MAX_LINES + 100;

/** The rows of a statement file as text: an .xlsx gives its first sheet, anything else is read as CSV (`,` `;` tab or `|`, quotes allowed). */
export async function readStatementRows(file: StatementUpload): Promise<string[][]> {
  if (file.size > BANK_STATEMENT_FILE_MAX_BYTES || file.buffer.length > BANK_STATEMENT_FILE_MAX_BYTES) {
    throw new PayloadTooLargeException({ code: 'FILE_TOO_LARGE', message: 'The file is larger than the limit' });
  }
  if (file.buffer.length >= ZIP_MAGIC.length && file.buffer.subarray(0, ZIP_MAGIC.length).equals(ZIP_MAGIC)) return readWorkbook(file.buffer);
  if (file.buffer.includes(0)) throw new BadRequestException({ code: 'FILE_INVALID', message: 'Only .xlsx and .csv files are accepted' });
  let text = file.buffer.toString('utf8');
  if (text.includes('�')) text = file.buffer.toString('latin1');
  return parseCsv(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
}

async function readWorkbook(buffer: Buffer): Promise<string[][]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new BadRequestException({ code: 'FILE_INVALID', message: 'The file cannot be read as an Excel workbook' });
  }
  const sheet = workbook.worksheets[0];
  if (!sheet || sheet.rowCount > ROW_CEILING) throw new BadRequestException({ code: 'FILE_INVALID', message: 'The sheet is empty or too long' });
  const rows: string[][] = [];
  for (let n = 1; n <= sheet.rowCount; n += 1) {
    const row = sheet.getRow(n);
    rows.push(Array.from({ length: COLUMNS }, (_, i) => cellText(row.getCell(i + 1).value)));
  }
  return trimRows(rows);
}

/** A cell as the user sees it: dates as `YYYY-MM-DD`, numbers without float noise, formulas by their result. */
function cellText(value: ExcelJS.CellValue | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if ('richText' in value) return value.richText.map((part) => part.text).join('').trim();
  if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
  if ('text' in value) return String(value.text).trim();
  return '';
}

/** Drops the empty tail of every row and the empty rows at the end. */
function trimRows(rows: string[][]): string[][] {
  const trimmed = rows.map((row) => {
    const cells = [...row];
    while (cells.length > 0 && cells[cells.length - 1] === '') cells.pop();
    return cells;
  });
  while (trimmed.length > 0 && (trimmed[trimmed.length - 1] as string[]).length === 0) trimmed.pop();
  return trimmed;
}

export function parseCsv(text: string): string[][] {
  const first = text.split(/\r?\n/).find((line) => line.trim() !== '') ?? '';
  const delimiter = [';', '\t', '|', ','].map((d) => ({ d, n: first.split(d).length })).sort((a, b) => b.n - a.n)[0]?.d ?? ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i] as string;
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
      if (rows.length > ROW_CEILING) throw new BadRequestException({ code: 'FILE_INVALID', message: 'The file is too long' });
    } else cell += char;
  }
  row.push(cell.trim());
  rows.push(row);
  return trimRows(rows);
}
