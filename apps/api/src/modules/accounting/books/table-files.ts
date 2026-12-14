/**
 * Tables as legal files: one description (`TableSpec`) is written as an Excel sheet or drawn in a PDF with the layout every book shares. The statements, the
 * trial balance of the inventory book and the equity matrix all go through here, so a figure is written the same way in every file.
 */
import { safeText } from '../accounting-validation';
import {
  BOOK_MARGIN,
  BOOK_PAGE_BOTTOM,
  addStreamedRow,
  addXlsxTitle,
  createBookPdf,
  createStreamingWorkbook,
  drawSignatures,
  type BookHeader,
  type BookSignatures,
} from './book-pdf';

export interface TableColumn {
  header: string;
  /** Width in points of an amount column; the first column takes what is left of the page. */
  width: number;
}

export interface TableRow {
  /** One text per column: money is decimal text, written as it comes. */
  cells: string[];
  bold?: boolean;
  /** Levels of indentation of the first cell. */
  indent?: number;
}

export interface TableSpec {
  /** A title above the table (a statement inside the inventory book). */
  title?: string;
  columns: TableColumn[];
  rows: TableRow[];
  /** Lines under the table (warnings, the "Cuadrado" mark). */
  notes?: string[];
}

const PAGE_WIDTH = 532;

/** Draws a table with its header repeated on every page. */
export function drawTable(doc: PDFKit.PDFDocument, spec: TableSpec): void {
  const rest = spec.columns.slice(1).reduce((total, column) => total + column.width, 0);
  const first = PAGE_WIDTH - rest - 4;
  const xs: number[] = [];
  let x = BOOK_MARGIN;
  spec.columns.forEach((column, index) => {
    xs.push(x);
    x += index === 0 ? first + 4 : column.width;
  });

  if (spec.title) {
    if (doc.y > BOOK_PAGE_BOTTOM - 60) doc.addPage();
    doc.font('Helvetica-Bold').fontSize(10).text(spec.title, BOOK_MARGIN, doc.y);
    doc.moveDown(0.3);
  }
  const head = (): void => {
    const y = doc.y;
    doc.font('Helvetica-Bold').fontSize(8);
    spec.columns.forEach((column, index) => {
      doc.text(column.header, xs[index] as number, y, { width: index === 0 ? first : column.width - 4, align: index === 0 ? 'left' : 'right', lineBreak: false });
    });
    doc.y = y + 13;
  };
  head();
  for (const row of spec.rows) {
    doc.font(row.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
    const widthOf = (index: number): number => (index === 0 ? first - (row.indent ?? 0) * 8 : (spec.columns[index] as TableColumn).width - 4);
    // long names wrap over several lines: the row grows with the tallest cell and breaks the page when it does not fit
    const height = Math.max(10, ...row.cells.map((cell, index) => doc.heightOfString(cell, { width: widthOf(index) })));
    if (doc.y + height > BOOK_PAGE_BOTTOM - 20) {
      doc.addPage();
      head();
      doc.font(row.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
    }
    const y = doc.y;
    row.cells.forEach((cell, index) => {
      const indent = index === 0 ? (row.indent ?? 0) * 8 : 0;
      doc.text(cell, (xs[index] as number) + indent, y, { width: widthOf(index), align: index === 0 ? 'left' : 'right' });
    });
    doc.y = y + height + 1;
  }
  for (const note of spec.notes ?? []) {
    if (doc.y > BOOK_PAGE_BOTTOM - 20) doc.addPage();
    doc.font('Helvetica').fontSize(8).text(note, BOOK_MARGIN, doc.y + 2, { width: PAGE_WIDTH });
  }
  doc.moveDown(1);
}

/** The text of a cell in Excel: money stays text so it is never turned into a float. */
const cellText = (value: string, first: boolean): string => (first ? safeText(value) : value);

export interface TableFileOptions {
  /** Name of the Excel sheet. */
  sheetName: string;
  heading: string;
  infoTitle: string;
  header: BookHeader;
  periodLabel?: string;
  tables: TableSpec[];
  signatures?: BookSignatures;
}

export async function tablesToXlsx(options: TableFileOptions): Promise<Buffer> {
  const { sheet, finish } = createStreamingWorkbook(options.sheetName);
  addXlsxTitle(sheet, safeText(options.heading), options.header, true);
  for (const table of options.tables) {
    if (table.title) addStreamedRow(sheet, [safeText(table.title)], true);
    addStreamedRow(sheet, table.columns.map((column) => column.header), true);
    for (const row of table.rows) {
      const indent = '  '.repeat(row.indent ?? 0);
      addStreamedRow(
        sheet,
        row.cells.map((cell, index) => (index === 0 ? `${indent}${cellText(cell, true)}` : cellText(cell, false))),
        row.bold,
      );
    }
    for (const note of table.notes ?? []) addStreamedRow(sheet, [safeText(note)]);
    addStreamedRow(sheet, []);
  }
  if (options.signatures) {
    const { legalRepName, legalRepId, accountantName, accountantRegistration } = options.signatures;
    addStreamedRow(sheet, []);
    addStreamedRow(sheet, ['Representante legal', 'Contador'], true);
    addStreamedRow(sheet, [safeText(legalRepName), safeText(accountantName)]);
    addStreamedRow(sheet, [legalRepId ? `C.I. ${safeText(legalRepId)}` : '', accountantRegistration ? `Matrícula ${safeText(accountantRegistration)}` : '']);
  }
  return finish();
}

export function tablesToPdf(options: TableFileOptions): Promise<Buffer> {
  return createBookPdf(
    { heading: options.heading, infoTitle: options.infoTitle, header: options.header, periodLabel: options.periodLabel, signatures: options.signatures },
    (doc) => {
      for (const table of options.tables) drawTable(doc, table);
    },
  );
}

export { drawSignatures };
