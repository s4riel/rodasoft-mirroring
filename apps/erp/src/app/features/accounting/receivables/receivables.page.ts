import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ReceivableRow, ReceivablesStatusFilter } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  InputDirective,
  KpiCardComponent,
  PageHeaderComponent,
  PaginationComponent,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { accountingMessage, formatDay } from '../accounting-format';
import { money } from './receivables-format';
import { ReceivablesApi } from './receivables-api.service';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const COLUMNS: DocTableColumn[] = [
  { key: 'code', label: 'Código', width: 'var(--size-filter)' },
  { key: 'name', label: 'Cliente', type: 'custom' },
  { key: 'balance', label: 'Saldo (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'overdue', label: 'Vencido (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'nextDue', label: 'Próximo vencimiento', width: 'var(--size-filter)' },
  { key: 'storeCredit', label: 'Saldo a favor (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'actions', label: 'Acciones', type: 'custom', action: true, width: 'var(--size-filter)' },
];

const STATUS_OPTIONS: SelectOption<ReceivablesStatusFilter>[] = [
  { value: 'open', label: 'Con saldo pendiente' },
  { value: 'overdue', label: 'Con saldo vencido' },
];

/** CN-13 · Cobranzas (HU-CON-03, HU-CON-14): the customers that owe money, with what is overdue, the next due day and their store credit. */
@Component({
  selector: 'rs-receivables-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    InputDirective,
    KpiCardComponent,
    PageHeaderComponent,
    PaginationComponent,
    RouterLink,
    SelectComponent,
    SkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './receivables.page.html',
  styleUrls: ['../accounting-list.scss', './receivables.scss'],
})
export class ReceivablesPage {
  private readonly api = inject(ReceivablesApi);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Cobranzas' }];
  protected readonly columns = COLUMNS;
  protected readonly statusOptions = STATUS_OPTIONS;
  protected readonly skeletonRows = Array.from({ length: 6 }, (_, i) => i);
  protected readonly pageSize = 25;
  protected readonly money = money;

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly items = signal<readonly ReceivableRow[]>([]);
  protected readonly total = signal(0);
  protected readonly totals = signal({ balance: '0.00', overdue: '0.00', storeCredit: '0.00' });
  protected readonly page = signal(1);
  protected readonly search = signal('');
  protected readonly status = signal<ReceivablesStatusFilter | null>(null);

  protected readonly hasFilters = computed(() => !!(this.search() || this.status()));
  protected readonly pageCount = computed(() => Math.max(1, Math.ceil(this.total() / this.pageSize)));
  protected readonly rows = computed<DocTableRow[]>(() =>
    this.items().map((row) => ({
      id: row.customerId,
      label: row.name,
      cells: {
        code: row.code,
        name: row.name,
        balance: money(row.balance),
        overdue: money(row.overdue),
        nextDue: formatDay(row.nextDueDate),
        storeCredit: money(row.storeCredit),
        actions: '',
      },
    })),
  );

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api.receivables({ search: this.search() || undefined, status: this.status() ?? undefined, page: this.page(), pageSize: this.pageSize }).subscribe({
      next: (response) => {
        this.items.set(response.rows);
        this.total.set(response.total);
        this.totals.set(response.totals);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  protected filter() {
    this.page.set(1);
    this.load();
  }

  protected setPage(page: number) {
    this.page.set(page);
    this.load();
  }

  protected clearFilters() {
    this.search.set('');
    this.status.set(null);
    this.filter();
  }
}
