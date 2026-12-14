/**
 * The row writer of the legal books (HU-CON-22): fixed columns, the header repeated on every page and, for the journal, the totals carried from page to
 * page ("Suma y sigue" / "Suma anterior"). The books are drawn page by page onto a streaming PDF, so a long year is never held in memory.
 */
import { Decimal } from '@rodasoft/domain';
import { BOOK_MARGIN, BOOK_PAGE_BOTTOM } from '../books/book-pdf';

export interface PageColumn {
  header: string;
  x: number;
  width: number;
  align?: 'left' | 'right';
}

export interface PageRowOptions {
  bold?: boolean;
  /** The cells of the row that must follow this one on the same page (an entry header never stays alone at the foot of a page). */
  keepWith?: readonly (readonly string[])[];
  /** The row adds to the totals carried between pages. */
  carries?: { debit: string; credit: string };
}

/** Thrown inside a book's snapshot when the client left, so the generation stops. */
export class ExportAborted extends Error {}

/** The client stays connected but stopped reading: the book is abandoned instead of holding its connection and snapshot. */
export class ClientStalled extends ExportAborted {}

/** How long a client may go without reading anything while the book waits for it. */
export const STALL_TIMEOUT_MS = 2 * 60 * 1000;

/** The limits of an export, in one object so a test can shorten them. */
export const legalBookLimits = { stallMs: STALL_TIMEOUT_MS };

/** What an account that continues on a new page shows at its top: its title and the balance carried. */
export interface PageContinuation {
  title: string;
  cells: readonly string[];
}

export class PageWriter {
  private continuation: (() => PageContinuation) | null = null;
  private carriedDebit = Decimal.zero();
  private carriedCredit = Decimal.zero();

  constructor(
    private readonly doc: PDFKit.PDFDocument,
    private readonly columns: readonly PageColumn[],
    /** Indexes of the debit and credit columns when the book carries totals from page to page. */
    private readonly carry?: { debit: number; credit: number; label: number },
  ) {}

  /** The heading of the columns at the current position. */
  head(): void {
    const y = this.doc.y;
    this.doc.font('Helvetica-Bold').fontSize(8);
    for (const column of this.columns)
      this.doc.text(column.header, column.x, y, {
        width: column.width,
        align: column.align ?? 'left',
        lineBreak: false,
      });
    this.doc.y = y + 13;
  }

  /** While set, a page break inside the block repeats its title and the carried line at the top of the new page; `null` ends the block. */
  continueWith(continuation: (() => PageContinuation) | null): void {
    this.continuation = continuation;
  }

  /** A title above the rows (an account of the ledger, an entry of the journal). */
  title(text: string): void {
    this.doc.font('Helvetica-Bold').fontSize(9);
    const height = this.doc.heightOfString(text, { width: 532 });
    this.ensureRoom(28 + height);
    const y = this.doc.y;
    this.doc.text(text, BOOK_MARGIN, y, { width: 532 });
    this.doc.y = y + height + 2;
  }

  row(cells: readonly string[], options: PageRowOptions = {}): void {
    // a long gloss or account name wraps: the row is as tall as its tallest cell and the page breaks before it when it does not fit
    this.ensureRoom(
      carryReserve(this.carry) +
        this.heightOf(cells, options.bold ?? false) +
        (options.keepWith ?? []).reduce((sum, kept) => sum + this.heightOf(kept, false) + 1, 0) +
        1,
    );
    this.draw(cells, options.bold ?? false);
    if (options.carries) {
      this.carriedDebit = this.carriedDebit.add(Decimal.of(options.carries.debit));
      this.carriedCredit = this.carriedCredit.add(Decimal.of(options.carries.credit));
    }
  }

  /** The height of a row: the tallest of its cells once wrapped to the width of their column. */
  heightOf(cells: readonly string[], bold: boolean): number {
    this.doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
    return Math.max(
      10,
      ...this.columns.map((column, index) =>
        this.doc.heightOfString(cells[index] ?? '', { width: column.width }),
      ),
    );
  }

  private draw(cells: readonly string[], bold: boolean): void {
    const height = this.heightOf(cells, bold);
    const y = this.doc.y;
    this.columns.forEach((column, index) => {
      this.doc.text(cells[index] ?? '', column.x, y, { width: column.width, align: column.align ?? 'left' });
    });
    this.doc.y = y + height + 1;
  }

  /** A page break when the next rows do not fit, with the carried totals at the foot of the page and the head of the next. */
  private ensureRoom(reserve: number): void {
    if (this.doc.y <= BOOK_PAGE_BOTTOM - 14 - reserve) return;
    if (this.carry) this.draw(this.carryCells('Suma y sigue'), true);
    this.doc.addPage();
    this.head();
    if (this.carry) this.draw(this.carryCells('Suma anterior'), true);
    if (this.continuation) {
      const next = this.continuation();
      this.doc.font('Helvetica-Bold').fontSize(9);
      const y = this.doc.y;
      this.doc.text(next.title, BOOK_MARGIN, y, { width: 532 });
      this.doc.y = y + this.doc.heightOfString(next.title, { width: 532 }) + 2;
      this.draw(next.cells, true);
    }
  }

  private carryCells(label: string): string[] {
    const cells = this.columns.map(() => '');
    if (!this.carry) return cells;
    cells[this.carry.label] = label;
    cells[this.carry.debit] = this.carriedDebit.toString();
    cells[this.carry.credit] = this.carriedCredit.toString();
    return cells;
  }

  /** What has been written into the carried totals so far. */
  carried(): { debit: string; credit: string } {
    return { debit: this.carriedDebit.toString(), credit: this.carriedCredit.toString() };
  }
}

const carryReserve = (carry: unknown): number => (carry ? 12 : 0);

/** Lets the event loop breathe between pages of rows so the response can flush while a long book is written. */
/** Backpressure: while the client is slow the PDF's buffer grows, so wait until it drains below this many bytes before producing more. */
const MAX_BUFFERED_BYTES = 2 * 1024 * 1024;

/**
 * Lets the event loop breathe between batches, and waits for a slow client to read what was already produced. A client that reads nothing for `stallMs`
 * while the buffer is full is abandoned (`ClientStalled`), so a stalled connection frees the book's transaction and pool slot.
 */
export async function yieldToLoop(
  doc?: PDFKit.PDFDocument,
  isAborted: () => boolean = () => false,
  stallMs: number = legalBookLimits.stallMs,
): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
  let idle = 0;
  let last = doc?.readableLength ?? 0;
  while (doc && !isAborted() && !doc.destroyed && doc.readableLength > MAX_BUFFERED_BYTES) {
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    idle = doc.readableLength < last ? 0 : idle + 20;
    last = doc.readableLength;
    if (idle >= stallMs) throw new ClientStalled('The client stopped reading the book');
  }
}
