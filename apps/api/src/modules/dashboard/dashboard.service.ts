import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  laPazToday,
  orderTasks,
  totalTasks,
  type DashboardHome,
  type DashboardTasks,
  type DashboardWidget,
  type PendingTask,
  type Permission,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../common/cls';
import { PrismaService } from '../../common/prisma/prisma.service';
import { MembershipService } from '../access/membership.service';
import { dashboardErrors } from './dashboard.errors';
import { DashboardProviderRegistry } from './dashboard-registry';
import { DASHBOARD_TIMEOUT_MS, type DashboardContext, type DashboardProvider, type DashboardTimeouts } from './dashboard.types';

/**
 * HU-BC-05, HU-BC-08 · the Home and the alerts. It asks every provider at once; a provider that throws or takes longer than the timeout is
 * left out and logged by its key, so one broken source never takes the others down. Read-only: no audit, no outbox.
 */
@Injectable()
export class DashboardService {
  private readonly logger = new Logger(DashboardService.name);

  constructor(
    private readonly registry: DashboardProviderRegistry,
    private readonly prisma: PrismaService,
    private readonly membership: MembershipService,
    private readonly cls: ClsService<AppClsStore>,
    @Inject(DASHBOARD_TIMEOUT_MS) private readonly timeouts: DashboardTimeouts,
  ) {}

  async home(branchId?: string): Promise<DashboardHome> {
    const ctx = await this.context(branchId);
    const widgets = await this.collect<DashboardWidget>((p) => p.widgets?.(ctx), this.timeouts.home);
    return { widgets, generatedAt: new Date().toISOString() };
  }

  async tasks(branchId?: string): Promise<DashboardTasks> {
    const ctx = await this.context(branchId);
    const tasks = orderTasks((await this.collect<PendingTask>((p) => p.tasks?.(ctx), this.timeouts.tasks)).filter((task) => task.count > 0));
    return { tasks, total: totalTasks(tasks), generatedAt: new Date().toISOString() };
  }

  /** Runs `ask` on every provider with the timeout; failures and timeouts are logged and skipped. */
  private async collect<T>(ask: (provider: DashboardProvider) => Promise<T[]> | undefined, timeoutMs: number): Promise<T[]> {
    const providers = this.registry.all();
    const settled = await Promise.allSettled(providers.map((provider) => this.withTimeout(ask(provider), timeoutMs)));
    const items: T[] = [];
    settled.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        items.push(...result.value);
        return;
      }
      const reason = result.reason;
      this.logger.error(`Dashboard provider ${providers[index].key} failed`, reason instanceof Error ? reason.stack : String(reason));
    });
    return items;
  }

  private async withTimeout<T>(work: Promise<T[]> | undefined, timeoutMs: number): Promise<T[]> {
    if (!work) return [];
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
    });
    try {
      return await Promise.race([work, timeout]);
    } finally {
      clearTimeout(timer);
      // the abandoned work must not surface later as an unhandled rejection
      work.catch(() => undefined);
    }
  }

  private async context(branchId: string | undefined): Promise<DashboardContext> {
    const membershipId = this.cls.get('membershipId');
    const [granted, operable] = membershipId
      ? await Promise.all([this.membership.permissions(membershipId), this.membership.operableBranchIds(membershipId)])
      : [new Set<string>(), [] as string[]];
    let branchIds = operable;
    if (branchId) {
      if (operable && !operable.includes(branchId)) throw dashboardErrors.branchForbidden();
      // a branch of another company does not exist for this one
      const branch = await this.prisma.tenant.branch.findFirst({ where: { id: branchId }, select: { id: true } });
      if (!branch) throw dashboardErrors.branchForbidden();
      branchIds = [branchId];
    }
    return { today: laPazToday(new Date()), userId: this.cls.get('userId'), branchIds, can: (permission: Permission) => granted.has(permission) };
  }
}
