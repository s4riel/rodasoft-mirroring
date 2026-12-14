import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  accountingPeriodActions,
  accountingPeriodMachine,
  canReopenPeriod,
  laPazToday,
  monthCloseChecklist,
  nextVatPeriod,
  previousVatPeriod,
  validateCloseReason,
  vatBookPeriod,
  type MonthCloseChecklist,
  type MonthCloseDetail,
  type BanksReconciledFacts,
  type MonthCloseFacts,
  type MonthCloseSettings,
  type MonthCloseListResponse,
  type MonthCloseRow,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AccountingPeriodGuard } from '../../../common/accounting/accounting-period.guard';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { MembershipService } from '../../access/membership.service';
import { loadUserNames } from '../../crm/crm-user-names';
import { dayStart, nextDayStart } from '../../inventory/business-days';
import { dayOf } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { depreciationFacts } from '../fixed-assets/fixed-assets.shared';

/** Serialises the closes and reopens of a company (a month's rules look at its neighbours). Never a real period. */
const ALL_PERIODS = '*';
const PARKED_REASON = 'ACCOUNTING_PERIOD_CLOSED';
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

const asTx = (tx: TenantTransaction) => tx as unknown as Prisma.TransactionClient;
type Db = Pick<PrismaService['tenant'], 'accountingPeriod' | 'journalEntry' | 'pendingPosting' | 'vatPeriod' | 'invoice' | 'purchaseBookEntry' | 'paymentAccount' | 'bankReconciliation' | 'fixedAsset' | 'depreciationRun' | '$queryRaw'>;

/**
 * The monthly accounting close (HU-CON-06). Closing and reopening take the company-wide lock first and the period lock second, the same
 * `acct-period:` lock the guard and the worker use, so a posting and a close of the same month never interleave.
 */
@Injectable()
export class ClosingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly guard: AccountingPeriodGuard,
    private readonly outbox: OutboxService,
    private readonly settings: SettingsService,
    private readonly membership: MembershipService,
  ) {}

  /** The two settings that turn a warning of the checklist into a blocker. */
  private async closeSettings(): Promise<MonthCloseSettings> {
    const [closeRequiresVatPeriod, closeRequiresBankReconciliation, closeRequiresDepreciation] = await Promise.all([
      this.settings.get('accounting.closeRequiresVatPeriod'),
      this.settings.get('accounting.closeRequiresBankReconciliation'),
      this.settings.get('accounting.closeRequiresDepreciation'),
    ]);
    return { closeRequiresVatPeriod, closeRequiresBankReconciliation, closeRequiresDepreciation };
  }

  /** `GET accounting/closings`: the 12 months of a fiscal year (the current one by default). */
  async list(fiscalYearId?: string, now = new Date()): Promise<MonthCloseListResponse> {
    const year = await this.pickYear(fiscalYearId, now);
    const periods = await this.prisma.tenant.accountingPeriod.findMany({ where: { fiscalYearId: year.id }, orderBy: { period: 'asc' } });
    const [facts, names, permissions, requires, parked] = await Promise.all([
      this.factsFor(this.prisma.tenant, periods.map((row) => row.period)),
      loadUserNames(this.prisma, periods.flatMap((row) => [row.closedById, row.reopenedById])),
      this.permissions(),
      this.closeSettings(),
      this.parkedCounts(this.prisma.tenant, periods.map((row) => row.period)),
    ]);
    const today = laPazToday(now);
    const items = periods.map((row): MonthCloseRow => {
      const checklist = row.status === 'OPEN' ? monthCloseChecklist(facts.get(row.period) as MonthCloseFacts, requires, today) : null;
      return {
        period: row.period,
        status: row.status,
        closedAt: row.closedAt?.toISOString() ?? null,
        closedByName: row.closedById ? (names.get(row.closedById) ?? null) : null,
        reopenedAt: row.reopenedAt?.toISOString() ?? null,
        reopenedByName: row.reopenedById ? (names.get(row.reopenedById) ?? null) : null,
        reopenReason: row.reopenReason,
        blockerCount: checklist?.blockers.length ?? 0,
        warningCount: checklist?.warnings.length ?? 0,
        waitingCount: row.status === 'CLOSED' ? (parked.get(row.period) ?? 0) : 0,
        updatedAt: row.updatedAt.toISOString(),
        actions: accountingPeriodActions(row.status, permissions),
      };
    });
    return { fiscalYearId: year.id, year: year.year, fiscalYearStatus: year.status, items };
  }

  /** `GET accounting/closings/:period`: the month with its checklist. */
  async detail(period: string, now = new Date()): Promise<MonthCloseDetail> {
    this.requirePeriod(period);
    const row = await this.prisma.tenant.accountingPeriod.findFirst({ where: { period } });
    if (!row) throw accountingErrors.fiscalYearNotFound();
    const [facts, names, permissions, requires, parked] = await Promise.all([
      this.factsFor(this.prisma.tenant, [period]),
      loadUserNames(this.prisma, [row.closedById, row.reopenedById]),
      this.permissions(),
      this.closeSettings(),
      this.parkedCounts(this.prisma.tenant, [period]),
    ]);
    const checklist = monthCloseChecklist(facts.get(period) as MonthCloseFacts, requires, laPazToday(now));
    return {
      period,
      status: row.status,
      closedAt: row.closedAt?.toISOString() ?? null,
      closedByName: row.closedById ? (names.get(row.closedById) ?? null) : null,
      reopenedAt: row.reopenedAt?.toISOString() ?? null,
      reopenedByName: row.reopenedById ? (names.get(row.reopenedById) ?? null) : null,
      reopenReason: row.reopenReason,
      blockerCount: row.status === 'OPEN' ? checklist.blockers.length : 0,
      warningCount: row.status === 'OPEN' ? checklist.warnings.length : 0,
      waitingCount: row.status === 'CLOSED' ? (parked.get(period) ?? 0) : 0,
      updatedAt: row.updatedAt.toISOString(),
      actions: accountingPeriodActions(row.status, permissions),
      checklist,
    };
  }

  /** Closes the month: the checklist is evaluated again under the locks. */
  async close(period: string, expectedUpdatedAt: string, now = new Date()): Promise<MonthCloseDetail> {
    this.requirePeriod(period);
    const companyId = this.company();
    const userId = this.cls.get('userId') ?? null;
    const requires = await this.closeSettings();
    await this.prisma.tenant.$transaction(async (tx) => {
      await this.guard.lock(tx, companyId, ALL_PERIODS);
      await this.guard.lock(tx, companyId, period);
      const row = await tx.accountingPeriod.findFirst({ where: { period } });
      if (!row) throw accountingErrors.fiscalYearNotFound();
      if (row.status !== 'OPEN') throw accountingErrors.periodAlreadyClosed(period);
      if (row.updatedAt.toISOString() !== expectedUpdatedAt) throw accountingErrors.periodModified();
      const facts = (await this.factsFor(tx, [period])).get(period) as MonthCloseFacts;
      const checklist = monthCloseChecklist(facts, requires, laPazToday(now));
      if (!checklist.canClose) throw accountingErrors.closeBlocked(checklist.blockers);
      const next = accountingPeriodMachine.next(row.status, 'close');
      await tx.accountingPeriod.update({ where: { id: row.id }, data: { status: next, closedAt: new Date(), closedById: userId } });
      await this.audit.log(
        { action: 'accounting.period.close', entity: 'AccountingPeriod', entityId: row.id, before: { status: row.status }, after: { status: next, period, warnings: checklist.warnings, checklist: snapshot(checklist) } },
        asTx(tx),
      );
    });
    return this.detail(period, now);
  }

  /** Reopens a closed month with a reason, and asks the worker again for the events that waited for it. */
  async reopen(period: string, reason: string, expectedUpdatedAt: string, now = new Date()): Promise<MonthCloseDetail> {
    this.requirePeriod(period);
    const [error] = validateCloseReason(reason);
    if (error) throw accountingErrors.closeReason(error);
    const text = reason.trim();
    const companyId = this.company();
    const userId = this.cls.get('userId') ?? null;
    await this.prisma.tenant.$transaction(async (tx) => {
      await this.guard.lock(tx, companyId, ALL_PERIODS);
      await this.guard.lock(tx, companyId, period);
      const row = await tx.accountingPeriod.findFirst({ where: { period }, include: { fiscalYear: { select: { status: true } } } });
      if (!row) throw accountingErrors.fiscalYearNotFound();
      if (row.updatedAt.toISOString() !== expectedUpdatedAt) throw accountingErrors.periodModified();
      const nextPeriod = nextVatPeriod(period);
      const following = await tx.accountingPeriod.findFirst({ where: { period: nextPeriod }, select: { status: true } });
      const refusal = canReopenPeriod(row.status, following?.status ?? null, row.fiscalYear.status);
      if (refusal === 'NOT_CLOSED') throw accountingErrors.periodNotClosed(period);
      if (refusal === 'FISCAL_YEAR_CLOSED') throw accountingErrors.fiscalYearClosed();
      if (refusal === 'NEXT_PERIOD_CLOSED') throw accountingErrors.nextPeriodClosed(nextPeriod);
      const next = accountingPeriodMachine.next(row.status, 'reopen');
      await tx.accountingPeriod.update({
        where: { id: row.id },
        data: { status: next, closedAt: null, closedById: null, reopenedAt: new Date(), reopenedById: userId, reopenReason: text },
      });
      const republished = await this.retryParked(tx, period);
      await this.audit.log(
        { action: 'accounting.period.reopen', entity: 'AccountingPeriod', entityId: row.id, before: { status: row.status, closedAt: row.closedAt?.toISOString() }, after: { status: next, period, reason: text, republished } },
        asTx(tx),
      );
    });
    return this.detail(period, now);
  }

  // ── helpers ──

  /** The events the closed month parked: the worker builds their entries now that it is open (the pattern of `OPENING_NOT_POSTED`). */
  private async retryParked(tx: TenantTransaction, period: string): Promise<number> {
    const days = vatBookPeriod(period) as NonNullable<ReturnType<typeof vatBookPeriod>>;
    const waiting = await tx.pendingPosting.findMany({
      where: { status: 'WAITING', reasonCode: PARKED_REASON, sourceDate: { gte: new Date(`${days.firstDay}T00:00:00.000Z`), lte: new Date(`${days.lastDay}T00:00:00.000Z`) } },
      select: { id: true, attempts: true },
    });
    for (const item of waiting) {
      await this.outbox.publish('entry.generate', { pendingPostingId: item.id }, { tx, idempotencyKey: `entry-generate:${item.id}:${item.attempts}` });
    }
    return waiting.length;
  }

  /** The facts of each period, in a handful of grouped queries (never one round trip per month). */
  private async factsFor(db: Db, periods: string[]): Promise<Map<string, MonthCloseFacts>> {
    const companyId = this.company();
    if (periods.length === 0) return new Map();
    const sorted = [...periods].sort();
    const first = vatBookPeriod(sorted[0]) as NonNullable<ReturnType<typeof vatBookPeriod>>;
    const last = vatBookPeriod(sorted[sorted.length - 1]) as NonNullable<ReturnType<typeof vatBookPeriod>>;
    const wanted = [...new Set([...periods, ...periods.map(previousVatPeriod)])];
    const [rows, startDate, waiting, drafts, vat, invoices, purchases, bankStarts, bankClosed, depreciation] = await Promise.all([
      db.accountingPeriod.findMany({ where: { period: { in: wanted } }, select: { period: true, status: true, endDate: true } }),
      this.settings.get('accounting.startDate', db as never),
      db.pendingPosting.groupBy({
        by: ['sourceDate'],
        where: { status: 'WAITING', sourceDate: { gte: new Date(`${first.firstDay}T00:00:00.000Z`), lte: new Date(`${last.lastDay}T00:00:00.000Z`) } },
        _count: { _all: true },
      }),
      db.journalEntry.groupBy({ by: ['period'], where: { status: 'DRAFT', period: { in: periods } }, _count: { _all: true } }),
      db.vatPeriod.findMany({ where: { period: { in: periods } }, select: { period: true, status: true } }),
      db.$queryRaw<{ period: string; count: number }[]>`
        SELECT to_char(issued_at AT TIME ZONE 'America/La_Paz', 'YYYY-MM') AS period, COUNT(*)::int AS count
        FROM invoices
        WHERE company_id = ${companyId}::uuid AND status IN ('VALID', 'CANCELLATION_PENDING') AND issued_at IS NOT NULL AND number IS NOT NULL AND cuf IS NOT NULL
          AND issued_at >= ${dayStart(first.firstDay)} AND issued_at < ${nextDayStart(last.lastDay)}
        GROUP BY 1`,
      db.purchaseBookEntry.groupBy({ by: ['period'], where: { status: 'VALID', period: { in: periods } }, _count: { _all: true } }),
      db.paymentAccount.findMany({ where: { status: 'ACTIVE', reconcileFrom: { not: null } }, select: { id: true, reconcileFrom: true } }),
      db.bankReconciliation.findMany({ where: { period: { in: periods }, status: 'CLOSED' }, select: { period: true, bankAccountId: true } }),
      depreciationFacts(db, periods),
    ]);
    const byPeriod = new Map(rows.map((row) => [row.period, row]));
    const waitingBy = new Map<string, number>();
    for (const group of waiting) {
      if (!group.sourceDate) continue;
      const key = dayOf(group.sourceDate).slice(0, 7);
      waitingBy.set(key, (waitingBy.get(key) ?? 0) + group._count._all);
    }
    const draftBy = new Map(drafts.map((group) => [group.period, group._count._all]));
    const vatBy = new Map(vat.map((row) => [row.period, row.status]));
    const documentsBy = new Map<string, number>();
    for (const row of invoices) documentsBy.set(row.period, (documentsBy.get(row.period) ?? 0) + row.count);
    for (const group of purchases) documentsBy.set(group.period, (documentsBy.get(group.period) ?? 0) + group._count._all);
    const result = new Map<string, MonthCloseFacts>();
    for (const period of periods) {
      const row = byPeriod.get(period);
      const previous = byPeriod.get(previousVatPeriod(period));
      result.set(period, {
        period,
        status: row?.status ?? 'OPEN',
        endDate: row ? dayOf(row.endDate) : (vatBookPeriod(period)?.lastDay ?? ''),
        previous: previous ? { status: previous.status, endDate: dayOf(previous.endDate) } : null,
        startDate,
        waitingCount: waitingBy.get(period) ?? 0,
        draftCount: draftBy.get(period) ?? 0,
        vatStatus: vatBy.get(period) ?? null,
        vatDocumentCount: documentsBy.get(period) ?? 0,
        banks: this.banksFacts(period, bankStarts, bankClosed),
        depreciation: depreciation.get(period) ?? null,
      });
    }
    return result;
  }

  /** The active bank accounts that started reconciling on or before the month, and how many of them have the month closed. */
  private banksFacts(period: string, starts: { id: string; reconcileFrom: Date | null }[], closed: { period: string; bankAccountId: string }[]): BanksReconciledFacts {
    const end = vatBookPeriod(period)?.lastDay ?? '';
    const started = starts.filter((account) => account.reconcileFrom && dayOf(account.reconcileFrom) <= end).map((account) => account.id);
    const done = new Set(closed.filter((row) => row.period === period).map((row) => row.bankAccountId));
    return { started: started.length, reconciled: started.filter((id) => done.has(id)).length };
  }

  /** Events of a closed month parked as `ACCOUNTING_PERIOD_CLOSED`, per month. */
  private async parkedCounts(db: Db, periods: string[]): Promise<Map<string, number>> {
    const groups = await db.pendingPosting.groupBy({ by: ['sourceDate'], where: { status: 'WAITING', reasonCode: PARKED_REASON, sourceDate: { not: null } }, _count: { _all: true } });
    const wanted = new Set(periods);
    const result = new Map<string, number>();
    for (const group of groups) {
      const key = dayOf(group.sourceDate as Date).slice(0, 7);
      if (wanted.has(key)) result.set(key, (result.get(key) ?? 0) + group._count._all);
    }
    return result;
  }

  private async pickYear(fiscalYearId: string | undefined, now: Date): Promise<{ id: string; year: number; status: 'OPEN' | 'CLOSED' }> {
    const select = { id: true, year: true, status: true } as const;
    if (fiscalYearId) {
      const found = await this.prisma.tenant.fiscalYear.findFirst({ where: { id: fiscalYearId }, select });
      if (!found) throw accountingErrors.fiscalYearNotFound();
      return found;
    }
    const today = new Date(`${laPazToday(now)}T00:00:00.000Z`);
    const current = await this.prisma.tenant.fiscalYear.findFirst({ where: { startDate: { lte: today }, endDate: { gte: today } }, select });
    const found = current ?? (await this.prisma.tenant.fiscalYear.findFirst({ orderBy: { year: 'desc' }, select }));
    if (!found) throw accountingErrors.fiscalYearNotFound();
    return found;
  }

  private requirePeriod(period: string): void {
    if (!PERIOD.test(period)) throw accountingErrors.periodInvalid();
  }

  private company(): string {
    const id = this.cls.get('companyId');
    if (!id) throw new Error('No company in the request context');
    return id;
  }

  private async permissions(): Promise<Set<string>> {
    const membershipId = this.cls.get('membershipId');
    return membershipId ? this.membership.permissions(membershipId) : new Set<string>();
  }
}

/** What the audit record keeps of the checklist: the state of each item. */
function snapshot(checklist: MonthCloseChecklist): Record<string, { state: string; count: number }> {
  return Object.fromEntries(checklist.items.map((item) => [item.key, { state: item.state, count: item.count }]));
}
