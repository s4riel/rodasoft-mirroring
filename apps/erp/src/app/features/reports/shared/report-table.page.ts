import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { DateRangePickerComponent, DocTableComponent, EmptyStateIllustratedComponent, ExportMenuComponent, FieldComponent, KpiCardComponent, ReportLayoutComponent, SelectComponent, BarChartComponent, SwitchComponent, ALL_BRANCHES, type BarChartItem, type ExportChoice } from '@rodasoft/ui';
import type { ReportRow } from '@rodasoft/domain';
import type { ReportDef } from '../report-areas';
import { formatKpi, formatMoney, KPI_LABELS, tableColumns, tableRows, tableTotals } from './report-format';
import { ReportPage, selectedText } from './report-page';

/**
 * The one screen every tabular report of the reports section uses (sales, inventory and fiscal): the report comes in the route `data`
 * (`ReportDef`), the columns and the figures from the API. Filters (range, branch, comparison and the report's own) live in the URL.
 */
@Component({
  selector: 'rs-report-table-page',
  imports: [BarChartComponent, DateRangePickerComponent, DocTableComponent, EmptyStateIllustratedComponent, ExportMenuComponent, FieldComponent, KpiCardComponent, ReportLayoutComponent, SelectComponent, SwitchComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './report-table.page.html',
  styleUrl: './report-table.page.scss',
})
export class ReportTablePage extends ReportPage<ReportRow> {
  private readonly def = inject(ActivatedRoute).snapshot.data['report'] as ReportDef;

  protected override readonly path = this.def.path;
  protected readonly definition = this.def;

  protected override get extraDefaults(): Record<string, string> {
    return Object.fromEntries((this.def.filters ?? []).map((filter) => [filter.key, filter.initial]));
  }

  protected override get singleDay(): boolean {
    return this.def.singleDay ?? false;
  }

  protected readonly branchOptions = computed(() => [{ value: ALL_BRANCHES, label: 'Todas las sucursales' }, ...this.ctx.branches().map((branch) => ({ value: branch.id, label: branch.name }))]);
  protected readonly showBranch = computed(() => this.ctx.branches().length > 1);

  protected readonly columns = computed(() => tableColumns(this.result()?.columns ?? []));
  protected readonly rows = computed(() => tableRows(this.result()?.columns ?? [], this.result()?.rows ?? []));
  protected readonly totals = computed(() => tableTotals(this.result()?.columns ?? [], this.result()?.totals as Record<string, string | number | null> | undefined));

  protected readonly kpis = computed(() =>
    (this.result()?.kpis ?? []).map((kpi) => ({
      key: kpi.key,
      label: KPI_LABELS[kpi.key] ?? kpi.key,
      value: formatKpi(kpi.unit, kpi.value),
      note: kpi.previous !== undefined ? `Período anterior: ${formatKpi(kpi.unit, kpi.previous)}` : '',
    })),
  );

  protected readonly chartItems = computed<BarChartItem[]>(() => {
    const chart = this.def.chart;
    if (!chart) return [];
    return (this.result()?.rows ?? []).slice(0, 8).map((row) => {
      const value = String(row[chart.value] ?? '0');
      const previous = chart.previous ? row[chart.previous] : null;
      return { label: String(row[chart.label] ?? ''), value: Number(value), display: formatMoney(value), ...(this.compare() || this.def.path.endsWith('branch-month') ? { compare: Number(previous ?? 0), compareDisplay: formatMoney(previous ?? '0') } : {}) };
    });
  });

  protected pick(key: string, value: unknown): void {
    this.setExtra(key, selectedText(value));
  }

  protected choose(choice: ExportChoice): void {
    if (choice === 'print') {
      const { from, to } = this.range();
      if (this.def.printRoute) void this.router.navigate([this.def.printRoute], { queryParams: { from, to, branchId: this.branchId(), origin: this.extra()['origin'] || null } });
      return;
    }
    this.export(choice);
  }

  protected branchValue = computed(() => this.branchId() ?? ALL_BRANCHES);
}
