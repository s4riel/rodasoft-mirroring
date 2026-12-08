import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  Decimal,
  goodsReceiptMachine,
  GOODS_RECEIPT_REF_TYPE,
  importFileMachine,
  isOrderReceivable,
  MONEY_SCALE,
  purchaseOrderMachine,
  receiptLineValue,
  unitCostInBob,
  validateReceipt,
  type GoodsReceiptDetail,
  type GoodsReceiptStatus,
  type GoodsReceiptWriteRequest,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { StockMovementService } from '../../inventory/stock-movement.service';
import { lockOrder, PurchaseOrdersService } from '../orders/orders.service';
import { nextPurchasingNumber } from '../purchasing-numbering';
import { purchasingErrors } from '../purchasing.errors';
import { ProductCostService } from '../product-cost.service';
import { GoodsReceiptsService } from './receipts.service';
import { asClient, LONG_WRITE_TRANSACTION_OPTIONS } from '../purchasing-transaction';

/** One line of the receipt as it is decided: what the order line had pending and what arrived. */
interface ReceiptRow {
  itemId: string;
  productId: string;
  position: number;
  quantity: number;
  receivedBefore: number;
  pending: number;
  received: number;
  /** Unit cost of the order, in the currency of the order. */
  unitCost: string;
  /** Unit cost in Bs (order cost times the rate of the order): what the stock movement carries. */
  unitCostBob: string;
}

/** A file that is closed, cancelled or missing no longer takes goods. */
function isImportFileOpen(file: { status: string } | null): boolean {
  return file !== null && file.status !== 'CLOSED' && file.status !== 'CANCELLED';
}

/**
 * Confirms a goods receipt in one shot (HU-COM-03, 14). There are no partial receipts: one receipt brings the whole order, so a
 * receipt that is short or in excess is refused. Everything runs in one transaction under the lock of the order row: the pieces enter
 * the warehouse of the order as `PURCHASE_RECEIPT` movements (through `StockMovementService`, products in id order), the received
 * quantity of the order lines goes up, the order is received through its machine and a domestic receipt may update the weighted average cost.
 *
 * Lock order, the same every other stock writer follows: the import file (when the order is in import), the order row, then the
 * products (inside the movement service, sorted by id).
 */
@Injectable()
export class GoodsReceiptConfirmationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly settings: SettingsService,
    private readonly stock: StockMovementService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly costs: ProductCostService,
    private readonly orders: PurchaseOrdersService,
    private readonly receipts: GoodsReceiptsService,
  ) {}

  async create(input: GoodsReceiptWriteRequest): Promise<GoodsReceiptDetail> {
    const companyId = this.cls.get('companyId');
    const userId = this.cls.get('userId');
    if (!companyId || !userId) throw purchasingErrors.receiptNotFound();

    const id = await this.prisma.tenant.$transaction(async (tx) => {
      // an order in import: its file is locked before the order, the order every import command follows
      const peek = await tx.purchaseOrder.findFirst({ where: { id: input.purchaseOrderId }, select: { status: true } });
      const importFile = peek?.status === 'IN_IMPORT' ? await this.lockImportFile(tx, input.purchaseOrderId, companyId) : null;
      const locked = await lockOrder(tx, input.purchaseOrderId, companyId);
      const order = await tx.purchaseOrder.findFirstOrThrow({
        where: { id: input.purchaseOrderId },
        include: { items: { orderBy: { position: 'asc' } }, supplier: { select: { origin: true } } },
      });
      await this.orders.assertBranchVisible(order.branchId);
      if (!isOrderReceivable(locked.status)) throw purchasingErrors.receiptOrderNotReceivable(locked.status);
      // goods may only arrive against a file that is still open
      if (locked.status === 'IN_IMPORT' && !isImportFileOpen(importFile)) throw purchasingErrors.receiptOrderNotReceivable(locked.status);

      const rows = this.rowsOf(order, input);
      // all or nothing: every line arrives complete
      const refused = validateReceipt(rows.map((row) => ({ pending: row.pending, received: row.received })), false);
      if (refused === 'EMPTY') throw purchasingErrors.receiptEmpty();
      if (refused === 'EXCESS') throw purchasingErrors.receiptExcess();
      if (refused === 'PARTIAL_NOT_ALLOWED') throw purchasingErrors.receiptPartialNotAllowed();

      const receiptStatus = goodsReceiptMachine.next('DRAFT', 'confirm') as GoodsReceiptStatus;
      const number = await nextPurchasingNumber(tx, companyId, 'goodsReceipt', order.branchId);
      const total = rows.reduce((sum, row) => sum.add(Decimal.of(receiptLineValue(row.received, row.unitCost), MONEY_SCALE)), Decimal.zero(MONEY_SCALE)).toString();
      const now = new Date();

      const receipt = await tx.goodsReceipt.create({
        select: { id: true },
        data: {
          companyId,
          number,
          purchaseOrderId: order.id,
          importFileId: importFile?.id ?? null,
          branchId: order.branchId,
          // the destination is always the warehouse of the order: the client cannot choose it
          warehouseId: order.warehouseId,
          currency: order.currency,
          exchangeRate: order.exchangeRate,
          total,
          status: receiptStatus,
          notes: input.notes ?? null,
          confirmedAt: now,
          confirmedById: userId,
          items: {
            create: rows.map((row) => ({
              companyId,
              orderItemId: row.itemId,
              productId: row.productId,
              position: row.position,
              pending: row.pending,
              received: row.received,
              difference: 0,
              unitCost: row.unitCost,
              subtotal: receiptLineValue(row.received, row.unitCost),
            })),
          },
        },
      });

      // stock, products in id order so two receipts that share products lock them in the same order
      const arrived = [...rows].sort((a, b) => (a.productId < b.productId ? -1 : 1));
      const updateCost = locked.status !== 'IN_IMPORT' && (await this.settings.get('purchasing.updateCostOnReceipt', tx));
      for (const row of arrived) {
        await this.stock.apply(tx, {
          productId: row.productId,
          warehouseId: order.warehouseId,
          type: 'PURCHASE_RECEIPT',
          quantity: row.received,
          reason: `Recepción ${number}`,
          refType: GOODS_RECEIPT_REF_TYPE,
          refId: receipt.id,
          refNumber: number,
          unitCost: row.unitCostBob,
        });
        // a domestic receipt revalues the product; an import keeps the provisional cost until the file is confirmed (HU-COM-17)
        if (updateCost) {
          await this.costs.applyAverage(tx, {
            productId: row.productId,
            inQty: row.received,
            inUnitCost: row.unitCostBob,
            source: { type: GOODS_RECEIPT_REF_TYPE, id: receipt.id, number },
          });
        }
      }
      for (const row of rows) {
        await tx.purchaseOrderItem.update({ where: { id: row.itemId }, data: { receivedQuantity: row.receivedBefore + row.received } });
      }

      // an order in import stays `IN_IMPORT` until its file is confirmed (HU-COM-17); the others are received with this receipt
      const orderStatus = locked.status === 'IN_IMPORT' ? locked.status : purchaseOrderMachine.next(locked.status, 'receiveAll');
      await tx.purchaseOrder.update({
        where: { id: order.id },
        data: { status: orderStatus, updatedById: userId, ...(orderStatus === 'RECEIVED' ? { receivedAt: now } : {}) },
      });

      // an invoice registered before the goods arrived could not invoice the order then: it does now that the order is received
      if (orderStatus === 'RECEIVED') {
        const invoiced = await tx.purchaseInvoice.findFirst({ where: { purchaseOrderId: order.id, status: { in: ['REGISTERED', 'OBSERVED'] } }, select: { id: true } });
        if (invoiced) await tx.purchaseOrder.update({ where: { id: order.id }, data: { status: purchaseOrderMachine.next('RECEIVED', 'invoice') } });
      }

      // the file is received with the receipt of its order
      if (importFile && importFileMachine.can(importFile.status, 'receive')) {
        await tx.importFile.update({ where: { id: importFile.id }, data: { status: importFileMachine.next(importFile.status, 'receive'), receivedAt: now } });
      }

      await this.audit.log(
        {
          action: 'purchasing.receipt.confirm',
          entity: 'GoodsReceipt',
          entityId: receipt.id,
          after: {
            number,
            status: receiptStatus,
            orderId: order.id,
            orderNumber: order.number,
            orderStatus,
            pieces: arrived.reduce((sum, row) => sum + row.received, 0),
            total,
          },
        },
        asClient(tx),
      );
      await this.outbox.publish(
        'goods-receipt.confirmed',
        {
          receiptId: receipt.id,
          number,
          orderId: order.id,
          warehouseId: order.warehouseId,
          currency: order.currency,
          exchangeRate: order.exchangeRate.toFixed(4),
          total,
          userId,
        },
        { tx, companyId, idempotencyKey: `goods-receipt.confirmed:${receipt.id}` },
      );
      return receipt.id;
    }, LONG_WRITE_TRANSACTION_OPTIONS);
    return this.receipts.detail(id);
  }

  /** Locks the file of an order in import (`FOR UPDATE`) and tells its status; null when the order has no file. */
  private async lockImportFile(tx: TenantTransaction, orderId: string, companyId: string): Promise<{ id: string; status: Parameters<typeof importFileMachine.next>[0] } | null> {
    const [row] = await tx.$queryRaw<{ id: string; status: string }[]>`
      SELECT id, status::text AS status FROM import_files WHERE purchase_order_id = ${orderId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
    return row ? { id: row.id, status: row.status as Parameters<typeof importFileMachine.next>[0] } : null;
  }

  /**
   * The lines of the receipt: every order line. A line the order does not have, or named twice, is refused. A line that is not named
   * arrived with 0, which the all-or-nothing rule then refuses.
   */
  private rowsOf(order: { exchangeRate: Prisma.Decimal; items: { id: string; productId: string; position: number; quantity: number; receivedQuantity: number; unitCost: Prisma.Decimal }[] }, input: GoodsReceiptWriteRequest): ReceiptRow[] {
    const items = new Map(order.items.map((item) => [item.id, item]));
    const named = new Map<string, number>();
    for (const line of input.lines) {
      if (!items.has(line.orderItemId) || named.has(line.orderItemId)) throw purchasingErrors.receiptLineInvalid();
      named.set(line.orderItemId, line.received);
    }
    const rate = order.exchangeRate.toFixed(4);
    return order.items
      .map((item): ReceiptRow => {
        const unitCost = item.unitCost.toFixed(4);
        return {
          itemId: item.id,
          productId: item.productId,
          position: item.position,
          quantity: item.quantity,
          receivedBefore: item.receivedQuantity,
          pending: Math.max(0, item.quantity - item.receivedQuantity),
          received: named.get(item.id) ?? 0,
          unitCost,
          unitCostBob: unitCostInBob(unitCost, rate),
        };
      })
      .filter((row) => row.pending > 0 || row.received > 0);
  }
}
