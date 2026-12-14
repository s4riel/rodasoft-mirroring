import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { AccountingPeriodItem, FiscalYearItem } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  IconComponent,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  SkeletonComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { AccountingApi } from '../accounting-api.service';
import { accountingMessage, formatDay, formatInstant, periodLabel } from '../accounting-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const YEAR_COLUMNS: DocTableColumn[] = [
  { key: 'year', label: 'Gestión', type: 'code', width: 'var(--size-filter)' },
  { key: 'from', label: 'Desde', width: 'var(--size-filter)' },
  { key: 'to', label: 'Hasta', width: 'var(--size-filter)' },
  { key: 'status', label: 'Estado', type: 'status', width: 'var(--size-filter)' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end', width: 'var(--size-card-lg)' },
];

const PERIOD_COLUMNS: DocTableColumn[] = [
  { key: 'period', label: 'Período' },
  { key: 'status', label: 'Estado', type: 'status', width: 'var(--size-filter)' },
  { key: 'closedBy', label: 'Cerrado por', width: 'var(--size-card-md)' },
  { key: 'closedAt', label: 'Fecha', width: 'var(--size-filter)' },
];

/**
 * CN-05 · Fiscal years and their monthly periods (HU-CON-08). "Nueva gestión" creates the next consecutive year, with its 12 open periods,
 * after a confirmation; a row opens its periods. Closing and reopening a period belong to the closes (HU-CON-06).
 */
@Component({
  selector: 'rs-fiscal-years-page',
  imports: [
    RouterLink,
    ButtonComponent,
    CanDirective,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    IconComponent,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    SkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './fiscal-years.page.html',
  styleUrl: '../accounting-list.scss',
})
export class FiscalYearsPage {
  private readonly api = inject(AccountingApi);
  private readonly toast = inject(ToastService);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Gestiones' }];
  protected readonly yearColumns = YEAR_COLUMNS;
  protected readonly periodColumns = PERIOD_COLUMNS;
  protected readonly skeletonRows = Array.from({ length: 3 }, (_, i) => i);

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly years = signal<readonly FiscalYearItem[]>([]);
  protected readonly selectedId = signal<string | null>(null);
  protected readonly periods = signal<readonly AccountingPeriodItem[]>([]);
  protected readonly periodsLoading = signal(false);
  protected readonly periodsError = signal<string | null>(null);

  protected readonly confirmOpen = signal(false);
  protected readonly creating = signal(false);
  protected readonly createError = signal<string | null>(null);

  protected readonly selected = computed(() => this.years().find((year) => year.id === this.selectedId()) ?? null);
  /** The year "Nueva gestión" would create: the one after the last. */
  protected readonly nextYear = computed(() => this.years().reduce((max, year) => Math.max(max, year.year), 0) + 1);
  protected readonly yearRows = computed<DocTableRow[]>(() =>
    this.years().map((year) => ({
      id: year.id,
      label: String(year.year),
      cells: {
        year: String(year.year),
        from: formatDay(year.startDate),
        to: formatDay(year.endDate),
        status: year.status === 'OPEN' ? { label: 'Abierta', status: 'success' as const } : { label: 'Cerrada', status: 'idle' as const },
        actions: null,
      },
    })),
  );
  protected readonly periodRows = computed<DocTableRow[]>(() =>
    this.periods().map((period) => ({
      id: period.id,
      cells: {
        period: periodLabel(period.period),
        // there is no lock icon in the icon set yet, so a closed period reads "Cerrado" in its pill
        status: period.status === 'OPEN' ? { label: 'Abierto', status: 'success' as const } : { label: 'Cerrado', status: 'idle' as const },
        closedBy: period.closedByName ?? '—',
        closedAt: formatInstant(period.closedAt),
      },
    })),
  );

  constructor() {
    this.reload();
  }

  protected reload() {
    this.state.set('loading');
    this.api.fiscalYears().subscribe({
      next: (years) => {
        this.years.set(years);
        this.state.set('ready');
        const current = years.find((year) => year.id === this.selectedId()) ?? years.find((year) => year.status === 'OPEN') ?? years[0];
        if (current) this.openPeriods(current.id);
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  protected openPeriods(id: string) {
    this.selectedId.set(id);
    this.periodsLoading.set(true);
    this.periodsError.set(null);
    this.api.periods(id).subscribe({
      next: (periods) => {
        if (this.selectedId() !== id) return;
        this.periods.set(periods);
        this.periodsLoading.set(false);
      },
      error: (err: unknown) => {
        this.periodsLoading.set(false);
        this.periodsError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  protected yearOf(id: string): FiscalYearItem | undefined {
    return this.years().find((year) => year.id === id);
  }

  protected askCreate() {
    this.createError.set(null);
    this.confirmOpen.set(true);
  }

  protected create() {
    if (this.creating()) return;
    this.creating.set(true);
    this.createError.set(null);
    this.api.createFiscalYear(this.nextYear()).subscribe({
      next: (year) => {
        this.creating.set(false);
        this.confirmOpen.set(false);
        this.toast.success(`Gestión ${year.year} creada con sus 12 períodos.`);
        this.selectedId.set(year.id);
        this.reload();
      },
      error: (err: unknown) => {
        this.creating.set(false);
        this.createError.set(accountingMessage(problemOf(err)));
      },
    });
  }
}
