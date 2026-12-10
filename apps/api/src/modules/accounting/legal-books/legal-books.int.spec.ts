/**
 * Integration test of the legal books (HU-CON-22) against the real Postgres: the numbered PDF of the journal, the ledger and the inventory book streamed
 * onto a sink, continuous folios from the first one typed, the export history and the suggested next folio, the draft marking of a year with open months,
 * the audit row of every export and the tenant isolation.
 */
import { inflateSync } from 'node:zlib';
import { PassThrough, Writable } from 'node:stream';
import { laPazToday, periodsOfFiscalYear } from '@rodasoft/domain';
import { createAccountingFixture } from '../accounting.int-fixture';
import { AccountBalancesService } from '../books/account-balances';
import * as pages from './legal-book-pages';

const fx = createAccountingFixture('legalbooks');
const { state } = fx;
const accountant = () => fx.accounting(state.cashier);
const YEAR = Number(laPazToday(new Date()).slice(0, 4));
const PREVIOUS = YEAR - 1;

const codeOf = async (promise: Promise<unknown>): Promise<string | undefined> => {
  try {
    await promise;
  } catch (error) {
    return ((error as { getResponse?: () => { code?: string } }).getResponse?.() ?? {}).code;
  }
  return undefined;
};

/** The text a PDF draws: every Flate stream inflated and the hex strings of its text operators joined. */
function pdfText(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  const parts: string[] = [];
  for (const match of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    try {
      const content = inflateSync(Buffer.from(match[1] as string, 'latin1')).toString('latin1');
      for (const operator of content.matchAll(/\[([^\]]*)\]\s*TJ/g)) {
        parts.push([...(operator[1] as string).matchAll(/<([0-9a-fA-F]*)>/g)].map((hex) => Buffer.from(hex[1] as string, 'hex').toString('latin1')).join(''));
      }
    } catch {
      // not a Flate stream
    }
  }
  return parts.join('\n');
}

type Side = 'D' | 'C';
type LineSpec = [code: string, side: Side, amount: string];

// the tests that book a hundred entries one by one need more than the default 5 seconds on a busy machine
jest.setTimeout(60_000);

describe('Legal books (integration, real Postgres)', () => {
  let previousId: string;
  let currentId: string;

  beforeAll(() => fx.setup());
  afterAll(() => fx.teardown());
  beforeEach(async () => {
    fx.useCompany(state.companyId);
    await fx.provision();
    previousId = (await fiscalYear(PREVIOUS)).id;
    currentId = (await fiscalYear(YEAR)).id;
    // the previous year is fully closed, so its books are not drafts; the current one keeps its months open
    await state.base.accountingPeriod.updateMany({ where: { companyId: state.companyId, fiscalYearId: previousId }, data: { status: 'CLOSED' } });
    await book(`${PREVIOUS}-01-10`, [['1.1.1.01', 'D', '10000.00'], ['3.1.1.01', 'C', '10000.00']], 'OPENING');
    await book(`${PREVIOUS}-06-10`, [['1.1.1.01', 'D', '3000.00'], ['4.1.1.01', 'C', '3000.00']]);
    await book(`${PREVIOUS}-07-10`, [['5.2.2.01', 'D', '500.00'], ['1.1.1.01', 'C', '500.00']]);
    await book(`${YEAR}-03-05`, [['1.1.1.01', 'D', '1000.00'], ['4.1.1.01', 'C', '1000.00']]);
  });
  afterEach(() => fx.clean());

  const account = (code: string) => state.base.account.findFirstOrThrow({ where: { companyId: state.companyId, code } });

  async function fiscalYear(year: number) {
    const existing = await state.base.fiscalYear.findFirst({ where: { companyId: state.companyId, year } });
    if (existing) return existing;
    const created = await state.base.fiscalYear.create({
      data: { companyId: state.companyId, year, startDate: new Date(`${year}-01-01T00:00:00Z`), endDate: new Date(`${year}-12-31T00:00:00Z`) },
    });
    await state.base.accountingPeriod.createMany({
      data: periodsOfFiscalYear('12-31', year).map((p) => ({
        companyId: state.companyId,
        fiscalYearId: created.id,
        period: p.period,
        startDate: new Date(`${p.startDate}T00:00:00Z`),
        endDate: new Date(`${p.endDate}T00:00:00Z`),
      })),
    });
    return created;
  }

  async function book(date: string, lines: LineSpec[], type: 'ADJUSTMENT' | 'OPENING' = 'ADJUSTMENT', gloss = `Asiento ${date}`) {
    const year = await fiscalYear(Number(date.slice(0, 4)));
    const number = (await state.base.journalEntry.count({ where: { companyId: state.companyId, fiscalYearId: year.id, type } })) + 1;
    const entry = await state.base.journalEntry.create({
      data: { companyId: state.companyId, type, date: new Date(`${date}T00:00:00Z`), period: date.slice(0, 7), gloss, status: 'POSTED', number, fiscalYearId: year.id, postedAt: new Date() },
    });
    let lineNo = 1;
    for (const [code, side, amount] of lines) {
      await state.base.journalLine.create({
        data: { companyId: state.companyId, entryId: entry.id, lineNo: lineNo++, accountId: (await account(code)).id, debit: side === 'D' ? amount : '0.00', credit: side === 'C' ? amount : '0.00' },
      });
    }
  }

  /** Runs an export onto an in-memory sink and returns the file. */
  async function generate(book: string, fiscalYearId: string, firstFolio?: number) {
    const sink = new PassThrough();
    const chunks: Buffer[] = [];
    sink.on('data', (chunk: Buffer) => chunks.push(chunk));
    let filename = '';
    const result = await accountant().legalBooks.stream(book, { fiscalYearId, firstFolio }, sink, (name) => (filename = name));
    return { result, filename, text: pdfText(Buffer.concat(chunks)), size: Buffer.concat(chunks).length };
  }

  const summary = async (fiscalYearId: string, book: string) => (await accountant().legalBooks.list(fiscalYearId)).books.find((candidate) => candidate.book === book);

  it('writes the journal from the folio asked, every entry in order, and records the first and last folio', async () => {
    const { result, text, filename } = await generate('JOURNAL', previousId, 5);
    expect(result).toMatchObject({ firstFolio: 5, draft: false });
    expect(result.lastFolio).toBe(5 + result.pageCount - 1);
    expect(text).toContain('LIBRO DIARIO');
    expect(text).toContain('Folio 5');
    expect(text).not.toContain('Folio 4');
    expect(text).not.toContain('BORRADOR');
    expect(filename).toBe(`libro-diario-${PREVIOUS}-folio-5.pdf`);
    // every entry of the year, with its lines and its total
    expect(text).toContain(`Asiento ${PREVIOUS}-01-10`);
    expect(text).toContain(`Asiento ${PREVIOUS}-07-10`);
    expect(text).toContain('Total del comprobante');
    expect(text).not.toContain(`Asiento ${YEAR}-03-05`);
    expect(text.indexOf(`Asiento ${PREVIOUS}-01-10`)).toBeLessThan(text.indexOf(`Asiento ${PREVIOUS}-07-10`));

    const history = (await summary(previousId, 'JOURNAL'))?.history ?? [];
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ firstFolio: 5, lastFolio: result.lastFolio, pageCount: result.pageCount, draft: false });
  });

  it('suggests the last folio of the previous export plus one, and each book numbers on its own', async () => {
    expect((await summary(previousId, 'JOURNAL'))?.suggestedFirstFolio).toBe(1);
    const first = await generate('JOURNAL', previousId);
    expect(first.result.firstFolio).toBe(1);
    expect((await summary(previousId, 'JOURNAL'))?.suggestedFirstFolio).toBe(first.result.lastFolio + 1);
    expect((await summary(previousId, 'LEDGER'))?.suggestedFirstFolio).toBe(1);
    const second = await generate('JOURNAL', previousId);
    expect(second.result.firstFolio).toBe(first.result.lastFolio + 1);
    expect((await summary(previousId, 'JOURNAL'))?.lastExport?.lastFolio).toBe(second.result.lastFolio);
  });

  it('marks a year with open months BORRADOR and does not use up its folios', async () => {
    const draft = await generate('JOURNAL', currentId, 10);
    expect(draft.result.draft).toBe(true);
    expect(draft.text).toContain('BORRADOR');
    expect(draft.filename).toContain('BORRADOR');
    const after = await summary(currentId, 'JOURNAL');
    expect(after?.history).toHaveLength(1);
    expect(after?.history[0]?.draft).toBe(true);
    // the draft left no mark on the numbering
    expect(after?.suggestedFirstFolio).toBe(1);
    expect(after?.lastExport).toBeNull();
    expect((await accountant().legalBooks.list(currentId)).draft).toBe(true);
  });

  it('writes the ledger with every account that has movements, each with its opening and closing balance', async () => {
    const { text, result } = await generate('LEDGER', previousId);
    expect(result.draft).toBe(false);
    for (const code of ['1.1.1.01', '3.1.1.01', '4.1.1.01', '5.2.2.01']) expect(text).toContain(code);
    expect(text).not.toContain('1.1.1.02 ·');
    expect(text).toContain('Saldo inicial');
    expect(text).toContain('Saldo final');
    // cash: 10,000 + 3,000 − 500
    expect(text).toContain('12500.00');
    // the current year's cash starts from what the previous one left
    const current = await generate('LEDGER', currentId);
    expect(current.text).toContain('12500.00');
    expect(current.text).toContain('13500.00');
  });

  it('writes the inventory book with the opening inventory, the statements, the trial balance and the signatures', async () => {
    await fx.setSetting('accounting.signatures.legalRepName', 'Rosa Gerente');
    await fx.setSetting('accounting.signatures.accountantName', 'Carlos Contador');
    const { text } = await generate('INVENTORY_BALANCES', previousId, 20);
    expect(text).toContain('INVENTARIO INICIAL');
    expect(text).toContain('BALANCE GENERAL');
    expect(text).toContain('ESTADO DE RESULTADOS');
    expect(text).toContain('SUMAS Y SALDOS');
    expect(text).toContain('Rosa Gerente');
    expect(text).toContain('Carlos Contador');
    expect(text).toContain('Folio 20');
  });

  it('carries the totals of a journal that spans several pages and keeps the folios continuous', async () => {
    for (let i = 1; i <= 60; i++) {
      await book(`${PREVIOUS}-09-${String((i % 27) + 1).padStart(2, '0')}`, [['1.1.1.01', 'D', '10.00'], ['4.1.1.01', 'C', '10.00']]);
    }
    const { result, text } = await generate('JOURNAL', previousId, 100);
    expect(result.pageCount).toBeGreaterThan(2);
    expect(text).toContain('Suma y sigue');
    expect(text).toContain('Suma anterior');
    for (let folio = 100; folio <= result.lastFolio; folio++) expect(text).toContain(`Folio ${folio}`);
    expect(text).toContain('TOTAL DEL LIBRO DIARIO');
  });

  it('continues the numbering from one fiscal year to the next, and says where it continues from', async () => {
    expect((await summary(currentId, 'JOURNAL'))?.continuesFrom).toBeNull();
    const first = await generate('JOURNAL', previousId, 40);
    const next = await summary(currentId, 'JOURNAL');
    expect(next?.suggestedFirstFolio).toBe(first.result.lastFolio + 1);
    expect(next?.continuesFrom).toEqual({ folio: first.result.lastFolio, fiscalYear: PREVIOUS });
    // asked without a folio, the export of the new year starts there (a draft: it does not consume it); the other books still start at 1
    const draft = await generate('JOURNAL', currentId);
    expect(draft.result.firstFolio).toBe(first.result.lastFolio + 1);
    expect((await summary(currentId, 'LEDGER'))?.continuesFrom).toBeNull();
    // the earlier year never sees the later one
    expect((await summary(previousId, 'JOURNAL'))?.continuesFrom).toEqual({ folio: first.result.lastFolio, fiscalYear: PREVIOUS });
    // typing another number restarts the book
    const restarted = await generate('JOURNAL', currentId, 1);
    expect(restarted.result.firstFolio).toBe(1);
  });

  it('wraps a long gloss and a long account name over several lines instead of cutting them', async () => {
    const gloss = `${'Compra de mercadería importada con flete y seguro '.repeat(5)}FINALGLOSA`;
    await book(`${PREVIOUS}-08-15`, [['1.1.1.01', 'D', '77.00'], ['4.1.1.01', 'C', '77.00']], 'ADJUSTMENT', gloss);
    for (const kind of ['JOURNAL', 'LEDGER']) {
      const { text } = await generate(kind, previousId);
      expect(text).toContain('FINALGLOSA');
      expect(text).not.toContain('…');
    }
    // the carried totals stay right when rows grow: the book total is still the sum of every line
    const journal = await generate('JOURNAL', previousId);
    expect(journal.text).toContain('TOTAL DEL LIBRO DIARIO');
    expect(journal.text).toContain('13577.00');
  });

  it('reads the journal from one snapshot: an entry posted while the book streams neither shifts nor duplicates a row', async () => {
    for (let i = 1; i <= 120; i++) {
      await book(`${PREVIOUS}-09-${String((i % 27) + 1).padStart(2, '0')}`, [['1.1.1.01', 'D', '10.00'], ['4.1.1.01', 'C', '10.00']], 'ADJUSTMENT', `Snapshot ${i}`);
    }
    const expected = await state.base.journalEntry.count({ where: { companyId: state.companyId, fiscalYearId: previousId, status: 'POSTED' } });
    const real = pages.yieldToLoop;
    let injected = false;
    const spy = jest.spyOn(pages, 'yieldToLoop').mockImplementation(async (...args) => {
      if (!injected) {
        injected = true;
        // sorts before every other entry of the year: with offset pages over live data the second page would repeat a row
        await book(`${PREVIOUS}-01-02`, [['1.1.1.01', 'D', '1.00'], ['4.1.1.01', 'C', '1.00']], 'ADJUSTMENT', 'LATEENTRYMARK');
      }
      return real(...args);
    });
    try {
      const { text } = await generate('JOURNAL', previousId);
      expect(injected).toBe(true);
      expect(text).not.toContain('LATEENTRYMARK');
      expect(text.split('Total del comprobante').length - 1).toBe(expected);
      for (let i = 1; i <= 120; i++) expect(text.split(`Snapshot ${i}\n`).length - 1).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('stops generating when the client closes the connection, and records and audits nothing', async () => {
    for (let i = 1; i <= 120; i++) {
      await book(`${PREVIOUS}-09-${String((i % 27) + 1).padStart(2, '0')}`, [['1.1.1.01', 'D', '10.00'], ['4.1.1.01', 'C', '10.00']]);
    }
    const sink = new PassThrough();
    sink.on('data', () => undefined);
    const real = pages.yieldToLoop;
    let calls = 0;
    const spy = jest.spyOn(pages, 'yieldToLoop').mockImplementation(async (...args) => {
      calls++;
      if (calls === 1) sink.destroy();
      return real(...args);
    });
    try {
      const result = await accountant().legalBooks.stream('JOURNAL', { fiscalYearId: previousId, firstFolio: 1 }, sink, () => undefined);
      expect(result.aborted).toBe(true);
      // it stopped at the next batch instead of writing the whole year into a dead connection
      expect(calls).toBe(1);
    } finally {
      spy.mockRestore();
    }
    expect(await state.base.legalBookExport.count({ where: { companyId: state.companyId } })).toBe(0);
    expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'accounting.legal-books.export' } })).toBe(0);
    // the snapshot transaction was released: the books can be exported again right away
    const again = await generate('JOURNAL', previousId, 1);
    expect(again.result.aborted).toBe(false);
    expect(await state.base.legalBookExport.count({ where: { companyId: state.companyId } })).toBe(1);
  });

  it('does not hang when the client has already left before the file starts', async () => {
    const sink = new PassThrough();
    sink.destroy();
    const result = await accountant().legalBooks.stream('INVENTORY_BALANCES', { fiscalYearId: previousId, firstFolio: 1 }, sink, () => undefined);
    expect(result.aborted).toBe(true);
    expect(await state.base.legalBookExport.count({ where: { companyId: state.companyId } })).toBe(0);
  });

  it('stops the ledger too when the client leaves, and records nothing', async () => {
    for (let i = 1; i <= 8; i++) await book(`${PREVIOUS}-09-${String(i).padStart(2, '0')}`, [['1.1.1.01', 'D', '10.00'], ['4.1.1.01', 'C', '10.00']]);
    const sink = new PassThrough();
    sink.on('data', () => undefined);
    const real = pages.yieldToLoop;
    const spy = jest.spyOn(pages, 'yieldToLoop').mockImplementation(async (...args) => {
      sink.destroy();
      return real(...args);
    });
    try {
      const result = await accountant().legalBooks.stream('LEDGER', { fiscalYearId: previousId, firstFolio: 1 }, sink, () => undefined);
      expect(result.aborted).toBe(true);
    } finally {
      spy.mockRestore();
    }
    expect(await state.base.legalBookExport.count({ where: { companyId: state.companyId } })).toBe(0);
  });

  it('repeats the account and the balance carried at the top of each page of a long ledger account', async () => {
    for (let i = 1; i <= 90; i++) await book(`${PREVIOUS}-09-${String((i % 27) + 1).padStart(2, '0')}`, [['1.1.1.01', 'D', '10.00'], ['4.1.1.01', 'C', '10.00']]);
    const { text, result } = await generate('LEDGER', previousId);
    expect(result.pageCount).toBeGreaterThan(2);
    expect(text).toContain('(continuación)');
    expect(text).toContain('Viene de');
    // the title of the account shows on its first page and again on each continuation
    expect(text.split('1.1.1.01 · Caja (continuación)').length - 1).toBeGreaterThanOrEqual(1);
    expect(text.split('Viene de').length - 1).toBe(text.split('(continuación)').length - 1);
  });

  it('refuses a second export of the same book while one runs, so the folios never overlap, and lets another book go', async () => {
    for (let i = 1; i <= 120; i++) await book(`${PREVIOUS}-09-${String((i % 27) + 1).padStart(2, '0')}`, [['1.1.1.01', 'D', '10.00'], ['4.1.1.01', 'C', '10.00']]);
    const real = pages.yieldToLoop;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let reached: () => void = () => undefined;
    const running = new Promise<void>((resolve) => (reached = resolve));
    const spy = jest.spyOn(pages, 'yieldToLoop').mockImplementation(async (...args) => {
      reached();
      await gate;
      return real(...args);
    });
    try {
      const first = generate('JOURNAL', previousId);
      await running;
      expect(await codeOf(generate('JOURNAL', previousId))).toBe('LEGAL_BOOK_EXPORT_IN_PROGRESS');
      // another book of the same company is not blocked
      spy.mockImplementation((...args) => real(...args));
      const other = await generate('INVENTORY_BALANCES', previousId);
      expect(other.result.aborted).toBe(false);
      release();
      const done = await first;
      expect(done.result.firstFolio).toBe(1);
      // once it finished, the next export continues after it
      const next = await generate('JOURNAL', previousId);
      expect(next.result.firstFolio).toBe(done.result.lastFolio + 1);
    } finally {
      release();
      spy.mockRestore();
    }
  });

  it('builds the inventory book from one snapshot: an entry posted while it is written changes nothing in it', async () => {
    const real = AccountBalancesService.prototype.sums;
    let injected = false;
    const spy = jest.spyOn(AccountBalancesService.prototype, 'sums').mockImplementation(async function (this: AccountBalancesService, ...args: Parameters<typeof real>) {
      const result = await real.apply(this, args);
      if (!injected) {
        injected = true;
        await book(`${PREVIOUS}-06-11`, [['1.1.1.01', 'D', '5000.00'], ['4.1.1.01', 'C', '5000.00']], 'ADJUSTMENT', 'LATEINVENTORYMARK');
      }
      return result;
    });
    try {
      const { text } = await generate('INVENTORY_BALANCES', previousId);
      expect(injected).toBe(true);
      // cash was 12,500 at the snapshot; the late entry would make it 17,500 and the sales 8,000
      expect(text).toMatch(/12[.,]?500/);
      expect(text).not.toMatch(/17[.,]?500/);
    } finally {
      spy.mockRestore();
    }
    // the entry exists: the next book does include it
    const after = await generate('INVENTORY_BALANCES', previousId);
    expect(after.text).toMatch(/17[.,]?500/);
  });

  it('shows the folios as exhausted instead of suggesting one that cannot be used, and accepts a typed folio to restart', async () => {
    await state.base.legalBookExport.create({
      data: { companyId: state.companyId, fiscalYearId: previousId, book: 'JOURNAL', firstFolio: 999_000, lastFolio: 1_000_000, pageCount: 1_001, draft: false },
    });
    const journal = await summary(previousId, 'JOURNAL');
    expect(journal?.suggestedFirstFolio).toBeNull();
    expect((await summary(previousId, 'LEDGER'))?.suggestedFirstFolio).toBe(1);
    expect(await codeOf(generate('JOURNAL', previousId))).toBe('LEGAL_BOOK_FOLIOS_EXHAUSTED');
    expect(await codeOf(generate('JOURNAL', previousId, 1_000_001))).toBe('INVALID_FOLIO');
    const restarted = await generate('JOURNAL', previousId, 1);
    expect(restarted.result.firstFolio).toBe(1);
  });

  it('drops a client that stopped reading: nothing is recorded and the connection is freed', async () => {
    for (let i = 1; i <= 120; i++) await book(`${PREVIOUS}-09-${String((i % 27) + 1).padStart(2, '0')}`, [['1.1.1.01', 'D', '10.00'], ['4.1.1.01', 'C', '10.00']]);
    const sink = new PassThrough();
    const spy = jest.spyOn(pages, 'yieldToLoop').mockImplementation(async () => {
      throw new pages.ClientStalled('stalled');
    });
    try {
      const result = await accountant().legalBooks.stream('JOURNAL', { fiscalYearId: previousId, firstFolio: 1 }, sink, () => undefined);
      expect(result.aborted).toBe(true);
      // the socket of a stalled client is closed, not left open
      expect(sink.destroyed).toBe(true);
    } finally {
      spy.mockRestore();
    }
    expect(await state.base.legalBookExport.count({ where: { companyId: state.companyId } })).toBe(0);
    // the lock went with the transaction: the same book can be exported at once
    expect((await generate('JOURNAL', previousId, 1)).result.aborted).toBe(false);
  });

  it('drops a client that never takes the last bytes: the export is abandoned, nothing is recorded and the lock is released', async () => {
    const previous = pages.legalBookLimits.stallMs;
    pages.legalBookLimits.stallMs = 150;
    // a sink that accepts nothing: it never calls back, so the file is never delivered
    const sink = new Writable({ highWaterMark: 1, write: () => undefined });
    try {
      const result = await accountant().legalBooks.stream('JOURNAL', { fiscalYearId: previousId, firstFolio: 1 }, sink, () => undefined);
      expect(result.aborted).toBe(true);
      expect(sink.destroyed).toBe(true);
    } finally {
      pages.legalBookLimits.stallMs = previous;
    }
    expect(await state.base.legalBookExport.count({ where: { companyId: state.companyId } })).toBe(0);
    expect((await generate('JOURNAL', previousId, 1)).result.aborted).toBe(false);
  });

  it('audits every export with the folio range', async () => {
    const one = await generate('JOURNAL', previousId, 3);
    await generate('LEDGER', previousId, 1);
    const rows = await state.base.auditLog.findMany({ where: { companyId: state.companyId, action: 'accounting.legal-books.export' }, orderBy: { createdAt: 'asc' } });
    expect(rows).toHaveLength(2);
    expect(rows[0]?.after).toMatchObject({ book: 'JOURNAL', firstFolio: 3, lastFolio: one.result.lastFolio, draft: false });
  });

  it('refuses a folio below 1, an unknown book and an unknown fiscal year, writing nothing', async () => {
    expect(await codeOf(generate('JOURNAL', previousId, 0))).toBe('INVALID_FOLIO');
    expect(await codeOf(generate('JOURNAL', previousId, 1.5))).toBe('INVALID_FOLIO');
    expect(await codeOf(generate('DIARY', previousId))).toBe('LEGAL_BOOK_NOT_FOUND');
    expect(await codeOf(generate('JOURNAL', '00000000-0000-4000-8000-000000000000'))).toBe('FISCAL_YEAR_NOT_FOUND');
    expect(await state.base.legalBookExport.count({ where: { companyId: state.companyId } })).toBe(0);
  });

  it('lists the signature settings that are empty', async () => {
    expect((await accountant().legalBooks.list(previousId)).missingSignatures).toHaveLength(4);
    await fx.setSetting('accounting.signatures.legalRepName', 'Rosa Gerente');
    expect((await accountant().legalBooks.list(previousId)).missingSignatures).toHaveLength(3);
  });

  it("never shows another company's history", async () => {
    await generate('JOURNAL', previousId, 7);
    await fx.provision(state.otherCompanyId);
    const otherYear = await state.base.fiscalYear.create({
      data: { companyId: state.otherCompanyId, year: PREVIOUS, startDate: new Date(`${PREVIOUS}-01-01T00:00:00Z`), endDate: new Date(`${PREVIOUS}-12-31T00:00:00Z`) },
    });
    const other = await fx.accounting(state.cashier, state.otherCompanyId).legalBooks.list(otherYear.id);
    expect(other.books.every((summaryOfBook) => summaryOfBook.history.length === 0)).toBe(true);
    expect(await codeOf(fx.accounting(state.cashier, state.otherCompanyId).legalBooks.list(previousId))).toBe('FISCAL_YEAR_NOT_FOUND');
  });
});
