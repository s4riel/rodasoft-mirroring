import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import type { ReportResult, ReportRow } from '@rodasoft/domain';
import { ButtonComponent, DocTableComponent, EmptyStateIllustratedComponent, SkeletonComponent } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { ContextStore } from '../../../core/context.store';
import { ReportsApi } from '../reports-api.service';
import { formatKpi, KPI_LABELS, tableColumns, tableRows, tableTotals } from '../shared/report-format';

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

/**
 * The daily sales report on paper (HU-REP-07): the sales of one day with their payment methods, opened in its own tab outside the ERP
 * shell from the cash-register close, and the print dialog. The day, the branch and the origin come in the URL.
 */
@Component({
  selector: 'rs-daily-print-page',
  imports: [ButtonComponent, DocTableComponent, EmptyStateIllustratedComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './daily-print.page.html',
  styleUrl: './daily-print.page.scss',
})
export class DailyPrintPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(ReportsApi);
  private readonly doc = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly ctx = inject(ContextStore);

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorText = signal('');
  protected readonly result = signal<ReportResult<ReportRow> | null>(null);

  protected readonly day = computed(() => {
    const range = this.result()?.range;
    if (!range) return '';
    const format = (date: string) => date.split('-').reverse().join('/');
    return range.from === range.to ? format(range.from) : `${format(range.from)} – ${format(range.to)}`;
  });
  /** "Rodalaser S.R.L. · NIT 1020304050", the same heading as the exported PDF. */
  protected readonly companyLine = computed(() => {
    const company = this.ctx.company();
    return company ? `${company.legalName} · NIT ${company.nit}` : '';
  });
  protected readonly branchName = computed(() => {
    const id = this.route.snapshot.queryParamMap.get('branchId');
    return (id && this.ctx.branches().find((branch) => branch.id === id)?.name) || 'Todas las sucursales';
  });
  protected readonly columns = computed(() => tableColumns(this.result()?.columns ?? []));
  protected readonly rows = computed(() => tableRows(this.result()?.columns ?? [], this.result()?.rows ?? []));
  protected readonly totals = computed(() => tableTotals(this.result()?.columns ?? [], this.result()?.totals as Record<string, string | number | null> | undefined));
  protected readonly kpis = computed(() => (this.result()?.kpis ?? []).map((kpi) => ({ key: kpi.key, label: KPI_LABELS[kpi.key] ?? kpi.key, value: formatKpi(kpi.unit, kpi.value) })));

  ngOnInit() {
    this.load();
  }

  protected load() {
    const query = this.route.snapshot.queryParamMap;
    const from = query.get('from') ?? '';
    const to = query.get('to') ?? from;
    const extra: Record<string, string> = query.get('origin') ? { origin: query.get('origin') as string } : {};
    this.state.set('loading');
    this.api
      .get<ReportRow>('sales/daily', { from, to, branchId: query.get('branchId'), extra })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          this.result.set(result);
          this.state.set('ready');
          // the report is drawn before the print dialog opens
          setTimeout(() => this.print());
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.errorText.set(problem.message);
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  protected print() {
    this.doc.defaultView?.print();
  }
}
