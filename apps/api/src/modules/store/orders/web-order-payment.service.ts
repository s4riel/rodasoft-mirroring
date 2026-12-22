import { Injectable } from '@nestjs/common';
import type { Prisma, WebOrder } from '@prisma/client';
import { releasableQuantity, salesOrderMachine, webPaymentMachine, type WebPaymentEvent } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { MembershipService } from '../../access/membership.service';
import { StockReservationService } from '../../inventory/stock-reservation.service';
import { StoreCheckoutService } from './store-checkout.service';
import { webOrderErrors } from './web-order.errors';

const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 };
const asTx = (tx: TenantTransaction) => tx as unknown as Prisma.TransactionClient;

type LockedWebOrder = Prisma.WebOrderGetPayload<{ include: { order: { include: { items: true } } } }>;

/** The decisions about the payment of a web order: confirm, reject and the expiry of the unpaid ones (HU-TIE-01, HU-WEB-20). */
@Injectable()
export class WebOrderPaymentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly reservations: StockReservationService,
    private readonly membership: MembershipService,
    private readonly checkout: StoreCheckoutService,
  ) {}

  /** `IN_REVIEW → CONFIRMED`: from here the order is dispatched and invoiced by the normal sales flow. */
  async confirm(id: string, reference: string | null): Promise<void> {
    await this.decide(id, 'confirm', async (tx, web) => {
      await tx.webOrder.update({
        where: { id },
        data: { paymentStatus: 'CONFIRMED', reviewedAt: new Date(), reviewedById: this.cls.get('userId'), paymentReference: reference, rejectionReason: null, expiresAt: null },
      });
      await this.record(tx, web, 'store.order.payment.confirm', 'store.order.payment-confirmed', 'CONFIRMED', { reference });
    });
  }

  /** `IN_REVIEW → REJECTED`: the stock goes back; the buyer has the expiry window to upload another receipt. */
  async reject(id: string, reason: string): Promise<void> {
    await this.decide(id, 'reject', async (tx, web) => {
      await this.releaseStock(tx, web);
      const { expiryHours } = await this.checkout.paymentSetup(tx);
      await tx.webOrder.update({
        where: { id },
        data: {
          paymentStatus: 'REJECTED',
          reviewedAt: new Date(),
          reviewedById: this.cls.get('userId'),
          rejectionReason: reason,
          expiresAt: new Date(Date.now() + expiryHours * 3_600_000),
        },
      });
      await this.record(tx, web, 'store.order.payment.reject', 'store.order.payment-rejected', 'REJECTED', { reason });
    });
  }

  /**
   * Cancels the unpaid orders whose time ran out, of every company, and gives their stock back. Each order is its own
   * transaction and is checked again under its lock, so several API instances can run it at once.
   */
  async expireOverdue(now = new Date()): Promise<number> {
    const due = await this.prisma.webOrder.findMany({
      where: { paymentStatus: { in: ['AWAITING_PROOF', 'REJECTED'] }, expiresAt: { lte: now } },
      select: { id: true, companyId: true },
      orderBy: { expiresAt: 'asc' },
      take: 100,
    });
    let expired = 0;
    for (const row of due) {
      const done = await this.cls.run(async () => {
        this.cls.set('companyId', row.companyId);
        this.cls.set('userId', null);
        this.cls.set('ip', null);
        this.cls.set('userAgent', null);
        return this.expireOne(row.id, now);
      });
      if (done) expired += 1;
    }
    return expired;
  }

  private async expireOne(id: string, now: Date): Promise<boolean> {
    return this.prisma.tenant.$transaction(async (tx) => {
      const web = await this.lock(tx, id);
      if (!web || !web.expiresAt || web.expiresAt > now || !webPaymentMachine.can(web.paymentStatus, 'expire')) return false;
      await this.releaseStock(tx, web);
      const orderStatus = salesOrderMachine.next(web.order.status, 'cancel');
      await tx.salesOrder.update({ where: { id: web.orderId }, data: { status: orderStatus, cancelledAt: now } });
      await tx.webOrder.update({ where: { id }, data: { paymentStatus: 'EXPIRED', expiresAt: null } });
      await this.record(tx, web, 'store.order.expire', 'store.order.expired', 'EXPIRED', {});
      return true;
    }, TX_OPTIONS);
  }

  private async decide(id: string, event: WebPaymentEvent, apply: (tx: TenantTransaction, web: LockedWebOrder) => Promise<void>): Promise<void> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const web = await this.lock(tx, id);
      const membershipId = this.cls.get('membershipId');
      const branchIds = membershipId ? await this.membership.operableBranchIds(membershipId) : [];
      // an order of a branch the user does not operate is not theirs to decide
      if (!web || (branchIds && !branchIds.includes(web.order.branchId))) throw webOrderErrors.notFound();
      if (!webPaymentMachine.can(web.paymentStatus, event)) throw webOrderErrors.paymentTransition(web.paymentStatus);
      await apply(tx, web);
    }, TX_OPTIONS);
  }

  /** Locks the sales order first (the order of every writer of a web order), then reads the web order. */
  private async lock(tx: TenantTransaction, id: string): Promise<LockedWebOrder | null> {
    const found: Pick<WebOrder, 'orderId'> | null = await tx.webOrder.findFirst({ where: { id }, select: { orderId: true } });
    if (!found) return null;
    await tx.$queryRaw`SELECT id FROM sales_orders WHERE id = ${found.orderId}::uuid AND company_id = ${this.cls.get('companyId')}::uuid FOR UPDATE`;
    return tx.webOrder.findFirst({ where: { id }, include: { order: { include: { items: true } } } });
  }

  private async releaseStock(tx: TenantTransaction, web: LockedWebOrder): Promise<void> {
    await this.reservations.release(
      tx,
      web.order.warehouseId,
      web.order.items.map((item) => ({ productId: item.productId, quantity: releasableQuantity(item) })),
    );
    for (const item of web.order.items) {
      await tx.salesOrderItem.update({ where: { id: item.id }, data: { reservedQuantity: item.dispatchedQuantity } });
    }
  }

  private async record(
    tx: TenantTransaction,
    web: LockedWebOrder,
    action: string,
    event: 'store.order.payment-confirmed' | 'store.order.payment-rejected' | 'store.order.expired',
    next: string,
    extra: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.log(
      { action, entity: 'SalesOrder', entityId: web.orderId, before: { paymentStatus: web.paymentStatus }, after: { paymentStatus: next, ...extra } },
      asTx(tx),
    );
    await this.outbox.publish(event, { orderId: web.orderId, orderNumber: web.order.number, ...extra }, { tx, idempotencyKey: `${event}:${web.id}:${web.proofCount}` });
  }
}
