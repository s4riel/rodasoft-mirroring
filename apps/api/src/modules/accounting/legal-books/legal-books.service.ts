import { Injectable } from '@nestjs/common';
import {
  Decimal,
  LEGAL_BOOKS,
  LEGAL_BOOK_LABELS,
  LEGAL_BOOK_MAX_FOLIO,
  balanceOf,
  formatEntryNumber,
  lastFolioUse,
  nextFolio,
  type FolioUse,
  type LegalBookExportItem,
  type LegalBookKind,
  type LegalBooksResponse,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { Writable } from 'node:stream';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { accountingErrors } from '../accounting.errors';
import { AccountBalancesService } from '../books/account-balances';
import { loadBookHeader } from '../books/book-header';
import {
  bookFilename,
  createStreamingBookPdf,
  dmy,
  drawSignatures,
  type BookHeader,
} from '../books/book-pdf';
import { drawTable } from '../books/table-files';
import { TrialBalanceService } from '../books/trial-balance.service';
import { YearOpeningService } from '../closings/year-opening.service';
import { StatementsService, type FiscalYearSpan } from '../statements/statements.service';
import { balanceSheetTable, incomeStatementTable, trialBalanceTable } from '../statements/statements-tables';
import { ExportAborted, PageWriter, legalBookLimits, yieldToLoop, type PageColumn } from './legal-book-pages';

/** Entries read from Postgres per round trip while the journal is written. */
const ENTRY_PAGE = 100;
/** Lines read per round trip while an account of the ledger is written. */
const LINE_PAGE = 500;
const POSTED = ['POSTED', 'REVERSED'] as const;

const SIGNATURE_SETTINGS = [
  ['accounting.signatures.legalRepName', 'Representante legal (nombre)'],
  ['accounting.signatures.legalRepId', 'Representante legal (C.I.)'],
  ['accounting.signatures.accountantName', 'Contador (nombre)'],
  ['accounting.signatures.accountantRegistration', 'Contador (matrícula)'],
] as const;

export interface LegalBookRequest {
  fiscalYearId?: string;
  /** The folio the first page carries; defaults to the one after the last export of the book. */
  firstFolio?: number;
}

export interface LegalBookResult {
  filename: string;
  firstFolio: number;
  lastFolio: number;
  pageCount: number;
  draft: boolean;
  /** The client closed the connection before the file was complete: nothing was recorded. */
  aborted?: boolean;
}

/** The reads of a snapshot transaction (the tenant client's transaction, narrowed to what the books read). */
type Snapshot = Pick<
  Prisma.TransactionClient,
  '$queryRaw' | '$executeRaw' | 'journalEntry' | 'journalLine' | 'account'
>;

/**
 * Most books written at the same time by this process. Each export holds a connection for its lock and another for its snapshot, besides the short reads
 * around them, so a burst of them must not drain the connection pool: past this number the request is refused at once (`LEGAL_BOOK_SERVER_BUSY`).
 */
const MAX_CONCURRENT_EXPORTS = 3;
let activeExports = 0;

/** The longest a book may take to write with its snapshot held (a client that stops reading is dropped sooner: `STALL_TIMEOUT_MS`). */
const SNAPSHOT_TIMEOUT_MS = 15 * 60 * 1000;

/**
 * HU-CON-22 · The legal books for the notary: Libro Diario, Libro Mayor and Libro de Inventarios y Balances, as a numbered PDF of one fiscal year. The folios
 * are continuous from the one the accountant types (the legal sheets are numbered physically). The PDF is written page by page onto the response, so a long
 * year never lives in memory. Every export is recorded in `legal_book_exports` and audited; a draft (a month still open) does not use up folios.
 */
@Injectable()
export class LegalBooksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly balances: AccountBalancesService,
    private readonly statements: StatementsService,
    private readonly trialBalance: TrialBalanceService,
    private readonly yearOpening: YearOpeningService,
  ) {}

  private companyId(): string {
    const companyId = this.cls.get('companyId');
    if (!companyId) throw new Error('The legal books need a company in the request context');
    return companyId;
  }

  // ------------------------------------------------------------------------------------------------------------------------------------------------
  // History and suggested folios
  // ------------------------------------------------------------------------------------------------------------------------------------------------

  async list(fiscalYearId: string | undefined): Promise<LegalBooksResponse> {
    const year = await this.statements.fiscalYearById(fiscalYearId);
    const used = await this.folioUses(year);
    const rows = await this.prisma.tenant.legalBookExport.findMany({
      where: { fiscalYearId: year.id },
      orderBy: { createdAt: 'desc' },
    });
    const userIds = [
      ...new Set(rows.map((row) => row.generatedById).filter((id): id is string => id !== null)),
    ];
    const users = userIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : [];
    const names = new Map(users.map((user) => [user.id, user.name]));
    const items: LegalBookExportItem[] = rows.map((row) => ({
      id: row.id,
      book: row.book,
      firstFolio: row.firstFolio,
      lastFolio: row.lastFolio,
      pageCount: row.pageCount,
      draft: row.draft,
      generatedBy: row.generatedById ? (names.get(row.generatedById) ?? null) : null,
      createdAt: row.createdAt.toISOString(),
    }));
    const header = await loadBookHeader(this.prisma, this.companyId(), year.start, year.end);
    const missingSignatures: string[] = [];
    for (const [key, label] of SIGNATURE_SETTINGS) {
      if ((await this.settings.get(key)).trim() === '') missingSignatures.push(label);
    }
    return {
      fiscalYear: { id: year.id, year: year.year, from: year.start, to: year.end },
      draft: header.draft,
      missingSignatures,
      books: LEGAL_BOOKS.map((book) => {
        const history = items.filter((item) => item.book === book);
        const from = lastFolioUse(used, book);
        return {
          book,
          history,
          lastExport: history.find((item) => !item.draft) ?? null,
          suggestedFirstFolio: nextFolio(used, book) > LEGAL_BOOK_MAX_FOLIO ? null : nextFolio(used, book),
          continuesFrom:
            from && from.fiscalYear !== undefined
              ? { folio: from.lastFolio, fiscalYear: from.fiscalYear }
              : null,
        };
      }),
    };
  }

  /** The folios the books have used up to the end of this fiscal year: the numbering of a book continues from one year to the next. */
  private async folioUses(year: FiscalYearSpan): Promise<FolioUse[]> {
    const rows = await this.prisma.tenant.legalBookExport.findMany({
      where: { fiscalYear: { startDate: { lte: new Date(`${year.start}T00:00:00Z`) } } },
      select: { book: true, lastFolio: true, draft: true, fiscalYear: { select: { year: true } } },
    });
    return rows.map((row) => ({
      book: row.book,
      lastFolio: row.lastFolio,
      draft: row.draft,
      fiscalYear: row.fiscalYear.year,
    }));
  }

  // ------------------------------------------------------------------------------------------------------------------------------------------------
  // The books
  // ------------------------------------------------------------------------------------------------------------------------------------------------

  /**
   * Writes one book as a PDF onto `sink` and records the export once the file has been delivered. `onReady` runs before the first byte, with the file name, so
   * the controller can set its headers; every validation happens before it.
   */
  async stream(
    bookText: string,
    request: LegalBookRequest,
    sink: Writable,
    onReady: (filename: string) => void,
  ): Promise<LegalBookResult> {
    const book = LEGAL_BOOKS.find((candidate) => candidate === bookText);
    if (!book) throw accountingErrors.legalBookUnknown();
    // watched from the start: a client that leaves while the first reads run must not leave this call waiting for a file nobody receives
    let finished = false;
    let aborted = sink.destroyed;
    const delivered = new Promise<boolean>((resolve) => {
      if (sink.destroyed) resolve(false);
      sink.on('finish', () => {
        finished = true;
        resolve(true);
      });
      sink.on('close', () => {
        aborted = !finished;
        resolve(finished);
      });
      sink.on('error', () => {
        aborted = true;
        resolve(false);
      });
    });
    const isAborted = (): boolean => aborted;
    const year = await this.statements.fiscalYearById(request.fiscalYearId);
    if (
      request.firstFolio !== undefined &&
      (!Number.isInteger(request.firstFolio) ||
        request.firstFolio < 1 ||
        request.firstFolio > LEGAL_BOOK_MAX_FOLIO)
    ) {
      throw accountingErrors.invalidFolio();
    }
    // One export of a book at a time per company: the folios of the next one start after the last one recorded, so two running together would overlap.
    // The lock is held (by an open transaction) until the export is recorded; a second request is refused at once, never queued behind a long book.
    if (activeExports >= MAX_CONCURRENT_EXPORTS) throw accountingErrors.legalBookServerBusy();
    activeExports++;
    try {
      return await this.prisma.tenant.$transaction(
        async (lock) => {
          const [row] = await (lock as unknown as Snapshot).$queryRaw<
            { locked: boolean }[]
          >`SELECT pg_try_advisory_xact_lock(hashtextextended(${`legal-book:${this.companyId()}:${book}`}, 0)) AS locked`;
          if (!row?.locked) throw accountingErrors.legalBookExportInProgress();
          return this.streamLocked(book, year, request.firstFolio, sink, onReady, { delivered, isAborted });
        },
        { timeout: SNAPSHOT_TIMEOUT_MS + 5 * 60 * 1000, maxWait: 10_000 },
      );
    } finally {
      activeExports--;
    }
  }

  private async streamLocked(
    book: LegalBookKind,
    year: FiscalYearSpan,
    typedFolio: number | undefined,
    sink: Writable,
    onReady: (filename: string) => void,
    watch: { delivered: Promise<boolean>; isAborted: () => boolean },
  ): Promise<LegalBookResult> {
    const { delivered, isAborted } = watch;
    let firstFolio = typedFolio;
    if (firstFolio === undefined) {
      firstFolio = nextFolio(await this.folioUses(year), book);
      if (firstFolio > LEGAL_BOOK_MAX_FOLIO) throw accountingErrors.legalBookFoliosExhausted();
    }

    const header = await loadBookHeader(this.prisma, this.companyId(), year.start, year.end);
    const signatures = await this.statements.signatures();
    const filename = bookFilename(`${FILE_BASE[book]}-${year.year}-folio-${firstFolio}`, 'pdf', header.draft);
    const pdf = createStreamingBookPdf({
      heading: LEGAL_BOOK_LABELS[book].toUpperCase(),
      infoTitle: LEGAL_BOOK_LABELS[book],
      header,
      periodLabel: `Gestión ${year.year}, del ${header.range}`,
      firstFolio,
      signatures,
    });

    if (isAborted())
      return {
        filename,
        firstFolio,
        lastFolio: firstFolio - 1,
        pageCount: 0,
        draft: header.draft,
        aborted: true,
      };
    onReady(filename);
    pdf.doc.pipe(sink);
    try {
      // every book is read from one read-only snapshot: an entry posted while the file is written (it takes as long as the client takes to read it)
      // can neither shift nor duplicate a row, nor make the statements of the inventory book disagree with each other; leaving the transaction, also when
      // the client aborts, releases it
      await this.prisma.tenant.$transaction(
        async (tx) => {
          const snapshot = tx as unknown as Snapshot;
          await snapshot.$executeRaw`SET TRANSACTION READ ONLY`;
          if (book === 'JOURNAL') await this.writeJournal(pdf.doc, year, snapshot, isAborted);
          else if (book === 'LEDGER') await this.writeLedger(pdf.doc, year, snapshot, isAborted);
          else {
            await this.balances.runInSnapshot(snapshot, () => this.writeInventory(pdf.doc, year, header));
            drawSignatures(pdf.doc, signatures);
          }
        },
        { isolationLevel: 'RepeatableRead', timeout: SNAPSHOT_TIMEOUT_MS, maxWait: 10_000 },
      );
    } catch (error) {
      // a partial book must not look complete: no trailer, the connection is dropped
      pdf.doc.unpipe(sink);
      pdf.doc.destroy();
      if (error instanceof ExportAborted) {
        // a client that stalled still has its socket open: end it, or the download hangs
        if (!sink.destroyed) sink.destroy();
        // nothing is recorded: the sheets the notary never received did not use any folio
        return {
          filename,
          firstFolio,
          lastFolio: pdf.lastFolio(),
          pageCount: pdf.pages(),
          draft: header.draft,
          aborted: true,
        };
      }
      if (!sink.destroyed) sink.destroy(error as Error);
      throw error;
    }
    pdf.doc.end();
    // the last megabytes can sit unread: a client that never takes them is dropped after the stall time, which frees the lock
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    const stalled = new Promise<boolean>((resolve) => {
      stallTimer = setTimeout(() => {
        if (!sink.destroyed) sink.destroy();
        resolve(false);
      }, legalBookLimits.stallMs);
    });
    const complete = await Promise.race([delivered, stalled]).finally(() => clearTimeout(stallTimer));

    const result: LegalBookResult = {
      filename,
      firstFolio,
      lastFolio: pdf.lastFolio(),
      pageCount: pdf.pages(),
      draft: header.draft,
      aborted: !complete,
    };
    if (complete) await this.record(book, year, result);
    return result;
  }

  private async record(book: LegalBookKind, year: FiscalYearSpan, result: LegalBookResult): Promise<void> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const row = await tx.legalBookExport.create({
        data: {
          companyId: this.companyId(),
          fiscalYearId: year.id,
          book,
          firstFolio: result.firstFolio,
          lastFolio: result.lastFolio,
          pageCount: result.pageCount,
          draft: result.draft,
          generatedById: this.cls.get('userId') ?? null,
        },
      });
      await this.audit.log(
        {
          action: 'accounting.legal-books.export',
          entity: 'LegalBookExport',
          entityId: row.id,
          after: {
            book,
            fiscalYear: year.year,
            firstFolio: result.firstFolio,
            lastFolio: result.lastFolio,
            pages: result.pageCount,
            draft: result.draft,
          },
        },
        tx as unknown as Prisma.TransactionClient,
      );
    });
  }

  /** Libro Diario: every numbered entry in date and number order, with its lines, the totals of each entry and the totals carried from page to page. */
  private async writeJournal(
    doc: PDFKit.PDFDocument,
    year: FiscalYearSpan,
    db: Snapshot,
    isAborted: () => boolean,
  ): Promise<void> {
    const columns: PageColumn[] = [
      { header: 'Fecha', x: 40, width: 48 },
      { header: 'Comprobante', x: 90, width: 66 },
      { header: 'Cuenta / Glosa', x: 158, width: 226 },
      { header: 'Debe', x: 388, width: 90, align: 'right' },
      { header: 'Haber', x: 482, width: 90, align: 'right' },
    ];
    const page = new PageWriter(doc, columns, { debit: 3, credit: 4, label: 2 });
    page.head();
    // after a closed year the books start from its balances: an opening page, not a numbered voucher and not part of the totals of the book
    const opening = await this.balances.runInSnapshot(db, () => this.yearOpening.ofPreviousYear(year));
    if (opening && opening.lines.length > 0) {
      page.row(
        [dmy(opening.date), '', `Asiento de apertura (saldos al cierre de la gestión ${opening.fiscalYear})`],
        { bold: true },
      );
      for (const line of opening.lines) {
        page.row([
          '',
          '',
          `${line.code} ${line.name}`,
          line.debit === '0.00' ? '' : line.debit,
          line.credit === '0.00' ? '' : line.credit,
        ]);
      }
      page.row(['', '', 'Total del asiento de apertura', opening.debit, opening.credit], { bold: true });
    }
    for (let skip = 0; ; skip += ENTRY_PAGE) {
      const entries = await db.journalEntry.findMany({
        where: { fiscalYearId: year.id, status: { in: [...POSTED] } },
        orderBy: [{ date: 'asc' }, { number: 'asc' }, { id: 'asc' }],
        skip,
        take: ENTRY_PAGE,
        include: {
          lines: { orderBy: { lineNo: 'asc' }, include: { account: { select: { code: true, name: true } } } },
        },
      });
      for (const entry of entries) {
        const number = entry.number !== null ? formatEntryNumber(entry.type, year.year, entry.number) : '';
        const lineCells = entry.lines.map((line) => {
          const lineDebit = Decimal.of(line.debit.toFixed(2));
          const lineCredit = Decimal.of(line.credit.toFixed(2));
          return {
            lineDebit,
            lineCredit,
            cells: [
              '',
              '',
              `${line.account.code} ${line.account.name}`,
              lineDebit.isZero() ? '' : lineDebit.toString(),
              lineCredit.isZero() ? '' : lineCredit.toString(),
            ],
          };
        });
        const totals = lineCells.reduce(
          (sum, { lineDebit, lineCredit }) => ({
            debit: sum.debit.add(lineDebit),
            credit: sum.credit.add(lineCredit),
          }),
          { debit: Decimal.zero(), credit: Decimal.zero() },
        );
        const total = ['', '', 'Total del comprobante', totals.debit.toString(), totals.credit.toString()];
        // the header of an entry never stays alone at the foot of a page: it travels with its first line
        page.row([dmy(entry.date.toISOString().slice(0, 10)), number, entry.gloss], {
          bold: true,
          keepWith:
            lineCells.length === 1 ? [lineCells[0].cells, total] : lineCells[0] ? [lineCells[0].cells] : [],
        });
        lineCells.forEach(({ lineDebit, lineCredit, cells }, index) => {
          // the last line travels with the total of the entry: a page break before it also carries the page totals, so they still match
          page.row(cells, {
            carries: { debit: lineDebit.toString(), credit: lineCredit.toString() },
            keepWith: index === lineCells.length - 1 ? [total] : undefined,
          });
        });
        page.row(total, { bold: true });
      }
      await yieldToLoop(doc, isAborted);
      if (isAborted()) throw new ExportAborted();
      if (entries.length < ENTRY_PAGE) break;
    }
    const carried = page.carried();
    page.row(['', '', 'TOTAL DEL LIBRO DIARIO', carried.debit, carried.credit], { bold: true });
  }

  /** Libro Mayor: every account with movements in the year, each with its opening balance, its movements with the running balance and its closing balance. */
  private async writeLedger(
    doc: PDFKit.PDFDocument,
    year: FiscalYearSpan,
    db: Snapshot,
    isAborted: () => boolean,
  ): Promise<void> {
    const columns: PageColumn[] = [
      { header: 'Fecha', x: 40, width: 48 },
      { header: 'Comprobante', x: 90, width: 66 },
      { header: 'Glosa', x: 158, width: 200 },
      { header: 'Debe', x: 362, width: 70, align: 'right' },
      { header: 'Haber', x: 436, width: 70, align: 'right' },
      { header: 'Saldo', x: 508, width: 64, align: 'right' },
    ];
    const page = new PageWriter(doc, columns);
    const [accounts, moved, before] = await Promise.all([
      this.balances.accounts(db),
      this.balances.sums({ from: year.start, to: year.end }, db),
      this.balances.sums({ before: year.start }, db),
    ]);
    const listed = accounts
      .filter((account) => moved.has(account.id))
      .sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));
    page.head();
    for (const account of listed) {
      // income and expenses start again at zero with each fiscal year; the rest carry their balance from the beginning of the books
      const priorSums =
        account.type === 'INCOME' || account.type === 'EXPENSE' ? undefined : before.get(account.id);
      const opening = balanceOf(account.nature, priorSums?.debit ?? '0', priorSums?.credit ?? '0');
      page.continueWith(null);
      page.title(`${account.code} · ${account.name}`);
      page.row(['', '', 'Saldo inicial', '', '', opening.toString()], { bold: true });
      // an account that goes on over a page break repeats its title and the balance carried at the top of the new page
      let carried = opening.toString();
      page.continueWith(() => ({
        title: `${account.code} · ${account.name} (continuación)`,
        cells: ['', '', 'Viene de', '', '', carried],
      }));
      let balance = opening;
      let debit = Decimal.zero();
      let credit = Decimal.zero();
      for (let skip = 0; ; skip += LINE_PAGE) {
        const lines = await db.journalLine.findMany({
          where: { accountId: account.id, entry: { fiscalYearId: year.id, status: { in: [...POSTED] } } },
          orderBy: [
            { entry: { date: 'asc' } },
            { entry: { type: 'asc' } },
            { entry: { number: 'asc' } },
            { entry: { id: 'asc' } },
            { lineNo: 'asc' },
          ],
          skip,
          take: LINE_PAGE,
          include: { entry: { select: { date: true, type: true, number: true, gloss: true } } },
        });
        for (const line of lines) {
          const lineDebit = Decimal.of(line.debit.toFixed(2));
          const lineCredit = Decimal.of(line.credit.toFixed(2));
          debit = debit.add(lineDebit);
          credit = credit.add(lineCredit);
          balance = balance.add(balanceOf(account.nature, lineDebit, lineCredit));
          const number =
            line.entry.number !== null
              ? formatEntryNumber(line.entry.type, year.year, line.entry.number)
              : '';
          page.row([
            dmy(line.entry.date.toISOString().slice(0, 10)),
            number,
            line.entry.gloss,
            lineDebit.isZero() ? '' : lineDebit.toString(),
            lineCredit.isZero() ? '' : lineCredit.toString(),
            balance.toString(),
          ]);
          carried = balance.toString();
        }
        await yieldToLoop(doc, isAborted);
        if (isAborted()) throw new ExportAborted();
        if (lines.length < LINE_PAGE) break;
      }
      page.row(['', '', 'Saldo final', debit.toString(), credit.toString(), balance.toString()], {
        bold: true,
      });
      page.continueWith(null);
    }
    if (listed.length === 0) page.row(['', '', 'No hay movimientos en la gestión.']);
  }

  /** Libro de Inventarios y Balances: the opening inventory, the balance sheet and the income statement at the end of the year, the trial balance and the signatures. */
  private async writeInventory(
    doc: PDFKit.PDFDocument,
    year: FiscalYearSpan,
    header: BookHeader,
  ): Promise<void> {
    const [accounts, opening, carried] = await Promise.all([
      this.balances.accounts(),
      this.balances.sums({ from: year.start, to: year.end, onlyType: 'OPENING' }),
      // after a closed year the opening is the balances it left, not an opening entry
      this.yearOpening.ofPreviousYear(year),
    ]);
    const byId = new Map(accounts.map((account) => [account.id, account]));
    const inventoryRows = carried
      ? carried.lines.map((line) => ({ account: { code: line.code, name: line.name }, sums: { debit: line.debit, credit: line.credit } }))
      : [...opening.entries()]
          .map(([id, sums]) => ({ account: byId.get(id), sums }))
          .filter(
            (row): row is { account: NonNullable<typeof row.account>; sums: typeof row.sums } =>
              row.account !== undefined,
          )
          .sort((a, b) => a.account.code.localeCompare(b.account.code, 'en', { numeric: true }));
    drawTable(doc, {
      title: `INVENTARIO INICIAL al ${dmy(year.start)}`,
      columns: [
        { header: 'Cuenta', width: 0 },
        { header: 'Debe', width: 100 },
        { header: 'Haber', width: 100 },
      ],
      rows: inventoryRows.map(({ account, sums }) => ({
        cells: [`${account.code} ${account.name}`, sums.debit, sums.credit],
      })),
      notes: inventoryRows.length === 0 ? ['La gestión no tiene asiento de apertura.'] : [],
    });
    doc.addPage();
    const sheet = await this.statements.balanceSheet({ date: year.end, level: 5 });
    drawTable(doc, { title: `BALANCE GENERAL al ${dmy(year.end)}`, ...balanceSheetTable(sheet) });
    doc.addPage();
    const income = await this.statements.incomeStatement({ from: year.start, to: year.end, level: 5 });
    drawTable(doc, { title: `ESTADO DE RESULTADOS del ${header.range}`, ...incomeStatementTable(income) });
    doc.addPage();
    const trial = await this.trialBalance.get({
      fromPeriod: year.start.slice(0, 7),
      toPeriod: year.end.slice(0, 7),
    });
    drawTable(doc, { title: `BALANCE DE COMPROBACIÓN DE SUMAS Y SALDOS`, ...trialBalanceTable(trial) });
  }
}

const FILE_BASE: Record<LegalBookKind, string> = {
  JOURNAL: 'libro-diario',
  LEDGER: 'libro-mayor',
  INVENTORY_BALANCES: 'libro-de-inventarios-y-balances',
};
