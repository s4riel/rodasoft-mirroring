import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { whatsappLink, type ActivityAgenda, type ActivityItem, type ActivitySummary, type CrmActivityType, type CrmOptions } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  EmptyStateIllustratedComponent,
  IconButtonComponent,
  IconComponent,
  KpiCardComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
  StatusPillComponent,
  ToastOutletComponent,
  ToastService,
} from '@rodasoft/ui';
import type { SelectOption } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { CrmApi } from '../crm-api.service';
import { ACTIVITY_ICON, ACTIVITY_LABEL, ACTIVITY_OPTIONS, addDays, crmMessage, formatDay, formatTime, todayLaPaz, weekdayLabel } from '../crm-format';
import { ActivityDialog } from './activity.dialog';
import { CrmPendingBadgeService } from './crm-pending-badge.service';

type StateFilter = 'PENDING' | 'DONE' | 'OVERDUE';
const STATE_OPTIONS: SelectOption<StateFilter>[] = [
  { value: 'PENDING', label: 'Pendientes' },
  { value: 'OVERDUE', label: 'Vencidas' },
  { value: 'DONE', label: 'Hechas' },
];

/**
 * CR-08 · "Seguimiento" (HU-CRM-10): the week agenda (Monday to Sunday, La Paz) with today marked, the week summary (scheduled, overdue, done this
 * week, opportunities with a task), the filters (customer, type, state, seller) and the check that completes an activity. Management sees each
 * seller's agenda with `crm.activities.view-all`.
 */
@Component({
  selector: 'rs-follow-up-page',
  imports: [
    ActivityDialog,
    ButtonComponent,
    CanDirective,
    EmptyStateIllustratedComponent,
    IconButtonComponent,
    IconComponent,
    KpiCardComponent,
    PageHeaderComponent,
    RouterLink,
    SelectComponent,
    SkeletonComponent,
    StatusPillComponent,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './follow-up.page.html',
  styleUrl: './follow-up.page.scss',
})
export class FollowUpPage {
  private readonly api = inject(CrmApi);
  private readonly toast = inject(ToastService);
  private readonly badge = inject(CrmPendingBadgeService);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'CRM', link: '/crm' }, { label: 'Seguimiento' }];
  protected readonly typeOptions = ACTIVITY_OPTIONS;
  protected readonly stateOptions = STATE_OPTIONS;
  protected readonly icons = ACTIVITY_ICON;
  protected readonly labels = ACTIVITY_LABEL;
  protected readonly formatDay = formatDay;
  protected readonly formatTime = formatTime;
  protected readonly weekdayLabel = weekdayLabel;

  protected readonly weekOf = signal(todayLaPaz());
  protected readonly customerId = signal<string | null>(null);
  protected readonly type = signal<CrmActivityType | null>(null);
  protected readonly stateFilter = signal<StateFilter | null>(null);
  protected readonly ownerId = signal<string | null>(null);

  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly agenda = signal<ActivityAgenda | null>(null);
  protected readonly summary = signal<ActivitySummary | null>(null);
  protected readonly options = signal<CrmOptions | null>(null);
  protected readonly customers = signal<SelectOption<string>[]>([]);

  protected readonly logOpen = signal(false);
  protected readonly completing = signal<ActivityItem | null>(null);
  protected readonly completeOpen = signal(false);

  protected readonly canSeeAll = computed(() => this.options()?.seesAll === true);
  protected readonly sellerOptions = computed<SelectOption<string>[]>(() => [{ value: 'ALL', label: 'Todos los vendedores' }, ...(this.options()?.sellers ?? []).map((seller) => ({ value: seller.id, label: seller.name }))]);
  protected readonly hasFilters = computed(() => !!this.customerId() || !!this.type() || !!this.stateFilter() || !!this.ownerId());
  protected readonly weekLabel = computed(() => {
    const agenda = this.agenda();
    return agenda ? `${formatDay(agenda.from)} – ${formatDay(agenda.to)}` : '';
  });
  protected readonly isEmpty = computed(() => (this.agenda()?.days ?? []).every((day) => day.items.length === 0));

  constructor() {
    this.api.options().subscribe({ next: (options) => this.options.set(options), error: () => undefined });
    this.api.customers({ pageSize: 100 }).subscribe({
      next: (list) => this.customers.set(list.items.map((item) => ({ value: item.id, label: `${item.code} · ${item.name}` }))),
      error: () => undefined,
    });
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api
      .agenda({ weekOf: this.weekOf(), customerId: this.customerId() ?? undefined, type: this.type() ?? undefined, state: this.stateFilter() ?? undefined, ownerId: this.ownerId() ?? undefined })
      .subscribe({
        next: (agenda) => {
          this.agenda.set(agenda);
          this.state.set('ready');
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.errorMessage.set(crmMessage(problem));
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
    this.api.summary(this.ownerId() ?? undefined).subscribe({ next: (summary) => this.summary.set(summary), error: () => this.summary.set(null) });
  }

  protected shiftWeek(weeks: number) {
    this.weekOf.set(addDays(this.agenda()?.from ?? this.weekOf(), weeks * 7));
    this.load();
  }

  protected today() {
    this.weekOf.set(todayLaPaz());
    this.load();
  }

  protected setFilter(filter: 'customer' | 'type' | 'state' | 'owner', value: unknown) {
    const next = value ? String(value) : null;
    if (filter === 'customer') this.customerId.set(next);
    if (filter === 'type') this.type.set(next as CrmActivityType | null);
    if (filter === 'state') this.stateFilter.set(next as StateFilter | null);
    if (filter === 'owner') this.ownerId.set(next);
    this.load();
  }

  protected clearFilters() {
    this.customerId.set(null);
    this.type.set(null);
    this.stateFilter.set(null);
    this.ownerId.set(null);
    this.load();
  }

  protected complete(activity: ActivityItem) {
    this.completing.set(activity);
    this.completeOpen.set(true);
  }

  protected saved() {
    this.toast.success('Actividad guardada.');
    this.badge.refresh();
    this.load();
  }

  protected whatsapp(activity: ActivityItem): string | null {
    return activity.type === 'WHATSAPP' && activity.contactWhatsapp ? whatsappLink(activity.contactWhatsapp) : null;
  }
}
