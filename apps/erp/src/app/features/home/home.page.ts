import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Subscription } from 'rxjs';
import { Decimal, periodDelta, type DashboardWidget } from '@rodasoft/domain';
import { ButtonComponent, KpiCardComponent, LineChartComponent, NoteComponent, PageHeaderComponent, SkeletonComponent, TaskListComponent, type IconName, type KpiAccent, type KpiTrend, type LinePoint } from '@rodasoft/ui';
import { AlertsStore } from '../../core/alerts.store';
import { AuthService } from '../../core/auth/auth.service';
import { ContextStore } from '../../core/context.store';
import { DashboardApi } from '../../core/dashboard-api.service';
import { ERP_NAV, navItemVisible } from '../../layout/navigation';
import { taskItem } from '../../layout/alerts-drawer.component';
import { formatMoney, formatNumber } from '../reports/shared/report-format';

type LoadState = 'loading' | 'ready' | 'error';

/** Icon of each figure of the Home. */
const ICONS: Readonly<Record<string, IconName>> = {
  'sales-today': 'currency',
  'sales-count': 'cart',
  'sales-ticket': 'card',
  'cash-open': 'wallet',
  'low-stock': 'inventory',
  'out-of-stock': 'alert',
  'invoices-pending': 'invoice',
};

/** Series colors of the cards, in order (blue, aqua, orange, magenta, green). */
const ACCENTS: readonly KpiAccent[] = [1, 3, 2, 5, 6];

export interface HomeCard {
  key: string;
  label: string;
  value: string;
  delta: string;
  deltaNote: string;
  trend: KpiTrend;
  icon: IconName | null;
  accent: KpiAccent;
  spark: number[];
  href: string;
}

/** The change against the comparison as the card reads it: "+12,4 %", or no text when there is nothing to compare with. */
function deltaText(current: string, previous: string | undefined): { text: string; trend: KpiTrend } {
  if (previous === undefined) return { text: '', trend: 'neutral' };
  const { delta, pct } = periodDelta(Decimal.of(current), Decimal.of(previous));
  const trend: KpiTrend = delta.isZero() ? 'neutral' : delta.isNegative() ? 'negative' : 'positive';
  // nothing both days: no chip, a "0 % vs. ayer" under every empty card is only noise
  if (pct === null) return { text: delta.isZero() ? '' : 'Nuevo', trend };
  const text = formatNumber(pct.toString());
  return { text: `${delta.isNegative() ? '' : '+'}${text} %`, trend };
}

/**
 * HU-BC-05 · Home. The figures, the tasks of the day and the 14 days chart come ready from the API: each exists only if the user may open its source screen,
 * so every role sees its own Home. With nothing visible it offers quick links to the modules the user can use.
 */
@Component({
  selector: 'rs-home-page',
  imports: [ButtonComponent, KpiCardComponent, LineChartComponent, NoteComponent, PageHeaderComponent, RouterLink, SkeletonComponent, TaskListComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './home.page.html',
  styleUrl: './home.page.scss',
})
export class HomePage {
  private readonly auth = inject(AuthService);
  private readonly ctx = inject(ContextStore);
  private readonly api = inject(DashboardApi);
  private readonly alerts = inject(AlertsStore);
  private inFlight: Subscription | null = null;

  protected readonly state = signal<LoadState>('loading');
  protected readonly widgets = signal<DashboardWidget[]>([]);
  protected readonly skeletons = [0, 1, 2, 3];

  protected readonly greeting = computed(() => {
    const h = new Date().getHours();
    const s = h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
    const firstName = this.auth.user()?.name?.split(' ')[0];
    return firstName ? `${s}, ${firstName}` : s;
  });

  protected readonly subtitle = computed(() => {
    const branch = this.ctx.currentBranch()?.name ?? 'Todas las sucursales';
    return `${this.ctx.company()?.tradeName ?? ''} · ${branch}`;
  });

  private readonly trend = computed(() => this.widgets().find((w) => w.kind === 'list' && w.key === 'sales-last-14-days')?.series ?? []);

  /** The figures across the top. */
  protected readonly cards = computed<HomeCard[]>(() =>
    this.widgets()
      .filter((w) => w.kind === 'kpi' && w.value !== undefined)
      .map((w, index) => {
        const money = w.unit === 'BOB';
        const { text, trend } = deltaText(w.value as string, w.previous);
        return {
          key: w.key,
          label: w.label,
          value: money ? formatMoney(w.value as string) : formatNumber(w.value as string),
          delta: text,
          deltaNote: text && w.previousLabel ? `vs. ${w.previousLabel}` : '',
          trend,
          icon: ICONS[w.key] ?? null,
          accent: w.severity === 'warning' || w.severity === 'danger' ? w.severity : (ACCENTS[index % ACCENTS.length] as KpiAccent),
          spark: w.key === 'sales-today' ? this.trend().map((p) => Number(p.value)) : [],
          href: w.href,
        };
      }),
  );

  /** "Ventas últimos 14 días", only for who sees sales. */
  protected readonly chart = computed<LinePoint[] | null>(() => {
    const widget = this.widgets().find((w) => w.key === 'sales-last-14-days');
    if (!widget?.series) return null;
    return widget.series.map((p) => ({ label: p.day.slice(8) + '/' + p.day.slice(5, 7), value: Number(p.value), display: formatMoney(p.value) }));
  });
  protected readonly chartLabel = computed(() => {
    const points = this.chart() ?? [];
    const total = points.reduce((sum, p) => sum + p.value, 0);
    return `Ventas de los últimos 14 días: ${formatMoney(total.toFixed(2))} en total`;
  });
  protected readonly money = (value: number): string => formatMoney(value.toFixed(2));

  /** The tasks of the day: the same list as the bell, already loaded by the shell. */
  protected readonly tasks = computed(() => this.alerts.tasks().map(taskItem));
  protected readonly alertsState = this.alerts.state;

  protected readonly nothingToShow = computed(() => this.state() === 'ready' && this.widgets().length === 0 && this.tasks().length === 0 && (this.alerts.state() === 'ready' || this.alerts.state() === 'error'));

  /** Modules the user may open, as quick links. */
  protected readonly quickLinks = computed(() => {
    const permissions = this.ctx.context() ? this.ctx.permissions() : null;
    return ERP_NAV.flatMap((group) => group.items).filter((item) => item.key !== 'home' && navItemVisible(item.key, permissions));
  });

  constructor() {
    // loads at start and again when the branch of the selector changes
    inject(DestroyRef).onDestroy(() => this.inFlight?.unsubscribe());
    effect(() => {
      this.ctx.branchId();
      untracked(() => this.load());
    });
  }

  protected retryTasks(): void {
    this.alerts.refresh();
  }

  protected load(): void {
    this.state.set('loading');
    // an answer for a branch that is no longer the active one must not overwrite the newer one
    this.inFlight?.unsubscribe();
    this.inFlight = this.api.home(this.ctx.branchId()).subscribe({
      next: (home) => {
        this.widgets.set(home.widgets);
        this.state.set('ready');
      },
      error: () => this.state.set('error'),
    });
  }
}
