import { Inject, Injectable } from '@nestjs/common';
import type { PendingTask } from '@rodasoft/domain';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { DashboardProviderRegistry } from '../../dashboard/dashboard-registry';
import { branchScope, DASHBOARD_PROVIDERS, type DashboardContext, type DashboardProvider } from '../../dashboard/dashboard.types';

/** HU-BC-08 · the orders that still have something to dispatch (open or partly dispatched), in the branches in scope. Needs `sales.orders.manage`. */
@Injectable()
export class OrdersDashboardProvider implements DashboardProvider {
  readonly key = 'orders';

  constructor(
    @Inject(DASHBOARD_PROVIDERS) registry: DashboardProviderRegistry,
    private readonly prisma: PrismaService,
  ) {
    registry.register(this);
  }

  async tasks(ctx: DashboardContext): Promise<PendingTask[]> {
    if (!ctx.can('sales.orders.manage')) return [];
    const branch = branchScope(ctx);
    const count = await this.prisma.tenant.salesOrder.count({ where: { status: { in: ['OPEN', 'PARTIALLY_DISPATCHED'] }, OR: [{ webOrder: null }, { webOrder: { paymentStatus: 'CONFIRMED' } }], ...(branch ? { branchId: branch } : {}) } });
    return [{ key: 'orders-to-dispatch', label: 'Pedidos por despachar', count, severity: 'info', href: '/sales/orders' }];
  }
}
