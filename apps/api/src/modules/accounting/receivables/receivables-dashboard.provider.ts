import { Inject, Injectable } from '@nestjs/common';
import { addDaysToDay, DASHBOARD_DUE_SOON_DAYS, openItemOwed, type PendingTask } from '@rodasoft/domain';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { DashboardProviderRegistry } from '../../dashboard/dashboard-registry';
import { DASHBOARD_PROVIDERS, DASHBOARD_TASKS_STATEMENT_MS, type DashboardContext, type DashboardProvider } from '../../dashboard/dashboard.types';
import { withStatementTimeout } from '../../dashboard/dashboard-timeout';
import { loadOpenItems } from '../../sales/customers/customer-credit-balance';

/**
 * HU-BC-08 · what customers owe and is overdue, and what falls due in the next 7 days (a document due today is "por vencer", as in the aging report).
 * It reads the same open items as the receivables screen (only those due by the limit, which is all the counts need) under a statement timeout.
 * The receivables screen is company-wide (customer credit has no branch), so the count is too and the branch in scope does not change it. Needs `accounting.receivables.view`.
 */
@Injectable()
export class ReceivablesDashboardProvider implements DashboardProvider {
  readonly key = 'receivables';

  constructor(
    @Inject(DASHBOARD_PROVIDERS) registry: DashboardProviderRegistry,
    private readonly prisma: PrismaService,
  ) {
    registry.register(this);
  }

  async tasks(ctx: DashboardContext): Promise<PendingTask[]> {
    if (!ctx.can('accounting.receivables.view')) return [];
    const limit = addDaysToDay(ctx.today, DASHBOARD_DUE_SOON_DAYS);
    let overdue = 0;
    let dueSoon = 0;
    for (const items of (await withStatementTimeout(this.prisma, DASHBOARD_TASKS_STATEMENT_MS, (tx) => loadOpenItems(tx, null, { dueOnOrBefore: limit }))).values()) {
      for (const item of items) {
        if (openItemOwed(item).isZero()) continue;
        if (item.dueDate < ctx.today) overdue++;
        else if (item.dueDate <= limit) dueSoon++;
      }
    }
    return [
      { key: 'receivables-overdue', label: 'Cuentas por cobrar vencidas', count: overdue, severity: 'danger', href: '/accounting/receivables' },
      { key: 'receivables-due-soon', label: 'Cuentas por cobrar por vencer (7 días)', count: dueSoon, severity: 'warning', href: '/accounting/receivables' },
    ];
  }
}
