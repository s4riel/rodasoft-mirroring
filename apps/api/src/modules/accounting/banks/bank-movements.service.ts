import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  BANK_DOCUMENT_SERIES,
  BANK_PAGE_SIZE_DEFAULT,
  BANK_CANCEL_REASON_MAX,
  BANK_CANCEL_REASON_MIN,
  Decimal,
  bankMovementMachine,
  formatEntryNumber,
  laPazToday,
  suggestedItf,
  transferCounterAmount,
  validateBankMovement,
  type BankCancelRequest,
  type BankMovementDetail,
  type BankMovementFormContext,
  type BankMovementRow,
  type BankMovementsResponse,
  type BankMovementWriteRequest,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { lockShiftForUpdate } from '../../sales/cash/cash-ledger';
import { nextSeriesNumber } from '../../sales/document-sequence';
import { asClient } from '../../purchasing/purchasing-transaction';
import { isRealDay } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { checkReason, lockMyOpenShift } from '../receivables/receivables.shared';
import type { BankMovementsQueryDto } from './banks.dto';
import { dayOf, requireBankAccount, WRITE_OPTIONS } from './banks.shared';

/**
 * Bank movements (HU-CON-16): deposits, withdrawals, transfers between accounts, bank charges, ITF and interest. Created already `REGISTERED`; the worker
 * books each one from `bank-movement.registered` (and mirrors it on `bank-movement.cancelled`), tagging the bank lines with the account. Cash goes through the
 * open shift of the user as a cash movement (it counts in the expected cash) when asked, or through "Caja general".
 */
@Injectable()
export class BankMovementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async formContext(): Promise<BankMovementFormContext> {
    const userId = this.requireUser();
    const db = this.prisma.tenant;
    const [accounts, shift, itfRate] = await Promise.all([
      db.paymentAccount.findMany({ where: { status: 'ACTIVE' }, orderBy: { name: 'asc' }, select: { id: true, name: true, bankName: true, currency: true } }),
      db.cashShift.findFirst({ where: { openedById: userId, status: 'OPEN' }, select: { id: true, number: true, register: { select: { name: true } } } }),
      this.settings.get('accounting.itfRate'),
    ]);
    return { accounts, shift: shift ? { id: shift.id, number: shift.number, registerName: shift.register.name } : null, itfRate };
  }

  async create(input: BankMovementWriteRequest, links: { statementLineId?: string } = {}): Promise<BankMovementDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    if (!isRealDay(input.date) || input.date > laPazToday(new Date())) throw accountingErrors.collectionDateInvalid();
    const id = await this.prisma.tenant.$transaction(async (tx) => {
      // both accounts are locked in id order so two opposite transfers cannot deadlock
      const ids = [...new Set([input.bankAccountId, input.counterBankAccountId ?? input.bankAccountId])].sort();
      for (const accountId of ids) await tx.$queryRaw`SELECT id FROM payment_accounts WHERE id = ${accountId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
      const account = await requireBankAccount(tx, input.bankAccountId);
      const counter = input.counterBankAccountId ? await requireBankAccount(tx, input.counterBankAccountId) : null;
      const error = validateBankMovement({
        type: input.type,
        amount: input.amount,
        bankAccountId: account.id,
        counterBankAccountId: counter?.id ?? null,
        registerId: input.fromCashShift ? 'shift' : null,
        exchangeRate: input.exchangeRate,
        accountCurrency: account.currency,
        counterCurrency: counter?.currency ?? null,
      });
      if (error === 'SAME_ACCOUNT') throw accountingErrors.transferSameAccount();
      if (error === 'RATE_REQUIRED') throw accountingErrors.exchangeRateRequired();
      if (error) throw accountingErrors.bankMovementInvalid(error);
      if (input.fromCashShift && input.type !== 'DEPOSIT' && input.type !== 'WITHDRAWAL') throw accountingErrors.bankMovementInvalid('REGISTER_NOT_ALLOWED');
      const counterAmount = counter ? transferCounterAmount(input.amount, account.currency, counter.currency, input.exchangeRate ?? null) : null;
      if (counter && !counterAmount) throw accountingErrors.exchangeRateRequired();
      // a rate is only stored when some account is in USD
      const rate = account.currency === 'USD' || counter?.currency === 'USD' ? Decimal.of(input.exchangeRate as string, 4).toString() : null;

      const isCash = input.type === 'DEPOSIT' || input.type === 'WITHDRAWAL';
      // lock order: the cash shift, then the document sequence
      const shift = isCash && input.fromCashShift ? await lockMyOpenShift(tx, userId, companyId) : null;
      if (isCash && input.fromCashShift && !shift) throw accountingErrors.refundCashNeedsShift();
      const number = await nextSeriesNumber(tx, companyId, BANK_DOCUMENT_SERIES.movement);
      const movement = await tx.bankMovement.create({
        select: { id: true },
        data: {
          companyId,
          number,
          type: input.type,
          bankAccountId: account.id,
          counterBankAccountId: counter?.id ?? null,
          registerId: shift?.registerId ?? null,
          shiftId: shift?.id ?? null,
          statementLineId: links.statementLineId ?? null,
          date: new Date(`${input.date}T00:00:00Z`),
          amount: Decimal.of(input.amount).toString(),
          counterAmount,
          currency: account.currency,
          exchangeRate: rate,
          reference: input.reference?.trim() || null,
          gloss: input.gloss,
          createdById: userId,
        },
      });
      if (shift) {
        const bs = account.currency === 'USD' ? Decimal.of(input.amount).mul(Decimal.of(rate as string, 4), 2) : Decimal.of(input.amount);
        await tx.cashMovement.create({
          data: {
            companyId,
            shiftId: shift.id,
            // a deposit takes the cash out of the register, a withdrawal brings it in
            type: input.type === 'DEPOSIT' ? 'EXPENSE' : 'INCOME',
            amount: bs.toString(),
            reason: `${input.type === 'DEPOSIT' ? 'Depósito bancario' : 'Retiro bancario'} ${number}`,
            refType: input.type === 'DEPOSIT' ? 'BANK_DEPOSIT' : 'BANK_WITHDRAWAL',
            refId: movement.id,
            idempotencyKey: `bank-movement:${movement.id}`,
            userId,
          },
        });
      }
      await this.outbox.publish(
        'bank-movement.registered',
        { movementId: movement.id, number, type: input.type, bankAccountId: account.id, amount: Decimal.of(input.amount).toString(), shiftId: shift?.id ?? null, userId },
        { tx: asClient(tx), companyId, idempotencyKey: `bank-movement.registered:${movement.id}` },
      );
      await this.audit.log(
        { action: 'accounting.bank-movement.register', entity: 'BankMovement', entityId: movement.id, after: { number, type: input.type, bankAccountId: account.id, counterBankAccountId: counter?.id ?? null, amount: input.amount, currency: account.currency, shiftId: shift?.id ?? null } },
        asClient(tx),
      );
      if (input.withItf) {
        // the ITF the user accepted in the form: a second movement of its own, written in the same transaction so both exist or neither does
        const itf = account.currency === 'USD' && ['DEPOSIT', 'WITHDRAWAL', 'TRANSFER'].includes(input.type) ? suggestedItf(input.amount, account.currency, await this.settings.get('accounting.itfRate')) : null;
        if (!itf) throw accountingErrors.bankMovementInvalid('ITF_NOT_APPLICABLE');
        const itfNumber = await nextSeriesNumber(tx, companyId, BANK_DOCUMENT_SERIES.movement);
        const itfMovement = await tx.bankMovement.create({
          select: { id: true },
          data: { companyId, number: itfNumber, type: 'ITF', bankAccountId: account.id, date: new Date(`${input.date}T00:00:00Z`), amount: itf, currency: account.currency, exchangeRate: rate, parentMovementId: movement.id, reference: number, gloss: `ITF del movimiento ${number}`.slice(0, 200), createdById: userId },
        });
        await this.outbox.publish(
          'bank-movement.registered',
          { movementId: itfMovement.id, number: itfNumber, type: 'ITF', bankAccountId: account.id, amount: itf, shiftId: null, userId },
          { tx: asClient(tx), companyId, idempotencyKey: `bank-movement.registered:${itfMovement.id}` },
        );
        await this.audit.log({ action: 'accounting.bank-movement.register', entity: 'BankMovement', entityId: itfMovement.id, after: { number: itfNumber, type: 'ITF', bankAccountId: account.id, amount: itf, currency: account.currency, itfOf: number } }, asClient(tx));
      }
      return movement.id;
    }, WRITE_OPTIONS).catch((error: unknown) => {
      // the unique index of live movements per statement line: another request got there first
      if (links.statementLineId && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && JSON.stringify(error.meta ?? {}).includes('statement_line')) throw accountingErrors.lineAlreadyHasVoucher();
      throw error;
    });
    return this.detail(id);
  }

  /** Cancels a movement with a reason: the worker posts the mirror of its entry. Refused when a closed reconciliation matched it; matches of an open one are undone. */
  async cancel(id: string, input: BankCancelRequest): Promise<BankMovementDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    const reason = checkReason(input.reason, BANK_CANCEL_REASON_MIN, BANK_CANCEL_REASON_MAX);
    await this.prisma.tenant.$transaction(async (tx) => {
      // the ITF registered with a movement follows it: same reason, same checks, same transaction
      await this.cancelInTx(tx, companyId, userId, id, reason, input.expectedUpdatedAt);
      // read after the parent row is locked; the ITF has the parent's account and date, so its advisory keys are the parent's and the lock order stays the same
      const children = await tx.bankMovement.findMany({ where: { parentMovementId: id, status: 'REGISTERED' }, select: { id: true }, orderBy: { id: 'asc' } });
      for (const child of children) await this.cancelInTx(tx, companyId, userId, child.id, reason, null);
    }, WRITE_OPTIONS);
    return this.detail(id);
  }

  /** One movement of a cancel: `expectedUpdatedAt` is the guard of the one the user read; the ITF children are cancelled without one. */
  private async cancelInTx(tx: TenantTransaction, companyId: string, userId: string, id: string, reason: string, expectedUpdatedAt: string | null): Promise<void> {
    const [row] = await tx.$queryRaw<{ status: string; updated_at: Date; shift_id: string | null }[]>`
      SELECT status::text AS status, updated_at, shift_id::text AS shift_id FROM bank_movements WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
    if (!row) throw accountingErrors.bankMovementNotFound();
    if (row.status === 'CANCELLED') throw accountingErrors.bankMovementAlreadyCancelled();
    if (expectedUpdatedAt !== null && row.updated_at.getTime() !== new Date(expectedUpdatedAt).getTime()) throw accountingErrors.bankMovementModified();
    if (!bankMovementMachine.can('REGISTERED', 'cancel')) throw accountingErrors.bankMovementAlreadyCancelled();
    const movement = await tx.bankMovement.findFirstOrThrow({ where: { id }, select: { number: true, type: true, amount: true, currency: true, exchangeRate: true, bankAccountId: true } });

    const entry = await tx.journalEntry.findFirst({ where: { sourceType: 'BANK_MOVEMENT', sourceId: id, sourceEvent: 'bank-movement.registered' }, select: { id: true, period: true } });
    // not booked yet (the worker is behind or parked it): whether a closed reconciliation matched it cannot be known, so the answer does not depend on timing
    if (!entry) throw accountingErrors.movementNotPosted();
    // every account the entry touches (a transfer has two) and every month whose reconciliation could hold one of its lines (a line may be matched in a later month), in key order
    const tagged = await tx.journalLine.findMany({ where: { entryId: entry.id, bankAccountId: { not: null } }, select: { bankAccountId: true } });
    const accountIds = [...new Set([movement.bankAccountId, ...tagged.map((line) => line.bankAccountId as string)])];
    const later = await tx.bankReconciliation.findMany({ where: { bankAccountId: { in: accountIds }, period: { gte: entry.period } }, select: { bankAccountId: true, period: true } });
    const keys = [...new Set([...accountIds.map((accountId) => `${accountId}:${entry.period}`), ...later.map((item) => `${item.bankAccountId}:${item.period}`)])].sort();
    for (const key of keys) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('bank-rec'), hashtext(${key}))`;
    // an open reconciliation somebody is matching in must notice the movement is gone, matched or not
    await tx.bankReconciliation.updateMany({ where: { bankAccountId: { in: accountIds }, period: { gte: entry.period }, status: 'OPEN' }, data: { updatedAt: new Date() } });
    const matches = await tx.bankMatch.findMany({ where: { journalLine: { entryId: entry.id } }, select: { groupId: true, reconciliationId: true, reconciliation: { select: { status: true } } } });
    if (matches.some((match) => match.reconciliation.status === 'CLOSED')) throw accountingErrors.movementReconciled();
    if (matches.length > 0) {
      const groups = [...new Set(matches.map((match) => match.groupId))];
      await tx.bankMatch.deleteMany({ where: { groupId: { in: groups } } });
      await this.audit.log({ action: 'accounting.bank-match.undo', entity: 'BankMovement', entityId: id, before: { groups }, after: { reason: 'MOVEMENT_CANCELLED' } }, asClient(tx));
    }
    if (row.shift_id) {
      const shift = await lockShiftForUpdate(tx, row.shift_id, companyId);
      if (!shift || shift.status !== 'OPEN') throw accountingErrors.cashShiftClosed();
      const bs = movement.currency === 'USD' ? Decimal.of(movement.amount.toFixed(2)).mul(Decimal.of(movement.exchangeRate?.toFixed(4) ?? '0', 4), 2) : Decimal.of(movement.amount.toFixed(2));
      await tx.cashMovement.create({
        data: {
          companyId,
          shiftId: shift.id,
          type: movement.type === 'DEPOSIT' ? 'INCOME' : 'EXPENSE',
          amount: bs.toString(),
          reason: `Anulación del movimiento bancario ${movement.number}`,
          refType: movement.type === 'DEPOSIT' ? 'BANK_DEPOSIT_CANCEL' : 'BANK_WITHDRAWAL_CANCEL',
          refId: id,
          idempotencyKey: `bank-movement-cancel:${id}`,
          userId,
        },
      });
    }
    const to = bankMovementMachine.next('REGISTERED', 'cancel');
    await tx.bankMovement.update({ where: { id }, data: { status: to, cancelReason: reason, cancelledAt: new Date(), cancelledById: userId } });
    await this.outbox.publish(
      'bank-movement.cancelled',
      { movementId: id, number: movement.number, bankAccountId: movement.bankAccountId, reason, userId },
      { tx: asClient(tx), companyId, idempotencyKey: `bank-movement.cancelled:${id}` },
    );
    await this.audit.log({ action: 'accounting.bank-movement.cancel', entity: 'BankMovement', entityId: id, before: { status: 'REGISTERED' }, after: { status: to, number: movement.number, reason } }, asClient(tx));
  }

  async list(query: BankMovementsQueryDto): Promise<BankMovementsResponse> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? BANK_PAGE_SIZE_DEFAULT;
    if ((query.from && !isRealDay(query.from)) || (query.to && !isRealDay(query.to)) || (query.from && query.to && query.from > query.to)) throw accountingErrors.rangeInvalid();
    const where: Prisma.BankMovementWhereInput = {
      ...(query.bankAccountId ? { OR: [{ bankAccountId: query.bankAccountId }, { counterBankAccountId: query.bankAccountId }] } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.from || query.to ? { date: { ...(query.from ? { gte: new Date(`${query.from}T00:00:00Z`) } : {}), ...(query.to ? { lte: new Date(`${query.to}T00:00:00Z`) } : {}) } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.tenant.bankMovement.count({ where }),
      this.prisma.tenant.bankMovement.findMany({ where, orderBy: [{ date: 'desc' }, { number: 'desc' }], skip: (page - 1) * pageSize, take: pageSize, include: ROW_INCLUDE }),
    ]);
    // a movement is booked when its entry and the entry of each live ITF that follows it exist
    const ids = rows.map((row) => row.id);
    const itf = ids.length > 0 ? await this.prisma.tenant.bankMovement.findMany({ where: { parentMovementId: { in: ids }, status: 'REGISTERED' }, select: { id: true, parentMovementId: true } }) : [];
    const entries = ids.length > 0 ? await this.prisma.tenant.journalEntry.findMany({ where: { sourceType: 'BANK_MOVEMENT', sourceId: { in: [...ids, ...itf.map((child) => child.id)] }, sourceEvent: 'bank-movement.registered', status: { in: ['POSTED', 'REVERSED'] } }, select: { sourceId: true } }) : [];
    const posted = new Set(entries.map((entry) => entry.sourceId));
    const isBooked = (id: string): boolean => posted.has(id) && itf.filter((child) => child.parentMovementId === id).every((child) => posted.has(child.id));
    return { rows: rows.map((row) => toRow(row, isBooked(row.id))), total, page, pageSize };
  }

  async detail(id: string): Promise<BankMovementDetail> {
    const row = await this.prisma.tenant.bankMovement.findFirst({ where: { id }, include: { ...ROW_INCLUDE, shift: { select: { id: true, number: true, status: true } } } });
    if (!row) throw accountingErrors.bankMovementNotFound();
    const [entry, creator, itfChildren] = await Promise.all([
      this.prisma.tenant.journalEntry.findFirst({
        where: { sourceType: 'BANK_MOVEMENT', sourceId: id, sourceEvent: 'bank-movement.registered', status: { in: ['POSTED', 'REVERSED'] } },
        select: { id: true, type: true, number: true, fiscalYear: { select: { year: true } } },
      }),
      this.prisma.user.findFirst({ where: { id: row.createdById }, select: { name: true } }),
      this.prisma.tenant.bankMovement.findMany({ where: { parentMovementId: id, status: 'REGISTERED' }, select: { id: true } }),
    ]);
    // the movement and the ITF that follows it: a closed reconciliation matching any of them, or any of them not booked yet, stops the cancel
    const family = [id, ...itfChildren.map((child) => child.id)];
    const [closedMatch, bookedCount] = await Promise.all([
      this.prisma.tenant.bankMatch.count({ where: { journalLine: { entry: { sourceType: 'BANK_MOVEMENT', sourceId: { in: family } } }, reconciliation: { status: 'CLOSED' } } }),
      this.prisma.tenant.journalEntry.count({ where: { sourceType: 'BANK_MOVEMENT', sourceId: { in: family }, sourceEvent: 'bank-movement.registered', status: { in: ['POSTED', 'REVERSED'] } } }),
    ]);
    const booked = bookedCount === family.length;
    return {
      ...toRow(row, booked),
      counterAmount: row.counterAmount?.toFixed(2) ?? null,
      exchangeRate: row.exchangeRate?.toFixed(4) ?? null,
      shift: row.shift ? { id: row.shift.id, number: row.shift.number } : null,
      entry: entry && entry.number !== null && entry.fiscalYear ? { id: entry.id, number: formatEntryNumber(entry.type, entry.fiscalYear.year, entry.number) } : null,
      cancelReason: row.cancelReason,
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      createdBy: creator?.name ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      canCancel: bankMovementMachine.can(row.status, 'cancel') && booked && closedMatch === 0 && (!row.shift || row.shift.status === 'OPEN'),
    };
  }

  private requireCompany(): string {
    const id = this.cls.get('companyId');
    if (!id) throw accountingErrors.bankMovementNotFound();
    return id;
  }

  private requireUser(): string {
    const id = this.cls.get('userId');
    if (!id) throw accountingErrors.bankMovementNotFound();
    return id;
  }
}

const ROW_INCLUDE = {
  bankAccount: { select: { id: true, name: true, currency: true } },
  counterBankAccount: { select: { id: true, name: true, currency: true } },
} satisfies Prisma.BankMovementInclude;

function toRow(row: Prisma.BankMovementGetPayload<{ include: typeof ROW_INCLUDE }>, booked = false): BankMovementRow {
  return {
    id: row.id,
    number: row.number,
    type: row.type,
    date: dayOf(row.date),
    bankAccount: row.bankAccount,
    counterBankAccount: row.counterBankAccount,
    amount: row.amount.toFixed(2),
    currency: row.currency,
    gloss: row.gloss,
    reference: row.reference,
    status: row.status,
    booked,
  };
}
