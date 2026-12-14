import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import type { AssetCategoryRow, FixedAssetRow } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  IconComponent,
  InputDirective,
  PageHeaderComponent,
  PaginationComponent,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { accountingMessage, formatDay } from '../accounting-format';
import { AssetFormDialogComponent } from './asset-form-dialog.component';
import { CategoriesDialogComponent } from './categories-dialog.component';
import { FixedAssetsApi } from './fixed-assets-api.service';
import { assetPill, money, STATUS_OPTIONS } from './fixed-assets-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const COLUMNS: DocTableColumn[] = [
  { key: 'number', label: 'N.°', type: 'custom', width: 'var(--size-filter)' },
  { key: 'name', label: 'Activo' },
  { key: 'category', label: 'Categoría' },
  { key: 'branch', label: 'Sucursal' },
  { key: 'acquisitionDate', label: 'Adquirido', width: 'var(--size-filter)' },
  { key: 'acquisitionValue', label: 'Valor (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'accumulated', label: 'Depreciación acumulada (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'bookValue', label: 'Valor en libros (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'status', label: 'Estado', type: 'status', width: 'var(--size-filter)' },
];

/** CN-33 · Activos fijos (HU-CON-29): the register of fixed assets with its filters, the new asset form and the categories. */
@Component({
  selector: 'rs-fixed-assets-page',
  imports: [
    AssetFormDialogComponent,
    ButtonComponent,
    CanDirective,
    CategoriesDialogComponent,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    FormsModule,
    IconComponent,
    InputDirective,
    PageHeaderComponent,
    PaginationComponent,
    RouterLink,
    SelectComponent,
    SkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './fixed-assets.page.html',
  styleUrl: './fixed-assets.scss',
})
export class FixedAssetsPage {
  private readonly api = inject(FixedAssetsApi);
  private readonly router = inject(Router);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Activos fijos' }];
  protected readonly skeletonRows = Array.from({ length: 4 }, (_, i) => i);
  protected readonly columns = COLUMNS;
  protected readonly statusOptions = STATUS_OPTIONS;
  protected readonly pageSize = 25;

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly items = signal<readonly FixedAssetRow[]>([]);
  protected readonly total = signal(0);
  protected readonly page = signal(1);
  protected readonly categories = signal<readonly AssetCategoryRow[]>([]);
  protected readonly branches = signal<readonly { id: string; name: string }[]>([]);

  protected readonly categoryId = signal('');
  protected readonly branchId = signal('');
  protected readonly status = signal('');
  protected readonly search = signal('');

  protected readonly formOpen = signal(false);
  protected readonly categoriesOpen = signal(false);

  protected readonly categoryOptions = computed<SelectOption<string>[]>(() => [{ value: '', label: 'Todas las categorías' }, ...this.categories().map((c) => ({ value: c.id, label: c.name }))]);
  protected readonly branchOptions = computed<SelectOption<string>[]>(() => [{ value: '', label: 'Todas las sucursales' }, ...this.branches().map((b) => ({ value: b.id, label: b.name }))]);
  protected readonly hasFilters = computed(() => !!(this.categoryId() || this.branchId() || this.status() || this.search().trim()));
  protected readonly pageCount = computed(() => Math.max(1, Math.ceil(this.total() / this.pageSize)));
  protected readonly rows = computed<DocTableRow[]>(() =>
    this.items().map((row) => ({
      id: row.id,
      label: row.number,
      cells: {
        number: row.number,
        name: row.name,
        category: row.category.name,
        branch: row.branch.name,
        acquisitionDate: formatDay(row.acquisitionDate),
        acquisitionValue: money(row.acquisitionValue),
        accumulated: money(row.accumulated),
        bookValue: money(row.bookValue),
        status: assetPill(row.status),
      },
    })),
  );

  constructor() {
    this.loadOptions();
    this.load();
  }

  /** The categories and branches of the filters come with the form context: a user who can see assets can read it. */
  protected loadOptions() {
    this.api.formContext().subscribe({
      next: (context) => {
        this.categories.set(context.categories);
        this.branches.set(context.branches);
      },
      error: () => undefined,
    });
  }

  protected load() {
    this.state.set('loading');
    this.api.assets({ categoryId: this.categoryId(), branchId: this.branchId(), status: this.status() as '', q: this.search().trim(), page: this.page(), pageSize: this.pageSize }).subscribe({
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

  protected clearFilters() {
    this.categoryId.set('');
    this.branchId.set('');
    this.status.set('');
    this.search.set('');
    this.filter();
  }

  protected setPage(page: number) {
    this.page.set(page);
    this.load();
  }

  protected created(asset: { id: string }) {
    void this.router.navigate(['/accounting/assets', asset.id]);
  }
}
