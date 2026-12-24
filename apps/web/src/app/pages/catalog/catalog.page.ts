import { ViewportScroller } from '@angular/common';
import { rxResource, takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, linkedSignal, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink, Scroll } from '@angular/router';
import { clampStorePageSize, storePartGlyph, STORE_SORTS, type StoreCategory, type StoreProductCard, type StoreProductList } from '@rodasoft/domain';
import {
  BearingGuideComponent,
  BreadcrumbComponent,
  type BreadcrumbItem,
  ButtonComponent,
  StoreStateComponent,
  FieldComponent,
  FilterChipComponent,
  FilterPanelComponent,
  type FilterPanelChip,
  GlassPanelComponent,
  IconComponent,
  InputDirective,
  InputGroupComponent,
  PaginationComponent,
  PriceRangeComponent,
  type PriceRangeValue,
  ProductCardComponent,
  SelectComponent,
  type SelectOption,
  SkeletonComponent,
  SwitchComponent,
  WorkshopSceneComponent,
} from '@rodasoft/ui';
import { filter, forkJoin, map, take } from 'rxjs';
import { CartActions } from '../../core/cart-actions.service';
import { SeoService } from '../../core/seo.service';
import { injectUnknownPartWhatsapp } from '../../core/store-whatsapp';
import { StoreApiClient } from '../../data-access/store-api.client';
import {
  activeFilterCount,
  canonicalPath,
  type CatalogFilters,
  DEFAULT_SORT,
  formatPrice,
  measuresLabel,
  parseFilters,
  SORT_LABELS,
  stockLabel,
  toApiQuery,
  toQueryParams,
} from './catalog-query';

const PAGE_SIZE = clampStorePageSize(24);
const DEFAULT_TITLE = 'Catálogo de rodamientos y repuestos';
const DEFAULT_DESCRIPTION = 'Rodamientos y repuestos con precio y stock en Bolivia. Filtra por marca, sector, medida (d, D, B) y disponibilidad.';

/**
 * Catalog (`/productos`) and category page (`/productos/:categoria`, HU-WEB-02 / HU-WEB-03). The filters live in the URL query, so every view is shareable and the server renders
 * it. The API gives the products; the categories, brands and sectors fill the filter panel. Below `md` the panel collapses into a drawer (`rs-filter-panel`).
 */
@Component({
  selector: 'rs-catalog-page',
  imports: [
    RouterLink,
    BearingGuideComponent,
    WorkshopSceneComponent,
    BreadcrumbComponent,
    ButtonComponent,
    StoreStateComponent,
    FieldComponent,
    FilterChipComponent,
    FilterPanelComponent,
    GlassPanelComponent,
    IconComponent,
    InputDirective,
    InputGroupComponent,
    PaginationComponent,
    PriceRangeComponent,
    ProductCardComponent,
    SelectComponent,
    SkeletonComponent,
    SwitchComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './catalog.page.html',
  styleUrl: './catalog.page.scss',
})
export class CatalogPage {
  protected readonly partGlyph = storePartGlyph;
  private readonly api = inject(StoreApiClient);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly seo = inject(SeoService);
  private readonly cart = inject(CartActions);
  private readonly viewport = inject(ViewportScroller);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly whatsapp = injectUnknownPartWhatsapp();

  private readonly params = toSignal(this.route.paramMap, { requireSync: true });
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });

  /** Category slug of the route; null on `/productos`. */
  protected readonly categorySlug = computed(() => this.params().get('categoria'));
  protected readonly filters = computed(() => parseFilters(this.query()));

  protected readonly skeletons = Array.from({ length: 8 }, (_, i) => i);
  protected readonly sortOptions: SelectOption[] = STORE_SORTS.map((value) => ({ value, label: SORT_LABELS[value] }));
  private readonly refresh = signal(0);
  private readonly results = viewChild<ElementRef<HTMLElement>>('results');

  /** Categories, brands and sectors: they change rarely, so one read per page view. */
  protected readonly options = rxResource({
    params: () => this.refresh(),
    stream: () => forkJoin({ categories: this.api.categories(), brands: this.api.brands(), sectors: this.api.sectors() }),
  });

  protected readonly products = rxResource({
    params: () => ({ category: this.categorySlug(), filters: this.filters(), refresh: this.refresh() }),
    stream: ({ params }) => this.api.products(toApiQuery(params.filters, params.category, PAGE_SIZE)).pipe(map((list) => list)),
  });

  /** `value()` throws while a resource is in error, so both resources are read through `hasValue()`. */
  private readonly loadedOptions = computed(() => (this.options.hasValue() ? this.options.value() : undefined));
  protected readonly categories = computed<StoreCategory[]>(() => this.loadedOptions()?.categories ?? []);
  protected readonly brands = computed(() => this.loadedOptions()?.brands ?? []);
  protected readonly sectors = computed(() => this.loadedOptions()?.sectors ?? []);

  /** The category of the route. `undefined` while the categories are not known (loading or failed), `null` when the slug matches none. */
  protected readonly category = computed<StoreCategory | null | undefined>(() => {
    const slug = this.categorySlug();
    if (!slug) return null;
    if (!this.loadedOptions()) return undefined;
    return this.categories().find((c) => c.slug === slug) ?? null;
  });
  protected readonly notFound = computed(() => !!this.categorySlug() && this.category() === null);
  protected readonly parent = computed(() => {
    const cat = this.category();
    return cat?.parentId ? (this.categories().find((c) => c.id === cat.parentId) ?? null) : null;
  });
  /** Sub-categories of the category shown (or the root categories on the catalog), the way into a narrower page. */
  protected readonly subCategories = computed(() => {
    const cat = this.category();
    const all = this.categories();
    if (this.categorySlug()) return cat ? all.filter((c) => c.parentId === cat.id) : [];
    return all.filter((c) => !c.parentId);
  });
  protected readonly heading = computed(() => this.category()?.name ?? 'Catálogo');
  protected readonly breadcrumbs = computed<BreadcrumbItem[]>(() => {
    const items: BreadcrumbItem[] = [{ label: 'Inicio', link: '/' }];
    const cat = this.category();
    if (!cat) return [...items, { label: 'Productos' }];
    items.push({ label: 'Productos', link: '/productos' });
    const parent = this.parent();
    if (parent) items.push({ label: parent.name, link: `/productos/${parent.slug}` });
    return [...items, { label: cat.name }];
  });

  /**
   * The products shown. While a filter reloads them the previous list stays (dimmed), so the page does not jump and the price control is not
   * destroyed under the pointer; another category or an error starts clean.
   */
  protected readonly list = linkedSignal<{ category: string | null; pending: boolean; value: StoreProductList | undefined }, StoreProductList | undefined>({
    source: () => ({
      category: this.categorySlug(),
      pending: this.products.isLoading(),
      value: this.products.hasValue() ? this.products.value() : undefined,
    }),
    computation: (now, before) => now.value ?? (now.pending && before?.source.category === now.category ? before.value : undefined),
  });
  protected readonly cards = computed(() => this.list()?.items ?? []);
  protected readonly total = computed(() => this.list()?.total ?? 0);
  protected readonly loading = computed(() => this.products.isLoading() && !this.list());
  protected readonly failed = computed(() => this.products.error() !== undefined && !this.list());

  /** In the "Destacados" order the badge would repeat on every first card what the order already says. */
  protected readonly showFeatured = computed(() => this.filters().sort !== 'featured');

  protected readonly activeCount = computed(() => activeFilterCount(this.filters()));
  /** Empty until the products are known: a failed or pending read is not "0 productos". */
  protected readonly resultLabel = computed(() => {
    if (!this.list()) return '';
    const n = this.total();
    return n === 1 ? '1 producto' : `${n.toLocaleString('es-BO')} productos`;
  });
  protected readonly priceMin = computed(() => Math.floor(Number(this.list()?.priceBounds?.min ?? 0)));
  protected readonly priceMax = computed(() => Math.max(this.priceMin() + 1, Math.ceil(Number(this.list()?.priceBounds?.max ?? 1000))));
  /** Always a pair, never null: the control keeps what was dragged, so new bounds have to reach it as a new value. */
  protected readonly priceValue = computed<PriceRangeValue>(() => {
    const f = this.filters();
    return [f.priceMin ?? this.priceMin(), f.priceMax ?? this.priceMax()];
  });

  /** Applied filters as removable chips for the collapsed panel on phones. */
  protected readonly chips = computed<FilterPanelChip[]>(() => {
    const f = this.filters();
    const chips: FilterPanelChip[] = [];
    for (const slug of f.brands) chips.push({ key: `brand:${slug}`, label: this.brands().find((b) => b.slug === slug)?.name ?? slug });
    for (const slug of f.sectors) chips.push({ key: `sector:${slug}`, label: this.sectors().find((s) => s.slug === slug)?.name ?? slug });
    if (f.d !== null) chips.push({ key: 'd', label: `d ${f.d} mm` });
    if (f.D !== null) chips.push({ key: 'D', label: `D ${f.D} mm` });
    if (f.B !== null) chips.push({ key: 'B', label: `B ${f.B} mm` });
    if (f.inStock) chips.push({ key: 'stock', label: 'Solo con stock' });
    if (f.priceMin !== null || f.priceMax !== null) chips.push({ key: 'price', label: `Bs\u00a0${f.priceMin ?? 0} – ${f.priceMax ?? '…'}` });
    return chips;
  });

  constructor() {
    // title, description and canonical of the view, once the data is there (the category page has its own text)
    effect(() => {
      const cat = this.category();
      const slug = this.categorySlug();
      const page = this.filters().page;
      if (slug && cat === undefined && !this.options.error()) return;
      const title = cat ? `${cat.name} · Rodalaser` : cat === null && slug ? 'Categoría no encontrada · Rodalaser' : `${DEFAULT_TITLE} · Rodalaser`;
      const count = this.total();
      const description = cat
        ? `${cat.name}: ${cat.productCount.toLocaleString('es-BO')} productos con precio y stock en Bolivia. Filtra por marca, sector y medida.`
        : DEFAULT_DESCRIPTION;
      untracked(() => this.seo.set({ title: page > 1 ? `${title.replace(' · Rodalaser', '')} · Página ${page} · Rodalaser` : title, description: count === 0 && !cat ? DEFAULT_DESCRIPTION : description, path: canonicalPath(slug, page) }));
    });
  }

  protected retry() {
    this.refresh.update((n) => n + 1);
  }

  // ---- filters (each one rewrites the URL and goes back to page 1)

  /** A filter shows the new list from its first product: someone deep in the list goes back to it, someone above it does not move. */
  private apply(change: Partial<CatalogFilters>) {
    this.go({ ...this.filters(), page: 1, ...change }, Math.min(this.viewport.getScrollPosition()[1], this.resultsTop()));
  }

  /** Scroll offset that leaves the first products right under the site header. */
  private resultsTop(): number {
    const el = this.results()?.nativeElement;
    if (!el) return 0;
    return Math.max(0, this.viewport.getScrollPosition()[1] + el.getBoundingClientRect().top - (parseFloat(getComputedStyle(el).scrollMarginTop) || 0));
  }

  /**
   * Opens another view of the list at the scroll offset `top`. The router scrolls to the top of the page after every navigation, so the offset is
   * set right after it, in the same frame (`router.events` emits before the router's own scroll runs, hence the microtask).
   */
  private go(filters: CatalogFilters, top: number) {
    void this.router.navigate([], { relativeTo: this.route, queryParams: toQueryParams(filters) }).then((done) => {
      if (done === false) return;
      this.router.events
        .pipe(
          filter((event) => event instanceof Scroll),
          take(1),
          takeUntilDestroyed(this.destroyRef),
        )
        .subscribe(() => queueMicrotask(() => this.viewport.scrollToPosition([0, top])));
    });
  }

  protected isBrandOn(slug: string) {
    return this.filters().brands.includes(slug);
  }
  protected toggleBrand(slug: string, on: boolean) {
    const rest = this.filters().brands.filter((s) => s !== slug);
    this.apply({ brands: on ? [...rest, slug] : rest });
  }
  protected isSectorOn(slug: string) {
    return this.filters().sectors.includes(slug);
  }
  protected toggleSector(slug: string, on: boolean) {
    const rest = this.filters().sectors.filter((s) => s !== slug);
    this.apply({ sectors: on ? [...rest, slug] : rest });
  }
  protected setMeasure(key: 'd' | 'D' | 'B', raw: string) {
    const n = raw.trim() === '' ? null : Number(raw.replace(',', '.'));
    this.apply({ [key]: n !== null && Number.isFinite(n) && n >= 0 ? n : null });
  }
  protected setInStock(on: boolean) {
    this.apply({ inStock: on });
  }
  protected setPrice([lo, hi]: PriceRangeValue) {
    this.apply({ priceMin: lo > this.priceMin() ? lo : null, priceMax: hi < this.priceMax() ? hi : null });
  }
  protected setSort(value: unknown) {
    const sort = STORE_SORTS.find((s) => s === value) ?? DEFAULT_SORT;
    this.apply({ sort });
  }
  protected goToPage(page: number) {
    this.go({ ...this.filters(), page }, this.resultsTop());
  }
  protected clearAll() {
    this.apply({ brands: [], sectors: [], d: null, D: null, B: null, inStock: false, priceMin: null, priceMax: null });
  }
  protected removeChip(key: string) {
    const [kind, slug] = key.split(':');
    if (kind === 'brand') this.toggleBrand(slug, false);
    else if (kind === 'sector') this.toggleSector(slug, false);
    else if (kind === 'd' || kind === 'D' || kind === 'B') this.apply({ [kind]: null });
    else if (kind === 'stock') this.apply({ inStock: false });
    else if (kind === 'price') this.apply({ priceMin: null, priceMax: null });
  }

  // ---- cards

  protected link(card: StoreProductCard) {
    return ['/p', card.slug];
  }
  protected photo(card: StoreProductCard) {
    return card.photo ? this.api.photoUrl(card.photo) : null;
  }
  protected price(card: StoreProductCard) {
    return formatPrice(card.price);
  }
  protected measures(card: StoreProductCard) {
    return measuresLabel(card.dimensions);
  }
  protected stock(card: StoreProductCard) {
    return stockLabel(card.stock);
  }
  protected addToCart(card: StoreProductCard, pressed?: Element) {
    this.cart.add(card, 1, pressed);
  }
}
