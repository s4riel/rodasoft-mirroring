import type { ReportColumn, ReportFormat, ReportKpi, ReportRow } from '@rodasoft/domain';
import { addStreamedRow, addXlsxTitle, createReportPdf, createStreamingWorkbook, PDF_MARGIN, PDF_PAGE_BOTTOM, PDF_TYPE, reportFilename, safeText, XLSX_TYPE, type ExportFile, type ExportHeader } from '../../../common/export';

/** What the table of a report holds once it is a file: the same columns, rows and totals the API answers with. */
export interface TableFileInput {
  /** File name stem (`ventas-resumen`). */
  base: string;
  heading: string;
  from: string;
  to: string;
  header: ExportHeader;
  columns: ReportColumn[];
  rows: ReportRow[];
  totals?: Partial<ReportRow>;
  kpis?: ReportKpi[];
}

const PDF_WIDTH = 532;
const PDF_ROW_HEIGHT = 14;

/** `1234.5` → `1.234,50`, the Bolivian way, for the PDF. Excel keeps the plain decimal text. */
export function formatNumberEs(value: string, decimals: number): string {
  const [int, frac = ''] = value.replace('-', '').split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const decimalsText = decimals > 0 ? `,${frac.padEnd(decimals, '0').slice(0, decimals)}` : '';
  return `${value.startsWith('-') ? '-' : ''}${grouped}${decimalsText}`;
}

function pdfCell(column: ReportColumn, value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const text = String(value);
  if (column.kind === 'money') return formatNumberEs(text, 2);
  if (column.kind === 'percent') return `${formatNumberEs(text, 2)} %`;
  if (column.kind === 'number') return formatNumberEs(text, text.includes('.') ? 2 : 0);
  if (column.kind === 'date' && /^\d{4}-\d{2}-\d{2}/.test(text)) return `${text.slice(8, 10)}/${text.slice(5, 7)}/${text.slice(0, 4)}`;
  return text;
}

/** Excel: text is made safe against formula injection; numbers and money stay as decimal text. */
function xlsxCell(column: ReportColumn, value: string | number | null | undefined): string | number | null {
  if (value === null || value === undefined) return null;
  return column.kind === 'text' || column.kind === 'date' ? safeText(String(value)) : typeof value === 'number' ? value : value;
}

export async function buildTableFile(format: ReportFormat, input: TableFileInput): Promise<ExportFile> {
  const filename = reportFilename(input.base, input.from, input.to, format);
  return format === 'xlsx' ? { filename, contentType: XLSX_TYPE, content: await buildXlsx(input) } : { filename, contentType: PDF_TYPE, content: await buildPdf(input) };
}

async function buildXlsx(input: TableFileInput): Promise<Buffer> {
  const { sheet, finish } = createStreamingWorkbook(input.heading.slice(0, 30));
  addXlsxTitle(sheet, input.heading, input.header, true);
  for (const kpi of input.kpis ?? []) addStreamedRow(sheet, [safeText(kpi.key), kpi.value]);
  if (input.kpis?.length) addStreamedRow(sheet, []);
  addStreamedRow(sheet, input.columns.map((column) => column.label), true);
  for (const row of input.rows) addStreamedRow(sheet, input.columns.map((column) => xlsxCell(column, row[column.key])));
  if (input.totals) addStreamedRow(sheet, input.columns.map((column, index) => (index === 0 ? 'Total' : xlsxCell(column, input.totals?.[column.key]))), true);
  return finish();
}

function buildPdf(input: TableFileInput): Promise<Buffer> {
  const width = PDF_WIDTH / input.columns.length;
  const line = (doc: PDFKit.PDFDocument, cells: string[], bold: boolean) => {
    if (doc.y > PDF_PAGE_BOTTOM) doc.addPage();
    const y = doc.y;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
    cells.forEach((text, index) => {
      const numeric = input.columns[index].kind !== 'text' && input.columns[index].kind !== 'date';
      doc.text(text, PDF_MARGIN + index * width, y, { width: width - 4, height: PDF_ROW_HEIGHT, align: numeric ? 'right' : 'left', lineBreak: false, ellipsis: true });
    });
    doc.y = y + PDF_ROW_HEIGHT;
  };
  return createReportPdf({ heading: input.heading, infoTitle: input.heading, header: input.header }, (doc) => {
    line(doc, input.columns.map((column) => column.label), true);
    for (const row of input.rows) line(doc, input.columns.map((column) => pdfCell(column, row[column.key])), false);
    if (input.totals) line(doc, input.columns.map((column, index) => (index === 0 ? 'Total' : pdfCell(column, input.totals?.[column.key]))), true);
  });
}
