import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { entryTotals, entryTypeOf, isBalanced, isCashOrBankRole, settingOrDefault, type PendingReasonCode } from '@rodasoft/domain';
import { PrismaService } from '../common/prisma.service';
import { AccountingFacts } from './accounting-facts';
import { sourceOf, type Prepared, type SourceSpec } from './accounting-events';

export type PostingOutcome =
  | { status: 'POSTED'; entryId: string }
  | { status: 'ALREADY_POSTED'; entryId: string }
  | { status: 'SKIPPED'; reason: string }
  | { status: 'PENDING'; code: PendingReasonCode; detail: string | null };

type Pending = Extract<PostingOutcome, { status: 'PENDING' }>;
type Entry = Extract<Prepared, { kind: 'ENTRY' }>;
type WriteResult = { status: 'POSTED' | 'ALREADY_POSTED'; entryId: string } | { status: 'SKIPPED'; reason: string } | Pending;

const GLOSS_MAX = 200;

/**
 * Writes the automatic journal entries (HU-CON-02). One event becomes at most one entry: the unique key `(company, source type, source id, source event)`
 * makes a repeated or concurrent job a no-op. The entry is built by the pure builders of `libs/domain`; when it cannot be built (a role with no account, a closed
 * month, a missing cost) the event is parked in `pending_postings` with the reason, and `entry.generate` tries it again after somebody fixed the cause.
 * The month is locked with the same advisory lock the API takes, so a posting and a close of the month never interleave.
 */
@Injectable()
export class AccountingPostingService {
  private readonly logger = new Logger(AccountingPostingService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** An outbox event of the accounting queue. */
  async handle(event: string, companyId: string, outboxId: string | null, payload: Record<string, unknown>): Promise<PostingOutcome> {
    const spec = sourceOf(event, payload);
    if (!spec) return { status: 'SKIPPED', reason: 'EVENT_NOT_BOOKED' };
    return this.run(event, spec, companyId, outboxId, payload);
  }

  /** `entry.generate`: builds the entry of a waiting item again with its stored payload. */
  async retry(companyId: string, pendingPostingId: string): Promise<PostingOutcome> {
    const row = await this.prisma.pendingPosting.findFirst({ where: { id: pendingPostingId, companyId } });
    if (!row || row.status !== 'WAITING') return { status: 'SKIPPED', reason: 'NOT_WAITING' };
    const payload = (row.payload ?? {}) as Record<string, unknown>;
    const spec = sourceOf(row.event, payload);
    if (!spec) return { status: 'SKIPPED', reason: 'EVENT_NOT_BOOKED' };
    return this.run(row.event, spec, companyId, row.outboxId, payload);
  }

  private async run(event: string, spec: SourceSpec, companyId: string, outboxId: string | null, payload: Record<string, unknown>): Promise<PostingOutcome> {
    const start = await this.setting(companyId, 'accounting.startDate');
    // a company that never set up its accounting (no chart of accounts) books nothing and parks nothing
    if (!start && !(await this.prisma.account.count({ where: { companyId }, take: 1 }))) return { status: 'SKIPPED', reason: 'NOT_STARTED' };

    const existing = await this.findEntry(companyId, spec);
    if (existing) {
      await this.resolve(companyId, outboxId, existing);
      return { status: 'ALREADY_POSTED', entryId: existing };
    }

    const facts = new AccountingFacts(this.prisma, companyId, await this.setting(companyId, 'accounting.itRate'));
    const prepared = await facts.prepare(event, spec, payload, outboxId);
    if (prepared.kind === 'SKIP') return { status: 'SKIPPED', reason: prepared.reason };
    if (prepared.kind === 'PENDING') return this.park(companyId, event, spec, outboxId, payload, { status: 'PENDING', code: prepared.code, detail: prepared.detail ?? null }, prepared.sourceNumber ?? null, prepared.sourceDate ?? null);
    // until the opening entry is posted the books have not started: the event waits, and posting the opening entry retries it
    if (!start) {
      const parked = await this.park(companyId, event, spec, outboxId, payload, { status: 'PENDING', code: 'OPENING_NOT_POSTED', detail: null }, prepared.sourceNumber, prepared.sourceDate);
      // the opening entry may have been posted while we were parking, after it listed the waiting items: look again once
      return (await this.setting(companyId, 'accounting.startDate')) ? this.run(event, spec, companyId, outboxId, payload) : parked;
    }
    if (prepared.day < start) {
      // a document parked before the opening entry whose day turned out to be earlier than the start date: the opening balances already include it
      await this.dismissBeforeStart(companyId, outboxId);
      return { status: 'SKIPPED', reason: 'BEFORE_START' };
    }

    let result: WriteResult;
    try {
      result = await this.write(companyId, spec, prepared, event, outboxId);
    } catch (error) {
      // another job booked the same document between our check and our insert
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const entryId = await this.findEntry(companyId, spec);
        if (entryId) {
          await this.resolve(companyId, outboxId, entryId);
          return { status: 'ALREADY_POSTED', entryId };
        }
      }
      throw error;
    }
    if (result.status === 'PENDING') return this.park(companyId, event, spec, outboxId, payload, result, prepared.sourceNumber, prepared.sourceDate);
    return result;
  }

  private async write(companyId: string, spec: SourceSpec, prepared: Entry, event: string, outboxId: string | null): Promise<WriteResult> {
    const period = prepared.day.slice(0, 7);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`acct-period:${companyId}`}), hashtext(${period}))`;
      const again = await tx.journalEntry.findFirst({ where: { companyId, sourceType: spec.sourceType, sourceId: spec.sourceId, sourceEvent: spec.sourceEvent }, select: { id: true } });
      if (again) return { status: 'ALREADY_POSTED', entryId: again.id } as const;

      const row = await tx.accountingPeriod.findFirst({ where: { companyId, period }, select: { fiscalYearId: true, status: true, fiscalYear: { select: { year: true } } } });
      if (!row) return { status: 'PENDING', code: 'FISCAL_YEAR_NOT_FOUND', detail: period } as const;
      if (row.status !== 'OPEN') return { status: 'PENDING', code: 'ACCOUNTING_PERIOD_CLOSED', detail: period } as const;

      const mappings = await tx.accountMapping.findMany({ where: { companyId, accountId: { not: null } }, select: { role: true, accountId: true } });
      const byRole = new Map(mappings.map((mapping) => [mapping.role, mapping.accountId as string]));
      const built = prepared.build((role) => byRole.get(role) ?? null);
      if (!built.ok) {
        if (built.problem === 'NOTHING_TO_POST') return { status: 'SKIPPED', reason: 'NOTHING_TO_POST' } as const;
        if (built.problem) return { status: 'PENDING', code: built.problem, detail: null } as const;
        return { status: 'PENDING', code: 'MAPPING_MISSING', detail: built.missingRoles.join(', ') } as const;
      }

      const { lines, gloss } = built.entry;
      const accounts = await tx.account.findMany({
        where: { companyId, id: { in: [...new Set(lines.map((line) => line.accountId))] } },
        select: { id: true, code: true, status: true, isPostable: true, requiresParty: true, requiresCostCenter: true },
      });
      const accountOf = new Map(accounts.map((account) => [account.id, account]));
      for (const line of lines) {
        const account = accountOf.get(line.accountId);
        if (!account || account.status !== 'ACTIVE' || !account.isPostable) return { status: 'PENDING', code: 'ACCOUNT_INACTIVE', detail: account?.code ?? line.accountId } as const;
        if (account.requiresParty && !line.partyId) return { status: 'PENDING', code: 'PARTY_REQUIRED', detail: account.code } as const;
        if (account.requiresCostCenter && !line.costCenterId) return { status: 'PENDING', code: 'COST_CENTER_REQUIRED', detail: account.code } as const;
      }
      if (!isBalanced(lines)) return { status: 'PENDING', code: 'PAYMENTS_MISMATCH', detail: 'UNBALANCED' } as const;

      const moneyAccounts = new Set(mappings.filter((mapping) => isCashOrBankRole(mapping.role) || mapping.role.startsWith('sales.receipts.')).map((mapping) => mapping.accountId as string));
      const type = entryTypeOf(lines, moneyAccounts);
      const [numbered] = await tx.$queryRaw<{ number: number }[]>`SELECT next_journal_number(${companyId}::uuid, ${row.fiscalYear.year}::int, ${type}::text) AS number`;
      const entry = await tx.journalEntry.create({
        select: { id: true },
        data: {
          companyId,
          fiscalYearId: row.fiscalYearId,
          number: (numbered as { number: number }).number,
          type,
          date: new Date(`${prepared.day}T00:00:00.000Z`),
          period,
          gloss: gloss.slice(0, GLOSS_MAX),
          status: 'POSTED',
          origin: 'AUTOMATIC',
          total: entryTotals(lines).debit,
          sourceType: spec.sourceType,
          sourceId: spec.sourceId,
          sourceEvent: spec.sourceEvent,
          outboxId,
          postedAt: new Date(),
        },
      });
      await tx.journalLine.createMany({
        data: lines.map((line, index) => ({
          companyId,
          entryId: entry.id,
          lineNo: index + 1,
          accountId: line.accountId,
          debit: line.debit,
          credit: line.credit,
          currency: line.currency ?? 'BOB',
          foreignAmount: line.foreignAmount ?? null,
          exchangeRate: line.exchangeRate ?? null,
          partyType: line.partyType ?? null,
          partyId: line.partyId ?? null,
          costCenterId: line.costCenterId ?? null,
          bankAccountId: line.bankAccountId ?? null,
          gloss: line.gloss ?? null,
        })),
      });
      if (outboxId) await tx.pendingPosting.updateMany({ where: { companyId, outboxId, status: 'WAITING' }, data: { status: 'RESOLVED', resolvedEntryId: entry.id, resolvedAt: new Date() } });
      this.logger.log(`${event} → entry ${type} ${numbered?.number} (${spec.sourceType} ${spec.sourceId})`);
      return { status: 'POSTED', entryId: entry.id } as const;
    });
  }

  /** The event cannot become an entry yet: it waits in the inbox with the reason, and each new attempt counts. */
  private async park(
    companyId: string,
    event: string,
    spec: SourceSpec,
    outboxId: string | null,
    payload: Record<string, unknown>,
    reason: Pending,
    sourceNumber: string | null,
    sourceDate: Date | null,
  ): Promise<PostingOutcome> {
    if (!outboxId) return reason;
    const now = new Date();
    await this.prisma.pendingPosting.upsert({
      where: { outboxId },
      create: {
        companyId,
        outboxId,
        event,
        payload: payload as Prisma.InputJsonValue,
        sourceType: spec.sourceType,
        sourceId: spec.sourceId,
        sourceNumber,
        sourceDate,
        reasonCode: reason.code,
        reasonDetail: reason.detail,
        lastAttemptAt: now,
      },
      update: { reasonCode: reason.code, reasonDetail: reason.detail, attempts: { increment: 1 }, lastAttemptAt: now, sourceNumber, sourceDate },
    });
    this.logger.warn(`${event} waits: ${reason.code} ${reason.detail ?? ''} (${spec.sourceType} ${spec.sourceId})`);
    return reason;
  }

  private async resolve(companyId: string, outboxId: string | null, entryId: string): Promise<void> {
    if (!outboxId) return;
    await this.prisma.pendingPosting.updateMany({ where: { companyId, outboxId, status: 'WAITING' }, data: { status: 'RESOLVED', resolvedEntryId: entryId, resolvedAt: new Date() } });
  }

  private async dismissBeforeStart(companyId: string, outboxId: string | null): Promise<void> {
    if (!outboxId) return;
    await this.prisma.pendingPosting.updateMany({
      where: { companyId, outboxId, status: 'WAITING' },
      data: { status: 'DISMISSED', dismissedAt: new Date(), dismissReason: 'Anterior a la fecha de inicio de la contabilidad: está incluido en el asiento de apertura.' },
    });
  }

  private async findEntry(companyId: string, spec: SourceSpec): Promise<string | null> {
    return (await this.prisma.journalEntry.findFirst({ where: { companyId, sourceType: spec.sourceType, sourceId: spec.sourceId, sourceEvent: spec.sourceEvent }, select: { id: true } }))?.id ?? null;
  }

  private async setting<K extends 'accounting.startDate' | 'accounting.itRate'>(companyId: string, key: K) {
    const row = await this.prisma.companySetting.findFirst({ where: { companyId, key }, select: { value: true } });
    return settingOrDefault(key, row?.value);
  }
}
