import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  BANK_MATCH_DAYS_DEFAULT,
  Decimal,
  bankReconciliationMachine,
  formatEntryNumber,
  isPeriod,
  nextVatPeriod,
  periodEnd,
  periodStart,
  previousPeriod,
  reconciliationSummary,
  statementBalanceAt,
  suggestMatches,
  validateBankReopenReason,
  validateMatch,
  type BankReconciliationDetail,
  type ReconBookLine,
  type ReconMatchGroup,
  type ReconStatementLine,
  type StatementLineVoucherResponse,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { loadUserNames } from '../../crm/crm-user-names';
import { accountingErrors } from '../accounting.errors';
import { bookBalances } from './bank-balance';
import { BankMovementsService } from './bank-movements.service';
import type { BankMovementDto } from './banks.dto';
import { dayOf, requireBankAccount, WRITE_OPTIONS } from './banks.shared';

/** The `updatedAt` of a month that has no reconciliation row yet: the first write creates it. */
const NEVER = new Date(0).toISOString();

type Db = Pick<TenantTransaction, 'paymentAccount' | 'bankReconciliation' | 'bankStatement' | 'bankStatementLine' | 'bankMatch' | 'bankMovement' | 'journalLine' | '$queryRaw'>;

const amountOf = (value: Prisma.Decimal): string => Decimal.of(value.toFixed(2)).toString();

/**
 * The bank reconciliation of one account and month (HU-CON-04). The books side is the journal lines tagged with the account, the bank side is the imported statement
 * lines; a match groups lines of both sides with the same total. The month closes when the statement balance plus what the bank has not seen equals the book
 * balance plus what the books do not have. Every write takes an advisory lock on (account, month) and checks the `updatedAt` the user read, so two people matching
 * the same line cannot both win. Months close in order; a closed month is read-only until it is reopened with a reason.
 */
@Injectable()
export class BankReconciliationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly movements: BankMovementsService,
  ) {}

  /** `GET accounting/reconciliations/:bankAccountId/:period` */
  async detail(bankAccountId: string, period: string): Promise<BankReconciliationDetail> {
    this.requirePeriod(period);
    return this.load(this.prisma.tenant, bankAccountId, period);
  }

  /** `POST …/start`: the first reconciliation of an account fixes the day from which the books are compared and the balance they had the day before. */
  async start(bankAccountId: string, period: string, openingBalance: string): Promise<BankReconciliationDetail> {
    this.requirePeriod(period);
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    await this.prisma.tenant.$transaction(async (tx) => {
      await requireBankAccount(tx, bankAccountId, { lock: true, allowInactive: true });
      const account = await tx.paymentAccount.findFirstOrThrow({ where: { id: bankAccountId }, select: { reconcileFrom: true } });
      if (account.reconcileFrom) throw accountingErrors.reconciliationAlreadyStarted();
      await tx.paymentAccount.update({ where: { id: bankAccountId }, data: { reconcileFrom: new Date(`${periodStart(period)}T00:00:00.000Z`), reconcileOpeningBalance: Decimal.of(openingBalance).toString() } });
      await tx.bankReconciliation.upsert({ where: { companyId_bankAccountId_period: { companyId, bankAccountId, period } }, create: { companyId, bankAccountId, period }, update: {} });
      await this.audit.log({ action: 'accounting.bank-reconciliation.start', entity: 'PaymentAccount', entityId: bankAccountId, after: { period, openingBalance, userId } }, tx as unknown as Prisma.TransactionClient);
    }, WRITE_OPTIONS);
    return this.detail(bankAccountId, period);
  }

  /** `POST …/matches`: a manual match of some statement lines against some book lines with the same total. */
  async match(bankAccountId: string, period: string, input: { statementLineIds: string[]; journalLineIds: string[]; expectedUpdatedAt: string }): Promise<BankReconciliationDetail> {
    await this.mutate(bankAccountId, period, input.expectedUpdatedAt, async (ctx) => {
      await this.createMatch(ctx, input.statementLineIds, input.journalLineIds, 'MANUAL');
    });
    return this.detail(bankAccountId, period);
  }

  /** `POST …/matches/accept-suggestions`: the suggestions the user picked, or every one the server computes now. */
  async acceptSuggestions(bankAccountId: string, period: string, input: { expectedUpdatedAt: string; suggestions?: { statementLineIds: string[]; journalLineIds: string[] }[] }): Promise<BankReconciliationDetail> {
    await this.mutate(bankAccountId, period, input.expectedUpdatedAt, async (ctx) => {
      if (ctx.rec.status !== 'OPEN') throw accountingErrors.reconciliationClosed();
      const view = await this.load(ctx.tx, bankAccountId, period);
      if (view.summary.blockers.includes('NOT_STARTED')) throw accountingErrors.openingBalanceRequired();
      if (view.previousOpenPeriod) throw accountingErrors.previousReconciliationOpen(view.previousOpenPeriod);
      const chosen = input.suggestions ?? view.suggestions;
      for (const suggestion of chosen) await this.createMatch(ctx, suggestion.statementLineIds, suggestion.journalLineIds, 'SUGGESTED');
    });
    return this.detail(bankAccountId, period);
  }

  /** `DELETE …/matches/:groupId` */
  async unmatch(bankAccountId: string, period: string, groupId: string, expectedUpdatedAt: string): Promise<BankReconciliationDetail> {
    await this.mutate(bankAccountId, period, expectedUpdatedAt, async ({ tx, rec }) => {
      if (rec.status !== 'OPEN') throw accountingErrors.reconciliationClosed();
      const removed = await tx.bankMatch.deleteMany({ where: { reconciliationId: rec.id, groupId } });
      if (removed.count === 0) throw accountingErrors.matchGroupNotFound();
    });
    return this.detail(bankAccountId, period);
  }

  /** `POST …/close` */
  async close(bankAccountId: string, period: string, expectedUpdatedAt: string): Promise<BankReconciliationDetail> {
    const userId = this.requireUser();
    await this.mutate(bankAccountId, period, expectedUpdatedAt, async ({ tx, rec }) => {
      if (rec.status !== 'OPEN') throw accountingErrors.reconciliationClosed();
      const view = await this.load(tx, bankAccountId, period);
      const blockers = view.summary.blockers;
      if (blockers.includes('NOT_STARTED')) throw accountingErrors.openingBalanceRequired();
      if (blockers.includes('PREVIOUS_OPEN')) throw accountingErrors.previousReconciliationOpen(view.previousOpenPeriod ?? previousPeriod(period));
      if (blockers.length > 0) throw accountingErrors.reconciliationNotBalanced(blockers);
      const next = bankReconciliationMachine.next(rec.status, 'close');
      await tx.bankReconciliation.update({
        where: { id: rec.id },
        data: { status: next, statementBalance: view.summary.statementBalance, bookBalance: view.summary.bookBalance, closedAt: new Date(), closedById: userId },
      });
      await this.audit.log({ action: 'accounting.bank-reconciliation.close', entity: 'BankReconciliation', entityId: rec.id, after: { bankAccountId, period, summary: view.summary } }, tx as unknown as Prisma.TransactionClient);
    });
    return this.detail(bankAccountId, period);
  }

  /** `POST …/reopen` */
  async reopen(bankAccountId: string, period: string, reason: string, expectedUpdatedAt: string): Promise<BankReconciliationDetail> {
    const userId = this.requireUser();
    if (validateBankReopenReason(reason)) throw accountingErrors.reconciliationReasonRequired();
    await this.mutate(bankAccountId, period, expectedUpdatedAt, async ({ tx, rec }) => {
      if (rec.status !== 'CLOSED') throw accountingErrors.reconciliationNotClosed();
      const following = nextVatPeriod(period);
      const nextRow = await tx.bankReconciliation.findFirst({ where: { bankAccountId, period: following, status: 'CLOSED' }, select: { id: true } });
      if (nextRow) throw accountingErrors.nextReconciliationClosed(following);
      const next = bankReconciliationMachine.next(rec.status, 'reopen');
      await tx.bankReconciliation.update({ where: { id: rec.id }, data: { status: next, reopenedAt: new Date(), reopenedById: userId, reopenReason: reason.trim(), closedAt: null, closedById: null } });
      await this.audit.log({ action: 'accounting.bank-reconciliation.reopen', entity: 'BankReconciliation', entityId: rec.id, after: { bankAccountId, period, reason: reason.trim() } }, tx as unknown as Prisma.TransactionClient);
    });
    return this.detail(bankAccountId, period);
  }

  /**
   * `POST …/statement-lines/:lineId/voucher`: registers the bank movement a statement line says the books lack (a charge, the ITF or an interest). The movement
   * is booked by the worker, so its book line shows up in the reconciliation a moment later and is then matched like any other.
   */
  async createVoucher(bankAccountId: string, period: string, lineId: string, input: { type: 'CHARGE' | 'ITF' | 'INTEREST'; gloss?: string | null; expectedUpdatedAt: string }): Promise<StatementLineVoucherResponse> {
    let line: ReconStatementLine | undefined;
    // checked under the reconciliation lock without touching `updatedAt`: the bump happens only once the movement exists, so a failed create leaves the token valid.
    // Two requests for the same line may both pass the check; the unique `statement_line_id` index refuses the second.
    await this.mutate(bankAccountId, period, input.expectedUpdatedAt, async ({ tx, rec }) => {
      if (rec.status === 'CLOSED') throw accountingErrors.reconciliationClosed();
      const view = await this.load(tx, bankAccountId, period);
      if (view.summary.blockers.includes('NOT_STARTED')) throw accountingErrors.openingBalanceRequired();
      line = view.statementLines.find((row) => row.id === lineId);
      if (!line) throw accountingErrors.matchLineNotFound();
      if (line.groupId) throw accountingErrors.lineAlreadyMatched();
      if (line.voucher) throw accountingErrors.lineAlreadyHasVoucher();
      const direction = Decimal.of(line.amount);
      if ((input.type === 'INTEREST') !== !direction.isNegative()) throw accountingErrors.statementLineDirection();
    }, { touch: false });
    if (!line) throw accountingErrors.matchLineNotFound();
    const amount = Decimal.of(line.amount);
    const movement = await this.movements.create({
      type: input.type,
      bankAccountId,
      date: line.date,
      amount: (amount.isNegative() ? amount.neg() : amount).toString(),
      reference: line.reference,
      gloss: (input.gloss?.trim() || line.description).slice(0, 200),
    } as BankMovementDto, { statementLineId: lineId });
    // the new movement changes the book side: invalidate the tokens issued before it
    await this.prisma.tenant.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('bank-rec'), hashtext(${`${bankAccountId}:${period}`}))`;
      await tx.bankReconciliation.updateMany({ where: { bankAccountId, period }, data: { updatedAt: new Date() } });
    }, WRITE_OPTIONS);
    return { movement: { id: movement.id, number: movement.number } };
  }

  // ── Writes ──

  private async mutate(
    bankAccountId: string,
    period: string,
    expectedUpdatedAt: string,
    work: (ctx: MutationContext) => Promise<void>,
    options: { touch?: boolean } = {},
  ): Promise<void> {
    this.requirePeriod(period);
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    await this.prisma.tenant.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('bank-rec'), hashtext(${`${bankAccountId}:${period}`}))`;
      await requireBankAccount(tx, bankAccountId, { allowInactive: true });
      const found = await tx.bankReconciliation.findFirst({ where: { bankAccountId, period } });
      if ((found?.updatedAt.toISOString() ?? NEVER) !== expectedUpdatedAt) throw accountingErrors.reconciliationModified();
      const rec = found ?? (await tx.bankReconciliation.create({ data: { companyId, bankAccountId, period } }));
      await work({ tx, rec, bankAccountId, period, companyId, userId });
      if (options.touch !== false) await tx.bankReconciliation.update({ where: { id: rec.id }, data: { updatedAt: new Date() } });
    }, WRITE_OPTIONS);
  }

  private async createMatch(ctx: MutationContext, statementLineIds: string[], journalLineIds: string[], kind: 'MANUAL' | 'SUGGESTED'): Promise<void> {
    const { tx, rec, bankAccountId, period, companyId, userId } = ctx;
    if (rec.status !== 'OPEN') throw accountingErrors.reconciliationClosed();
    const view = await this.load(tx, bankAccountId, period);
    if (view.summary.blockers.includes('NOT_STARTED')) throw accountingErrors.openingBalanceRequired();
    if (view.previousOpenPeriod) throw accountingErrors.previousReconciliationOpen(view.previousOpenPeriod);
    const statementById = new Map(view.statementLines.map((line) => [line.id, line]));
    const bookById = new Map(view.bookLines.map((line) => [line.lineId, line]));
    const statement = statementLineIds.map((id) => statementById.get(id));
    const book = journalLineIds.map((id) => bookById.get(id));
    if (new Set(statementLineIds).size !== statementLineIds.length || new Set(journalLineIds).size !== journalLineIds.length) throw accountingErrors.matchLineNotFound();
    if (statement.some((line) => !line) || book.some((line) => !line)) throw accountingErrors.matchLineNotFound();
    if (statement.some((line) => line?.groupId) || book.some((line) => line?.groupId)) throw accountingErrors.lineAlreadyMatched();
    if (validateMatch(statement.map((line) => (line as ReconStatementLine).amount), book.map((line) => (line as ReconBookLine).amount))) throw accountingErrors.matchAmountMismatch();
    const groupId = randomUUID();
    try {
      await tx.bankMatch.createMany({
        data: [
          ...statementLineIds.map((statementLineId) => ({ companyId, reconciliationId: rec.id, groupId, statementLineId, kind, createdById: userId })),
          ...journalLineIds.map((journalLineId) => ({ companyId, reconciliationId: rec.id, groupId, journalLineId, kind, createdById: userId })),
        ],
      });
    } catch (error) {
      // a line matched in another month's reconciliation at the same moment: the unique index says so
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw accountingErrors.lineAlreadyMatched();
      throw error;
    }
  }

  // ── Reads ──

  /** The reconciliation as the screen shows it. `db` is the tenant client or a transaction of it. */
  private async load(db: Db, bankAccountId: string, period: string): Promise<BankReconciliationDetail> {
    const companyId = this.requireCompany();
    const account = await requireBankAccount(db as unknown as TenantTransaction, bankAccountId, { allowInactive: true });
    const raw = await db.paymentAccount.findFirstOrThrow({ where: { id: bankAccountId }, select: { reconcileFrom: true } });
    const end = periodEnd(period);
    const rec = await db.bankReconciliation.findFirst({ where: { bankAccountId, period } });
    const from = raw.reconcileFrom ? dayOf(raw.reconcileFrom) : null;
    const started = from !== null && from.slice(0, 7) <= period;
    const lower = started && from ? (from > periodStart(period) ? periodStart(period) : from) : periodStart(period);
    const matchDays = Number(await this.settings.get('accounting.banks.matchDays')) || BANK_MATCH_DAYS_DEFAULT;

    // lines matched in this reconciliation, or not matched at all, or matched only by a later month (they were outstanding in this one)
    const visible = (matches: { reconciliationId: string; groupId: string; reconciliation: { period: string } }[]): { keep: boolean; groupId: string | null } => {
      const own = matches.find((match) => match.reconciliationId === rec?.id);
      if (own) return { keep: true, groupId: own.groupId };
      return { keep: matches.every((match) => match.reconciliation.period > period), groupId: null };
    };

    const [statementRows, bookRows, first, last, upToEnd, beforeStart] = await Promise.all([
      db.bankStatementLine.findMany({
        where: { bankAccountId, date: { gte: new Date(`${lower}T00:00:00.000Z`), lte: new Date(`${end}T00:00:00.000Z`) } },
        select: { id: true, statementId: true, date: true, description: true, reference: true, amount: true, matches: { select: { reconciliationId: true, groupId: true, reconciliation: { select: { period: true } } } }, vouchers: { where: { status: 'REGISTERED' }, select: { id: true, number: true } } },
        orderBy: [{ date: 'asc' }, { id: 'asc' }],
      }),
      db.journalLine.findMany({
        where: { bankAccountId, entry: { status: { in: ['POSTED', 'REVERSED'] }, date: { gte: new Date(`${lower}T00:00:00.000Z`), lte: new Date(`${end}T00:00:00.000Z`) } } },
        select: {
          id: true,
          debit: true,
          credit: true,
          foreignAmount: true,
          entry: { select: { id: true, number: true, type: true, date: true, gloss: true, sourceType: true, sourceId: true, fiscalYear: { select: { year: true } } } },
          gloss: true,
          bankMatches: { select: { reconciliationId: true, groupId: true, reconciliation: { select: { period: true } } } },
        },
        orderBy: [{ entry: { date: 'asc' } }, { entry: { number: 'asc' } }, { lineNo: 'asc' }],
      }),
      db.bankStatement.findFirst({ where: { bankAccountId }, orderBy: [{ period: 'asc' }, { createdAt: 'asc' }], select: { openingBalance: true } }),
      db.bankStatement.findFirst({ where: { bankAccountId }, orderBy: [{ period: 'desc' }, { createdAt: 'desc' }], select: { period: true } }),
      db.bankStatementLine.aggregate({ where: { bankAccountId, date: { lte: new Date(`${end}T00:00:00.000Z`) } }, _sum: { amount: true } }),
      db.bankStatementLine.aggregate({ where: { bankAccountId, date: { lt: new Date(`${periodStart(period)}T00:00:00.000Z`) } }, _sum: { amount: true } }),
    ]);

    const statementLines: ReconStatementLine[] = [];
    for (const row of statementRows) {
      const seen = visible(row.matches);
      if (seen.keep) statementLines.push({ id: row.id, statementId: row.statementId, date: dayOf(row.date), description: row.description, reference: row.reference, amount: amountOf(row.amount), groupId: seen.groupId, voucher: row.vouchers[0] ?? null });
    }
    const movementIds = [...new Set(bookRows.filter((row) => row.entry.sourceType === 'BANK_MOVEMENT' && row.entry.sourceId).map((row) => row.entry.sourceId as string))];
    const movementReference = new Map((movementIds.length > 0 ? await db.bankMovement.findMany({ where: { id: { in: movementIds } }, select: { id: true, reference: true } }) : []).map((movement) => [movement.id, movement.reference]));
    const bookLines: ReconBookLine[] = [];
    for (const row of bookRows) {
      const seen = visible(row.bankMatches);
      if (!seen.keep) continue;
      const signed = account.currency === 'USD' ? (row.debit.gt(0) ? Decimal.of(row.foreignAmount?.toFixed(2) ?? '0') : Decimal.of(row.foreignAmount?.toFixed(2) ?? '0').neg()) : Decimal.of(row.debit.minus(row.credit).toFixed(2));
      bookLines.push({
        lineId: row.id,
        date: dayOf(row.entry.date),
        entryId: row.entry.id,
        entryNumber: row.entry.number !== null && row.entry.fiscalYear ? formatEntryNumber(row.entry.type, row.entry.fiscalYear.year, row.entry.number) : '',
        gloss: row.gloss ?? row.entry.gloss,
        reference: row.entry.sourceId ? (movementReference.get(row.entry.sourceId) ?? null) : null,
        amount: signed.toString(),
        groupId: seen.groupId,
      });
    }

    const groups = new Map<string, ReconMatchGroup>();
    if (rec) {
      const matches = await db.bankMatch.findMany({ where: { reconciliationId: rec.id }, select: { groupId: true, kind: true, statementLineId: true, journalLineId: true } });
      const statementAmount = new Map(statementLines.map((line) => [line.id, line.amount]));
      for (const match of matches) {
        const group = groups.get(match.groupId) ?? { groupId: match.groupId, kind: match.kind, statementLineIds: [], journalLineIds: [], amount: '0.00' };
        if (match.statementLineId) {
          group.statementLineIds.push(match.statementLineId);
          group.amount = Decimal.of(group.amount).add(Decimal.of(statementAmount.get(match.statementLineId) ?? '0')).toString();
        }
        if (match.journalLineId) group.journalLineIds.push(match.journalLineId);
        groups.set(match.groupId, group);
      }
    }

    const previous = previousPeriod(period);
    let previousOpenPeriod: string | null = null;
    if (started && from && previous >= from.slice(0, 7)) {
      const row = await db.bankReconciliation.findFirst({ where: { bankAccountId, period: previous }, select: { status: true } });
      if (row?.status !== 'CLOSED') previousOpenPeriod = previous;
    }

    const bookBalance = (await bookBalances(db as never, companyId, [bankAccountId], end)).get(bankAccountId) ?? Decimal.zero();
    const statementBalance = statementBalanceAt(first ? amountOf(first.openingBalance) : null, last?.period ?? null, period, [upToEnd._sum.amount ? amountOf(upToEnd._sum.amount) : '0.00']);
    const unmatchedStatement = statementLines.filter((line) => !line.groupId);
    const unmatchedBook = bookLines.filter((line) => !line.groupId);
    const summary = reconciliationSummary({
      statementBalance,
      bookBalance: bookBalance.toString(),
      unmatchedBook: unmatchedBook.map((line) => line.amount),
      unmatchedStatement: unmatchedStatement.map((line) => line.amount),
      started,
      previousOpen: previousOpenPeriod !== null,
    });
    const status = rec?.status ?? 'OPEN';
    const suggestions =
      status === 'OPEN' && started && previousOpenPeriod === null
        ? suggestMatches(unmatchedStatement.map((line) => ({ id: line.id, date: line.date, amount: line.amount, reference: line.reference })), unmatchedBook.map((line) => ({ id: line.lineId, date: line.date, amount: line.amount, reference: line.reference })), matchDays)
        : [];
    const names = rec?.closedById ? ((await loadUserNames(this.prisma, [rec.closedById])).get(rec.closedById) ?? null) : null;
    const actions: BankReconciliationDetail['actions'] = [];
    if (!started) actions.push('START');
    else if (status === 'OPEN') {
      if (previousOpenPeriod === null) actions.push('MATCH');
      if (summary.canClose) actions.push('CLOSE');
    } else actions.push('REOPEN');

    return {
      account: { id: account.id, name: account.name, currency: account.currency },
      period,
      status,
      started,
      suggestedOpening: started || !first ? null : Decimal.of(amountOf(first.openingBalance)).add(Decimal.of(beforeStart._sum.amount ? amountOf(beforeStart._sum.amount) : '0.00')).toString(),
      statementLines,
      bookLines,
      groups: [...groups.values()],
      suggestions,
      summary,
      closedAt: rec?.closedAt?.toISOString() ?? null,
      closedByName: names,
      reopenedAt: rec?.reopenedAt?.toISOString() ?? null,
      reopenReason: rec?.reopenReason ?? null,
      previousOpenPeriod,
      updatedAt: rec?.updatedAt.toISOString() ?? NEVER,
      actions,
    };
  }

  private requirePeriod(period: string): void {
    if (!isPeriod(period)) throw accountingErrors.periodInvalid();
  }

  private requireCompany(): string {
    const id = this.cls.get('companyId');
    if (!id) throw accountingErrors.bankAccountNotFound();
    return id;
  }

  private requireUser(): string {
    const id = this.cls.get('userId');
    if (!id) throw accountingErrors.bankAccountNotFound();
    return id;
  }
}

interface MutationContext {
  tx: TenantTransaction;
  rec: { id: string; status: 'OPEN' | 'CLOSED' };
  bankAccountId: string;
  period: string;
  companyId: string;
  userId: string;
}
