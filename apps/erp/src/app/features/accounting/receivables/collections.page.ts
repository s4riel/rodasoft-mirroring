import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { CollectionListRow } from '@rodasoft/domain';
import {
  ButtonComponent,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  InputDirective,
  PageHeaderComponent,
  PaginationComponent,
  SkeletonComponent,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { accountingMessage, formatDay } from '../accounting-format';
import { collectionPill, money } from './receivables-format';
import { ReceivablesApi } from './receivables-api.service';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const COLUMNS: DocTableColumn[] = [
  { key: 'date', label: 'Fecha', width: 'var(--size-filter)' },
  { key: 'number', label: 'N.°', type: 'custom', width: 'var(--size-filter)' },
  { key: 'customer', label: 'Cliente' },
  { key: 'status', label: 'Estado', type: 'status', width: 'var(--size-filter)' },
  { key: 'total', label: 'Total (Bs)', type: 'number', width: 'var(--size-filter)' },
];

/** The collections already registered (HU-CON-03), newest first, with their number, customer and state. */
@Component({
  selector: 'rs-collections-page',
  imports: [ButtonComponent, DocTableCellDirective, DocTableComponent, EmptyStateIllustratedComponent, FieldComponent, InputDirective, PageHeaderComponent, PaginationComponent, RouterLink, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './collections.page.html',
  styleUrls: ['../accounting-list.scss', './receivables.scss'],
})
export class CollectionsPage {
  private readonly api = inject(ReceivablesApi);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Cobranzas', link: '/accounting/receivables' }, { label: 'Cobros registrados' }];
  protected readonly columns = COLUMNS;
  protected readonly skeletonRows = Array.from({ length: 6 }, (_, i) => i);
  protected readonly pageSize = 25;

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly items = signal<readonly CollectionListRow[]>([]);
  protected readonly total = signal(0);
  protected readonly page = signal(1);
  protected readonly from = signal('');
  protected readonly to = signal('');

  protected readonly hasFilters = computed(() => !!(this.from() || this.to()));
  protected readonly pageCount = computed(() => Math.max(1, Math.ceil(this.total() / this.pageSize)));
  protected readonly rows = computed<DocTableRow[]>(() =>
    this.items().map((row) => ({
      id: row.id,
      label: row.number,
      cells: { date: formatDay(row.date), number: row.number, customer: `${row.customer.code} · ${row.customer.name}`, status: collectionPill(row.status), total: money(row.total) },
    })),
  );

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api.collections({ from: this.from() || undefined, to: this.to() || undefined, page: this.page(), pageSize: this.pageSize }).subscribe({
      next: (response) => {
        this.items.set(response.rows);
        this.total.set(response.total);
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
    this.from.set('');
    this.to.set('');
    this.filter();
  }
}
