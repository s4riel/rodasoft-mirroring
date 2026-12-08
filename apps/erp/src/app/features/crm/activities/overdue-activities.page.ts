import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ActivityItem, CrmActivityType, CrmOptions, OverdueActivityQuery, Page } from '@rodasoft/domain';
import {
  ButtonComponent,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  IconComponent,
  PageHeaderComponent,
  PaginationComponent,
  SelectComponent,
  SkeletonComponent,
  ToastOutletComponent,
  ToastService,
} from '@rodasoft/ui';
import type { SelectOption } from '@rodasoft/ui';
import { CrmApi } from '../crm-api.service';
import { ACTIVITY_LABEL, ACTIVITY_OPTIONS, CRM_PAGE_SIZE, formatDateTime } from '../crm-format';
import { CrmListBase, type ListFilters } from '../crm-list.base';
import { CrmPendingBadgeService } from './crm-pending-badge.service';
import { RescheduleDialog } from './reschedule.dialog';

const COLUMNS: DocTableColumn[] = [
  { key: 'due', label: 'Venció', width: '10rem' },
  { key: 'customer', label: 'Cliente', type: 'custom' },
  { key: 'activity', label: 'Actividad', width: '9rem' },
  { key: 'delay', label: 'Atraso', type: 'number', width: '7rem' },
  { key: 'opportunity', label: 'Oportunidad', width: '9rem' },
  { key: 'status', label: 'Estado', type: 'status', width: '9rem' },
];

const FILTER_KEYS = ['type', 'age', 'owner'] as const;
const AGE_OPTIONS: SelectOption<string>[] = [
  { value: '1', label: 'Más de 1 día' },
  { value: '3', label: 'Más de 3 días' },
  { value: '7', label: 'Más de 7 días' },
  { value: '15', label: 'Más de 15 días' },
];

/**
 * CR-08b · "Actividades vencidas" (HU-CRM-10): what is late, the oldest first, with how many days late it is, the opportunity it belongs to and a
 * "Reprogramar" action for the selected rows. The seller filter is for who holds `crm.activities.view-all`.
 */
@Component({
  selector: 'rs-overdue-activities-page',
  imports: [
    ButtonComponent,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    IconComponent,
    PageHeaderComponent,
    PaginationComponent,
    RescheduleDialog,
    RouterLink,
    SelectComponent,
    SkeletonComponent,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './overdue-activities.page.html',
  styleUrl: '../crm-list.scss',
})
export class OverdueActivitiesPage extends CrmListBase<ActivityItem, OverdueActivityQuery, Page<ActivityItem>> {
  private readonly api = inject(CrmApi);
  private readonly toast = inject(ToastService);
  private readonly badge = inject(CrmPendingBadgeService);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'CRM', link: '/crm' }, { label: 'Seguimiento', link: '/crm/follow-up' }, { label: 'Actividades vencidas' }];
  protected readonly columns = COLUMNS;
  protected readonly filterKeys = FILTER_KEYS;
  protected readonly documentNames = ['actividad vencida', 'actividades vencidas'] as const;
  protected readonly typeOptions = ACTIVITY_OPTIONS;
  protected readonly ageOptions = AGE_OPTIONS;
  protected readonly options = signal<CrmOptions | null>(null);
  protected readonly selected = signal<readonly string[]>([]);
  protected readonly rescheduleOpen = signal(false);

  protected readonly canSeeAll = computed(() => this.options()?.seesAll === true);
  protected readonly sellerOptions = computed<SelectOption<string>[]>(() => [{ value: 'ALL', label: 'Todos los vendedores' }, ...(this.options()?.sellers ?? []).map((seller) => ({ value: seller.id, label: seller.name }))]);
  protected readonly rows = computed<DocTableRow[]>(() =>
    this.items().map((item) => ({
      id: item.id,
      label: `${ACTIVITY_LABEL[item.type]} ${item.customerName}`,
      cells: {
        due: formatDateTime(item.scheduledAt),
        customer: item.customerName,
        activity: ACTIVITY_LABEL[item.type],
        delay: item.delayDays,
        opportunity: item.opportunityNumber ?? '—',
        status: { label: 'Vencida', status: 'danger' as const, icon: 'alert' as const },
      },
    })),
  );

  constructor() {
    super();
    this.api.options().subscribe({ next: (options) => this.options.set(options), error: () => undefined });
  }

  protected parseFilter(key: string, raw: string | null): string | null {
    if (key === 'type') return ACTIVITY_OPTIONS.some((option) => option.value === raw) ? raw : null;
    if (key === 'age') return raw && /^\d{1,4}$/.test(raw) ? raw : null;
    return raw && /^(ALL|[0-9a-f-]{36})$/i.test(raw) ? raw : null;
  }

  protected toQuery(filters: ListFilters): OverdueActivityQuery {
    return {
      type: (filters.values['type'] as CrmActivityType | null) ?? undefined,
      minDelayDays: filters.values['age'] ? Number(filters.values['age']) : undefined,
      ownerId: filters.values['owner'] ?? undefined,
      page: filters.page,
      pageSize: CRM_PAGE_SIZE,
    };
  }

  protected fetchList(query: OverdueActivityQuery) {
    return this.api.overdue(query);
  }

  protected rescheduled(count: number) {
    this.selected.set([]);
    this.toast.success(`${count} ${count === 1 ? 'actividad reprogramada' : 'actividades reprogramadas'}.`);
    this.badge.refresh();
    this.retry();
  }
}
