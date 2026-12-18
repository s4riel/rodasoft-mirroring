import { Inject, Injectable } from '@nestjs/common';
import type { DashboardWidget, PendingTask } from '@rodasoft/domain';
import { PrismaService } from '../../common/prisma/prisma.service';
import { DashboardProviderRegistry } from '../dashboard/dashboard-registry';
import { branchScope, DASHBOARD_PROVIDERS, type DashboardContext, type DashboardProvider } from '../dashboard/dashboard.types';
import { SaleVisibilityService } from '../sales/sales/sale-visibility.service';

/**
 * HU-BC-05, HU-BC-08 · the invoices that wait for a person: not issued yet (`PENDING`) and rejected by the SIAT. Counted like the invoices screen
 * does (own sales unless the user sees every sale) and inside the branches in scope. Needs `invoicing.invoices.view`.
 */
@Injectable()
export class InvoicingDashboardProvider implements DashboardProvider {
  readonly key = 'invoicing';

  constructor(
    @Inject(DASHBOARD_PROVIDERS) registry: DashboardProviderRegistry,
    private readonly prisma: PrismaService,
    private readonly visibility: SaleVisibilityService,
  ) {
    registry.register(this);
  }

  async widgets(ctx: DashboardContext): Promise<DashboardWidget[]> {
    if (!ctx.can('invoicing.invoices.view')) return [];
    const { pending } = await this.counts(ctx);
    return [{ key: 'invoices-pending', kind: 'kpi', label: 'Facturas pendientes', value: String(pending), unit: 'count', severity: pending > 0 ? 'warning' : undefined, href: '/invoicing' }];
  }

  async tasks(ctx: DashboardContext): Promise<PendingTask[]> {
    if (!ctx.can('invoicing.invoices.view')) return [];
    const { pending, rejected } = await this.counts(ctx);
    return [
      { key: 'invoices-rejected', label: 'Facturas rechazadas por el SIAT', count: rejected, severity: 'danger', href: '/invoicing' },
      { key: 'invoices-pending', label: 'Facturas sin emitir', count: pending, severity: 'warning', href: '/invoicing' },
    ];
  }

  private async counts(ctx: DashboardContext): Promise<{ pending: number; rejected: number }> {
    const { where } = await this.visibility.resolve();
    const branch = branchScope(ctx);
    const base = { sale: where, ...(branch ? { branchId: branch } : {}) };
    const [pending, rejected] = await Promise.all([
      this.prisma.tenant.invoice.count({ where: { ...base, status: 'PENDING' } }),
      this.prisma.tenant.invoice.count({ where: { ...base, status: 'REJECTED' } }),
    ]);
    return { pending, rejected };
  }
}
