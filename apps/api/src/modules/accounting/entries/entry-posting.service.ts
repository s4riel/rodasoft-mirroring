import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  entryTotals,
  isBalanced,
  journalEntryMachine,
  laPazToday,
  validateReversalReason,
  type EntryDetail,
  type EntryLineDraft,
  type EntryType,
  type ReverseEntryInput,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AccountingPeriodGuard, type OpenPeriod } from '../../../common/accounting/accounting-period.guard';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { dayOf, isRealDay } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { EntriesService } from './entries.service';
import { assertValidLines, displayNumber, lineRows, lockEntry, type LockedEntry } from './entries.shared';

const asTx = (tx: TenantTransaction) => tx as unknown as Prisma.TransactionClient;

export interface PostHooks {
  /** Runs inside the posting transaction after the entry is locked and found to be a draft, before it is numbered (the opening entry checks its own rules here). */
  before?: (tx: TenantTransaction, entry: LockedEntry, period: OpenPeriod) => Promise<void>;
  /** Runs after the entry is posted, in the same transaction. */
  after?: (tx: TenantTransaction, entry: LockedEntry) => Promise<void>;
}

/**
 * Posting and reversing (HU-CON-10, 11). Both run in one transaction that locks the entry, takes the lock of the accounting month through
 * `AccountingPeriodGuard` and numbers the entry with `next_journal_number`, so a failure anywhere gives the number back and two postings of a
 * type never get the same number or leave a gap.
 */
@Injectable()
export class EntryPostingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly guard: AccountingPeriodGuard,
    private readonly entries: EntriesService,
  ) {}

  async post(id: string, hooks: PostHooks = {}): Promise<EntryDetail> {
    const companyId = this.requireCompany();
    await this.prisma.tenant.$transaction(async (tx) => {
      // the opening entry is posted only by its own service (single one, first of the year, sets the start date)
      if (!hooks.before && !hooks.after && (await lockEntry(tx, companyId, id)).type === 'OPENING') throw accountingErrors.entryTypeNotManual();
      await this.postInTx(tx, companyId, id, hooks, 'accounting.entry.post');
    });
    return this.entries.get(id);
  }

  /** Posts a draft inside the caller's transaction. */
  async postInTx(tx: TenantTransaction, companyId: string, id: string, hooks: PostHooks, action: string): Promise<void> {
    const entry = await lockEntry(tx, companyId, id);
    if (!journalEntryMachine.can(entry.status, 'post')) throw accountingErrors.entryNotDraft();
    const lines = await this.draftLines(tx, id);
    if (lines.length < 2) throw accountingErrors.entryEmpty();
    // the accounts may have changed since the draft was saved: inactive or parent accounts are refused now
    await assertValidLines(tx, lines);
    const totals = entryTotals(lines);
    if (!isBalanced(lines)) throw accountingErrors.entryNotBalanced(totals.debit, totals.credit);

    const day = dayOf(entry.date);
    const period = await this.guard.assertOpen(tx, companyId, this.guard.periodOf(day));
    if (hooks.before) await hooks.before(tx, entry, period);
    const next = journalEntryMachine.next(entry.status, 'post');
    const number = await this.nextNumber(tx, companyId, period.fiscalYear, entry.type);
    await tx.journalEntry.update({
      where: { id },
      data: { status: next, number, fiscalYearId: period.fiscalYearId, period: period.period, total: totals.debit, postedAt: new Date(), postedById: this.cls.get('userId') ?? null },
    });
    await this.audit.log({ action, entity: 'JournalEntry', entityId: id, before: { status: entry.status }, after: { status: next, number, fiscalYear: period.fiscalYear, total: totals.debit } }, asTx(tx));
    if (hooks.after) await hooks.after(tx, entry);
  }

  /** The mirror of a posted entry: opposite sides, dated in an open month, linked both ways; the original becomes `REVERSED`. */
  async reverse(id: string, input: ReverseEntryInput): Promise<EntryDetail> {
    const companyId = this.requireCompany();
    if (validateReversalReason(input.reason)) throw accountingErrors.reversalReasonRequired();
    const day = input.date ?? laPazToday(new Date());
    if (!isRealDay(day)) throw accountingErrors.entryDateInvalid();
    const reason = input.reason.trim();
    const mirrorId = await this.prisma.tenant.$transaction(async (tx) => {
      const original = await lockEntry(tx, companyId, id);
      if (original.status === 'REVERSED') throw accountingErrors.entryAlreadyReversed();
      if (!journalEntryMachine.can(original.status, 'reverse')) throw accountingErrors.entryNotPosted();
      const period = await this.guard.assertOpen(tx, companyId, this.guard.periodOf(day));
      const full = await tx.journalEntry.findFirstOrThrow({ where: { id }, include: { lines: { orderBy: { lineNo: 'asc' } }, fiscalYear: { select: { year: true } } } });
      const originalNumber = displayNumber(full) ?? id;
      const number = await this.nextNumber(tx, companyId, period.fiscalYear, full.type);
      const mirror = await tx.journalEntry.create({
        select: { id: true },
        data: {
          companyId,
          type: full.type,
          date: new Date(`${day}T00:00:00.000Z`),
          period: period.period,
          fiscalYearId: period.fiscalYearId,
          number,
          gloss: `Reversión de ${originalNumber}`.slice(0, 200),
          status: 'POSTED',
          origin: 'MANUAL',
          total: full.total,
          reversalOfId: id,
          reversalReason: reason,
          createdById: this.cls.get('userId') ?? null,
          postedAt: new Date(),
          postedById: this.cls.get('userId') ?? null,
        },
      });
      await tx.journalLine.createMany({
        data: lineRows(
          companyId,
          mirror.id,
          full.lines.map(
            (line): EntryLineDraft => ({
              accountId: line.accountId,
              debit: line.credit.toFixed(2),
              credit: line.debit.toFixed(2),
              currency: line.currency,
              foreignAmount: line.foreignAmount?.toFixed(2) ?? null,
              exchangeRate: line.exchangeRate?.toFixed(4) ?? null,
              partyType: line.partyType,
              partyId: line.partyId,
              costCenterId: line.costCenterId,
              bankAccountId: line.bankAccountId,
              gloss: line.gloss,
            }),
          ),
        ),
      });
      await tx.journalEntry.update({ where: { id }, data: { status: journalEntryMachine.next(original.status, 'reverse') } });
      await this.audit.log(
        { action: 'accounting.entry.reverse', entity: 'JournalEntry', entityId: id, before: { status: original.status }, after: { status: 'REVERSED', reversalId: mirror.id, reversalNumber: number, reason, date: day } },
        asTx(tx),
      );
      return mirror.id;
    });
    return this.entries.get(mirrorId);
  }

  /** The line facts of a draft, as the validation reads them. */
  private async draftLines(tx: TenantTransaction, id: string): Promise<EntryLineDraft[]> {
    const rows = await tx.journalLine.findMany({ where: { entryId: id }, orderBy: { lineNo: 'asc' } });
    return rows.map((line) => ({
      accountId: line.accountId,
      debit: line.debit.toFixed(2),
      credit: line.credit.toFixed(2),
      currency: line.currency,
      foreignAmount: line.foreignAmount?.toFixed(2) ?? null,
      exchangeRate: line.exchangeRate?.toFixed(4) ?? null,
      partyType: line.partyType,
      partyId: line.partyId,
      costCenterId: line.costCenterId,
      bankAccountId: line.bankAccountId,
      gloss: line.gloss,
    }));
  }

  /** The next gap-free number of the type in the fiscal year; it lives and dies with the caller's transaction. */
  private async nextNumber(tx: TenantTransaction, companyId: string, fiscalYear: number, type: EntryType): Promise<number> {
    const [row] = await tx.$queryRaw<{ number: number }[]>`SELECT next_journal_number(${companyId}::uuid, ${fiscalYear}::int, ${type}::text) AS number`;
    return (row as { number: number }).number;
  }

  private requireCompany(): string {
    const id = this.cls.get('companyId');
    if (!id) throw accountingErrors.entryNotFound();
    return id;
  }
}
