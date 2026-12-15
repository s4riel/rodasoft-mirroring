import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  YEAR_CLOSE_SOURCE_TYPE,
  fiscalYearMachine,
  fiscalYearRange,
  formatEntryNumber,
  validateCloseReason,
  yearCloseActions,
  yearCloseChecklist,
  yearCloseEvent,
  yearClosingEntries,
  type EntryLineDraft,
  type YearCloseAccount,
  type YearCloseBuild,
  type YearCloseDetail,
  type YearCloseEntryDraft,
  type YearCloseEntryRef,
  type YearCloseFacts,
  type YearCloseRoleAccounts,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AccountingPeriodGuard } from '../../../common/accounting/accounting-period.guard';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { MembershipService } from '../../access/membership.service';
import { loadUserNames } from '../../crm/crm-user-names';
import { dayOf } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { AccountBalancesService } from '../books/account-balances';
import { EntryPostingService } from '../entries/entry-posting.service';
import { insertFiscalYear } from '../fiscal-years/fiscal-years.service';
import { TaxReturnsService } from '../taxes/tax-returns.service';
import { lockTaxReturns } from '../taxes/taxes.shared';

/** Serialises the closes and reopens of a company (a month's rules look at its neighbours). The same company-wide key the monthly close uses. */
const ALL_PERIODS = '*';
const asTx = (tx: TenantTransaction) => tx as unknown as Prisma.TransactionClient;
const WRITE_OPTIONS = { timeout: 60_000, maxWait: 15_000 } as const;

type Db = Pick<TenantTransaction, 'fiscalYear' | 'accountingPeriod' | 'journalEntry' | 'accountMapping' | 'account' | '$queryRaw'>;

interface YearRow {
  id: string;
  year: number;
  startDate: Date;
  endDate: Date;
  status: 'OPEN' | 'CLOSED';
  closeCycle: number;
  closedAt: Date | null;
  closedById: string | null;
  reopenedAt: Date | null;
  reopenedById: string | null;
  reopenReason: string | null;
  updatedAt: Date;
}

/** What closing a year needs: the checklist's facts, the entries it would post, and the dates they go to. */
interface Plan {
  facts: YearCloseFacts;
  build: YearCloseBuild;
  /** Day of the closing of the result accounts: the last day of the year. */
  resultsDate: string;
  /** Day of the transfer: the first day of the next fiscal year. */
  transferDate: string;
  nextYear: number;
  roles: YearCloseRoleAccounts;
}

/**
 * The year-end close (HU-CON-23). Closing posts two `CLOSING` entries: the income and expense accounts into "Resultados de la gestión" (dated the last day of
 * the year, into the already closed December) and that result into "Resultados acumulados" (dated the first day of the next year, so the balance sheet at
 * December 31 still shows the result of the year). The opening of the next year is a document, not an entry (`YearOpeningService`). Closing and reopening take
 * the company-wide lock first and the lock of each month they write into after it, like the monthly close, so a posting and a close never interleave.
 */
@Injectable()
export class YearCloseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly guard: AccountingPeriodGuard,
    private readonly posting: EntryPostingService,
    private readonly balances: AccountBalancesService,
    private readonly settings: SettingsService,
    private readonly membership: MembershipService,
    private readonly taxReturns: TaxReturnsService,
  ) {}

  /** `GET accounting/year-closings/:fiscalYearId`: the checklist, what closing would post and, once closed, the entries it posted. */
  async detail(fiscalYearId: string): Promise<YearCloseDetail> {
    const db = this.prisma.tenant as unknown as Db;
    const row = await this.loadYear(db, fiscalYearId);
    const [plan, entries, permissions, names] = await Promise.all([
      row.status === 'OPEN' ? this.plan(db, row) : null,
      row.status === 'CLOSED' ? this.postedEntries(db, row) : [],
      this.permissions(),
      loadUserNames(this.prisma, [row.closedById, row.reopenedById]),
    ]);
    const facts = plan?.facts ?? (await this.facts(db, row, await this.nextStart(db, row)));
    const checklist = yearCloseChecklist(facts);
    return {
      fiscalYearId: row.id,
      year: row.year,
      startDate: dayOf(row.startDate),
      endDate: dayOf(row.endDate),
      nextYear: row.year + 1,
      status: row.status,
      closeCycle: row.closeCycle,
      closedAt: row.closedAt?.toISOString() ?? null,
      closedByName: row.closedById ? (names.get(row.closedById) ?? null) : null,
      reopenedAt: row.reopenedAt?.toISOString() ?? null,
      reopenedByName: row.reopenedById ? (names.get(row.reopenedById) ?? null) : null,
      reopenReason: row.reopenReason,
      updatedAt: row.updatedAt.toISOString(),
      checklist,
      preview: plan ? [plan.build.results, plan.build.transfer].filter((draft): draft is YearCloseEntryDraft => draft !== null).map((draft) => ({ ...draft, date: draft.key === 'RESULTS' ? plan.resultsDate : plan.transferDate })) : [],
      resultKind: plan?.build.kind ?? 'ZERO',
      netResult: plan?.build.net ?? '0.00',
      entries,
      actions: yearCloseActions(row.status, permissions),
    };
  }

  /** Closes the fiscal year: the checklist is evaluated again under the locks. */
  async close(fiscalYearId: string, expectedUpdatedAt: string, confirmInflationAdjustment = false): Promise<YearCloseDetail> {
    const companyId = this.company();
    const userId = this.cls.get('userId') ?? null;
    await this.prisma.tenant.$transaction(async (tx) => {
      const db = tx as unknown as Db;
      const first = await this.loadYear(db, fiscalYearId);
      // lock order: tax returns, then the year, then the periods (the tax returns service takes its own lock before the period one, so the two never wait on each other)
      await lockTaxReturns(tx, companyId);
      await this.lockYear(tx, companyId, first);
      const row = await this.loadYear(db, fiscalYearId);
      if (row.status !== 'OPEN') throw accountingErrors.fiscalYearAlreadyClosed();
      if (row.updatedAt.toISOString() !== expectedUpdatedAt) throw accountingErrors.fiscalYearModified();
      await this.lockMonths(tx, companyId, dayOf(row.endDate), await this.nextStart(db, row));
      const plan = await this.plan(db, row, tx);
      const checklist = yearCloseChecklist(plan.facts);
      if (!checklist.canClose) throw accountingErrors.yearCloseBlocked(checklist.blockers);
      if (checklist.needsInflationConfirmation && !confirmInflationAdjustment) throw accountingErrors.inflationAdjustmentUnconfirmed();

      // the next fiscal year exists from now on: the transfer is dated its first day
      const nextExists = await tx.fiscalYear.findFirst({ where: { year: row.year + 1 }, select: { id: true } });
      if (!nextExists) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`acct-fy:${companyId}`}))`;
        if (!(await tx.fiscalYear.findFirst({ where: { year: row.year + 1 }, select: { id: true } }))) {
          const created = await insertFiscalYear(tx, companyId, await this.settings.get('accounting.fiscalYearEnd', tx as never), row.year + 1);
          await this.audit.log({ action: 'accounting.fiscal-year.create', entity: 'FiscalYear', entityId: created.id, after: { year: row.year + 1, by: 'year-close' } }, asTx(tx));
        }
      }

      const cycle = row.closeCycle + 1;
      const posted: Record<string, { id: string; number: number }> = {};
      if (plan.build.results) posted['results'] = await this.postDraft(tx, companyId, plan.build.results, plan.resultsDate, row.id, yearCloseEvent(cycle, 'results'), 'CLOSED');
      if (plan.build.transfer) posted['transfer'] = await this.postDraft(tx, companyId, plan.build.transfer, plan.transferDate, row.id, yearCloseEvent(cycle, 'transfer'), 'OPEN');

      const next = fiscalYearMachine.next(row.status, 'close');
      await tx.fiscalYear.update({ where: { id: row.id }, data: { status: next, closedAt: new Date(), closedById: userId, closeCycle: cycle } });
      await this.audit.log(
        {
          action: 'accounting.fiscal-year.close',
          entity: 'FiscalYear',
          entityId: row.id,
          before: { status: row.status },
          after: {
            status: next,
            year: row.year,
            cycle,
            result: { kind: plan.build.kind, net: plan.build.net },
            entries: posted,
            warnings: checklist.warnings,
            inflationConfirmed: checklist.needsInflationConfirmation ? confirmInflationAdjustment : null,
            checklist: Object.fromEntries(checklist.items.map((item) => [item.key, { state: item.state, count: item.count }])),
          },
        },
        asTx(tx),
      );
    }, WRITE_OPTIONS);
    return this.detail(fiscalYearId);
  }

  /** Reopens a closed fiscal year with a reason: the closing entries are reversed. The months stay closed. */
  async reopen(fiscalYearId: string, reason: string, expectedUpdatedAt: string): Promise<YearCloseDetail> {
    const [error] = validateCloseReason(reason);
    if (error) throw accountingErrors.closeReason(error);
    const text = reason.trim();
    const companyId = this.company();
    const userId = this.cls.get('userId') ?? null;
    await this.prisma.tenant.$transaction(async (tx) => {
      const db = tx as unknown as Db;
      const first = await this.loadYear(db, fiscalYearId);
      await this.lockYear(tx, companyId, first);
      const row = await this.loadYear(db, fiscalYearId);
      if (row.status !== 'CLOSED') throw accountingErrors.fiscalYearNotClosed();
      if (row.updatedAt.toISOString() !== expectedUpdatedAt) throw accountingErrors.fiscalYearModified();
      await this.lockMonths(tx, companyId, dayOf(row.endDate), await this.nextStart(db, row));
      const next = await tx.fiscalYear.findFirst({ where: { year: row.year + 1 }, select: { status: true } });
      if (next?.status === 'CLOSED') throw accountingErrors.nextFiscalYearClosed(row.year + 1);

      const entries = await tx.journalEntry.findMany({
        where: { sourceType: YEAR_CLOSE_SOURCE_TYPE, sourceId: row.id, sourceEvent: { in: [yearCloseEvent(row.closeCycle, 'results'), yearCloseEvent(row.closeCycle, 'transfer')] }, status: 'POSTED' },
        select: { id: true, date: true, period: true, sourceEvent: true },
      });
      const transfer = entries.find((entry) => entry.sourceEvent === yearCloseEvent(row.closeCycle, 'transfer'));
      const results = entries.find((entry) => entry.sourceEvent === yearCloseEvent(row.closeCycle, 'results'));
      if (transfer) {
        const month = await tx.accountingPeriod.findFirst({ where: { period: transfer.period }, select: { status: true } });
        if (month?.status === 'CLOSED') throw accountingErrors.nextYearFirstMonthClosed(transfer.period);
      }
      // the transfer first (its month is open), then the closing of the result accounts into the closed last month; each mirror keeps the day of its original
      const reversed: Record<string, string> = {};
      if (transfer) reversed['transfer'] = await this.posting.reverseInTx(tx, companyId, transfer.id, dayOf(transfer.date), text, 'OPEN');
      if (results) reversed['results'] = await this.posting.reverseInTx(tx, companyId, results.id, dayOf(results.date), text, 'CLOSED');

      const after = fiscalYearMachine.next(row.status, 'reopen');
      await tx.fiscalYear.update({ where: { id: row.id }, data: { status: after, closedAt: null, closedById: null, reopenedAt: new Date(), reopenedById: userId, reopenReason: text } });
      await this.audit.log(
        { action: 'accounting.fiscal-year.reopen', entity: 'FiscalYear', entityId: row.id, before: { status: row.status, closedAt: row.closedAt?.toISOString() }, after: { status: after, year: row.year, cycle: row.closeCycle, reason: text, reversed } },
        asTx(tx),
      );
    }, WRITE_OPTIONS);
    return this.detail(fiscalYearId);
  }

  // ── helpers ──

  /** Posts one closing entry: the lines of the draft, the source that makes the close idempotent per cycle. */
  private async postDraft(tx: TenantTransaction, companyId: string, draft: YearCloseEntryDraft, date: string, fiscalYearId: string, sourceEvent: string, mode: 'OPEN' | 'CLOSED') {
    const lines: EntryLineDraft[] = draft.lines.map((line) => ({ accountId: line.accountId, debit: line.debit, credit: line.credit, currency: 'BOB', gloss: null }));
    const posted = await this.posting.postYearEndInTx(tx, companyId, { date, gloss: draft.gloss, lines, sourceType: YEAR_CLOSE_SOURCE_TYPE, sourceId: fiscalYearId, sourceEvent }, mode);
    return { id: posted.id, number: posted.number };
  }

  /** The first day of the next fiscal year: its row when it exists (that is where the transfer was or will be dated), the setting's range otherwise. */
  private async nextStart(db: Db, row: YearRow): Promise<string> {
    const next = await db.fiscalYear.findFirst({ where: { year: row.year + 1 }, select: { startDate: true } });
    if (next) return dayOf(next.startDate);
    return fiscalYearRange(await this.settings.get('accounting.fiscalYearEnd', db as never), row.year + 1).startDate;
  }

  /** The year lock first, then the company-wide one every close and reopen takes. */
  private async lockYear(tx: TenantTransaction, companyId: string, row: YearRow): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`acct-year:${companyId}`}), hashtext(${String(row.year)}))`;
    await this.guard.lock(tx, companyId, ALL_PERIODS);
  }

  /** The last month of the year and the first of the next one, in that order. */
  private async lockMonths(tx: TenantTransaction, companyId: string, lastDay: string, nextFirstDay: string): Promise<void> {
    await this.guard.lock(tx, companyId, this.guard.periodOf(lastDay));
    await this.guard.lock(tx, companyId, this.guard.periodOf(nextFirstDay));
  }

  private async loadYear(db: Pick<Db, 'fiscalYear'>, id: string): Promise<YearRow> {
    const row = await db.fiscalYear.findFirst({ where: { id } });
    if (!row) throw accountingErrors.fiscalYearNotFound();
    return row;
  }

  /** The two accounts the close writes into. */
  private async roles(db: Pick<Db, 'accountMapping' | 'account'>): Promise<YearCloseRoleAccounts> {
    const mappings = await db.accountMapping.findMany({ where: { role: { in: ['results.year', 'results.accumulated'] } }, select: { role: true, accountId: true } });
    const find = async (role: string): Promise<YearCloseAccount> => {
      const id = mappings.find((mapping) => mapping.role === role)?.accountId;
      const account = id ? await db.account.findFirst({ where: { id, status: 'ACTIVE', isPostable: true }, select: { id: true, code: true, name: true, type: true, nature: true, isPostable: true } }) : null;
      if (!account) throw accountingErrors.yearCloseMappingMissing(role);
      return account;
    };
    return { year: await find('results.year'), accumulated: await find('results.accumulated') };
  }

  /** What closing the year would do, read through `db` (the transaction of a close, or the plain tenant client for the preview). */
  private async plan(db: Db, row: YearRow, tx?: TenantTransaction): Promise<Plan> {
    const nextStart = await this.nextStart(db, row);
    const start = dayOf(row.startDate);
    const end = dayOf(row.endDate);
    const [facts, roles, accounts, income, upToEnd] = await Promise.all([
      this.facts(db, row, nextStart, tx),
      this.roles(db),
      this.balances.accounts(tx as never),
      // the real figures of the year: the closing entries of an earlier cycle (reversed since) must not count
      this.balances.sums({ from: start, to: end, excludeClosing: true }, tx as never),
      this.balances.sums({ to: end }, tx as never),
    ]);
    const build = yearClosingEntries(accounts as YearCloseAccount[], income, upToEnd.get(roles.year.id), roles, row.year);
    return { facts, build, resultsDate: end, transferDate: nextStart, nextYear: row.year + 1, roles };
  }

  /** The facts of the checklist. */
  private async facts(db: Db, row: YearRow, nextFirst: string, tx?: TenantTransaction): Promise<YearCloseFacts> {
    const start = dayOf(row.startDate);
    const end = dayOf(row.endDate);
    const startDate = await this.settings.get('accounting.startDate', db as never);
    const inflationEnabled = await this.settings.get('accounting.inflationAdjustment', db as never);
    const [periods, earlier, aitb, drafts, nextMonth] = await Promise.all([
      db.accountingPeriod.findMany({ where: { fiscalYearId: row.id, status: 'OPEN' }, select: { period: true }, orderBy: { period: 'asc' } }),
      // before the books start (no opening entry yet) no earlier year counts
      startDate ? db.fiscalYear.findMany({ where: { year: { lt: row.year }, status: 'OPEN', endDate: { gte: new Date(`${startDate}T00:00:00.000Z`) } }, select: { year: true }, orderBy: { year: 'asc' } }) : [],
      inflationEnabled ? db.accountMapping.findFirst({ where: { role: 'inflation.aitb' }, select: { accountId: true } }) : null,
      db.journalEntry.count({ where: { status: 'DRAFT', date: { gte: new Date(`${start}T00:00:00.000Z`), lte: new Date(`${end}T00:00:00.000Z`) } } }),
      db.accountingPeriod.findFirst({ where: { period: nextFirst.slice(0, 7) }, select: { status: true } }),
    ]);
    const inflationPosted =
      inflationEnabled && aitb?.accountId
        ? (await db.journalEntry.count({ where: { type: 'ADJUSTMENT', status: 'POSTED', date: { gte: new Date(`${start}T00:00:00.000Z`), lte: new Date(`${end}T00:00:00.000Z`) }, lines: { some: { accountId: aitb.accountId } } } })) > 0
        : false;
    return {
      status: row.status,
      openMonths: periods.map((period) => period.period),
      previousOpenYears: earlier.map((year) => year.year),
      iueProvision: await this.taxReturns.iueProvisionState(row.year, tx),
      inflationEnabled,
      inflationPosted,
      nextFirstMonthClosed: nextMonth?.status === 'CLOSED',
      draftCount: drafts,
    };
  }

  /** The entries the close of the current cycle posted (a closed year). */
  private async postedEntries(db: Db, row: YearRow): Promise<YearCloseEntryRef[]> {
    const events = [yearCloseEvent(row.closeCycle, 'results'), yearCloseEvent(row.closeCycle, 'transfer')];
    const found = await db.journalEntry.findMany({
      where: { sourceType: YEAR_CLOSE_SOURCE_TYPE, sourceId: row.id, sourceEvent: { in: events }, status: { in: ['POSTED', 'REVERSED'] } },
      select: { id: true, type: true, number: true, date: true, gloss: true, total: true, sourceEvent: true, fiscalYear: { select: { year: true } } },
      orderBy: { date: 'asc' },
    });
    return found.flatMap((entry): YearCloseEntryRef[] =>
      entry.number === null || !entry.fiscalYear
        ? []
        : [
            {
              id: entry.id,
              number: formatEntryNumber(entry.type, entry.fiscalYear.year, entry.number),
              key: entry.sourceEvent === events[0] ? 'RESULTS' : 'TRANSFER',
              date: dayOf(entry.date),
              gloss: entry.gloss,
              total: entry.total.toFixed(2),
            },
          ],
    );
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
