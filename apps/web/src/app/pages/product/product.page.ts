import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, type ElementRef, inject, input, linkedSignal, makeStateKey, RESPONSE_INIT, TransferState, untracked, viewChild } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { type StoreAlternative, type StoreBranchStockLevel, type StoreProductCard, type StoreProductPage, whatsappUrl } from '@rodasoft/domain';
import {
  BearingDiagramComponent,
  BranchStockTableComponent,
  type BranchStockAvailability,
  type BranchStockLabels,
  type BranchStockRow,
  BreadcrumbComponent,
  type BreadcrumbItem,
  ButtonComponent,
  FLAG_COUNTRIES,
  FlagComponent,
  type FlagCountry,
  GlassPanelComponent,
  IconComponent,
  ProductCardComponent,
  ProductGalleryComponent,
  QtyStepperComponent,
  SkeletonComponent,
  StockBadgeComponent,
  StoreStateComponent,
} from '@rodasoft/ui';
import { catchError, of, throwError } from 'rxjs';
import { CartActions } from '../../core/cart-actions.service';
import { SeoService, SITE_URL } from '../../core/seo.service';
import { WHATSAPP } from '../../core/site-placeholders';
import { SiteContentApi } from '../../data-access/site-content.api';
import { StoreApiClient } from '../../data-access/store-api.client';
import { formatPrice, measuresLabel, stockLabel } from '../catalog/catalog-query';
import { breadcrumbJsonLd, productJsonLd, productPath, productSeo, productTrail } from './product-seo';

const AVAILABILITY: Record<StoreBranchStockLevel, BranchStockAvailability> = { in_stock: 'available', low: 'low', out: 'out', ask: 'ask' };

const millimetres = (value: number | null | undefined): string | null =>
  value === null || value === undefined ? null : value.toLocaleString('es-BO', { maximumFractionDigits: 3 });

/** HU-WEB-04 · Product page (`/p/:slug`). */
@Component({
  selector: 'rs-product-page',
  imports: [
    BearingDiagramComponent,
    BranchStockTableComponent,
    BreadcrumbComponent,
    ButtonComponent,
    FlagComponent,
    GlassPanelComponent,
    IconComponent,
    ProductCardComponent,
    ProductGalleryComponent,
    QtyStepperComponent,
    RouterLink,
    SkeletonComponent,
    StockBadgeComponent,
    StoreStateComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './product.page.html',
  styleUrl: './product.page.scss',
})
export class ProductPage {
  private readonly api = inject(StoreApiClient);
  private readonly content = inject(SiteContentApi);
  private readonly cart = inject(CartActions);
  private readonly siteUrl = inject(SITE_URL).replace(/\/+$/, '');

  private readonly state = inject(TransferState);
  private readonly response = inject(RESPONSE_INIT, { optional: true });

  /** from the route */
  readonly slug = input.required<string>();

  protected readonly resource = rxResource({
    params: () => this.slug(),
    stream: ({ params }) => this.load(params),
  });
  private readonly branchList = rxResource({ stream: () => this.content.branches() });

  protected readonly product = computed<StoreProductPage | null>(() => (this.resource.hasValue() ? this.resource.value() : null));
  /** null is the store saying there is no such product. */
  protected readonly missing = computed(() => this.resource.hasValue() && this.resource.value() === null);

  protected readonly quantity = linkedSignal({ source: this.slug, computation: () => 1 });
  protected readonly breadcrumbs = computed<BreadcrumbItem[]>(() => {
    const product = this.product();
    return product ? productTrail(product) : [];
  });
  protected readonly images = computed(() => this.product()?.photos.map((file) => this.api.photoUrl(file)) ?? []);
  protected readonly price = computed(() => formatPrice(this.product()?.price ?? '0'));
  protected readonly soldOut = computed(() => this.product()?.stock.level === 'out');
  protected readonly stockText = computed(() => {
    const stock = this.product()?.stock;
    if (!stock) return '';
    return stock.level === 'in_stock' ? `En stock · ${stock.quantity} unidades` : stockLabel(stock);
  });
  protected readonly flag = computed<FlagCountry | null>(() => FLAG_COUNTRIES.find((c) => c === this.product()?.country?.code) ?? null);

  protected readonly measures = computed(() => {
    const dims = this.product()?.dimensions;
    const list = [
      { symbol: 'd', name: 'Diámetro interior', value: millimetres(dims?.d) },
      { symbol: 'D', name: 'Diámetro exterior', value: millimetres(dims?.D) },
      { symbol: 'B', name: 'Ancho', value: millimetres(dims?.B) },
    ];
    return list.filter((m): m is (typeof list)[number] & { value: string } => m.value !== null);
  });
  protected readonly diagram = computed(() => {
    const dims = this.product()?.dimensions;
    const d = millimetres(dims?.d);
    const D = millimetres(dims?.D);
    return d && D ? { d, D, B: millimetres(dims?.B) } : null;
  });
  protected readonly specs = computed(() => {
    const product = this.product();
    if (!product) return [];
    const weight = product.weight === null ? [] : [{ label: 'Peso', value: `${Number(product.weight).toLocaleString('es-BO', { maximumFractionDigits: 3 })} kg` }];
    return [...product.specs, ...weight];
  });
  protected readonly datasheetUrl = computed(() => {
    const file = this.product()?.datasheet;
    return file ? this.api.datasheetUrl(file) : null;
  });

  protected readonly stockLabels: BranchStockLabels = {
    branch: 'Sucursal',
    warehouse: '',
    available: 'Unidades',
    min: '',
    status: 'Estado',
    availability: { available: 'En stock', low: 'Pocas unidades', out: 'Sin stock', ask: 'Consultar' },
    empty: 'Sin sucursales',
  };
  protected readonly stockRows = computed<BranchStockRow[]>(
    () =>
      this.product()?.branches.map((b) => ({
        id: b.branchId,
        branch: b.name,
        warehouse: '',
        available: b.quantity,
        minStock: null,
        availability: AVAILABILITY[b.level],
        current: false,
      })) ?? [],
  );

  /** A branch number saved in the ERP, else the placeholder of the site (same rule as the contact page). */
  protected readonly whatsapp = computed(() => {
    const product = this.product();
    if (!product) return '';
    const branches = this.branchList.hasValue() ? this.branchList.value() : [];
    const phone = branches.find((b) => b.whatsapp)?.whatsapp ?? WHATSAPP.phone;
    const question = product.stock.level === 'out' ? '¿Cuándo vuelve a haber o qué equivalente tienen?' : '¿Me pueden ayudar?';
    return whatsappUrl(phone, `Hola, me interesa ${product.name} (código ${product.code}). ${question} ${this.siteUrl}${productPath(product.slug)}`);
  });

  private readonly alternatives = viewChild<ElementRef<HTMLElement>>('alternatives');

  constructor() {
    const seo = inject(SeoService);
    effect(() => {
      const product = this.product();
      const missing = this.missing();
      untracked(() => {
        if (product) {
          const images = product.photos.map((file) => this.siteUrl + this.api.photoUrl(file));
          seo.set(productSeo(product, images[0] ?? null));
          seo.setJsonLd('product', productJsonLd(product, this.siteUrl, images));
          seo.setJsonLd('breadcrumb', breadcrumbJsonLd(product, this.siteUrl));
        } else {
          seo.clearJsonLd('product');
          seo.clearJsonLd('breadcrumb');
          if (missing && this.response) this.response.status = 404;
        }
      });
    });
    inject(DestroyRef).onDestroy(() => {
      seo.clearJsonLd('product');
      seo.clearJsonLd('breadcrumb');
    });
  }

  /**
   * A 404 is an answer (null), not a failure. The HTTP transfer cache skips errors, so the server notes it for the browser: without that
   * the hydrated page would show the loading state again while it asks a second time.
   */
  private load(slug: string) {
    const key = makeStateKey<boolean>(`missing-product:${slug}`);
    if (this.state.get(key, false)) {
      this.state.remove(key);
      return of(null);
    }
    return this.api.product(slug).pipe(
      catchError((error: { status?: number }) => {
        if (error.status !== 404) return throwError(() => error);
        if (this.response) this.state.set(key, true);
        return of(null);
      }),
    );
  }

  protected add(product: Pick<StoreProductCard, 'id' | 'code' | 'stock'>, quantity: number): void {
    if (product.stock.level !== 'out') this.cart.add(product, Math.min(quantity, product.stock.quantity));
  }

  /** A scroll, not a fragment link: a navigation would replace the page's title and description with the route's. */
  protected showAlternatives(): void {
    this.alternatives()?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ---- cards of the alternatives and related products

  protected link(card: StoreProductCard) {
    return ['/p', card.slug];
  }
  protected photo(card: StoreProductCard) {
    return card.photo ? this.api.photoUrl(card.photo) : null;
  }
  protected cardPrice(card: StoreProductCard) {
    return formatPrice(card.price);
  }
  protected cardMeasures(card: StoreProductCard) {
    return measuresLabel(card.dimensions);
  }
  protected cardStock(card: StoreProductCard) {
    return stockLabel(card.stock);
  }
  protected differences(item: StoreAlternative) {
    return item.differences.map((d) => ({ label: d.label, text: `${d.source ?? 'sin dato'} → ${d.other ?? 'sin dato'}` }));
  }
}
