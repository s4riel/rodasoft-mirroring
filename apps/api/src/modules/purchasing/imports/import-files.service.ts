import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  apportionImportCosts,
  Decimal,
  ImportApportionmentError,
  importAverageCost,
  importCostLines,
  importFileTimeline,
  laPazToday,
  MONEY_SCALE,
  PURCHASING_PAGE_SIZE_DEFAULT,
  sumByCurrency,
  type ApportionItem,
  type Apportionment,
  type ApportionmentPreview,
  type ApportionmentQuery,
  type ImportBranchOption,
  type ImportCostStatus,
  type ImportFileDetail,
  type ImportFileListItem,
  type ImportFileListQuery,
  type ImportFileListResponse,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { MembershipService } from '../../access/membership.service';
import { purchasingErrors } from '../purchasing.errors';

const laPazDay = (date: Date | null): string | null => (date ? laPazToday(date) : null);

/** What the pieces of a file are worth in the currency of the order: quantity times the FOB unit, to cents. */
export const fobTotalOf = (items: readonly { quantity: number; fobUnit: Prisma.Decimal }[]): string =>
  items.reduce((sum, item) => sum.add(Decimal.of(item.fobUnit.toFixed(4), 4).mul(item.quantity, MONEY_SCALE)), Decimal.zero(MONEY_SCALE)).toString();

/** Turns the error of the apportionment rule into the error of the API. */
export function apportionOrFail(run: () => Apportionment): Apportionment {
  try {
    return run();
  } catch (error) {
    if (error instanceof ImportApportionmentError) throw error.code === 'WEIGHT_MISSING' ? purchasingErrors.importWeightMissing() : purchasingErrors.importNothingToApportion();
    throw error;
  }
}

/**
 * Reading import files (HU-COM-15, 16, 04, 17): the list with the FOB per currency, the detail with its timeline, costs and receipts, and
 * the preview of the apportionment (nothing is stored). The current cost of a product and its new average are only shown to who holds
 * `inventory.costs.view`. A user sees the files of the orders of the branches they operate.
 */
@Injectable()
export class ImportFilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly membership: MembershipService,
  ) {}

  async list(query: ImportFileListQuery): Promise<ImportFileListResponse> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? PURCHASING_PAGE_SIZE_DEFAULT;
    const where = await this.listWhere(query);
    const files = await this.prisma.tenant.importFile.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        number: true,
        currency: true,
        status: true,
        createdAt: true,
        supplier: { select: { id: true, name: true } },
        purchaseOrder: { select: { id: true, number: true } },
        items: { select: { quantity: true, fobUnit: true } },
      },
    });
    const rows = files.map(
      (file): ImportFileListItem => ({
        id: file.id,
        number: file.number,
        orderId: file.purchaseOrder.id,
        orderNumber: file.purchaseOrder.number,
        supplierId: file.supplier.id,
        supplierName: file.supplier.name,
        currency: file.currency,
        fobTotal: fobTotalOf(file.items),
        status: file.status,
        createdAt: file.createdAt.toISOString(),
      }),
    );
    const empty = rows.length === 0 && (await this.prisma.tenant.importFile.count({ where: await this.listWhere({}) })) === 0;
    return {
      items: rows.slice((page - 1) * pageSize, page * pageSize),
      total: rows.length,
      page,
      pageSize,
      totals: sumByCurrency(rows.map((row) => ({ currency: row.currency, amount: row.fobTotal }))),
      empty,
    };
  }

  async detail(id: string): Promise<ImportFileDetail> {
    const branchIds = await this.operableBranchIds();
    const file = await this.prisma.tenant.importFile.findFirst({
      where: { id, ...(branchIds ? { purchaseOrder: { branchId: { in: branchIds } } } : {}) },
      include: {
        supplier: { select: { id: true, name: true } },
        purchaseOrder: { select: { id: true, number: true, status: true, items: { select: { id: true, receivedQuantity: true } } } },
        items: { orderBy: { position: 'asc' }, include: { product: { select: { manufacturerCode: true, name: true } } } },
        costs: { orderBy: { position: 'asc' } },
        receipts: { orderBy: { confirmedAt: 'asc' }, select: { id: true, number: true, status: true } },
      },
    });
    if (!file) throw purchasingErrors.importNotFound();
    const received = new Map(file.purchaseOrder.items.map((item) => [item.id, item.receivedQuantity]));
    const fobTotal = fobTotalOf(file.items);
    const summary = importCostLines({
      fob: { currency: file.currency, amount: fobTotal, exchangeRate: file.exchangeRate.toFixed(4) },
      expenses: file.costs.map((cost) => ({ type: cost.type, concept: cost.concept, currency: cost.currency, amount: cost.amount.toFixed(2), exchangeRate: cost.exchangeRate.toFixed(4) })),
    });
    const open = file.status === 'ORDERED' || file.status === 'SHIPPED' || file.status === 'IN_CUSTOMS' || file.status === 'RECEIVED';
    const costStatus: ImportCostStatus = file.status === 'CLOSED' ? 'CONFIRMED' : file.dui !== null ? 'SAVED' : 'PENDING';
    return {
      id: file.id,
      number: file.number,
      status: file.status,
      order: file.purchaseOrder,
      supplier: file.supplier,
      currency: file.currency,
      exchangeRate: file.exchangeRate.toFixed(4),
      dui: file.dui,
      customsAgent: file.customsAgent,
      fobTotal,
      items: file.items.map((item) => {
        const arrived = received.get(item.orderItemId) ?? 0;
        return {
          id: item.id,
          productId: item.productId,
          code: item.product.manufacturerCode,
          name: item.product.name,
          quantity: item.quantity,
          received: arrived,
          fobUnit: item.fobUnit.toFixed(4),
          fobTotal: Decimal.of(item.fobUnit.toFixed(4), 4).mul(item.quantity, MONEY_SCALE).toString(),
          weightKg: item.weightKg?.toFixed(3) ?? null,
          state: arrived >= item.quantity ? 'RECEIVED' : 'PENDING',
          expensesBob: item.expensesBob?.toFixed(2) ?? null,
          finalUnitCost: item.finalUnitCost?.toFixed(4) ?? null,
        };
      }),
      costs: file.costs.map((cost) => ({ id: cost.id, type: cost.type, concept: cost.concept, currency: cost.currency, amount: cost.amount.toFixed(2), exchangeRate: cost.exchangeRate.toFixed(4), amountBob: cost.amountBob.toFixed(2) })),
      summary,
      costStatus,
      receipts: file.receipts,
      timeline: importFileTimeline({
        status: file.status,
        dui: file.dui,
        orderedDay: laPazToday(file.createdAt),
        shippedDay: laPazDay(file.shippedAt),
        arrivedDay: laPazDay(file.arrivedAt),
        receivedDay: laPazDay(file.receivedAt),
        closedDay: laPazDay(file.confirmedAt),
      }),
      basis: file.basis,
      scope: file.scope,
      factor: file.factor?.toFixed(6) ?? null,
      costDecision: file.costDecision,
      comment: file.comment,
      createdAt: file.createdAt.toISOString(),
      updatedAt: file.updatedAt.toISOString(),
      canShip: file.status === 'ORDERED',
      canArrive: file.status === 'SHIPPED',
      canCancel: (file.status === 'ORDERED' || file.status === 'SHIPPED' || file.status === 'IN_CUSTOMS') && file.receipts.length === 0,
      canEditCosts: open,
      canConfirm: file.status === 'RECEIVED' || (file.status !== 'CLOSED' && file.status !== 'CANCELLED' && file.receipts.length > 0),
    };
  }

  /** The branches the user operates, for the branch of CO-16. */
  async branches(): Promise<ImportBranchOption[]> {
    const branchIds = await this.operableBranchIds();
    return this.prisma.tenant.branch.findMany({ where: { status: 'ACTIVE', ...(branchIds ? { id: { in: branchIds } } : {}) }, orderBy: [{ code: 'asc' }], select: { id: true, name: true } });
  }

  /**
   * CO-16 · what each product would cost with the expenses of the file apportioned like this, and how its average would change.
   * Nothing is stored. The current cost and the new average only reach who holds `inventory.costs.view`.
   */
  async apportionment(id: string, query: ApportionmentQuery): Promise<ApportionmentPreview> {
    const file = await this.loadFile(id);
    const canViewCosts = (await this.permissions()).has('inventory.costs.view');
    const branch = query.branchId ? await this.prisma.tenant.branch.findFirst({ where: { id: query.branchId }, select: { id: true, name: true } }) : null;
    if (query.branchId && !branch) throw purchasingErrors.branchNotFound();
    const expensesBob = file.costs.reduce((sum, cost) => sum.add(Decimal.of(cost.amountBob.toFixed(2))), Decimal.zero(MONEY_SCALE)).toString();
    const items = this.apportionItems(file);
    const result = apportionOrFail(() => apportionImportCosts({ basis: query.basis, scope: query.scope, items, exchangeRate: file.exchangeRate.toFixed(4), expensesBob }));

    const productIds = result.items.map((item) => item.productId);
    const [products, levels] = await Promise.all([
      this.prisma.tenant.product.findMany({ where: { id: { in: productIds } }, select: { id: true, cost: true, manufacturerCode: true, name: true } }),
      this.prisma.tenant.stockLevel.findMany({ where: { productId: { in: productIds } }, select: { productId: true, quantity: true, warehouse: { select: { branchId: true } } } }),
    ]);
    const received = new Map(file.items.map((item) => [item.id, file.purchaseOrder.items.find((orderItem) => orderItem.id === item.orderItemId)?.receivedQuantity ?? 0]));
    return {
      basis: query.basis,
      scope: query.scope,
      branch,
      items: result.items.map((item) => {
        const product = products.find((candidate) => candidate.id === item.productId);
        const stockNow = levels.filter((level) => level.productId === item.productId).reduce((sum, level) => sum + level.quantity, 0);
        const branchStock = levels.filter((level) => level.productId === item.productId && (!branch || level.warehouse.branchId === branch.id)).reduce((sum, level) => sum + level.quantity, 0);
        const arrived = received.get(item.id) ?? 0;
        const currentCost = product?.cost?.toFixed(4) ?? null;
        return {
          ...item,
          code: product?.manufacturerCode ?? '',
          name: product?.name ?? '',
          received: arrived,
          currentCost: canViewCosts ? currentCost : null,
          stock: branchStock,
          newAverage: canViewCosts && arrived > 0 ? importAverageCost(stockNow, currentCost, arrived, item.finalUnitCost) : null,
        };
      }),
      fobBob: result.fobBob,
      expensesBob: result.expensesBob,
      factor: result.factor,
      canViewCosts,
    };
  }

  /** The items of a file as the apportionment reads them: the pieces ordered, those that arrived, the FOB and the weight. */
  apportionItems(file: LoadedFile): ApportionItem[] {
    return file.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      quantity: item.quantity,
      received: file.purchaseOrder.items.find((orderItem) => orderItem.id === item.orderItemId)?.receivedQuantity ?? 0,
      fobUnit: item.fobUnit.toFixed(4),
      weightKg: item.weightKg?.toFixed(3) ?? null,
    }));
  }

  /** The file with its lines, costs and the received quantity of its order lines; the commands and the preview start from it. */
  async loadFile(id: string) {
    const branchIds = await this.operableBranchIds();
    const file = await this.prisma.tenant.importFile.findFirst({
      where: { id, ...(branchIds ? { purchaseOrder: { branchId: { in: branchIds } } } : {}) },
      include: {
        items: { orderBy: { position: 'asc' } },
        costs: true,
        purchaseOrder: { select: { id: true, items: { select: { id: true, receivedQuantity: true } } } },
      },
    });
    if (!file) throw purchasingErrors.importNotFound();
    return file;
  }

  private async listWhere(query: ImportFileListQuery): Promise<Prisma.ImportFileWhereInput> {
    const and: Prisma.ImportFileWhereInput[] = [];
    const branchIds = await this.operableBranchIds();
    if (branchIds) and.push({ purchaseOrder: { branchId: { in: branchIds } } });
    const text = query.q?.trim();
    if (text) and.push({ OR: [{ number: { contains: text, mode: 'insensitive' } }, { purchaseOrder: { number: { contains: text, mode: 'insensitive' } } }] });
    if (query.supplierId) and.push({ supplierId: query.supplierId });
    if (query.status) and.push({ status: query.status });
    if (query.period) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(query.period)) throw purchasingErrors.invalidFilter('period');
      const [year, month] = query.period.split('-').map(Number);
      // the month of the day the file was opened, in La Paz time
      const from = new Date(`${query.period}-01T00:00:00-04:00`);
      const next = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
      and.push({ createdAt: { gte: from, lt: new Date(`${next}-01T00:00:00-04:00`) } });
    }
    return and.length > 0 ? { AND: and } : {};
  }

  private async permissions(): Promise<Set<string>> {
    const membershipId = this.cls.get('membershipId');
    return membershipId ? this.membership.permissions(membershipId) : new Set<string>();
  }

  private async operableBranchIds(): Promise<string[] | null> {
    const membershipId = this.cls.get('membershipId');
    return membershipId ? this.membership.operableBranchIds(membershipId) : [];
  }
}

/** The file with what the apportionment needs, as `load` returns it. */
export type LoadedFile = Awaited<ReturnType<ImportFilesService['loadFile']>>;
