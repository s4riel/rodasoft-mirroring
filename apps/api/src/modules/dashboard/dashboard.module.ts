import { Module } from '@nestjs/common';
import { DASHBOARD_PROVIDER_TIMEOUT_MS, DASHBOARD_TASKS_TIMEOUT_MS } from '@rodasoft/domain';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { DashboardProviderRegistry } from './dashboard-registry';
import { DASHBOARD_PROVIDERS, DASHBOARD_TIMEOUT_MS, type DashboardTimeouts } from './dashboard.types';

/**
 * HU-BC-05, HU-BC-08. The module knows no table of the owners: each owner module imports this one and registers a provider in
 * `DASHBOARD_PROVIDERS`. It depends on no owner module, so there is no import cycle.
 */
@Module({
  controllers: [DashboardController],
  providers: [DashboardProviderRegistry, { provide: DASHBOARD_PROVIDERS, useExisting: DashboardProviderRegistry }, { provide: DASHBOARD_TIMEOUT_MS, useValue: { home: DASHBOARD_PROVIDER_TIMEOUT_MS, tasks: DASHBOARD_TASKS_TIMEOUT_MS } satisfies DashboardTimeouts }, DashboardService],
  exports: [DASHBOARD_PROVIDERS],
})
export class DashboardModule {}
