import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { DashboardWidget, PendingTask } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../common/cls';
import { PrismaService } from '../../common/prisma/prisma.service';
import { DashboardProviderRegistry } from '../dashboard/dashboard-registry';
import { branchScope, DASHBOARD_PROVIDERS, type DashboardContext, type DashboardProvider } from '../dashboard/dashboard.types';

/**
 * HU-BC-05, HU-BC-08 · what Inventory puts on the Home: the products under their minimum (`StockThreshold`), the products out of stock in the
 * branch and the transfers on their way to a
 * warehouse of the branch. Each needs the permission of its screen (`inventory.products.view`, `inventory.transfers.receive`).
 */
@Injectable()
export class InventoryDashboardProvider implements DashboardProvider {
  readonly key = 'inventory';

  constructor(
    @Inject(DASHBOARD_PROVIDERS) registry: DashboardProviderRegistry,
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
  ) {
    registry.register(this);
  }

  async widgets(ctx: DashboardContext): Promise<DashboardWidget[]> {
    if (!ctx.can('inventory.products.view')) return [];
    const [below, out] = await Promise.all([this.belowMinimum(ctx), this.outOfStock(ctx)]);
    return [
      { key: 'low-stock', kind: 'kpi', label: 'Productos bajo el mínimo', value: String(below), unit: 'count', severity: below > 0 ? 'warning' : undefined, href: '/inventory/products' },
      { key: 'out-of-stock', kind: 'kpi', label: 'Productos agotados', value: String(out), unit: 'count', severity: out > 0 ? 'danger' : undefined, href: '/inventory/products' },
    ];
  }

  async tasks(ctx: DashboardContext): Promise<PendingTask[]> {
    if (!ctx.can('inventory.transfers.receive')) return [];
    const destination = branchScope(ctx);
    const count = await this.prisma.tenant.transfer.count({
      where: { status: { in: ['IN_TRANSIT', 'PARTIALLY_RECEIVED'] }, ...(destination ? { destinationWarehouse: { branchId: destination } } : {}) },
    });
    return [{ key: 'transfers-to-receive', label: 'Transferencias por recibir', count, severity: 'warning', href: '/inventory/transfers' }];
  }

  /** Product × warehouse pairs of the branches in scope whose stock is under the minimum of their threshold. */
  private async belowMinimum(ctx: DashboardContext): Promise<number> {
    const companyId = this.cls.get('companyId');
    if (!companyId) return 0;
    const branches = ctx.branchIds === null ? Prisma.sql`TRUE` : Prisma.sql`w.branch_id = ANY(${ctx.branchIds}::uuid[])`;
    const [row] = await this.prisma.$queryRaw<{ total: number }[]>`
      SELECT COUNT(*)::int AS total
      FROM stock_thresholds t
      JOIN warehouses w ON w.id = t.warehouse_id
      JOIN products p ON p.id = t.product_id
      LEFT JOIN stock_levels sl ON sl.product_id = t.product_id AND sl.warehouse_id = t.warehouse_id
      WHERE t.company_id = ${companyId}::uuid AND p.status = 'ACTIVE' AND w.status = 'ACTIVE' AND ${branches}
        AND t.min_stock IS NOT NULL AND COALESCE(sl.quantity, 0) < t.min_stock`;
    return row?.total ?? 0;
  }

  /**
   * Active products with no stock in the active warehouses of the branches in scope: the rule of the "Agotado" flag of the product list
   * (`stockAvailability`), so a product never brought to the branch counts too. Each product counts once, whatever its warehouses.
   */
  private async outOfStock(ctx: DashboardContext): Promise<number> {
    const companyId = this.cls.get('companyId');
    if (!companyId) return 0;
    const branches = ctx.branchIds === null ? Prisma.sql`TRUE` : Prisma.sql`w.branch_id = ANY(${ctx.branchIds}::uuid[])`;
    const [row] = await this.prisma.$queryRaw<{ total: number }[]>`
      SELECT COUNT(*)::int AS total
      FROM products p
      WHERE p.company_id = ${companyId}::uuid AND p.status = 'ACTIVE'
        AND COALESCE((
          SELECT SUM(sl.quantity)
          FROM stock_levels sl
          JOIN warehouses w ON w.id = sl.warehouse_id
          WHERE sl.product_id = p.id AND w.status = 'ACTIVE' AND ${branches}
        ), 0) <= 0`;
    return row?.total ?? 0;
  }
}
