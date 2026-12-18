import { Inject, Injectable } from '@nestjs/common';
import { addDaysToDay, DASHBOARD_DUE_SOON_DAYS, payableStatus, type PendingTask } from '@rodasoft/domain';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { DashboardProviderRegistry } from '../../dashboard/dashboard-registry';
import { DASHBOARD_PROVIDERS, DASHBOARD_TASKS_STATEMENT_MS, type DashboardContext, type DashboardProvider } from '../../dashboard/dashboard.types';
import { withStatementTimeout } from '../../dashboard/dashboard-timeout';
import { loadInvoiceBalances } from './payable-balances';

/**
 * HU-BC-08 · what the company owes suppliers and is overdue, and what falls due in the next 7 days, with the status rule of the payables screen
 * (`payableStatus`). The payables screen is company-wide (purchase invoices are not filtered by branch there), so the count is too. Needs `purchasing.payables.view`.
 */
@Injectable()
export class PayablesDashboardProvider implements DashboardProvider {
  readonly key = 'payables';

  constructor(
    @Inject(DASHBOARD_PROVIDERS) registry: DashboardProviderRegistry,
    private readonly prisma: PrismaService,
  ) {
    registry.register(this);
  }

  async tasks(ctx: DashboardContext): Promise<PendingTask[]> {
    if (!ctx.can('purchasing.payables.view')) return [];
    let overdue = 0;
    let dueSoon = 0;
    // an invoice due after the limit is neither overdue nor due soon: it is not read
    const limit = new Date(`${addDaysToDay(ctx.today, DASHBOARD_DUE_SOON_DAYS)}T00:00:00Z`);
    for (const invoice of await withStatementTimeout(this.prisma, DASHBOARD_TASKS_STATEMENT_MS, (tx) => loadInvoiceBalances(tx, { dueDate: { lte: limit } }))) {
      const status = payableStatus(invoice.dueDate, invoice.balance, ctx.today, DASHBOARD_DUE_SOON_DAYS);
      if (status === 'OVERDUE') overdue++;
      else if (status === 'DUE_SOON') dueSoon++;
    }
    return [
      { key: 'payables-overdue', label: 'Cuentas por pagar vencidas', count: overdue, severity: 'danger', href: '/purchasing/payables' },
      { key: 'payables-due-soon', label: 'Cuentas por pagar por vencer (7 días)', count: dueSoon, severity: 'warning', href: '/purchasing/payables' },
    ];
  }
}
