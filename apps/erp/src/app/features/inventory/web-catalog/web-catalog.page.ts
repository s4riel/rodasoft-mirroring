import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import type { WebCatalogBulkAction, WebCatalogItem, WebCatalogListResponse } from '@rodasoft/domain';
import {
  ButtonComponent,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  EmptyStateIllustratedComponent,
  FilterBarProductsComponent,
  IconButtonComponent,
  IconComponent,
  PageHeaderComponent,
  PaginationComponent,
  SelectComponent,
  SkeletonComponent,
  ToastService,
  TooltipDirective,
} from '@rodasoft/ui';
import { catchError, map, of, switchMap, tap } from 'rxjs';
import { problemOf } from '../../../core/api-error';
import { ContextStore } from '../../../core/context.store';
import { WebCatalogEditDialog } from './web-catalog-edit.dialog';
import { WebCatalogApi } from './web-catalog-api.service';
import { parseVisibility, rangeLabel, toRow, VISIBILITY_OPTIONS, WEB_CATALOG_PAGE_SIZE } from './web-catalog.mapper';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const COLUMNS: DocTableColumn[] = [
  { key: 'code', label: 'Código', type: 'code' },
  { key: 'name', label: 'Producto', type: 'text', primary: true },
  { key: 'brand', label: 'Marca', type: 'text', hideBelow: 'lg' },
  { key: 'price', label: 'Precio', type: 'number', hideBelow: 'md' },
  { key: 'stock', label: 'Stock visible', type: 'number' },
  { key: 'published', label: 'Tienda', type: 'status' },
  { key: 'featured', label: 'Destacado', type: 'status', hideBelow: 'md' },
  { key: 'actions', label: 'Acciones', type: 'custom', action: true, align: 'end' },
];

/** HU-TIE-02 · Online catalog: publish, hide and feature products, set their visible stock, slug and SEO. Bulk publish and hide on the selection. */
@Component({
  selector: 'rs-web-catalog-page',
  imports: [
    ButtonComponent,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FilterBarProductsComponent,
    IconButtonComponent,
    IconComponent,
    PageHeaderComponent,
    PaginationComponent,
    SelectComponent,
    SkeletonComponent,
    TooltipDirective,
    WebCatalogEditDialog,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './web-catalog.page.html',
  styleUrl: './web-catalog.page.scss',
})
export class WebCatalogPage {
  private readonly api = inject(WebCatalogApi);
  private readonly ctx = inject(ContextStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Inventario', link: '/inventory' }, { label: 'Catálogo web' }];
  protected readonly columns = COLUMNS;
  protected readonly visibilityOptions = VISIBILITY_OPTIONS;
  protected readonly skeletonRows = Array.from({ length: 5 }, (_, i) => i);

  protected readonly canManage = computed(() => this.ctx.can('store.catalog.manage'));

  private readonly queryParams = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly filters = computed(() => {
    const q = this.queryParams();
    return { search: q.get('q') ?? '', visibility: parseVisibility(q.get('visibility')), page: Math.max(1, Number(q.get('page')) || 1) };
  });

  protected readonly searchText = signal('');
  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly data = signal<WebCatalogListResponse | null>(null);
  protected readonly selectedIds = signal<readonly string[]>([]);
  protected readonly busy = signal(false);
  protected readonly editing = signal<WebCatalogItem | null>(null);
  protected readonly editOpen = signal(false);
  /** Bumped after a change so the list is read again. */
  private readonly reload = signal(0);

  protected readonly items = computed<readonly WebCatalogItem[]>(() => this.data()?.items ?? []);
  protected readonly rows = computed(() => this.items().map(toRow));
  protected readonly total = computed(() => this.data()?.total ?? 0);
  protected readonly counts = computed(() => this.data()?.counts ?? { all: 0, published: 0, hidden: 0, featured: 0 });
  protected readonly pageCount = computed(() => Math.max(1, Math.ceil(this.total() / WEB_CATALOG_PAGE_SIZE)));
  protected readonly range = computed(() => rangeLabel(this.filters().page, this.items().length, this.total()));
  protected readonly hasFilters = computed(() => !!(this.filters().search || this.filters().visibility) || this.searchText().trim() !== '');
  protected readonly showEmpty = computed(() => this.state() === 'ready' && this.total() === 0 && !this.hasFilters());
  protected readonly showNoResults = computed(() => this.state() === 'ready' && this.total() === 0 && this.hasFilters());

  private readonly params = computed(() => ({
    search: this.filters().search || undefined,
    visibility: this.filters().visibility ?? undefined,
    page: this.filters().page,
    pageSize: WEB_CATALOG_PAGE_SIZE,
    reload: this.reload(),
  }));

  constructor() {
    effect(() => this.searchText.set(this.filters().search));
    this.destroyRef.onDestroy(() => clearTimeout(this.searchTimer));

    toObservable(this.params)
      .pipe(
        tap(() => {
          if (this.data() === null) this.state.set(this.canManage() ? 'loading' : 'forbidden');
        }),
        switchMap(({ reload: _reload, ...query }) => {
          if (!this.canManage()) return of({ forbidden: true as const });
          return this.api.list(query).pipe(
            map((data) => ({ data })),
            catchError((err) => of({ error: problemOf(err) })),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe((result) => {
        if ('forbidden' in result) return this.state.set('forbidden');
        if ('error' in result) {
          this.errorMessage.set(result.error.message);
          return this.state.set(result.error.status === 403 ? 'forbidden' : 'error');
        }
        this.data.set(result.data);
        this.state.set('ready');
      });
  }

  protected itemOf(rowId: string): WebCatalogItem | null {
    return this.items().find((i) => i.id === rowId) ?? null;
  }

  protected setVisibility(value: unknown) {
    this.navigate({ visibility: value ? String(value) : null, page: null });
  }

  protected onSearch(text: string) {
    this.searchText.set(text);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.navigate({ q: text.trim() || null, page: null }), 300);
  }

  protected clearAll() {
    clearTimeout(this.searchTimer);
    this.navigate({ q: null, visibility: null, page: null });
  }

  protected goToPage(page: number) {
    if (page !== this.filters().page) this.navigate({ page: page > 1 ? String(page) : null });
  }

  protected retry() {
    this.state.set('loading');
    this.reload.update((n) => n + 1);
  }

  protected edit(item: WebCatalogItem) {
    this.editing.set(item);
    this.editOpen.set(true);
  }

  protected saved(item: WebCatalogItem) {
    this.data.update((d) => (d ? { ...d, items: d.items.map((i) => (i.id === item.id ? item : i)) } : d));
    this.reload.update((n) => n + 1);
  }

  /** One product's publish switch from the row. */
  protected togglePublished(item: WebCatalogItem) {
    this.busy.set(true);
    this.api
      .update(item.id, { isPublished: !item.isPublished })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => {
          this.busy.set(false);
          this.toast.success(updated.isPublished ? 'Producto publicado en la tienda' : 'Producto oculto de la tienda');
          this.saved(updated);
        },
        error: (err) => {
          this.busy.set(false);
          this.toast.danger(problemOf(err).message);
        },
      });
  }

  protected bulk(action: WebCatalogBulkAction) {
    const ids = this.selectedIds();
    if (!ids.length) return;
    this.busy.set(true);
    this.api
      .bulk({ ids: [...ids], action })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ updated, skipped }) => {
          this.busy.set(false);
          this.selectedIds.set([]);
          this.toast.success(`${updated} ${updated === 1 ? 'producto actualizado' : 'productos actualizados'}`);
          if (skipped.length) this.toast.warning(`${skipped.length} no se pudieron publicar: solo los productos activos van a la tienda.`);
          this.reload.update((n) => n + 1);
        },
        error: (err) => {
          this.busy.set(false);
          this.toast.danger(problemOf(err).message);
        },
      });
  }

  private navigate(queryParams: Record<string, string | null>) {
    void this.router.navigate([], { relativeTo: this.route, queryParams, queryParamsHandling: 'merge' });
  }
}
