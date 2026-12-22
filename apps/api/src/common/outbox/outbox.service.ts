import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../cls';
import { PrismaService, type TenantTransaction } from '../prisma/prisma.service';

/** Known event types. The worker routes each type to a queue (see apps/worker/src/outbox). */
export type OutboxType =
  | 'sale.completed'
  | 'sale.receipt-email'
  | 'sales.quote-email'
  | 'sales.cash-shift.opened'
  | 'sales.cash-shift.float-mismatch'
  | 'sales.cash-shift.closed'
  | 'sales.cash-shift.difference'
  | 'sales.cash-shift.reviewed'
  | 'sales.price.changed'
  | 'sales.prices.bulk-changed'
  | 'sales.cash-movement.created'
  | 'sales.cash-expense.requested'
  | 'sales.cash-expense.decided'
  | 'sales.cancellation.requested'
  | 'sales.cancellation.withdrawn'
  | 'sales.cancellation.approved'
  | 'sales.cancellation.rejected'
  | 'sales.order.created'
  | 'sales.order.cancelled'
  | 'sales.order.dispatched'
  | 'sales.return.requested'
  | 'sales.return.completed'
  | 'sales.return.rejected'
  | 'invoice.issue'
  | 'credit-note.issue'
  | 'invoice.email'
  | 'invoicing.nit-exception.requested'
  | 'invoicing.nit-exception.decided'
  | 'entry.generate'
  | 'inventory.product-created'
  | 'inventory.product-updated'
  | 'inventory.product-status-changed'
  | 'inventory.stock.changed'
  | 'inventory.warehouse.changed'
  | 'store.product.visibility-changed'
  | 'inventory.transfer.sent'
  | 'inventory.transfer.cancelled'
  | 'inventory.transfer.received_partial'
  | 'inventory.transfer.received'
  | 'inventory.adjustment.pending'
  | 'purchase-order.email'
  | 'goods-receipt.confirmed'
  | 'purchase-invoice.registered'
  | 'supplier-payment.paid'
  | 'collection.registered'
  | 'collection.cancelled'
  | 'store-credit.refunded'
  | 'store-credit.refund-cancelled'
  | 'bank-movement.registered'
  | 'bank-movement.cancelled'
  | 'fixed-asset.registered'
  | 'fixed-asset.disposed'
  | 'depreciation-run.posted'
  | 'depreciation-run.cancelled'
  | 'tax-return.filed'
  | 'tax-return.reopened'
  | 'tax-return.paid'
  | 'iue.provisioned'
  | 'customer-statement.email'
  | 'import-file.confirmed'
  | 'crm.activity.reminder'
  | 'tax.reminder'
  | 'settings.mail-test'
  | 'settings.backup-run'
  | 'store.contact-message'
  | 'store.order.created'
  | 'store.order.proof-submitted'
  | 'store.order.payment-confirmed'
  | 'store.order.payment-rejected'
  | 'store.order.expired';

type Tx = Prisma.TransactionClient | PrismaService | TenantTransaction;

/** `a ?? b` typed as `unknown`: the compiler never has to compare the tenant-extended client types (their union overflows its stack). */
const firstDefined = (a: unknown, b: unknown): unknown => a ?? b;

@Injectable()
export class OutboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
  ) {}

  /**
   * Enqueues an event. ALWAYS pass the `tx` of the business change's transaction:
   * if the transaction rolls back, the event does not exist either.
   */
  async publish(
    type: OutboxType,
    payload: Record<string, unknown>,
    opts: { tx?: Tx; idempotencyKey?: string; companyId?: string | null; availableAt?: Date } = {},
  ) {
    // `outbox_events` is not a tenant model, so every client variant exposes the same delegate; the cast keeps the compiler
    // from comparing the tenant-extended types, which grow with every tenant model
    const tx = firstDefined(opts.tx, this.prisma) as Prisma.TransactionClient;
    return tx.outboxEvent.create({
      data: {
        type,
        payload: payload as Prisma.InputJsonValue,
        idempotencyKey: opts.idempotencyKey,
        companyId: opts.companyId ?? this.cls.get('companyId'),
        availableAt: opts.availableAt,
      },
    });
  }
}
