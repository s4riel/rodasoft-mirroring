import { Inject, Injectable } from '@nestjs/common';
import { addDaysToDay, Decimal, type DashboardPoint, type DashboardWidget } from '@rodasoft/domain';
import { dayStart, nextDayStart } from '../../inventory/business-days';
import { DashboardProviderRegistry } from '../../dashboard/dashboard-registry';
import { DASHBOARD_PROVIDERS, type DashboardContext, type DashboardProvider } from '../../dashboard/dashboard.types';
import { ReportReader } from '../common/report-reader.service';
import type { ScopeRange } from '../common/report-scope.service';
import { SalesReportService } from './sales-report.service';
import { filterOf } from './sales-report.sql';

const TREND_DAYS = 14;

const rangeOf = (from: string, to: string): ScopeRange => ({ from, to, fromAt: dayStart(from), toAt: nextDayStart(to) });

/**
 * HU-BC-05 · the sales of the Home. Every figure is the block B sales report over the same days (`totals` and `dailyNet`), so "Ventas de hoy" equals
 * the report of today. Needs `reports.sales.view`, the permission of the report it comes from.
 */
@Injectable()
export class SalesDashboardProvider implements DashboardProvider {
  readonly key = 'sales';

  constructor(
    @Inject(DASHBOARD_PROVIDERS) registry: DashboardProviderRegistry,
    private readonly reader: ReportReader,
    private readonly sales: SalesReportService,
  ) {
    registry.register(this);
  }

  async widgets(ctx: DashboardContext): Promise<DashboardWidget[]> {
    if (!ctx.can('reports.sales.view')) return [];
    const today = rangeOf(ctx.today, ctx.today);
    const yesterdayDay = addDaysToDay(ctx.today, -1);
    const yesterday = rangeOf(yesterdayDay, yesterdayDay);
    const trendFrom = addDaysToDay(ctx.today, -(TREND_DAYS - 1));
    const trend = rangeOf(trendFrom, ctx.today);

    const { now, before, byDay } = await this.reader.read(async (tx, companyId) => ({
      now: await this.sales.totals(tx, filterOf(companyId, today, ctx, undefined), false),
      before: await this.sales.totals(tx, filterOf(companyId, yesterday, ctx, undefined), false),
      byDay: await this.sales.dailyNet(tx, filterOf(companyId, trend, ctx, undefined)),
    }));

    const ticket = (net: Decimal, count: number) => (count === 0 ? Decimal.zero() : net.div(Decimal.of(String(count)), 2));
    const series: DashboardPoint[] = Array.from({ length: TREND_DAYS }, (_, i) => {
      const day = addDaysToDay(trendFrom, i);
      return { day, value: (byDay.get(day) ?? Decimal.zero()).toString() };
    });

    return [
      { key: 'sales-today', kind: 'kpi', label: 'Ventas de hoy', value: now.net.toString(), unit: 'BOB', previous: before.net.toString(), previousLabel: 'ayer', href: '/reports/sales' },
      { key: 'sales-count', kind: 'kpi', label: 'Nº de ventas', value: String(now.count), unit: 'count', previous: String(before.count), previousLabel: 'ayer', href: '/reports/sales' },
      {
        key: 'sales-ticket',
        kind: 'kpi',
        label: 'Ticket promedio',
        value: ticket(now.net, now.count).toString(),
        unit: 'BOB',
        previous: ticket(before.net, before.count).toString(),
        previousLabel: 'ayer',
        href: '/reports/sales',
      },
      { key: 'sales-last-14-days', kind: 'list', label: 'Ventas últimos 14 días', unit: 'BOB', series, href: '/reports/sales' },
    ];
  }
}
