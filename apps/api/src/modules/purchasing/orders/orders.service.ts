import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  COST_SCALE,
  Decimal,
  laPazToday,
  orderTotalInBob,
  PURCHASING_PAGE_SIZE_DEFAULT,
  purchaseOrderMachine,
  purchaseOrderTimeline,
  purchaseOrderTotals,
  purchaseStockFlag,
  sumByCurrency,
  supplierTermLabel,
  type PurchaseOrderDetail,
  type PurchaseOrderEditorContext,
  type PurchaseOrderListItem,
  type PurchaseOrderListQuery,
  type PurchaseOrderListResponse,
  type PurchaseOrderProductResult,
  type PurchaseOrderWriteRequest,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { MembershipService } from '../../access/membership.service';
import { codeRank, productSearchWhere } from '../../inventory/product-search-where';
import { nextPurchasingNumber } from '../purchasing-numbering';
import { purchasingErrors } from '../purchasing.errors';
import { asClient } from '../purchasing-transaction';

const SEARCH_LIMIT = 20;
/** Largest amount of a Decimal(14,2) column. */
const MAX_ORDER_TOTAL = '999999999999.99';
const day = (date: Date): string => date.toISOString().slice(0, 10);
/** The locked row of an order: what the commands need to decide before they change it. */
export interface LockedOrder {
  status: Parameters<typeof purchaseOrderMachine.next>[0];
  updatedAt: Date;
}

/** Locks the order row until the transaction ends, so two commands on the same order run one after the other. */
export async function lockOrder(tx: TenantTransaction, orderId: string, companyId: string): Promise<LockedOrder> {
  const [row] = await tx.$queryRaw<{ status: string; updated_at: Date }[]>`
    SELECT status::text AS status, updated_at FROM purchase_orders
    WHERE id = ${orderId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
  if (!row) throw purchasingErrors.orderNotFound();
  return { status: row.status as LockedOrder['status'], updatedAt: row.updated_at };
}

/** A command that carries the `updatedAt` it read is refused when someone saved the order in between. */
export function assertFresh(locked: LockedOrder, expectedUpdatedAt: string | undefined): void {
  if (expectedUpdatedAt !== undefined && locked.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) throw purchasingErrors.orderModified();
}

/**
 * Purchase orders (HU-COM-02, 09, 10): the editor context and product search, the list, the detail with its timeline, and the
 * creation and edition of a draft. The server computes every amount again from the product, quantity and unit cost, so a total
 * the client sends is never trusted. The number `OC-xxxx` is taken when the draft is first saved. Submitting and cancelling
 * live in `PurchaseOrderLifecycleService`.
 */
@Injectable()
export class PurchaseOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly membership: MembershipService,
  ) {}

  /** The rate and the threshold the form shows, and the branches the user operates with their receiving warehouse. */
  async context(): Promise<PurchaseOrderEditorContext> {
    const [rate, threshold, branchIds] = await Promise.all([
      this.settings.get('purchasing.usdExchangeRate'),
      this.settings.get('purchasing.approvalThreshold'),
      this.operableBranchIds(),
    ]);
    const branches = await this.prisma.tenant.branch.findMany({
      where: { status: 'ACTIVE', ...(branchIds ? { id: { in: branchIds } } : {}) },
      orderBy: [{ code: 'asc' }],
      select: { id: true, name: true, warehouses: { where: { status: 'ACTIVE', isMain: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 1, select: { id: true, name: true } } },
    });
    return {
      usdExchangeRate: Decimal.of(rate, COST_SCALE).toString(),
      approvalThreshold: threshold,
      branches: branches
        .filter((branch) => branch.warehouses.length > 0)
        .map((branch) => ({ id: branch.id, name: branch.name, warehouseId: branch.warehouses[0].id, warehouseName: branch.warehouses[0].name })),
    };
  }

  /** Active products by code, SKU, name or brand, with the stock of the receiving warehouse. Never costs. */
  async searchProducts(q: string, warehouseId: string): Promise<{ items: PurchaseOrderProductResult[] }> {
    const warehouse = await this.prisma.tenant.warehouse.findFirst({ where: { id: warehouseId }, select: { id: true, branchId: true } });
    const branchIds = await this.operableBranchIds();
    if (!warehouse || (branchIds && !branchIds.includes(warehouse.branchId))) throw purchasingErrors.branchNotAllowed();
    const search = q.trim();
    if (!search) return { items: [] };

    const select = {
      sku: true,
      manufacturerCode: true,
      name: true,
      brand: { select: { name: true } },
      stockLevels: { where: { warehouseId }, select: { quantity: true } },
    } satisfies Prisma.ProductSelect;
    const where = productSearchWhere(search);
    const orderBy: Prisma.ProductOrderByWithRelationInput[] = [{ manufacturerCode: 'asc' }, { id: 'asc' }];
    const [exact, matching] = await Promise.all([
      this.prisma.tenant.product.findMany({ where: { AND: [{ status: 'ACTIVE' }, where.exact] }, orderBy, take: SEARCH_LIMIT, select: { id: true, ...select } }),
      this.prisma.tenant.product.findMany({ where: { AND: [{ status: 'ACTIVE' }, where.matching] }, orderBy, take: SEARCH_LIMIT * 3, select: { id: true, ...select } }),
    ]);
    const seen = new Set<string>();
    const rows = [...exact, ...matching]
      .filter((p) => (seen.has(p.id) ? false : !!seen.add(p.id)))
      .sort((a, b) => codeRank(a.manufacturerCode, search) - codeRank(b.manufacturerCode, search))
      .slice(0, SEARCH_LIMIT);
    return {
      items: rows.map((p) => ({ id: p.id, sku: p.sku, code: p.manufacturerCode, name: p.name, brandName: p.brand.name, stock: p.stockLevels[0]?.quantity ?? 0 })),
    };
  }

  async list(query: PurchaseOrderListQuery): Promise<PurchaseOrderListResponse> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? PURCHASING_PAGE_SIZE_DEFAULT;
    const where = await this.listWhere(query);
    const [rows, total, sums] = await Promise.all([
      this.prisma.tenant.purchaseOrder.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          number: true,
          supplierId: true,
          currency: true,
          createdAt: true,
          total: true,
          status: true,
          supplier: { select: { name: true } },
          items: { select: { quantity: true } },
        },
      }),
      this.prisma.tenant.purchaseOrder.count({ where }),
      this.prisma.tenant.purchaseOrder.groupBy({ by: ['currency'], where, _sum: { total: true } }),
    ]);
    // the list only shows the empty state when the company has no order at all, not when a filter matches none
    const empty = total === 0 && (await this.prisma.tenant.purchaseOrder.count({ where: await this.listWhere({}) })) === 0;
    return {
      items: rows.map(
        (row): PurchaseOrderListItem => ({
          id: row.id,
          number: row.number,
          supplierId: row.supplierId,
          supplierName: row.supplier.name,
          currency: row.currency,
          createdAt: row.createdAt.toISOString(),
          itemsCount: row.items.reduce((sum, item) => sum + item.quantity, 0),
          total: row.total.toFixed(2),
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

  async detail(id: string): Promise<PurchaseOrderDetail> {
    const branchIds = await this.operableBranchIds();
    const order = await this.prisma.tenant.purchaseOrder.findFirst({
      where: { id, ...(branchIds ? { branchId: { in: branchIds } } : {}) },
      include: {
        supplier: { select: { id: true, code: true, name: true, origin: true, nit: true, email: true } },
        branch: { select: { id: true, name: true } },
        warehouse: { select: { id: true, name: true } },
        items: { orderBy: { position: 'asc' }, include: { product: { select: { sku: true, manufacturerCode: true, name: true } } } },
      },
    });
    if (!order) throw purchasingErrors.orderNotFound();
    const membershipId = this.cls.get('membershipId');
    const granted = membershipId ? await this.membership.permissions(membershipId) : new Set<string>();
    const { email: supplierEmail, ...supplier } = order.supplier;
    const productIds = order.items.map((item) => item.productId);
    const [levels, thresholds, approval, creator] = await Promise.all([
      this.prisma.tenant.stockLevel.findMany({ where: { warehouseId: order.warehouseId, productId: { in: productIds } }, select: { productId: true, quantity: true } }),
      this.prisma.tenant.stockThreshold.findMany({ where: { warehouseId: order.warehouseId, productId: { in: productIds } }, select: { productId: true, minStock: true } }),
      this.prisma.tenant.approvalRequest.findFirst({
        where: { type: 'PURCHASE_ORDER', subjectId: order.id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { status: true, createdAt: true, decidedAt: true, comment: true },
      }),
      this.prisma.user.findUnique({ where: { id: order.createdById }, select: { name: true } }),
    ]);
    const stock = new Map(levels.map((level) => [level.productId, level.quantity]));
    const minimum = new Map(thresholds.map((threshold) => [threshold.productId, threshold.minStock]));
    const exchangeRate = order.exchangeRate.toFixed(4);

    return {
      id: order.id,
      number: order.number,
      status: order.status,
      supplier,
      branch: order.branch,
      warehouse: order.warehouse,
      currency: order.currency,
      exchangeRate,
      paymentTermDays: order.paymentTermDays,
      advancePercent: order.advancePercent?.toFixed(2) ?? null,
      termLabel: supplierTermLabel({ days: order.paymentTermDays, advancePercent: order.advancePercent?.toFixed(2) ?? null }),
      expectedAt: day(order.expectedAt),
      notes: order.notes,
      total: order.total.toFixed(2),
      totalInBob: orderTotalInBob(order.total.toFixed(2), exchangeRate),
      createdAt: order.createdAt.toISOString(),
      createdBy: creator?.name ?? null,
      updatedAt: order.updatedAt.toISOString(),
      lines: order.items.map((item) => {
        const current = stock.get(item.productId) ?? 0;
        return {
          id: item.id,
          productId: item.productId,
          sku: item.product.sku,
          code: item.product.manufacturerCode,
          name: item.product.name,
          quantity: item.quantity,
          unitCost: item.unitCost.toFixed(4),
          subtotal: item.subtotal.toFixed(2),
          stock: current,
          stockFlag: purchaseStockFlag(current, minimum.get(item.productId) ?? null),
        };
      }),
      timeline: purchaseOrderTimeline({
        status: order.status,
        createdDay: laPazToday(order.createdAt),
        submittedDay: order.submittedAt ? laPazToday(order.submittedAt) : null,
        approvedDay: order.approvedAt ? laPazToday(order.approvedAt) : null,
        sentDay: order.sentAt ? laPazToday(order.sentAt) : null,
        receivedDay: order.receivedAt ? laPazToday(order.receivedAt) : null,
      }),
      approval: approval ? { status: approval.status, requestedAt: approval.createdAt.toISOString(), decidedAt: approval.decidedAt?.toISOString() ?? null, comment: approval.comment } : null,
      // approved without a request: the total was under the approval threshold
      autoApproved: order.approvedAt !== null && order.status !== 'DRAFT' && approval === null,
      sendVia: order.sendVia,
      sentToEmail: order.sentToEmail,
      // only who can send the order needs the address to prefill the sending
      supplierEmail: purchaseOrderMachine.can(order.status, 'send') && granted.has('purchasing.orders.create') ? supplierEmail : null,
      canEdit: order.status === 'DRAFT',
      canSubmit: purchaseOrderMachine.can(order.status, 'submit') && order.items.length > 0,
      canCancel: purchaseOrderMachine.can(order.status, 'cancel'),
      canDecide: purchaseOrderMachine.can(order.status, 'approve') && order.status === 'PENDING_APPROVAL' && granted.has('purchasing.orders.approve'),
      canSend: purchaseOrderMachine.can(order.status, 'send') && granted.has('purchasing.orders.create'),
    };
  }

  /** A draft `OC-0034`. Nothing is reserved and no stock moves. */
  async create(input: PurchaseOrderWriteRequest): Promise<PurchaseOrderDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    const id = await this.prisma.tenant.$transaction(async (tx) => {
      const prepared = await this.prepare(tx, input);
      const number = await nextPurchasingNumber(tx, companyId, 'purchaseOrder');
      const order = await tx.purchaseOrder.create({
        data: {
          companyId,
          number,
          supplierId: prepared.supplier.id,
          branchId: prepared.branchId,
          warehouseId: prepared.warehouseId,
          currency: input.currency,
          exchangeRate: prepared.exchangeRate,
          paymentTermDays: prepared.supplier.paymentTermDays,
          advancePercent: prepared.supplier.advancePercent,
          expectedAt: new Date(`${input.expectedAt}T00:00:00Z`),
          notes: input.notes ?? null,
          total: prepared.total,
          createdById: userId,
          items: { create: prepared.lines.map((line) => ({ companyId, ...line })) },
        },
        select: { id: true },
      });
      await this.audit.log(
        {
          action: 'purchasing.order.create',
          entity: 'PurchaseOrder',
          entityId: order.id,
          after: { number, supplierId: prepared.supplier.id, currency: input.currency, total: prepared.total, lines: prepared.lines.length },
        },
        asClient(tx),
      );
      return order.id;
    });
    return this.detail(id);
  }

  /** Replaces the header and the lines of a draft. Only a draft can be edited, and not one somebody saved after it was read. */
  async update(id: string, input: PurchaseOrderWriteRequest): Promise<PurchaseOrderDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    await this.prisma.tenant.$transaction(async (tx) => {
      const locked = await lockOrder(tx, id, companyId);
      assertFresh(locked, input.expectedUpdatedAt);
      if (locked.status !== 'DRAFT') throw purchasingErrors.orderNotEditable(locked.status);
      const before = await tx.purchaseOrder.findFirstOrThrow({ where: { id }, select: { supplierId: true, total: true, currency: true, _count: { select: { items: true } } } });

      const prepared = await this.prepare(tx, input, before.supplierId);
      await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: id } });
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          supplierId: prepared.supplier.id,
          branchId: prepared.branchId,
          warehouseId: prepared.warehouseId,
          currency: input.currency,
          exchangeRate: prepared.exchangeRate,
          paymentTermDays: prepared.supplier.paymentTermDays,
          advancePercent: prepared.supplier.advancePercent,
          expectedAt: new Date(`${input.expectedAt}T00:00:00Z`),
          notes: input.notes ?? null,
          total: prepared.total,
          updatedById: userId,
          items: { create: prepared.lines.map((line) => ({ companyId, ...line })) },
        },
      });
      await this.audit.log(
        {
          action: 'purchasing.order.update',
          entity: 'PurchaseOrder',
          entityId: id,
          before: { supplierId: before.supplierId, currency: before.currency, total: before.total.toFixed(2), lines: before._count.items },
          after: { supplierId: prepared.supplier.id, currency: input.currency, total: prepared.total, lines: prepared.lines.length },
        },
        asClient(tx),
      );
    });
    return this.detail(id);
  }

  /**
   * Checks the request against the database and computes what is saved: the supplier (active; the term comes from it), the
   * receiving branch (one the user operates) and its main warehouse, the products (active, once each), the rate of the day and
   * the amounts. `currentSupplierId` is the supplier a draft already has: it may be kept even if it was deactivated since.
   */
  private async prepare(tx: TenantTransaction, input: PurchaseOrderWriteRequest, currentSupplierId?: string) {
    const supplier = await tx.supplier.findFirst({ where: { id: input.supplierId } });
    if (!supplier) throw purchasingErrors.supplierNotFound();
    if (supplier.status !== 'ACTIVE' && supplier.id !== currentSupplierId) throw purchasingErrors.supplierInactive();

    const branchIds = await this.operableBranchIds();
    if (branchIds && !branchIds.includes(input.branchId)) throw purchasingErrors.branchNotAllowed();
    const branch = await tx.branch.findFirst({
      where: { id: input.branchId, status: 'ACTIVE' },
      select: { id: true, warehouses: { where: { status: 'ACTIVE', isMain: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 1, select: { id: true } } },
    });
    if (!branch) throw purchasingErrors.branchNotFound();
    if (branch.warehouses.length === 0) throw purchasingErrors.warehouseMissing();

    this.assertExpectedAt(input.expectedAt);

    const productIds = input.lines.map((line) => line.productId);
    const seen = new Set<string>();
    for (const productId of productIds) {
      if (seen.has(productId)) throw purchasingErrors.duplicateProduct(productId);
      seen.add(productId);
    }
    const products = await tx.product.findMany({ where: { id: { in: productIds } }, select: { id: true, status: true } });
    const byId = new Map(products.map((product) => [product.id, product]));
    for (const line of input.lines) {
      const product = byId.get(line.productId);
      if (!product) throw purchasingErrors.productNotFound();
      if (product.status !== 'ACTIVE') throw purchasingErrors.productInactive(product.id);
    }

    const rate = input.currency === 'USD' ? Decimal.of(await this.settings.get('purchasing.usdExchangeRate', tx), COST_SCALE) : Decimal.of('1', COST_SCALE);
    const totals = purchaseOrderTotals(input.lines.map((line) => ({ quantity: line.quantity, unitCost: line.unitCost })));
    // the column is Decimal(14,2): a bigger total would be a database error, so it is refused with its own code
    if (Decimal.of(totals.total).cmp(Decimal.of(MAX_ORDER_TOTAL)) > 0 || totals.subtotals.some((subtotal) => Decimal.of(subtotal).cmp(Decimal.of(MAX_ORDER_TOTAL)) > 0)) throw purchasingErrors.totalTooLarge();
    return {
      supplier: { id: supplier.id, paymentTermDays: supplier.paymentTermDays, advancePercent: supplier.advancePercent },
      branchId: branch.id,
      warehouseId: branch.warehouses[0].id,
      exchangeRate: rate.toString(),
      total: totals.total,
      lines: input.lines.map((line, position) => ({
        productId: line.productId,
        position,
        quantity: line.quantity,
        unitCost: Decimal.of(line.unitCost, COST_SCALE).toString(),
        subtotal: totals.subtotals[position],
      })),
    };
  }

  /** The delivery day is a real day and not before today (La Paz). */
  private assertExpectedAt(expectedAt: string): void {
    const parsed = new Date(`${expectedAt}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expectedAt) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== expectedAt) throw purchasingErrors.expectedAtInvalid();
    if (expectedAt < laPazToday(new Date())) throw purchasingErrors.expectedAtInPast();
  }

  private async listWhere(query: PurchaseOrderListQuery): Promise<Prisma.PurchaseOrderWhereInput> {
    const and: Prisma.PurchaseOrderWhereInput[] = [];
    const branchIds = await this.operableBranchIds();
    if (branchIds) and.push({ branchId: { in: branchIds } });
    const text = query.q?.trim();
    if (text) and.push({ OR: [{ number: { contains: text, mode: 'insensitive' } }, { supplier: { name: { contains: text, mode: 'insensitive' } } }] });
    if (query.supplierId) and.push({ supplierId: query.supplierId });
    if (query.currency) and.push({ currency: query.currency });
    if (query.status) and.push({ status: query.status });
    return and.length > 0 ? { AND: and } : {};
  }

  /** An order of a branch the user does not operate is, for them, an order that does not exist. */
  async assertBranchVisible(branchId: string): Promise<void> {
    const branchIds = await this.operableBranchIds();
    if (branchIds && !branchIds.includes(branchId)) throw purchasingErrors.orderNotFound();
  }

  private async operableBranchIds(): Promise<string[] | null> {
    const membershipId = this.cls.get('membershipId');
    return membershipId ? this.membership.operableBranchIds(membershipId) : [];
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
