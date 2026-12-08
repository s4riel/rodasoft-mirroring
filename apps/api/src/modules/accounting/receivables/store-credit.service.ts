import { Injectable } from '@nestjs/common';
import {
  Decimal,
  RECEIVABLES_DOCUMENT_SERIES,
  laPazToday,
  storeCreditRefundMachine,
  type CancelRequest,
  type StoreCreditRefundDetail,
  type StoreCreditRefundRequest,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { asClient } from '../../purchasing/purchasing-transaction';
import { lockShiftForUpdate } from '../../sales/cash/cash-ledger';
import { loadStoreCredit } from '../../sales/customers/customer-credit-balance';
import { nextSeriesNumber } from '../../sales/document-sequence';
import { isRealDay } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { CANCEL_REASON_MAX, CANCEL_REASON_MIN } from './receivables.dto';
import { accountOption, checkReason, dayOf, lockMyOpenShift, requireBankAccount } from './receivables.shared';

const WRITE_OPTIONS = { timeout: 30_000, maxWait: 15_000 } as const;

/**
 * Giving a customer's store credit back as money (HU-CON-15, `DS-0001`). The balance is read under the customer lock, the same one collections take, so a refund
 * and a collection applying the same credit give one winner. A cash refund leaves from the open shift of the person refunding (REFUND movement, it lowers the
 * expected cash); the entry is written by the worker from `store-credit.refunded`.
 */
@Injectable()
export class StoreCreditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async refund(input: StoreCreditRefundRequest): Promise<StoreCreditRefundDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    if (!isRealDay(input.date) || input.date > laPazToday(new Date())) throw accountingErrors.collectionDateInvalid();
    const amount = Decimal.of(input.amount);
    if (amount.isZero()) throw accountingErrors.collectionInvalid('AMOUNT_INVALID');
    const id = await this.prisma.tenant.$transaction(async (tx) => {
      const customer = await tx.customer.findFirst({ where: { id: input.customerId }, select: { id: true } });
      if (!customer) throw accountingErrors.customerNotFound();
      if (input.method !== 'CASH') await requireBankAccount(tx, input.paymentAccountId);
      else if (input.paymentAccountId) throw accountingErrors.collectionInvalid('PAYMENT_ACCOUNT_NOT_ALLOWED');
      const shift = input.method === 'CASH' ? await lockMyOpenShift(tx, userId, companyId) : null;
      if (input.method === 'CASH' && !shift) throw accountingErrors.refundCashNeedsShift();
      await tx.$queryRaw`SELECT id FROM customers WHERE id = ${customer.id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
      const available = (await loadStoreCredit(tx, [customer.id])).get(customer.id) ?? Decimal.zero();
      if (amount.cmp(available) > 0) throw accountingErrors.storeCreditInsufficient();

      const number = await nextSeriesNumber(tx, companyId, RECEIVABLES_DOCUMENT_SERIES.storeCreditRefund);
      const refund = await tx.storeCreditRefund.create({
        select: { id: true },
        data: {
          companyId,
          number,
          customerId: customer.id,
          date: new Date(`${input.date}T00:00:00Z`),
          amount: amount.toString(),
          method: input.method,
          paymentAccountId: input.method === 'CASH' ? null : (input.paymentAccountId as string),
          reference: input.reference?.trim() || null,
          shiftId: shift?.id ?? null,
          createdById: userId,
        },
      });
      if (shift) {
        await tx.cashMovement.create({
          data: {
            companyId,
            shiftId: shift.id,
            type: 'REFUND',
            amount: amount.toString(),
            reason: `Devolución de saldo a favor ${number}`,
            refType: 'STORE_CREDIT_REFUND',
            refId: refund.id,
            idempotencyKey: `store-credit-refund:${refund.id}`,
            userId,
          },
        });
      }
      await this.outbox.publish(
        'store-credit.refunded',
        { refundId: refund.id, number, customerId: customer.id, amount: amount.toString(), method: input.method, shiftId: shift?.id ?? null, userId },
        { tx: asClient(tx), companyId, idempotencyKey: `store-credit.refunded:${refund.id}` },
      );
      await this.audit.log(
        { action: 'accounting.store-credit.refund', entity: 'StoreCreditRefund', entityId: refund.id, after: { number, customerId: customer.id, amount: amount.toString(), method: input.method, shiftId: shift?.id ?? null } },
        asClient(tx),
      );
      return refund.id;
    }, WRITE_OPTIONS);
    return this.detail(id);
  }

  /** Cancels a refund: the customer has the credit again, and the worker reverses the entry. A cash refund only while its shift is open. */
  async cancel(id: string, input: CancelRequest): Promise<StoreCreditRefundDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    const reason = checkReason(input.reason, CANCEL_REASON_MIN, CANCEL_REASON_MAX);
    await this.prisma.tenant.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<{ status: string; updated_at: Date; shift_id: string | null }[]>`
        SELECT status::text AS status, updated_at, shift_id::text AS shift_id FROM store_credit_refunds WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
      if (!row) throw accountingErrors.storeCreditRefundNotFound();
      if (row.status === 'CANCELLED') throw accountingErrors.collectionAlreadyCancelled();
      if (row.updated_at.getTime() !== new Date(input.expectedUpdatedAt).getTime()) throw accountingErrors.collectionModified();
      const refund = await tx.storeCreditRefund.findFirstOrThrow({ where: { id }, select: { number: true, customerId: true, amount: true } });
      if (row.shift_id) {
        const shift = await lockShiftForUpdate(tx, row.shift_id, companyId);
        if (!shift || shift.status !== 'OPEN') throw accountingErrors.cashShiftClosed();
        await tx.cashMovement.create({
          data: {
            companyId,
            shiftId: shift.id,
            type: 'INCOME',
            amount: refund.amount.toFixed(2),
            reason: `Anulación de la devolución ${refund.number}`,
            refType: 'STORE_CREDIT_REFUND_CANCEL',
            refId: id,
            idempotencyKey: `store-credit-refund-cancel:${id}`,
            userId,
          },
        });
      }
      const to = storeCreditRefundMachine.next('REFUNDED', 'cancel');
      await tx.storeCreditRefund.update({ where: { id }, data: { status: to, cancelReason: reason, cancelledAt: new Date(), cancelledById: userId } });
      await this.outbox.publish(
        'store-credit.refund-cancelled',
        { refundId: id, number: refund.number, customerId: refund.customerId, amount: refund.amount.toFixed(2), reason, userId },
        { tx: asClient(tx), companyId, idempotencyKey: `store-credit.refund-cancelled:${id}` },
      );
      await this.audit.log(
        { action: 'accounting.store-credit.cancel', entity: 'StoreCreditRefund', entityId: id, before: { status: 'REFUNDED' }, after: { status: to, number: refund.number, amount: refund.amount.toFixed(2), reason } },
        asClient(tx),
      );
    }, WRITE_OPTIONS);
    return this.detail(id);
  }

  async detail(id: string): Promise<StoreCreditRefundDetail> {
    const row = await this.prisma.tenant.storeCreditRefund.findFirst({
      where: { id },
      include: { customer: { select: { id: true, code: true, name: true } }, paymentAccount: { select: { id: true, name: true, bankName: true } } },
    });
    if (!row) throw accountingErrors.storeCreditRefundNotFound();
    return {
      id: row.id,
      number: row.number,
      customer: row.customer,
      date: dayOf(row.date),
      amount: row.amount.toFixed(2),
      method: row.method,
      account: row.paymentAccount ? accountOption(row.paymentAccount) : null,
      reference: row.reference,
      status: row.status,
      cancelReason: row.cancelReason,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private requireCompany(): string {
    const id = this.cls.get('companyId');
    if (!id) throw accountingErrors.storeCreditRefundNotFound();
    return id;
  }

  private requireUser(): string {
    const id = this.cls.get('userId');
    if (!id) throw accountingErrors.storeCreditRefundNotFound();
    return id;
  }
}
