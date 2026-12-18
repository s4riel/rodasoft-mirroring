import { NgTemplateOutlet } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import type { AccountingSummary, SummaryFailure, SummaryKpi, SummarySeverity, SummaryTaxList, SummaryWidget } from '@rodasoft/domain';
import { ButtonComponent, EmptyStateIllustratedComponent, KpiCardComponent, NoteComponent, SkeletonComponent, StatusPillComponent, TaskListComponent, type IconName, type TaskListItem, type KpiAccent, type KpiTrend, type Status } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { formatMoney } from '../../reports/shared/report-format';

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

const STATUS_LABELS: Record<string, string> = { OPEN: 'Abierto', CLOSED: 'Cerrado', FILED: 'Presentado' };

/** Icon of each widget of the summary. */
const ICONS: Partial<Record<string, IconName>> = {
  'cash-and-banks': 'wallet',
  'receivables-overdue': 'invoice',
  payables: 'purchases',
  'vat-estimate': 'percent',
  'month-result': 'reports',
  'pending-postings': 'bell',
  drafts: 'edit',
  'month-close': 'calendar',
};

/** Widgets drawn in the panels under the cards, not as cards. */
const PANEL_KEYS: ReadonlySet<string> = new Set(['upcoming-taxes', 'pending-postings', 'drafts', 'month-close']);

/** Series colors of the money cards, in order (blue, aqua, orange, magenta, green). */
const ACCENTS: readonly KpiAccent[] = [1, 3, 2, 5, 6];

/** How a tax return in the list reads: its state as a pill, and the date wording. */
const TAX_STATES: Record<string, { status: Status; label: string }> = {
  OVERDUE: { status: 'danger', label: 'Vencido' },
  DUE_SOON: { status: 'warning', label: 'Por vencer' },
  PENDING: { status: 'idle', label: 'Pendiente' },
  FILED: { status: 'info', label: 'Presentado' },
  PAID: { status: 'success', label: 'Pagado' },
};

/**
 * HU-CON-35 · "Resumen" of Contabilidad: cash and banks, receivables, payables, VAT, the month's result, upcoming taxes, what waits
 * to be posted and the state of the close. Each figure comes from the service that owns it (the API sends them ready); a widget whose
 * source fails shows "Reintentar" on its own, and one the user may not open or whose source does not exist is not drawn.
 */
@Component({
  selector: 'rs-accounting-summary-page',
  imports: [ButtonComponent, EmptyStateIllustratedComponent, KpiCardComponent, NgTemplateOutlet, NoteComponent, RouterLink, SkeletonComponent, StatusPillComponent, TaskListComponent],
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
  /** The balances and the month's figures, as cards across the top (a failed one keeps its place). */
  protected readonly cards = computed(() => this.widgets().filter((widget) => widget.kind === 'kpi' || (widget.kind === 'error' && !PANEL_KEYS.has(widget.key))));
  /** The tax returns panel, and what waits for someone (postings, drafts, the close). */
  protected readonly taxes = computed(() => this.widgets().find((widget): widget is SummaryTaxList => widget.kind === 'taxes') ?? null);
  protected readonly todo = computed(() => this.widgets().filter((widget) => widget.kind === 'count' || widget.kind === 'close' || (widget.kind === 'error' && PANEL_KEYS.has(widget.key))));
  /** What waits for someone, as the rows of the shared task list: the counts and the state of the close (a failed source is drawn apart, with its retry). */
  protected readonly todoItems = computed<TaskListItem[]>(() =>
    this.todo().flatMap((widget): TaskListItem[] => {
      if (widget.kind === 'count') return [{ key: widget.key, label: widget.label, count: widget.count, severity: widget.severity ?? 'info', href: widget.href, icon: this.icon(widget.key) }];
      if (widget.kind === 'close') {
        return [{ key: widget.key, label: widget.label, count: 0, severity: 'info', href: widget.href, icon: this.icon(widget.key), badgeText: this.statusLabel(widget.status), status: widget.status === 'CLOSED' ? 'success' : 'info', detail: `Período ${widget.period}` }];
      }
      return [];
    }),
  );
  protected readonly todoFailures = computed(() => this.todo().filter((widget): widget is SummaryFailure => widget.kind === 'error'));
  protected readonly overdueTaxes = computed(() => this.taxes()?.items.filter((item) => item.status === 'OVERDUE').length ?? 0);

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
  protected asTaxes(widget: SummaryWidget): SummaryTaxList | null {
    return widget.kind === 'taxes' ? widget : null;
  }
  protected asFailure(widget: SummaryWidget): SummaryFailure | null {
    return widget.kind === 'error' ? widget : null;
  }

  protected money(value: string): string {
    return formatMoney(value);
  }

  protected icon(key: string): IconName {
    return ICONS[key] ?? 'accounting';
  }

  /** A warning or a danger paints the card; the rest take the series colors in order. */
  protected accent(severity: SummarySeverity | undefined, index: number): KpiAccent {
    if (severity === 'danger') return 'danger';
    if (severity === 'warning') return 'warning';
    return ACCENTS[index % ACCENTS.length] ?? 1;
  }

  protected taxState(status: string): { status: Status; label: string } {
    return TAX_STATES[status] ?? { status: 'idle', label: status };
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
