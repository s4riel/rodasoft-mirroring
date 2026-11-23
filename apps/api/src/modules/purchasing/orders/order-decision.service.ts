import { Injectable } from '@nestjs/common';
import {
  approvalRequestMachine,
  InvalidTransitionError,
  orderTotalInBob,
  purchaseOrderMachine,
  validateOrderDecision,
  type OrderDecision,
  type PurchaseOrderDecideRequest,
  type PurchaseOrderDetail,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { purchasingErrors } from '../purchasing.errors';
import { assertFresh, lockOrder, PurchaseOrdersService } from './orders.service';
import { asClient } from '../purchasing-transaction';

const EVENT_OF = { APPROVE: 'approve', QUERY: 'query', REJECT: 'reject' } as const satisfies Record<OrderDecision, 'approve' | 'query' | 'reject'>;
const AUDIT_OF = { APPROVE: 'purchasing.order.approve', QUERY: 'purchasing.order.query', REJECT: 'purchasing.order.reject' } as const satisfies Record<OrderDecision, string>;

/**
 * Management decides an order that waits for approval (HU-COM-11, CO-07). "Observar" sends it back to the draft, where it can be
 * edited and submitted again (which opens a new request); "Rechazar" closes it. The generic `ApprovalRequest` follows through
 * `approvalRequestMachine`: a query is stored as a rejected request, and the audit entry says `query`. The order row is locked,
 * so two decisions at once give one winner.
 */
@Injectable()
export class PurchaseOrderDecisionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly orders: PurchaseOrdersService,
  ) {}

  async decide(id: string, input: PurchaseOrderDecideRequest): Promise<PurchaseOrderDetail> {
    const companyId = this.cls.get('companyId');
    const userId = this.cls.get('userId');
    if (!companyId || !userId) throw purchasingErrors.orderNotFound();
    const errors = validateOrderDecision(input);
    if (errors.some((error) => error.field === 'comment' && error.error === 'REQUIRED')) throw purchasingErrors.orderCommentRequired();
    if (errors.length > 0) throw purchasingErrors.validation(errors);
    const comment = input.comment?.trim() || null;
    const event = EVENT_OF[input.decision];

    await this.prisma.tenant.$transaction(async (tx) => {
      const locked = await lockOrder(tx, id, companyId);
      const order = await tx.purchaseOrder.findFirstOrThrow({ where: { id }, select: { branchId: true, total: true, currency: true, exchangeRate: true } });
      await this.orders.assertBranchVisible(order.branchId);
      assertFresh(locked, input.expectedUpdatedAt);
      if (!purchaseOrderMachine.can(locked.status, event)) throw purchasingErrors.invalidTransition(locked.status);
      const to = this.next(locked.status, event);

      const request = await tx.approvalRequest.findFirst({ where: { type: 'PURCHASE_ORDER', subjectId: id, status: 'PENDING' }, select: { id: true } });
      if (!request) throw purchasingErrors.invalidTransition(locked.status);

      const now = new Date();
      await tx.purchaseOrder.update({
        where: { id },
        data: { status: to, updatedById: userId, ...(event === 'approve' ? { approvedAt: now } : {}), ...(event === 'reject' ? { rejectedAt: now } : {}) },
      });
      // a query closes the request like a rejection; the audit entry keeps the difference
      await tx.approvalRequest.update({
        where: { id: request.id },
        data: { status: approvalRequestMachine.next('PENDING', event === 'approve' ? 'approve' : 'reject'), decidedById: userId, decidedAt: now, comment },
      });
      const total = order.total.toFixed(2);
      await this.audit.log(
        {
          action: AUDIT_OF[input.decision],
          entity: 'PurchaseOrder',
          entityId: id,
          before: { status: locked.status },
          after: { status: to, decision: input.decision, comment, total, currency: order.currency, totalInBob: orderTotalInBob(total, order.exchangeRate.toFixed(4)) },
        },
        asClient(tx),
      );
    });
    return this.orders.detail(id);
  }

  private next(from: Parameters<typeof purchaseOrderMachine.next>[0], event: Parameters<typeof purchaseOrderMachine.next>[1]) {
    try {
      return purchaseOrderMachine.next(from, event);
    } catch (error) {
      if (error instanceof InvalidTransitionError) throw purchasingErrors.invalidTransition(from);
      throw error;
    }
  }
}
