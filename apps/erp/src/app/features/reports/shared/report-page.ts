import { computed, DestroyRef, inject, signal, type OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { defaultKardexRange, reportRangeError, type ReportFormat, type ReportResult } from '@rodasoft/domain';
import { ALL_BRANCHES, ToastService, type DateRangeValue } from '@rodasoft/ui';
import type { Subscription } from 'rxjs';
import { messageFor, problemOf } from '../../../core/api-error';
import { ContextStore } from '../../../core/context.store';
import { saveBlob } from '../../../core/file-download';
import { ReportsApi, type ReportFilters } from '../reports-api.service';

export type ReportPageState = 'idle' | 'loading' | 'ready' | 'empty' | 'error' | 'forbidden';

/** Wait this long after the last change of a filter before asking the API again. */
export const REPORT_FILTER_DEBOUNCE_MS = 300;

/**
 * Logic every report screen shares; each report extends it and sets its `path`, and its template sits inside `rs-report-layout`.
 * The filters (range, branch, comparison) live in the URL, so a link or a reload shows the same report, and a change reloads after
 * 300 ms. The range starts on the current month and the branch on the one chosen in the context bar. `state` is one of
 * `idle | loading | ready | empty | error | forbidden`; a stale answer never replaces a newer one.
 *
 *   class SalesSummaryPage extends ReportPage<SummaryRow> { protected readonly path = 'sales/summary'; }
 */
export abstract class ReportPage<Row = unknown> implements OnInit {
  /** `<area>/<report>`, under `/reports`. */
  protected abstract readonly path: string;
  /** Start of the exported file name; defaults to the path (`sales-summary`). */
  protected get exportName(): string {
    return this.path.replace('/', '-');
  }

  private readonly api = inject(ReportsApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly state = signal<ReportPageState>('idle');
  protected readonly errorMessage = signal('');
  protected readonly result = signal<ReportResult<Row> | null>(null);
  protected readonly exporting = signal<ReportFormat | null>(null);

  protected readonly range = signal<DateRangeValue>({ from: null, to: null });
  /** `null` = every branch the user may see. */
  protected readonly branchId = signal<string | null>(null);
  protected readonly compare = signal(false);

  /** The state `rs-report-layout` understands (`idle` waits as loading; `forbidden` is drawn by the page itself). */
  protected readonly layoutState = computed<'loading' | 'ready' | 'empty' | 'error'>(() => {
    const state = this.state();
    if (state === 'ready' || state === 'empty') return state;
    return state === 'error' || state === 'forbidden' ? 'error' : 'loading';
  });

  private request: Subscription | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.request?.unsubscribe();
      if (this.timer) clearTimeout(this.timer);
    });
    const params = this.route.snapshot.queryParamMap;
    const month = defaultKardexRange(new Date());
    this.range.set({ from: params.get('from') ?? month.from, to: params.get('to') ?? month.to });
    const contextBranch = this.ctx.branchId();
    this.branchId.set(params.get('branchId') ?? (contextBranch && contextBranch !== ALL_BRANCHES ? contextBranch : null));
    this.compare.set(params.get('compare') === 'true');
  }

  /** The first load waits for `ngOnInit`: the subclass sets its `path` after this constructor has run. */
  ngOnInit(): void {
    this.load();
  }

  protected setRange(range: DateRangeValue): void {
    this.range.set(range);
    if (range.from && range.to) this.filtersChanged();
  }

  protected setBranch(id: string | null): void {
    this.branchId.set(id && id !== ALL_BRANCHES ? id : null);
    this.filtersChanged();
  }

  protected setCompare(on: boolean): void {
    this.compare.set(on);
    this.filtersChanged();
  }

  /** Asks again now (the "Reintentar" button). */
  protected reload(): void {
    this.load();
  }

  protected export(format: ReportFormat): void {
    const filters = this.filters();
    if (!filters || this.exporting()) return;
    this.exporting.set(format);
    this.api.export(this.path, filters, format).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (blob) => {
        this.exporting.set(null);
        saveBlob(blob, `${this.exportName}-${filters.from}-${filters.to}.${format}`);
        this.toast.success('El reporte se descargó.');
      },
      error: (err: unknown) => {
        this.exporting.set(null);
        this.toast.danger(problemOf(err).message);
      },
    });
  }

  /** Nothing to show: the report came back without rows and with every figure at zero. Override when a report has another idea of empty. */
  protected isEmpty(result: ReportResult<Row>): boolean {
    return result.rows.length === 0 && result.kpis.every((kpi) => /^-?0+(\.0+)?$/.test(kpi.value));
  }

  private filters(): ReportFilters | null {
    const { from, to } = this.range();
    if (!from || !to) return null;
    return { from, to, branchId: this.branchId(), compare: this.compare() };
  }

  /** The URL changes at once; the request waits for the user to stop touching the filters. */
  private filtersChanged(): void {
    this.syncUrl();
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.load(), REPORT_FILTER_DEBOUNCE_MS);
  }

  private load(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.request?.unsubscribe();
    const filters = this.filters();
    if (!filters) {
      this.result.set(null);
      this.state.set('idle');
      return;
    }
    const problem = reportRangeError(filters);
    if (problem) {
      this.fail(problem === 'RANGE_TOO_LONG' ? 'REPORT_RANGE_TOO_LARGE' : 'REPORT_INVALID_RANGE', 400);
      return;
    }
    this.state.set('loading');
    this.request = this.api.get<Row>(this.path, filters).subscribe({
      next: (result) => {
        this.result.set(result);
        this.state.set(this.isEmpty(result) ? 'empty' : 'ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(problem.message);
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  private fail(code: string, status: number): void {
    this.result.set(null);
    this.errorMessage.set(messageFor(code) ?? 'El rango no es válido.');
    this.state.set(status === 403 ? 'forbidden' : 'error');
  }

  private syncUrl(): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      replaceUrl: true,
      queryParams: { from: this.range().from, to: this.range().to, branchId: this.branchId(), compare: this.compare() ? 'true' : null },
    });
  }
}
