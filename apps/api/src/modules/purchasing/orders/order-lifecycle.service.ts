import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  approvalRequestMachine,
  InvalidTransitionError,
  orderTotalInBob,
  purchaseOrderMachine,
  requiresApproval,
  type PurchaseOrderDetail,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { purchasingErrors } from '../purchasing.errors';
import { assertFresh, lockOrder, PurchaseOrdersService } from './orders.service';

const asClient = (tx: TenantTransaction): Prisma.TransactionClient => tx as unknown as Prisma.TransactionClient;

/**
 * What happens to a purchase order after it is drafted (HU-COM-02): it is sent to approval, or cancelled. Every command locks the
 * order row, moves the status only through `purchaseOrderMachine` and writes its audit row in the same transaction. Approving,
 * observing and rejecting an order belong to HU-COM-11; sending it to the supplier to HU-COM-12.
 */
@Injectable()
export class PurchaseOrderLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly orders: PurchaseOrdersService,
  ) {}

  /**
   * Sends a draft to approval: it becomes `PENDING_APPROVAL` with one `ApprovalRequest`. When the company set an approval threshold
   * (`purchasing.approvalThreshold`) and the total in Bs is below it, no one has to decide: the order goes straight to `APPROVED`
   * and the audit says `autoApproved`.
   */
  async submit(id: string, expectedUpdatedAt?: string): Promise<PurchaseOrderDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    await this.prisma.tenant.$transaction(async (tx) => {
      const locked = await lockOrder(tx, id, companyId);
      assertFresh(locked, expectedUpdatedAt);
      if (!purchaseOrderMachine.can(locked.status, 'submit')) throw purchasingErrors.invalidTransition(locked.status);

      const order = await tx.purchaseOrder.findFirstOrThrow({
        where: { id },
        select: { total: true, exchangeRate: true, supplier: { select: { status: true } }, _count: { select: { items: true } } },
      });
      if (order._count.items === 0) throw purchasingErrors.orderEmpty();
      if (order.supplier.status !== 'ACTIVE') throw purchasingErrors.supplierInactive();

      const threshold = await this.settings.get('purchasing.approvalThreshold', tx);
      const totalInBob = orderTotalInBob(order.total.toFixed(2), order.exchangeRate.toFixed(4));
      const autoApprove = !requiresApproval(totalInBob, threshold);

      const now = new Date();
      const pending = this.next(locked.status, 'submit');
      if (autoApprove) {
        const approved = this.next(pending, 'approve');
        await tx.purchaseOrder.update({ where: { id }, data: { status: approved, submittedAt: now, approvedAt: now, updatedById: userId } });
        await this.audit.log(
          { action: 'purchasing.order.submit', entity: 'PurchaseOrder', entityId: id, before: { status: locked.status }, after: { status: pending } },
          asClient(tx),
        );
        await this.audit.log(
          {
            action: 'purchasing.order.auto-approve',
            entity: 'PurchaseOrder',
            entityId: id,
            before: { status: pending },
            after: { status: approved, autoApproved: true, totalInBob, threshold },
          },
          asClient(tx),
        );
        return;
      }

      await tx.purchaseOrder.update({ where: { id }, data: { status: pending, submittedAt: now, updatedById: userId } });
      // one pending request per order: a request of an earlier round was decided (the order went back to the draft)
      const open = await tx.approvalRequest.findFirst({ where: { type: 'PURCHASE_ORDER', subjectId: id, status: 'PENDING' }, select: { id: true } });
      if (!open) await tx.approvalRequest.create({ data: { companyId, type: 'PURCHASE_ORDER', subjectId: id, requestedById: userId } });
      await this.audit.log(
        { action: 'purchasing.order.submit', entity: 'PurchaseOrder', entityId: id, before: { status: locked.status }, after: { status: pending, totalInBob } },
        asClient(tx),
      );
    });
    return this.orders.detail(id);
  }

  /** Cancels a draft or an approved order. A request still waiting for a decision is withdrawn with it. */
  async cancel(id: string, expectedUpdatedAt?: string): Promise<PurchaseOrderDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    await this.prisma.tenant.$transaction(async (tx) => {
      const locked = await lockOrder(tx, id, companyId);
      assertFresh(locked, expectedUpdatedAt);
      if (!purchaseOrderMachine.can(locked.status, 'cancel')) throw purchasingErrors.invalidTransition(locked.status);
      const to = this.next(locked.status, 'cancel');

      await tx.purchaseOrder.update({ where: { id }, data: { status: to, cancelledAt: new Date(), updatedById: userId } });
      const open = await tx.approvalRequest.findFirst({ where: { type: 'PURCHASE_ORDER', subjectId: id, status: 'PENDING' }, select: { id: true } });
      if (open) {
        await tx.approvalRequest.update({
          where: { id: open.id },
          data: { status: approvalRequestMachine.next('PENDING', 'withdraw'), decidedById: userId, decidedAt: new Date() },
        });
      }
      await this.audit.log(
        { action: 'purchasing.order.cancel', entity: 'PurchaseOrder', entityId: id, before: { status: locked.status }, after: { status: to } },
        asClient(tx),
      );
    });
    return this.orders.detail(id);
  }

  /** The next status, or the `INVALID_TRANSITION` error of the API when the machine does not allow the event. */
  private next(from: Parameters<typeof purchaseOrderMachine.next>[0], event: Parameters<typeof purchaseOrderMachine.next>[1]) {
    try {
      return purchaseOrderMachine.next(from, event);
    } catch (error) {
      if (error instanceof InvalidTransitionError) throw purchasingErrors.invalidTransition(from);
      throw error;
    }
  }

  private requireCompany(): string {
    const id = this.cls.get('companyId');
    if (!id) throw purchasingErrors.orderNotFound();
    return id;
  }

  private requireUser(): string {
    const id = this.cls.get('userId');
    if (!id) throw purchasingErrors.orderNotFound();
    return id;
  }
}
