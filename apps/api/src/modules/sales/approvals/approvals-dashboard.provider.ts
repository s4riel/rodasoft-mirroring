import { Inject, Injectable } from '@nestjs/common';
import type { PendingTask } from '@rodasoft/domain';
import { DashboardProviderRegistry } from '../../dashboard/dashboard-registry';
import { DASHBOARD_PROVIDERS, type DashboardContext, type DashboardProvider } from '../../dashboard/dashboard.types';
import { ApprovalsInboxService } from './approvals-inbox.service';

/**
 * HU-BC-08 · the approval requests the user can decide. The inbox already keeps only the types the user holds the permission for and the branches they
 * operate, so nothing is filtered again here; a user with no approval permission gets zero and no task.
 */
@Injectable()
export class ApprovalsDashboardProvider implements DashboardProvider {
  readonly key = 'approvals';

  constructor(
    @Inject(DASHBOARD_PROVIDERS) registry: DashboardProviderRegistry,
    private readonly inbox: ApprovalsInboxService,
  ) {
    registry.register(this);
  }

  async tasks(ctx: DashboardContext): Promise<PendingTask[]> {
    const { pending } = await this.inbox.summary(ctx.branchIds);
    return [{ key: 'approvals', label: 'Aprobaciones pendientes', count: pending, severity: 'warning', href: '/sales/approvals' }];
  }
}
