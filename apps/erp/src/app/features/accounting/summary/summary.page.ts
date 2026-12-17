import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import type { AccountingSummary, SummaryFailure, SummaryKpi, SummaryMonthClose, SummaryPendingItem, SummarySeverity, SummaryTaxList, SummaryWidget } from '@rodasoft/domain';
import { ButtonComponent, EmptyStateIllustratedComponent, KpiCardComponent, NoteComponent, SkeletonComponent, type KpiTrend } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { formatMoney } from '../../reports/shared/report-format';

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

const STATUS_LABELS: Record<string, string> = { OPEN: 'Abierto', CLOSED: 'Cerrado', FILED: 'Presentado' };

/**
 * HU-CON-35 · "Resumen" of Contabilidad: cash and banks, receivables, payables, VAT, the month's result, upcoming taxes, what waits
 * to be posted and the state of the close. Each figure comes from the service that owns it (the API sends them ready); a widget whose
 * source fails shows "Reintentar" on its own, and one the user may not open or whose source does not exist is not drawn.
 */
@Component({
  selector: 'rs-accounting-summary-page',
  imports: [ButtonComponent, EmptyStateIllustratedComponent, KpiCardComponent, NoteComponent, RouterLink, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './summary.page.html',
  styleUrl: './summary.page.scss',
})
export class AccountingSummaryPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorText = signal('');
  protected readonly summary = signal<AccountingSummary | null>(null);
  protected readonly retrying = signal<string | null>(null);
  protected readonly skeletons = [0, 1, 2, 3, 4, 5];

  protected readonly widgets = computed(() => this.summary()?.widgets ?? []);

  ngOnInit() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.http
      .get<AccountingSummary>('/api/v1/accounting/summary')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (summary) => {
          this.summary.set(summary);
          this.state.set('ready');
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.errorText.set(problem.message);
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  /** Asks again and replaces only the widget that failed. */
  protected retry(key: string) {
    this.retrying.set(key);
    this.http
      .get<AccountingSummary>('/api/v1/accounting/summary')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (fresh) => {
          this.retrying.set(null);
          const replacement = fresh.widgets.find((widget) => widget.key === key);
          this.summary.update((current) => (current ? { ...current, generatedAt: fresh.generatedAt, widgets: current.widgets.flatMap((widget) => (widget.key === key ? (replacement ? [replacement] : []) : [widget])) } : fresh));
        },
        error: () => this.retrying.set(null),
      });
  }

  protected asKpi(widget: SummaryWidget): SummaryKpi | null {
    return widget.kind === 'kpi' ? widget : null;
  }
  protected asCount(widget: SummaryWidget): SummaryPendingItem | null {
    return widget.kind === 'count' ? widget : null;
  }
  protected asTaxes(widget: SummaryWidget): SummaryTaxList | null {
    return widget.kind === 'taxes' ? widget : null;
  }
  protected asClose(widget: SummaryWidget): SummaryMonthClose | null {
    return widget.kind === 'close' ? widget : null;
  }
  protected asFailure(widget: SummaryWidget): SummaryFailure | null {
    return widget.kind === 'error' ? widget : null;
  }

  protected money(value: string): string {
    return formatMoney(value);
  }

  protected trend(severity: SummarySeverity | undefined): KpiTrend {
    return severity === 'danger' || severity === 'warning' ? 'negative' : 'neutral';
  }

  protected statusLabel(status: string): string {
    return STATUS_LABELS[status] ?? status;
  }

  protected dueDate(date: string): string {
    return date.split('-').reverse().join('/');
  }
}
