import { Injectable } from '@nestjs/common';
import {
  InvalidTransitionError,
  isEmailValid,
  purchaseOrderMachine,
  sendNeedsEmail,
  supplierTermLabel,
  type PurchaseOrderDetail,
  type PurchaseOrderPrintData,
  type PurchaseOrderSendRequest,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { ImportCommandsService } from '../imports/import-commands.service';
import { purchasingErrors } from '../purchasing.errors';
import { assertFresh, lockOrder, PurchaseOrdersService } from './orders.service';
import { PurchaseOrderPdfService } from './purchase-order-pdf.service';
import { asClient } from '../purchasing-transaction';

const day = (date: Date): string => date.toISOString().slice(0, 10);

/**
 * Sends an approved order to the supplier (HU-COM-12, CO-08): by e-mail (the PDF travels as an outbox event written in the same
 * transaction, so a rolled back send never mails anything), printed, or both. The order moves to `SENT` through the machine.
 * "Impresión" needs nothing more than the status: the ERP opens the print page of the order.
 */
@Injectable()
export class PurchaseOrderSendService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly pdf: PurchaseOrderPdfService,
    private readonly orders: PurchaseOrdersService,
    private readonly imports: ImportCommandsService,
  ) {}

  async send(id: string, input: PurchaseOrderSendRequest): Promise<PurchaseOrderDetail> {
    const companyId = this.cls.get('companyId');
    const userId = this.cls.get('userId');
    if (!companyId || !userId) throw purchasingErrors.orderNotFound();
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { tradeName: true } });

    await this.prisma.tenant.$transaction(async (tx) => {
      const locked = await lockOrder(tx, id, companyId);
      const order = await tx.purchaseOrder.findFirstOrThrow({
        where: { id },
        include: {
          supplier: { select: { name: true, nit: true, email: true, origin: true } },
          branch: { select: { name: true } },
          items: { orderBy: { position: 'asc' }, include: { product: { select: { manufacturerCode: true, name: true, dimensions: { select: { weight: true } } } } } },
        },
      });
      await this.orders.assertBranchVisible(order.branchId);
      assertFresh(locked, input.expectedUpdatedAt);
      if (!purchaseOrderMachine.can(locked.status, 'send')) throw purchasingErrors.invalidTransition(locked.status);

      let email: string | null = null;
      if (sendNeedsEmail(input.via)) {
        email = (input.email?.trim() || order.supplier.email || '').trim();
        if (!email) throw purchasingErrors.orderEmailRequired();
        if (!isEmailValid(email)) throw purchasingErrors.orderEmailInvalid();
      }
      const sent = this.next(locked.status, 'send');
      // an order to a foreign supplier goes straight into import: its file opens in the same transaction
      const foreign = order.supplier.origin === 'FOREIGN';
      const to = foreign ? this.next(sent, 'startImport') : sent;

      await tx.purchaseOrder.update({ where: { id }, data: { status: to, sentAt: new Date(), sendVia: input.via, sentToEmail: email, updatedById: userId } });
      if (foreign) {
        await this.imports.openForOrder(tx, {
          companyId,
          userId,
          order: { id, branchId: order.branchId, supplierId: order.supplierId, currency: order.currency, exchangeRate: order.exchangeRate, items: order.items.map((item) => ({ id: item.id, productId: item.productId, position: item.position, quantity: item.quantity, unitCost: item.unitCost, weightKg: item.product.dimensions?.weight ?? null })) },
        });
      }
      if (email) {
        const print: PurchaseOrderPrintData = {
          number: order.number,
          company: company.tradeName,
          supplier: { name: order.supplier.name, nit: order.supplier.nit },
          branch: order.branch.name,
          currency: order.currency,
          expectedAt: day(order.expectedAt),
          termLabel: supplierTermLabel({ days: order.paymentTermDays, advancePercent: order.advancePercent?.toFixed(2) ?? null }),
          notes: order.notes,
          lines: order.items.map((item) => ({
            code: item.product.manufacturerCode,
            name: item.product.name,
            quantity: item.quantity,
            unitCost: item.unitCost.toFixed(4),
            subtotal: item.subtotal.toFixed(2),
          })),
          total: order.total.toFixed(2),
        };
        const pdf = await this.pdf.render(print);
        await this.outbox.publish(
          'purchase-order.email',
          { email, number: order.number, company: company.tradeName, supplier: order.supplier.name, currency: order.currency, total: print.total, pdfBase64: pdf.toString('base64') },
          { tx, idempotencyKey: `purchase-order-email:${id}` },
        );
      }
      await this.audit.log(
        { action: 'purchasing.order.send', entity: 'PurchaseOrder', entityId: id, before: { status: locked.status }, after: { status: to, via: input.via, email, import: foreign } },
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
