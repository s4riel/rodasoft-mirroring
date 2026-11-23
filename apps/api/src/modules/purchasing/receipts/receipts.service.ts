import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  isOrderReceivable,
  PURCHASING_PAGE_SIZE_DEFAULT,
  receiptDifferences,
  RECEIVABLE_ORDER_STATUSES,
  sumByCurrency,
  type GoodsReceiptDetail,
  type GoodsReceiptFormContext,
  type GoodsReceiptListItem,
  type GoodsReceiptListQuery,
  type GoodsReceiptListResponse,
  type ReceivableOrder,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { MembershipService } from '../../access/membership.service';
import { purchasingErrors } from '../purchasing.errors';

const day = (date: Date): string => date.toISOString().slice(0, 10);

/**
 * Reading goods receipts (HU-COM-13, HU-COM-03 CO-12): the list with its totals per currency, the detail of a receipt, the orders that
 * can receive goods now and the form context of one of them. A user sees the receipts and orders of the branches they operate.
 */
@Injectable()
export class GoodsReceiptsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly settings: SettingsService,
    private readonly membership: MembershipService,
  ) {}

  async list(query: GoodsReceiptListQuery): Promise<GoodsReceiptListResponse> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? PURCHASING_PAGE_SIZE_DEFAULT;
    const where = await this.listWhere(query);
    const [rows, total, sums] = await Promise.all([
      this.prisma.tenant.goodsReceipt.findMany({
        where,
        orderBy: [{ confirmedAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          number: true,
          currency: true,
          total: true,
          status: true,
          confirmedAt: true,
          purchaseOrder: { select: { id: true, number: true, supplier: { select: { id: true, name: true } } } },
          items: { select: { received: true } },
        },
      }),
      this.prisma.tenant.goodsReceipt.count({ where }),
      this.prisma.tenant.goodsReceipt.groupBy({ by: ['currency'], where, _sum: { total: true } }),
    ]);
    const empty = total === 0 && (await this.prisma.tenant.goodsReceipt.count({ where: await this.listWhere({}) })) === 0;
    return {
      items: rows.map(
        (row): GoodsReceiptListItem => ({
          id: row.id,
          number: row.number,
          supplierId: row.purchaseOrder.supplier.id,
          supplierName: row.purchaseOrder.supplier.name,
          orderId: row.purchaseOrder.id,
          orderNumber: row.purchaseOrder.number,
          date: row.confirmedAt.toISOString(),
          itemsCount: row.items.reduce((sum, item) => sum + item.received, 0),
          currency: row.currency,
          value: row.total.toFixed(2),
          status: row.status,
        }),
      ),
      total,
      page,
      pageSize,
      totals: sumByCurrency(sums.map((row) => ({ currency: row.currency, amount: row._sum.total?.toFixed(2) ?? '0.00' }))),
      empty,
    };
  }

  async detail(id: string): Promise<GoodsReceiptDetail> {
    const branchIds = await this.operableBranchIds();
    const receipt = await this.prisma.tenant.goodsReceipt.findFirst({
      where: { id, ...(branchIds ? { branchId: { in: branchIds } } : {}) },
      include: {
        purchaseOrder: { select: { id: true, number: true, status: true, supplier: { select: { id: true, name: true } } } },
        importFile: { select: { id: true, number: true } },
        branch: { select: { id: true, name: true } },
        warehouse: { select: { id: true, name: true } },
        items: { orderBy: { position: 'asc' }, include: { product: { select: { sku: true, manufacturerCode: true, name: true } } } },
      },
    });
    if (!receipt) throw purchasingErrors.receiptNotFound();
    const [confirmer, adjustment] = await Promise.all([
      receipt.confirmedById ? this.prisma.user.findUnique({ where: { id: receipt.confirmedById }, select: { name: true } }) : Promise.resolve(null),
      this.prisma.tenant.stockAdjustment.findFirst({ where: { goodsReceiptId: id }, select: { id: true, number: true, status: true, totalValue: true } }),
    ]);
    const differences = receiptDifferences(receipt.items.map((item) => ({ pending: item.pending, received: item.received })));
    return {
      id: receipt.id,
      number: receipt.number,
      status: receipt.status,
      order: { id: receipt.purchaseOrder.id, number: receipt.purchaseOrder.number, status: receipt.purchaseOrder.status },
      supplier: receipt.purchaseOrder.supplier,
      branch: receipt.branch,
      warehouse: receipt.warehouse,
      importFile: receipt.importFile,
      currency: receipt.currency,
      exchangeRate: receipt.exchangeRate.toFixed(4),
      total: receipt.total.toFixed(2),
      notes: receipt.notes,
      confirmedAt: receipt.confirmedAt.toISOString(),
      confirmedBy: confirmer?.name ?? null,
      lines: receipt.items.map((item) => ({
        id: item.id,
        orderItemId: item.orderItemId,
        productId: item.productId,
        sku: item.product.sku,
        code: item.product.manufacturerCode,
        name: item.product.name,
        pending: item.pending,
        received: item.received,
        difference: item.difference,
        unitCost: item.unitCost.toFixed(4),
        subtotal: item.subtotal.toFixed(2),
      })),
      shortfallPieces: differences.shortfallPieces,
      adjustment: adjustment ? { id: adjustment.id, number: adjustment.number, status: adjustment.status, totalValue: adjustment.totalValue.toFixed(2) } : null,
    };
  }

  /** The orders of the branches the user operates that can receive goods now, oldest delivery first. */
  async receivableOrders(): Promise<{ items: ReceivableOrder[] }> {
    const branchIds = await this.operableBranchIds();
    const orders = await this.prisma.tenant.purchaseOrder.findMany({
      where: { status: { in: [...RECEIVABLE_ORDER_STATUSES] }, ...(branchIds ? { branchId: { in: branchIds } } : {}) },
      orderBy: [{ expectedAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        number: true,
        currency: true,
        expectedAt: true,
        status: true,
        supplier: { select: { name: true } },
        branch: { select: { name: true } },
        items: { select: { quantity: true, receivedQuantity: true } },
      },
    });
    return {
      items: orders
        .map(
          (order): ReceivableOrder => ({
            id: order.id,
            number: order.number,
            supplierName: order.supplier.name,
            branchName: order.branch.name,
            currency: order.currency,
            expectedAt: day(order.expectedAt),
            status: order.status,
            pendingPieces: order.items.reduce((sum, item) => sum + Math.max(0, item.quantity - item.receivedQuantity), 0),
          }),
        )
        .filter((order) => order.pendingPieces > 0),
    };
  }

  /** What the form of a receipt shows: the order and, per line, what is still pending. */
  async formContext(orderId: string): Promise<GoodsReceiptFormContext> {
    const branchIds = await this.operableBranchIds();
    const order = await this.prisma.tenant.purchaseOrder.findFirst({
      where: { id: orderId, ...(branchIds ? { branchId: { in: branchIds } } : {}) },
      include: {
        supplier: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true } },
        warehouse: { select: { id: true, name: true } },
        items: { orderBy: { position: 'asc' }, include: { product: { select: { sku: true, manufacturerCode: true, name: true } } } },
      },
    });
    if (!order) throw purchasingErrors.orderNotFound();
    if (!isOrderReceivable(order.status)) throw purchasingErrors.receiptOrderNotReceivable(order.status);
    return {
      order: {
        id: order.id,
        number: order.number,
        status: order.status,
        supplier: order.supplier,
        branch: order.branch,
        warehouse: order.warehouse,
        currency: order.currency,
        exchangeRate: order.exchangeRate.toFixed(4),
        expectedAt: day(order.expectedAt),
      },
      lines: order.items
        .filter((item) => item.quantity > item.receivedQuantity)
        .map((item) => ({
          orderItemId: item.id,
          productId: item.productId,
          sku: item.product.sku,
          code: item.product.manufacturerCode,
          name: item.product.name,
          ordered: item.quantity,
          receivedBefore: item.receivedQuantity,
          pending: item.quantity - item.receivedQuantity,
          unitCost: item.unitCost.toFixed(4),
        })),
    };
  }

  private async listWhere(query: GoodsReceiptListQuery): Promise<Prisma.GoodsReceiptWhereInput> {
    const and: Prisma.GoodsReceiptWhereInput[] = [];
    const branchIds = await this.operableBranchIds();
    if (branchIds) and.push({ branchId: { in: branchIds } });
    const text = query.q?.trim();
    if (text) {
      and.push({
        OR: [
          { number: { contains: text, mode: 'insensitive' } },
          { purchaseOrder: { number: { contains: text, mode: 'insensitive' } } },
          { purchaseOrder: { supplier: { name: { contains: text, mode: 'insensitive' } } } },
        ],
      });
    }
    if (query.supplierId) and.push({ purchaseOrder: { supplierId: query.supplierId } });
    if (query.branchId) and.push({ branchId: query.branchId });
    if (query.status) and.push({ status: query.status });
    return and.length > 0 ? { AND: and } : {};
  }

  private async operableBranchIds(): Promise<string[] | null> {
    const membershipId = this.cls.get('membershipId');
    return membershipId ? this.membership.operableBranchIds(membershipId) : [];
  }
}
