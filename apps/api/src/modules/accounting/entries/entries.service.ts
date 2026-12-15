import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  Decimal,
  keysetAfter,
  toCursorPage,
  type CursorPage,
  MANUAL_ENTRY_TYPES,
  journalEntryMachine,
  laPazToday,
  type EntryDetail,
  type EntryLineItem,
  type EntryListItem,
  type EntryListQuery,
  type EntryListResponse,
  type EntrySource,
  type PartyOption,
  type SaveEntryInput,
  type VoidEntryInput,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { keysetRequestOf } from '../../../common/pagination/keyset-request';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { loadUserNames } from '../../crm/crm-user-names';
import { dayOf, isRealDay } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { asDate, assertValidLines, displayNumber, lineRows, lockEntry, normalizeLine, sumDebit } from './entries.shared';
import { EntrySourcesService, sourceKey } from './entry-sources.service';

const PAGE_SIZE_DEFAULT = 50;
const PAGE_SIZE_MAX = 200;
const asTx = (tx: TenantTransaction) => tx as unknown as Prisma.TransactionClient;

const ENTRY_WITH_YEAR = { fiscalYear: { select: { year: true } } } satisfies Prisma.JournalEntryInclude;

/** Vouchers: the journal book, the editor of a manual voucher and its copy and void (HU-CON-10, 11, 12). Posting and reversing live in `EntryPostingService`. */
@Injectable()
export class EntriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly sources: EntrySourcesService,
  ) {}

  // ── Journal book (HU-CON-12) ──

  /** Customers and suppliers that match the text, for the third-party cell of a voucher line. */
  async parties(q: string | undefined): Promise<PartyOption[]> {
    const text = (q ?? '').trim();
    const [customers, suppliers] = await Promise.all([
      this.prisma.tenant.customer.findMany({
        where: text ? { OR: [{ name: { contains: text, mode: 'insensitive' } }, { documentNumber: { contains: text } }] } : {},
        select: { id: true, name: true, documentNumber: true },
        orderBy: { name: 'asc' },
        take: 100,
      }),
      this.prisma.tenant.supplier.findMany({
        where: text ? { OR: [{ name: { contains: text, mode: 'insensitive' } }, { nit: { contains: text } }] } : {},
        select: { id: true, name: true, nit: true },
        orderBy: { name: 'asc' },
        take: 100,
      }),
    ]);
    return [
      ...customers.map((row): PartyOption => ({ type: 'CUSTOMER', id: row.id, name: row.name, document: row.documentNumber })),
      ...suppliers.map((row): PartyOption => ({ type: 'SUPPLIER', id: row.id, name: row.name, document: row.nit })),
    ];
  }

  /** The entries that match the filters, newest first, with the totals of every match (not only of the page). */
  async list(query: EntryListQuery & { keyset?: undefined; cursor?: undefined }): Promise<EntryListResponse>;
  async list(query: EntryListQuery & { keyset?: boolean; cursor?: string; limit?: number }): Promise<EntryListResponse | CursorPage<EntryListItem>>;
  async list(query: EntryListQuery & { keyset?: boolean; cursor?: string; limit?: number }): Promise<EntryListResponse | CursorPage<EntryListItem>> {
    const where = this.where(query);
    const keyset = keysetRequestOf(query);
    if (keyset) {
      // cursor mode: ordered by (date, id) so the page resumes right after the last voucher; no count and no totals
      const rows = await this.prisma.tenant.journalEntry.findMany({
        where: keyset.after ? { AND: [where, keysetAfter('date', keyset.after) as Prisma.JournalEntryWhereInput] } : where,
        include: ENTRY_WITH_YEAR,
        orderBy: [{ date: 'desc' }, { id: 'desc' }],
        take: keyset.limit + 1,
      });
      const page = rows.slice(0, keyset.limit);
      const sources = await this.sources.resolve(page.filter((row) => row.sourceType && row.sourceId).map((row) => ({ type: row.sourceType as string, id: row.sourceId as string })));
      return toCursorPage(rows, keyset.limit, (row) => this.listItem(row, sources), (row) => ({ at: row.date, id: row.id }));
    }
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(PAGE_SIZE_MAX, Math.max(1, query.pageSize ?? PAGE_SIZE_DEFAULT));
    const [total, rows, sums] = await Promise.all([
      this.prisma.tenant.journalEntry.count({ where }),
      this.prisma.tenant.journalEntry.findMany({
        where,
        include: ENTRY_WITH_YEAR,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      // the totals count what is booked: a draft or a voided voucher is not in the books yet
      this.prisma.tenant.journalLine.aggregate({ where: { entry: { AND: [where, { status: { in: ['POSTED', 'REVERSED'] } }] } }, _sum: { debit: true, credit: true } }),
    ]);
    const sources = await this.sources.resolve(rows.filter((row) => row.sourceType && row.sourceId).map((row) => ({ type: row.sourceType as string, id: row.sourceId as string })));
    return {
      items: rows.map((row) => this.listItem(row, sources)),
      total,
      page,
      pageSize,
      totals: { debit: (sums._sum.debit ?? new Prisma.Decimal(0)).toFixed(2), credit: (sums._sum.credit ?? new Prisma.Decimal(0)).toFixed(2) },
    };
  }

  /** Every entry that matches the filters (no paging), for the export. */
  async listAll(query: EntryListQuery): Promise<EntryDetail[]> {
    const rows = await this.prisma.tenant.journalEntry.findMany({
      where: this.where(query),
      select: { id: true },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: 20_000,
    });
    const details: EntryDetail[] = [];
    for (const row of rows) details.push(await this.get(row.id));
    return details;
  }

  async get(id: string): Promise<EntryDetail> {
    const row = await this.prisma.tenant.journalEntry.findFirst({
      where: { id },
      include: {
        ...ENTRY_WITH_YEAR,
        lines: { orderBy: { lineNo: 'asc' }, include: { account: { select: { code: true, name: true } }, costCenter: { select: { name: true } }, bankAccount: { select: { name: true } } } },
        attachments: { orderBy: { createdAt: 'asc' } },
        reversalOf: { select: { id: true, type: true, number: true, fiscalYear: { select: { year: true } } } },
        reversals: { select: { id: true, type: true, number: true, fiscalYear: { select: { year: true } } }, take: 1 },
      },
    });
    if (!row) throw accountingErrors.entryNotFound();
    const [users, sources, parties] = await Promise.all([
      loadUserNames(this.prisma, [row.createdById, row.postedById]),
      row.sourceType && row.sourceId ? this.sources.resolve([{ type: row.sourceType, id: row.sourceId }]) : new Map(),
      this.partyNames(row.lines.map((line) => ({ type: line.partyType, id: line.partyId }))),
    ]);
    const lines: EntryLineItem[] = row.lines.map((line) => ({
      lineNo: line.lineNo,
      accountId: line.accountId,
      accountCode: line.account.code,
      accountName: line.account.name,
      debit: line.debit.toFixed(2),
      credit: line.credit.toFixed(2),
      currency: line.currency,
      foreignAmount: line.foreignAmount?.toFixed(2) ?? null,
      exchangeRate: line.exchangeRate?.toFixed(4) ?? null,
      partyType: line.partyType,
      partyId: line.partyId,
      partyName: line.partyId ? (parties.get(line.partyId) ?? null) : null,
      costCenterId: line.costCenterId,
      costCenterName: line.costCenter?.name ?? null,
      bankAccountId: line.bankAccountId,
      bankAccountName: line.bankAccount?.name ?? null,
      gloss: line.gloss,
    }));
    const debit = lines.reduce((acc, line) => acc.add(Decimal.of(line.debit)), Decimal.zero());
    const credit = lines.reduce((acc, line) => acc.add(Decimal.of(line.credit)), Decimal.zero());
    const reversal = row.reversals[0];
    return {
      ...this.listItem(row, sources),
      period: row.period,
      fiscalYear: row.fiscalYear?.year ?? null,
      lines,
      totals: { debit: debit.toString(), credit: credit.toString(), difference: debit.sub(credit).toString() },
      attachments: row.attachments.map((file) => ({ id: file.id, name: file.name, mimeType: file.mimeType, sizeBytes: file.sizeBytes, uploadedAt: file.createdAt.toISOString() })),
      reversalOf: row.reversalOf ? { id: row.reversalOf.id, number: displayNumber(row.reversalOf) } : null,
      reversedBy: reversal ? { id: reversal.id, number: displayNumber(reversal) } : null,
      reversalReason: row.reversalReason,
      voidReason: row.voidReason,
      createdByName: row.createdById ? (users.get(row.createdById) ?? null) : null,
      postedByName: row.postedById ? (users.get(row.postedById) ?? null) : null,
      postedAt: row.postedAt?.toISOString() ?? null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  // ── Editor (HU-CON-10) ──

  /** Saves a draft; it can be incomplete and unbalanced, but every line it has must be valid. */
  async create(input: SaveEntryInput): Promise<EntryDetail> {
    const companyId = this.requireCompany();
    this.assertInput(input);
    const lines = input.lines.map(normalizeLine);
    const id = await this.prisma.tenant.$transaction(async (tx) => {
      await assertValidLines(tx, lines);
      const period = input.date.slice(0, 7);
      const created = await tx.journalEntry.create({
        select: { id: true },
        data: {
          companyId,
          type: input.type,
          date: asDate(input.date),
          period,
          gloss: input.gloss.trim(),
          origin: 'MANUAL',
          total: sumDebit(lines),
          createdById: this.cls.get('userId') ?? null,
          fiscalYearId: await this.fiscalYearIdOf(tx, period),
        },
      });
      await tx.journalLine.createMany({ data: lineRows(companyId, created.id, lines) });
      await this.audit.log({ action: 'accounting.entry.create', entity: 'JournalEntry', entityId: created.id, after: { type: input.type, date: input.date, lines: lines.length } }, asTx(tx));
      return created.id;
    });
    return this.get(id);
  }

  /** Replaces the header and the lines of a draft. A posted entry is read-only (Código de Comercio): it is corrected by reversing it. */
  async update(id: string, input: SaveEntryInput): Promise<EntryDetail> {
    const companyId = this.requireCompany();
    this.assertInput(input);
    if (!input.expectedUpdatedAt) throw accountingErrors.expectedVersionRequired();
    const lines = input.lines.map(normalizeLine);
    await this.prisma.tenant.$transaction(async (tx) => {
      const entry = await lockEntry(tx, companyId, id);
      if (entry.status !== 'DRAFT') throw accountingErrors.entryNotEditable();
      if (entry.type === 'OPENING') throw accountingErrors.entryTypeNotManual();
      if (entry.updatedAt.getTime() !== new Date(input.expectedUpdatedAt as string).getTime()) throw accountingErrors.staleUpdate();
      await assertValidLines(tx, lines);
      const period = input.date.slice(0, 7);
      await tx.journalLine.deleteMany({ where: { entryId: id } });
      await tx.journalEntry.update({
        where: { id },
        data: { type: input.type, date: asDate(input.date), period, gloss: input.gloss.trim(), total: sumDebit(lines), fiscalYearId: await this.fiscalYearIdOf(tx, period) },
      });
      await tx.journalLine.createMany({ data: lineRows(companyId, id, lines) });
      await this.audit.log(
        { action: 'accounting.entry.update', entity: 'JournalEntry', entityId: id, before: { date: dayOf(entry.date), gloss: entry.gloss }, after: { type: input.type, date: input.date, lines: lines.length } },
        asTx(tx),
      );
    });
    return this.get(id);
  }

  /** A new draft with the lines of any entry, dated today; no attachments and no source (HU-CON-11). */
  async copy(id: string): Promise<EntryDetail> {
    const companyId = this.requireCompany();
    const source = await this.prisma.tenant.journalEntry.findFirst({ where: { id }, include: { lines: { orderBy: { lineNo: 'asc' } } } });
    if (!source) throw accountingErrors.entryNotFound();
    const today = laPazToday(new Date());
    const copyId = await this.prisma.tenant.$transaction(async (tx) => {
      const period = today.slice(0, 7);
      const created = await tx.journalEntry.create({
        select: { id: true },
        data: {
          companyId,
          // an opening or closing entry is made once: its copy is an adjustment the person can still change
          type: (MANUAL_ENTRY_TYPES as readonly string[]).includes(source.type) ? source.type : 'TRANSFER',
          date: asDate(today),
          period,
          gloss: source.gloss,
          origin: 'MANUAL',
          total: source.total,
          createdById: this.cls.get('userId') ?? null,
          fiscalYearId: await this.fiscalYearIdOf(tx, period),
        },
      });
      await tx.journalLine.createMany({
        data: source.lines.map((line) => ({
          companyId,
          entryId: created.id,
          lineNo: line.lineNo,
          accountId: line.accountId,
          debit: line.debit,
          credit: line.credit,
          currency: line.currency,
          foreignAmount: line.foreignAmount,
          exchangeRate: line.exchangeRate,
          partyType: line.partyType,
          partyId: line.partyId,
          costCenterId: line.costCenterId,
          bankAccountId: line.bankAccountId,
          gloss: line.gloss,
        })),
      });
      await this.audit.log({ action: 'accounting.entry.copy', entity: 'JournalEntry', entityId: created.id, after: { copiedFrom: id } }, asTx(tx));
      return created.id;
    });
    return this.get(copyId);
  }

  /** A draft becomes `VOID`: it keeps its row (nothing is deleted) but leaves the books. */
  async void(id: string, input: VoidEntryInput): Promise<EntryDetail> {
    const companyId = this.requireCompany();
    await this.prisma.tenant.$transaction(async (tx) => {
      const entry = await lockEntry(tx, companyId, id);
      if (!journalEntryMachine.can(entry.status, 'void')) throw accountingErrors.entryNotDraft();
      const next = journalEntryMachine.next(entry.status, 'void');
      await tx.journalEntry.update({ where: { id }, data: { status: next, voidReason: input.reason?.trim() || null, voidedAt: new Date(), voidedById: this.cls.get('userId') ?? null } });
      await this.audit.log({ action: 'accounting.entry.void', entity: 'JournalEntry', entityId: id, before: { status: entry.status }, after: { status: next, reason: input.reason?.trim() ?? null } }, asTx(tx));
    });
    return this.get(id);
  }

  // ── helpers ──

  private requireCompany(): string {
    const id = this.cls.get('companyId');
    if (!id) throw accountingErrors.entryNotFound();
    return id;
  }

  private assertInput(input: SaveEntryInput): void {
    if (!(MANUAL_ENTRY_TYPES as readonly string[]).includes(input.type)) throw accountingErrors.entryTypeNotManual();
    if (!isRealDay(input.date)) throw accountingErrors.entryDateInvalid();
  }

  /** The fiscal year of the month, when there is one: a draft may be written before it exists, posting needs it. */
  private async fiscalYearIdOf(tx: TenantTransaction, period: string): Promise<string | null> {
    return (await tx.accountingPeriod.findFirst({ where: { period }, select: { fiscalYearId: true } }))?.fiscalYearId ?? null;
  }

  private where(query: EntryListQuery): Prisma.JournalEntryWhereInput {
    const and: Prisma.JournalEntryWhereInput[] = [];
    if (query.from) and.push({ date: { gte: asDate(query.from) } });
    if (query.to) and.push({ date: { lte: asDate(query.to) } });
    if (query.type) and.push({ type: query.type });
    if (query.status) and.push({ status: query.status });
    if (query.origin) and.push({ origin: query.origin });
    if (query.accountId) and.push({ lines: { some: { accountId: query.accountId } } });
    if (query.partyId) and.push({ lines: { some: { partyId: query.partyId, ...(query.partyType ? { partyType: query.partyType } : {}) } } });
    else if (query.partyType) and.push({ lines: { some: { partyType: query.partyType } } });
    return and.length ? { AND: and } : {};
  }

  private listItem(
    row: { id: string; number: number | null; type: EntryListItem['type']; date: Date; gloss: string; origin: EntryListItem['origin']; status: EntryListItem['status']; total: Prisma.Decimal; sourceType: string | null; sourceId: string | null; fiscalYear: { year: number } | null },
    sources: Map<string, EntrySource>,
  ): EntryListItem {
    return {
      id: row.id,
      number: displayNumber(row),
      type: row.type,
      date: dayOf(row.date),
      gloss: row.gloss,
      origin: row.origin,
      status: row.status,
      total: row.total.toFixed(2),
      source: row.sourceType && row.sourceId ? (sources.get(sourceKey({ type: row.sourceType, id: row.sourceId })) ?? null) : null,
    };
  }

  private async partyNames(refs: readonly { type: string | null; id: string | null }[]): Promise<Map<string, string>> {
    const ids = (type: string) => [...new Set(refs.filter((ref) => ref.type === type && ref.id).map((ref) => ref.id as string))];
    const customers = ids('CUSTOMER');
    const suppliers = ids('SUPPLIER');
    const [foundCustomers, foundSuppliers] = await Promise.all([
      customers.length ? this.prisma.tenant.customer.findMany({ where: { id: { in: customers } }, select: { id: true, name: true } }) : [],
      suppliers.length ? this.prisma.tenant.supplier.findMany({ where: { id: { in: suppliers } }, select: { id: true, name: true } }) : [],
    ]);
    return new Map([...foundCustomers, ...foundSuppliers].map((row) => [row.id, row.name]));
  }
}
