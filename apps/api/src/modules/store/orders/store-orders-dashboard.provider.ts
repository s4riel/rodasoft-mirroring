import { Inject, Injectable } from '@nestjs/common';
import type { DashboardWidget, PendingTask } from '@rodasoft/domain';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { DashboardProviderRegistry } from '../../dashboard/dashboard-registry';
import { branchScope, DASHBOARD_PROVIDERS, type DashboardContext, type DashboardProvider } from '../../dashboard/dashboard.types';

const HREF = '/store/orders';

/** HU-BC-05, HU-BC-08 · the web orders whose receipt waits for Sales. Needs `store.orders.manage`. */
@Injectable()
export class StoreOrdersDashboardProvider implements DashboardProvider {
  readonly key = 'web-orders';

  constructor(
    @Inject(DASHBOARD_PROVIDERS) registry: DashboardProviderRegistry,
    private readonly prisma: PrismaService,
  ) {
    registry.register(this);
  }

  async widgets(ctx: DashboardContext): Promise<DashboardWidget[]> {
    if (!ctx.can('store.orders.manage')) return [];
    const count = await this.toConfirm(ctx);
    return [{ key: 'web-orders', kind: 'task', label: 'Pedidos web por confirmar', value: String(count), unit: 'count', severity: 'warning', href: HREF }];
  }

  async tasks(ctx: DashboardContext): Promise<PendingTask[]> {
    if (!ctx.can('store.orders.manage')) return [];
    return [{ key: 'web-orders-to-confirm', label: 'Pedidos web por confirmar', count: await this.toConfirm(ctx), severity: 'warning', href: HREF }];
  }

  private toConfirm(ctx: DashboardContext): Promise<number> {
    const branch = branchScope(ctx);
    return this.prisma.tenant.webOrder.count({ where: { paymentStatus: 'IN_REVIEW', ...(branch ? { order: { branchId: branch } } : {}) } });
  }
}
