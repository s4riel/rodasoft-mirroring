import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { allocateOrder, claimedArrivals, releasableQuantity, TRANSFER_OPEN_STATUSES, transferMachine } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../common/audit/audit.service';
import type { AppClsStore } from '../../common/cls';
import type { TenantTransaction } from '../../common/prisma/prisma.service';
import { StockReservationService, type WarehouseLine } from './stock-reservation.service';

const asTx = (tx: TenantTransaction) => tx as unknown as Prisma.TransactionClient;

interface OrderRef {
  id: string;
  warehouseId: string;
}

/** A line of a sent transfer that carries goods of an order. */
export interface ClaimedLine {
  productId: string;
  claimedQuantity: number;
}

/**
 * The goods of an order that are not (yet) in its warehouse. `SalesOrderItem.reservedQuantity` stays "reserved in the order's
 * warehouse"; what other warehouses hold is in `sales_order_allocations`, and what is on the way is the claim of its
 * transfers. Every method runs inside the caller's transaction, which already holds the lock of the order row; the lock order
 * is order → transfer → products by id.
 */
@Injectable()
export class OrderAllocationService {
  constructor(
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly reservations: StockReservationService,
  ) {}

  /** Locks the order a transfer gathers for, before the transfer itself is locked. Null for an ordinary transfer. */
  async lockOrderOfTransfer(tx: TenantTransaction, transferId: string): Promise<string | null> {
    const transfer = await tx.transfer.findFirst({ where: { id: transferId }, select: { salesOrderId: true } });
    if (!transfer?.salesOrderId) return null;
    await tx.$queryRaw`SELECT id FROM sales_orders WHERE id = ${transfer.salesOrderId}::uuid AND company_id = ${this.companyId()}::uuid FOR UPDATE`;
    return transfer.salesOrderId;
  }

  /** Writes what a new or re-reserved order holds outside its own warehouse. The units are already reserved. */
  async record(tx: TenantTransaction, orderId: string, items: readonly { id: string; productId: string }[], picks: readonly WarehouseLine[]) {
    const companyId = this.companyId();
    const itemOf = new Map(items.map((item) => [item.productId, item.id]));
    for (const pick of picks) {
      const orderItemId = itemOf.get(pick.productId) as string;
      await tx.salesOrderAllocation.upsert({
        where: { orderItemId_warehouseId: { orderItemId, warehouseId: pick.warehouseId } },
        create: { companyId, orderId, orderItemId, warehouseId: pick.warehouseId, quantity: pick.quantity },
        update: { quantity: { increment: pick.quantity } },
      });
    }
  }

  /** Gives back every unit the order holds, in its warehouse and elsewhere, and drops the drafts that were going to move them. */
  async releaseOrder(tx: TenantTransaction, order: OrderRef): Promise<void> {
    const items = await tx.salesOrderItem.findMany({ where: { orderId: order.id } });
    const rows = await tx.salesOrderAllocation.findMany({
      where: { orderId: order.id },
      include: { orderItem: { select: { productId: true } } },
    });
    await this.cancelDrafts(tx, order.id);
    await this.reservations.lockProducts(
      tx,
      items.map((item) => item.productId),
    );
    await this.reservations.release(
      tx,
      order.warehouseId,
      items.map((item) => ({ productId: item.productId, quantity: releasableQuantity(item) })),
    );
    for (const row of rows) {
      await this.reservations.release(tx, row.warehouseId, [{ productId: row.orderItem.productId, quantity: row.quantity }]);
    }
    await tx.salesOrderAllocation.deleteMany({ where: { orderId: order.id } });
    for (const item of items) {
      await tx.salesOrderItem.update({ where: { id: item.id }, data: { reservedQuantity: item.dispatchedQuantity } });
    }
  }

  /**
   * A linked transfer is leaving: the order's reservation at the origin ends here and travels as the claim of the line. The
   * caller locked the products of the transfer and takes the pieces out right after, in the same transaction.
   */
  async claimForTransfer(
    tx: TenantTransaction,
    orderId: string,
    originWarehouseId: string,
    lines: readonly { id: string; productId: string; quantity: number }[],
  ): Promise<void> {
    if (!(await this.openOrder(tx, orderId))) return;
    const rows = await tx.salesOrderAllocation.findMany({
      where: { orderId, warehouseId: originWarehouseId },
      include: { orderItem: { select: { productId: true } } },
    });
    const rowOf = new Map(rows.map((row) => [row.orderItem.productId, row]));
    for (const line of [...lines].sort((a, b) => (a.productId < b.productId ? -1 : 1))) {
      const row = rowOf.get(line.productId);
      const units = row ? Math.min(row.quantity, line.quantity) : 0;
      if (!row || units === 0) continue;
      await this.reservations.release(tx, originWarehouseId, [{ productId: line.productId, quantity: units }]);
      await tx.salesOrderAllocation.update({ where: { id: row.id }, data: { quantity: { decrement: units } } });
      await tx.transferItem.update({ where: { id: line.id }, data: { claimedQuantity: units } });
    }
  }

  /** A sent transfer was cancelled and its pieces are back at the origin: they are the order's again. */
  async restoreClaims(tx: TenantTransaction, orderId: string, originWarehouseId: string, lines: readonly ClaimedLine[]): Promise<void> {
    const order = await this.openOrder(tx, orderId);
    if (!order) return;
    const claimed = lines.filter((line) => line.claimedQuantity > 0);
    const taken = await this.reservations.reserveUpTo(
      tx,
      originWarehouseId,
      claimed.map((line) => ({ productId: line.productId, quantity: line.claimedQuantity })),
    );
    await this.record(
      tx,
      orderId,
      order.items,
      [...taken].map(([productId, quantity]) => ({ productId, quantity, warehouseId: originWarehouseId })),
    );
  }

  /**
   * Pieces of a linked transfer arrived (already in stock). The first ones of each claim are reserved for the order in its
   * warehouse. `before` and `after` are the cumulative received quantities of the line.
   */
  async receiveClaims(
    tx: TenantTransaction,
    orderId: string,
    destinationWarehouseId: string,
    lines: readonly (ClaimedLine & { before: number; after: number })[],
  ): Promise<void> {
    const order = await this.openOrder(tx, orderId);
    if (!order || order.warehouseId !== destinationWarehouseId) return;
    const itemOf = new Map(order.items.map((item) => [item.productId, item]));
    const arrived = lines.flatMap((line) => {
      const item = itemOf.get(line.productId);
      const units = claimedArrivals(line.claimedQuantity, line.after) - claimedArrivals(line.claimedQuantity, line.before);
      return item && units > 0 ? [{ item, productId: line.productId, quantity: Math.min(units, item.quantity - item.reservedQuantity) }] : [];
    });
    const taken = await this.reservations.reserveUpTo(tx, destinationWarehouseId, arrived);
    for (const { item, productId } of arrived) {
      const units = taken.get(productId) ?? 0;
      if (units) await tx.salesOrderItem.update({ where: { id: item.id }, data: { reservedQuantity: { increment: units } } });
    }
  }

  /**
   * Looks for the units the order holds nowhere (lost in a short receipt, say): first in its own warehouse, then in the others.
   * Takes what there is; the rest stays missing. Returns the units found.
   */
  async findMissing(tx: TenantTransaction, orderId: string): Promise<number> {
    const order = await this.openOrder(tx, orderId);
    if (!order) return 0;
    const rows = await tx.salesOrderAllocation.findMany({ where: { orderId }, select: { orderItemId: true, quantity: true } });
    const travelling = await this.inTransit(tx, orderId);
    const missing = order.items.flatMap((item) => {
      const elsewhere = rows.filter((r) => r.orderItemId === item.id).reduce((sum, r) => sum + r.quantity, 0);
      const quantity = item.quantity - item.reservedQuantity - elsewhere - (travelling.get(item.productId) ?? 0);
      return quantity > 0 ? [{ productId: item.productId, quantity }] : [];
    });
    if (missing.length === 0) return 0;

    await this.reservations.lockProducts(
      tx,
      missing.map((line) => line.productId),
    );
    const warehouses = await tx.warehouse.findMany({
      where: { visibleInStore: true, status: 'ACTIVE', branch: { status: 'ACTIVE' } },
      select: { id: true, branchId: true, isMain: true, code: true },
    });
    const levels = await tx.stockLevel.findMany({
      where: { productId: { in: missing.map((l) => l.productId) } },
      select: { productId: true, warehouseId: true, quantity: true, reserved: true },
    });
    const free = (warehouseId: string, productId: string) => {
      const level = levels.find((l) => l.warehouseId === warehouseId && l.productId === productId);
      return level ? Math.max(0, level.quantity - level.reserved) : 0;
    };
    // only what exists can be allocated; the order's warehouse counts even when the store no longer sells from it
    const ids = [...new Set([order.warehouseId, ...warehouses.map((w) => w.id)])];
    const obtainable = missing
      .map((line) => ({ ...line, quantity: Math.min(line.quantity, ids.reduce((sum, id) => sum + free(id, line.productId), 0)) }))
      .filter((line) => line.quantity > 0);
    if (obtainable.length === 0) return 0;
    const own = warehouses.some((w) => w.id === order.warehouseId)
      ? warehouses
      : [...warehouses, { id: order.warehouseId, branchId: order.branchId, isMain: false, code: '' }];
    const allocation = allocateOrder({ lines: obtainable, warehouses: own, availableIn: free, gatheringWarehouseId: order.warehouseId });
    if (!allocation.ok) return 0;

    await this.reservations.reserveAcross(tx, allocation.picks);
    await this.record(
      tx,
      orderId,
      order.items,
      allocation.picks.filter((p) => p.warehouseId !== order.warehouseId),
    );
    for (const pick of allocation.picks.filter((p) => p.warehouseId === order.warehouseId)) {
      const item = order.items.find((i) => i.productId === pick.productId);
      if (item) await tx.salesOrderItem.update({ where: { id: item.id }, data: { reservedQuantity: { increment: pick.quantity } } });
    }
    const found = allocation.picks.reduce((sum, p) => sum + p.quantity, 0);
    await this.audit.log(
      { action: 'store.order.allocation.replace', entity: 'SalesOrder', entityId: orderId, after: { picks: allocation.picks } },
      asTx(tx),
    );
    return found;
  }

  /** Claimed units still on the way, per product. */
  async inTransit(tx: Pick<TenantTransaction, 'transferItem'>, orderId: string): Promise<Map<string, number>> {
    const items = await tx.transferItem.findMany({
      where: { claimedQuantity: { gt: 0 }, transfer: { salesOrderId: orderId, status: { in: [...TRANSFER_OPEN_STATUSES] } } },
      select: { productId: true, claimedQuantity: true, receivedQuantity: true },
    });
    const travelling = new Map<string, number>();
    for (const item of items) {
      const units = item.claimedQuantity - claimedArrivals(item.claimedQuantity, item.receivedQuantity);
      travelling.set(item.productId, (travelling.get(item.productId) ?? 0) + units);
    }
    return travelling;
  }

  /** The order with its lines, or null once it takes no more goods (cancelled or dispatched whole). */
  private async openOrder(tx: TenantTransaction, orderId: string) {
    return tx.salesOrder.findFirst({
      where: { id: orderId, status: { in: ['OPEN', 'PARTIALLY_DISPATCHED'] } },
      include: { items: true },
    });
  }

  private async cancelDrafts(tx: TenantTransaction, orderId: string): Promise<void> {
    const drafts = await tx.transfer.findMany({ where: { salesOrderId: orderId, status: 'DRAFT' }, select: { id: true }, orderBy: { id: 'asc' } });
    for (const { id } of drafts) {
      // checked again under the lock: it may have been sent meanwhile, and then it simply arrives as free stock
      const [row] = await tx.$queryRaw<{ status: 'DRAFT' | 'IN_TRANSIT' }[]>`
        SELECT status::text AS status FROM transfers WHERE id = ${id}::uuid AND company_id = ${this.companyId()}::uuid FOR UPDATE`;
      if (row?.status !== 'DRAFT') continue;
      const status = transferMachine.next(row.status, 'cancel');
      await tx.transfer.update({ where: { id }, data: { status } });
      await this.audit.log(
        { action: 'inventory.transfer.cancel', entity: 'Transfer', entityId: id, before: { status: row.status }, after: { status, reason: 'order released' } },
        asTx(tx),
      );
    }
  }

  private companyId(): string {
    const id = this.cls.get('companyId');
    if (!id) throw new Error('OrderAllocationService needs a company in the request context');
    return id;
  }
}
