import { Inject, Injectable } from '@nestjs/common';
import type { DashboardWidget, PendingTask } from '@rodasoft/domain';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { DashboardProviderRegistry } from '../../dashboard/dashboard-registry';
import { branchScope, DASHBOARD_PROVIDERS, type DashboardContext, type DashboardProvider } from '../../dashboard/dashboard.types';

/**
 * HU-BC-05, HU-BC-08 · the cash registers: how many shifts are open (a cashier sees their own, a reviewer every one) and the closed shifts that wait
 * for a review. The widget needs `sales.cash-register.open` or `.review`; the task needs `sales.cash-register.review`.
 */
@Injectable()
export class CashDashboardProvider implements DashboardProvider {
  readonly key = 'cash';

  constructor(
    @Inject(DASHBOARD_PROVIDERS) registry: DashboardProviderRegistry,
    private readonly prisma: PrismaService,
  ) {
    registry.register(this);
  }

  async widgets(ctx: DashboardContext): Promise<DashboardWidget[]> {
    const reviewer = ctx.can('sales.cash-register.review');
    if (!reviewer && !ctx.can('sales.cash-register.open')) return [];
    const branch = branchScope(ctx);
    const open = await this.prisma.tenant.cashShift.count({
      where: { status: 'OPEN', register: branch ? { branchId: branch } : undefined, ...(reviewer ? {} : { openedById: ctx.userId ?? '' }) },
    });
    return [{ key: 'cash-open', kind: 'kpi', label: reviewer ? 'Cajas abiertas' : 'Mi caja abierta', value: String(open), unit: 'count', href: '/sales/cash-register' }];
  }

  async tasks(ctx: DashboardContext): Promise<PendingTask[]> {
    if (!ctx.can('sales.cash-register.review')) return [];
    const branch = branchScope(ctx);
    const count = await this.prisma.tenant.cashShift.count({ where: { status: 'CLOSED', register: branch ? { branchId: branch } : undefined } });
    return [{ key: 'cash-shifts-to-review', label: 'Turnos de caja por revisar', count, severity: 'warning', href: '/sales/cash-register/history' }];
  }
}
