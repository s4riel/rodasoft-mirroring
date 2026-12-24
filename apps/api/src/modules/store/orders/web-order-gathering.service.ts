import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { lineGathering, type WebOrderGathering } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { MembershipService } from '../../access/membership.service';
import { OrderAllocationService } from '../../inventory/order-allocation.service';
import { TransfersService } from '../../inventory/transfers.service';
import { webOrderErrors } from './web-order.errors';

const WAREHOUSE = { select: { id: true, name: true, branchId: true, branch: { select: { name: true } } } } as const;

const GATHERING_ORDER = {
  items: { orderBy: { sortOrder: 'asc' }, include: { product: { select: { name: true, manufacturerCode: true } } } },
  allocations: { include: { warehouse: WAREHOUSE } },
  transfers: {
    orderBy: { number: 'asc' },
    include: { originWarehouse: WAREHOUSE, items: { select: { productId: true, quantity: true, receivedQuantity: true } } },
  },
} satisfies Prisma.SalesOrderInclude;

type GatheringOrder = Prisma.SalesOrderGetPayload<{ include: typeof GATHERING_ORDER }>;

/** Bringing together the goods of a web order (HU-TIE-01): what stands where, and the transfers that move it. */
@Injectable()
export class WebOrderGatheringService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly membership: MembershipService,
    private readonly allocations: OrderAllocationService,
    private readonly transfers: TransfersService,
  ) {}

  /** Null for an order that was whole in its warehouse from the start. */
  async view(orderId: string): Promise<WebOrderGathering | null> {
    const order = await this.prisma.tenant.salesOrder.findFirst({ where: { id: orderId }, include: GATHERING_ORDER });
    if (!order || (order.allocations.length === 0 && order.transfers.length === 0)) return null;
    const travelling = await this.allocations.inTransit(this.prisma.tenant as unknown as TenantTransaction, orderId);
    const open = order.status === 'OPEN' || order.status === 'PARTIALLY_DISPATCHED';
    const lines = order.items.map((item) => ({
      productId: item.productId,
      code: item.product.manufacturerCode,
      name: item.product.name,
      ...lineGathering({
        // a cancelled order waits for nothing
        quantity: open ? item.quantity : item.reservedQuantity,
        reserved: item.reservedQuantity,
        inTransit: open ? (travelling.get(item.productId) ?? 0) : 0,
        elsewhere: order.allocations.filter((a) => a.orderItemId === item.id).reduce((sum, a) => sum + a.quantity, 0),
      }),
    }));
    return {
      complete: order.items.every((item) => item.reservedQuantity >= item.quantity),
      lines,
      sources: await this.sourcesOf(order),
      transfers: order.transfers.map((t) => ({
        id: t.id,
        number: t.number,
        status: t.status,
        originName: `${t.originWarehouse.branch.name} · ${t.originWarehouse.name}`,
        pieces: t.items.reduce((sum, i) => sum + i.quantity, 0),
        received: t.items.reduce((sum, i) => sum + i.receivedQuantity, 0),
      })),
    };
  }

  /** One draft per warehouse that holds units no draft covers yet. Confirmed payments only. */
  async createTransfers(webOrderId: string): Promise<void> {
    const web = await this.requireGatherable(webOrderId);
    const created = await this.transfers.createForOrder(web.orderId, async (tx) => {
      const order = await tx.salesOrder.findFirstOrThrow({ where: { id: web.orderId }, include: GATHERING_ORDER });
      if (order.status !== 'OPEN' && order.status !== 'PARTIALLY_DISPATCHED') return [];
      const allowed = await this.operableBranches();
      return (await this.sourcesOf(order))
        .filter((source) => !allowed || allowed.includes(order.allocations.find((a) => a.warehouseId === source.warehouseId)!.warehouse.branchId))
        .map((source) => ({
          originWarehouseId: source.warehouseId,
          destinationWarehouseId: order.warehouseId,
          note: `Pedido web ${order.number}`,
          lines: source.lines.filter((l) => l.quantity > l.drafted).map((l) => ({ productId: l.productId, quantity: l.quantity - l.drafted })),
        }))
        .filter((dto) => dto.lines.length > 0);
    });
    if (created.length === 0) throw webOrderErrors.nothingToTransfer();
  }

  /** Looks again for units the order holds nowhere. */
  async findMissing(webOrderId: string): Promise<void> {
    const web = await this.requireGatherable(webOrderId);
    const found = await this.prisma.tenant.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM sales_orders WHERE id = ${web.orderId}::uuid AND company_id = ${this.cls.get('companyId')}::uuid FOR UPDATE`;
      return this.allocations.findMissing(tx, web.orderId);
    });
    if (found === 0) throw webOrderErrors.noStockFound();
  }

  private async sourcesOf(order: GatheringOrder): Promise<WebOrderGathering['sources']> {
    const allowed = await this.operableBranches();
    const canCreate = await this.canCreateTransfers();
    const itemOf = new Map(order.items.map((item) => [item.id, item]));
    const sources = new Map<string, WebOrderGathering['sources'][number]>();
    for (const row of order.allocations.filter((a) => a.quantity > 0)) {
      const item = itemOf.get(row.orderItemId)!;
      const source = sources.get(row.warehouseId) ?? {
        warehouseId: row.warehouseId,
        warehouseName: row.warehouse.name,
        branchName: row.warehouse.branch.name,
        canTransfer: canCreate && (!allowed || allowed.includes(row.warehouse.branchId)),
        lines: [],
      };
      const drafted = order.transfers
        .filter((t) => t.status === 'DRAFT' && t.originWarehouseId === row.warehouseId)
        .flatMap((t) => t.items)
        .filter((i) => i.productId === item.productId)
        .reduce((sum, i) => sum + i.quantity, 0);
      source.lines.push({
        productId: item.productId,
        code: item.product.manufacturerCode,
        name: item.product.name,
        quantity: row.quantity,
        drafted: Math.min(drafted, row.quantity),
      });
      sources.set(row.warehouseId, source);
    }
    return [...sources.values()].sort((a, b) => (a.branchName < b.branchName ? -1 : 1));
  }

  private async requireGatherable(webOrderId: string): Promise<{ orderId: string }> {
    const branchIds = await this.operableBranches();
    const web = await this.prisma.tenant.webOrder.findFirst({
      where: { id: webOrderId, ...(branchIds ? { order: { branchId: { in: branchIds } } } : {}) },
      select: { orderId: true, paymentStatus: true },
    });
    if (!web) throw webOrderErrors.notFound();
    if (web.paymentStatus !== 'CONFIRMED') throw webOrderErrors.paymentTransition(web.paymentStatus);
    return web;
  }

  private async canCreateTransfers(): Promise<boolean> {
    const membershipId = this.cls.get('membershipId');
    return membershipId ? (await this.membership.permissions(membershipId)).has('inventory.transfers.create') : false;
  }

  private async operableBranches(): Promise<string[] | null> {
    const membershipId = this.cls.get('membershipId');
    return membershipId ? this.membership.operableBranchIds(membershipId) : [];
  }
}
