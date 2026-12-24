import { NgTemplateOutlet, ViewportScroller } from '@angular/common';
import { rxResource, takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, type ElementRef, inject, linkedSignal, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink, Scroll } from '@angular/router';
import {
  clampStorePage,
  STORE_SEARCH_MAX_LENGTH,
  whatsappUrl,
  type StoreEquivalentDifference,
  type StoreProductCard,
  type StoreSearchResponse,
  storePartGlyph,
} from '@rodasoft/domain';
import {
  BearingGuideComponent,
  ButtonComponent,
  GlassPanelComponent,
  IconComponent,
  PaginationComponent,
  ProductCardComponent,
  SkeletonComponent,
  StoreStateComponent,
  WorkshopSceneComponent,
} from '@rodasoft/ui';
import { filter, take } from 'rxjs';
import { CartActions } from '../../core/cart-actions.service';
import { SeoService } from '../../core/seo.service';
import { WHATSAPP } from '../../core/site-placeholders';
import { SiteContentApi } from '../../data-access/site-content.api';
import { StoreApiClient } from '../../data-access/store-api.client';
import { SiteSearchComponent } from '../../layout/site-search.component';
import { injectUnknownPartWhatsapp } from '../../core/store-whatsapp';
import { formatPrice, measuresLabel, stockLabel } from '../catalog/catalog-query';
import { matchingPages } from './search-pages';

const DIFFERENCE_LABELS: Record<StoreEquivalentDifference['key'], string> = { brand: 'Marca', d: 'd', D: 'D', B: 'B' };

/**
 * `/buscar?q=&pagina=` (HU-WEB-18, HU-WEB-05): products, the equivalents of a searched code, categories, brands, news and pages.
 * Rendered on the server, kept out of search engines (`noindex` in the route and here).
 */
@Component({
  selector: 'rs-search-page',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    BearingGuideComponent,
    WorkshopSceneComponent,
    ButtonComponent,
    GlassPanelComponent,
    IconComponent,
    PaginationComponent,
    ProductCardComponent,
    SkeletonComponent,
    StoreStateComponent,
    SiteSearchComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './search.page.html',
  styleUrl: './search.page.scss',
})
export class SearchPage {
  protected readonly partGlyph = storePartGlyph;
  private readonly api = inject(StoreApiClient);
  private readonly content = inject(SiteContentApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly seo = inject(SeoService);
  private readonly cart = inject(CartActions);
  private readonly viewport = inject(ViewportScroller);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly guideWhatsapp = injectUnknownPartWhatsapp();

  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly q = computed(() => (this.params().get('q') ?? '').trim().slice(0, STORE_SEARCH_MAX_LENGTH));
  protected readonly page = computed(() => clampStorePage(Number(this.params().get('pagina'))));
  protected readonly skeletons = Array.from({ length: 8 }, (_, i) => i);

  private readonly results = viewChild<ElementRef<HTMLElement>>('results');
  private readonly box = viewChild.required(SiteSearchComponent);
  private readonly equivalences = viewChild<ElementRef<HTMLElement>>('equivalences');
  private readonly refresh = signal(0);

  protected readonly search = rxResource({
    params: () => (this.q() ? { q: this.q(), page: this.page(), refresh: this.refresh() } : undefined),
    stream: ({ params }) => this.api.search(params.q, params.page),
  });

  /** While another page of the same search loads, the one shown stays (dimmed); a new search starts clean. */
  protected readonly data = linkedSignal<{ q: string; pending: boolean; value: StoreSearchResponse | undefined }, StoreSearchResponse | undefined>({
    source: () => ({ q: this.q(), pending: this.search.isLoading(), value: this.search.hasValue() ? this.search.value() : undefined }),
    computation: (now, before) => now.value ?? (now.pending && before?.source.q === now.q ? before.value : undefined),
  });
  protected readonly loading = computed(() => this.search.isLoading() && !this.data());
  protected readonly failed = computed(() => this.search.error() !== undefined && !this.data());

  protected readonly pages = computed(() => (this.page() === 1 ? matchingPages(this.q()) : []));
  protected readonly equivalents = computed(() => this.data()?.equivalents ?? []);
  protected readonly empty = computed(() => {
    const d = this.data();
    return !!d && !d.total && !d.equivalents.length && !d.categories.length && !d.brands.length && !d.news.length && !this.pages().length;
  });
  /** A word that only names a category or a brand ("rodamiento de rueda"): no part to show, so the same help is offered. */
  protected readonly onlyTerms = computed(() => {
    const d = this.data();
    return !!d && !this.empty() && !d.total && !d.equivalents.length && !d.news.length && !this.pages().length;
  });
  protected readonly totalLabel = computed(() => {
    const d = this.data();
    if (!d?.total) return '';
    return d.total === 1 ? '1 producto' : `${d.total.toLocaleString('es-BO')} productos`;
  });

  /** Number of a branch of the ERP when there is one; only asked for when the empty state needs it. */
  private readonly branches = rxResource({ params: () => (this.empty() || this.onlyTerms() ? true : undefined), stream: () => this.content.branches() });
  protected readonly whatsapp = computed(() => {
    const phone = (this.branches.hasValue() ? this.branches.value().find((b) => b.whatsapp)?.whatsapp : null) ?? WHATSAPP.phone;
    return whatsappUrl(phone, `Hola Rodalaser, busco «${this.q()}». ¿Me ayudan?`);
  });

  constructor() {
    effect(() => {
      const q = this.q();
      const page = this.page();
      untracked(() =>
        this.seo.set({
          title: q ? `Resultados para «${q}»${page > 1 ? ` · Página ${page}` : ''} · Rodalaser` : 'Buscar · Rodalaser',
          description: 'Busca rodamientos y repuestos por código, medida o marca, con precio y stock.',
          path: '/buscar',
          noindex: true,
        }),
      );
    });
    // a page past the end (an old link) goes to the first one
    effect(() => {
      const d = this.data();
      if (d && d.page > 1 && !d.products.length) untracked(() => void this.router.navigate([], { relativeTo: this.route, queryParams: { q: this.q() }, replaceUrl: true }));
    });
    // arriving from the search icon: ready to type
    afterNextRender(() => {
      if (!this.q()) this.box().focus();
    });
  }

  protected retry(): void {
    this.refresh.update((n) => n + 1);
  }

  /** Scrolls without a navigation: a `#fragment` one would give the page the generic title of the route again. */
  protected showEquivalents(): void {
    this.equivalences()?.nativeElement.scrollIntoView({ behavior: 'smooth' });
  }

  /** Another page starts at its first product (the router scrolls to the top, so the offset is set right after it). */
  protected goToPage(page: number): void {
    const el = this.results()?.nativeElement;
    const top = el ? Math.max(0, this.viewport.getScrollPosition()[1] + el.getBoundingClientRect().top - (parseFloat(getComputedStyle(el).scrollMarginTop) || 0)) : 0;
    void this.router.navigate([], { relativeTo: this.route, queryParams: { q: this.q(), pagina: page > 1 ? page : null } }).then((done) => {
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

  protected photo(card: StoreProductCard): string | null {
    return card.photo ? this.api.photoUrl(card.photo) : null;
  }
  protected price(card: StoreProductCard): string {
    return formatPrice(card.price);
  }
  protected measures(card: StoreProductCard): string {
    return measuresLabel(card.dimensions);
  }
  protected stock(card: StoreProductCard): string {
    return stockLabel(card.stock);
  }
  protected difference(diff: StoreEquivalentDifference): string {
    const value = (raw: string | null) => (raw === null ? 'sin dato' : diff.key === 'brand' ? raw : `${Number(raw).toLocaleString('es-BO', { maximumFractionDigits: 3 })} mm`);
    return `${DIFFERENCE_LABELS[diff.key]}: ${value(diff.other)} (buscado: ${value(diff.source)})`;
  }
  protected addToCart(card: StoreProductCard, pressed?: Element): void {
    this.cart.add(card, 1, pressed);
  }
}
