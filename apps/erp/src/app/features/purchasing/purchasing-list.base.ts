import { computed, DestroyRef, Directive, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { catchError, map, type Observable, of, switchMap, tap } from 'rxjs';
import { problemOf } from '../../core/api-error';
import { PURCHASING_PAGE_SIZE, purchasingMessage } from './purchasing-format';

export type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

/** What the URL of a list holds: the search text, the page and the value of each filter (null when it is not set). */
export interface ListFilters {
  q: string;
  page: number;
  values: Record<string, string | null>;
}

type ListResult<R> = { data: R } | { error: ReturnType<typeof problemOf> };

const SEARCH_DEBOUNCE_MS = 300;

/**
 * What the supplier and order lists share: the filters kept in the URL, the debounced search, the paging and the loading, empty,
 * error and no-permission states.
 */
@Directive()
export abstract class PurchasingListBase<Item extends { id: string }, Query, Response extends { items: Item[]; total: number }> {
  private readonly route = inject(ActivatedRoute);
  protected readonly router = inject(Router);
  protected readonly destroyRef = inject(DestroyRef);

  protected readonly skeletonRows = Array.from({ length: 5 }, (_, i) => i);

  /** The names of the query parameters that are filters, besides `q` and `page`. */
  protected abstract readonly filterKeys: readonly string[];
  /** Reads one filter out of the URL; `null` when the value is not a known one. */
  protected abstract parseFilter(key: string, raw: string | null): string | null;
  protected abstract toQuery(filters: ListFilters): Query;
  protected abstract fetchList(query: Query): Observable<Response>;
  /** Singular and plural of the document, for the range text. */
  protected abstract readonly documentNames: readonly [singular: string, plural: string];

  private readonly queryParams = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly filters = computed<ListFilters>(() => {
    const params = this.queryParams();
    const values: Record<string, string | null> = {};
    for (const key of this.filterKeys) values[key] = this.parseFilter(key, params.get(key));
    return { q: params.get('q') ?? '', page: Math.max(1, Number(params.get('page')) || 1), values };
  });

  protected readonly searchText = signal('');
  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly data = signal<Response | null>(null);

  protected readonly items = computed<readonly Item[]>(() => this.data()?.items ?? []);
  protected readonly total = computed(() => this.data()?.total ?? 0);
  protected readonly pageCount = computed(() => Math.max(1, Math.ceil(this.total() / PURCHASING_PAGE_SIZE)));
  protected readonly rangeText = computed(() => this.rangeLabel());
  protected readonly hasFilters = computed(
    () => !!this.filters().q || Object.values(this.filters().values).some((value) => value !== null) || this.searchText().trim() !== '',
  );
  /** No document at all: the first-use empty state. */
  protected readonly showEmpty = computed(() => this.state() === 'ready' && this.total() === 0 && this.noDocumentsAtAll());
  protected readonly showNoResults = computed(() => this.state() === 'ready' && this.total() === 0 && !this.noDocumentsAtAll());

  private readonly params = computed(() => this.toQuery(this.filters()));

  constructor() {
    effect(() => this.searchText.set(this.filters().q));
    this.destroyRef.onDestroy(() => clearTimeout(this.searchTimer));

    toObservable(this.params)
      .pipe(
        tap(() => this.state.set('loading')),
        switchMap((params) => this.load(params)),
        takeUntilDestroyed(),
      )
      .subscribe((result) => this.show(result));
  }

  /** True when there is nothing to list and no filter explains it. Orders answer with the API's own `empty` flag. */
  protected noDocumentsAtAll(): boolean {
    return !this.hasFilters();
  }

  private rangeLabel(): string {
    const total = this.total();
    if (!total) return '';
    const from = (this.filters().page - 1) * PURCHASING_PAGE_SIZE + 1;
    const to = Math.min(total, from + this.items().length - 1);
    const fmt = (n: number) => n.toLocaleString('es-BO');
    return `${fmt(from)}–${fmt(to)} de ${fmt(total)} ${total === 1 ? this.documentNames[0] : this.documentNames[1]}`;
  }

  private load(params: Query): Observable<ListResult<Response>> {
    return this.fetchList(params).pipe(
      map((data) => ({ data })),
      catchError((err) => of({ error: problemOf(err) })),
    );
  }

  private show(result: ListResult<Response>) {
    if ('error' in result) {
      this.errorMessage.set(purchasingMessage(result.error));
      this.state.set(result.error.status === 403 ? 'forbidden' : 'error');
      return;
    }
    this.data.set(result.data);
    this.state.set('ready');
  }

  protected setFilter(key: string, value: unknown) {
    this.navigate({ [key]: value ? String(value) : null, page: null });
  }

  protected onSearch(text: string) {
    this.searchText.set(text);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.navigate({ q: text.trim() || null, page: null }), SEARCH_DEBOUNCE_MS);
  }

  protected clearAll() {
    clearTimeout(this.searchTimer);
    this.navigate({ q: null, page: null, ...Object.fromEntries(this.filterKeys.map((key) => [key, null])) });
  }

  protected goToPage(page: number) {
    if (page !== this.filters().page) this.navigate({ page: page > 1 ? String(page) : null });
  }

  protected retry() {
    this.state.set('loading');
    this.load(this.params()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe((result) => this.show(result));
  }

  protected itemOf(rowId: string): Item | null {
    return this.items().find((i) => i.id === rowId) ?? null;
  }

  private navigate(queryParams: Record<string, string | null>) {
    void this.router.navigate([], { relativeTo: this.route, queryParams, queryParamsHandling: 'merge' });
  }
}
