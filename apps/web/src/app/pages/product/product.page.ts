import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, type ElementRef, inject, input, linkedSignal, makeStateKey, RESPONSE_INIT, signal, TransferState, untracked, viewChild } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import {
  groupStoreSpecs,
  isDeepGrooveBallBearing,
  sealAnswer,
  storePartGlyph,
  storePurpose,
  type StoreAlternative,
  type StoreBranchStockLevel,
  type StoreProductCard,
  type StoreProductPage,
  temperatureAnswer,
  whatsappUrl,
} from '@rodasoft/domain';
import {
  BearingDiagramComponent,
  type BearingMeasure,
  BreadcrumbComponent,
  type BreadcrumbItem,
  ButtonComponent,
  FLAG_COUNTRIES,
  FlagComponent,
  type FlagCountry,
  GlassPanelComponent,
  IconComponent,
  MeasureCheckComponent,
  ProductCardComponent,
  ProductGalleryComponent,
  QtyStepperComponent,
  RevealComponent,
  SkeletonComponent,
  SpecListComponent,
  StockBadgeComponent,
  StoreStateComponent,
  WorkshopSceneComponent,
} from '@rodasoft/ui';
import { catchError, of, throwError } from 'rxjs';
import { CartActions } from '../../core/cart-actions.service';
import { SeoService, SITE_URL } from '../../core/seo.service';
import { WHATSAPP } from '../../core/site-placeholders';
import { SiteContentApi } from '../../data-access/site-content.api';
import { StoreApiClient } from '../../data-access/store-api.client';
import { Bearing3dComponent } from '../../shared/bearing-3d/bearing-3d.component';
import { BearingHeroComponent } from '../../shared/bearing-3d/bearing-hero.component';
import { formatPrice, measuresLabel, stockLabel } from '../catalog/catalog-query';
import { breadcrumbJsonLd, productJsonLd, productPath, productSeo, productTrail } from './product-seo';

/** Units of one branch, in words; "ask" is a branch whose share of the web stock is not published. */
function branchStock(level: StoreBranchStockLevel, quantity: number): { level: 'in_stock' | 'low' | 'out'; label: string } {
  if (level === 'out') return { level, label: 'Sin stock' };
  if (level === 'ask') return { level: 'low', label: 'Consultar' };
  const units = quantity === 1 ? '1 unidad' : `${quantity} unidades`;
  return { level, label: level === 'low' ? `Pocas unidades: ${quantity}` : units };
}

const millimetres = (value: number | null | undefined): string | null =>
  value === null || value === undefined ? null : value.toLocaleString('es-BO', { maximumFractionDigits: 3 });

/** HU-WEB-04 · Product page (`/p/:slug`). */
@Component({
  selector: 'rs-product-page',
  imports: [
    Bearing3dComponent,
    BearingHeroComponent,
    MeasureCheckComponent,
    RevealComponent,
    SpecListComponent,
    WorkshopSceneComponent,
    BearingDiagramComponent,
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
  protected readonly partGlyph = storePartGlyph;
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
      { symbol: 'd' as BearingMeasure, name: 'Diámetro interior', value: millimetres(dims?.d) },
      { symbol: 'D' as BearingMeasure, name: 'Diámetro exterior', value: millimetres(dims?.D) },
      { symbol: 'B' as BearingMeasure, name: 'Ancho', value: millimetres(dims?.B) },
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
    if (!product) return { essential: [], advanced: [] };
    const weight = product.weight === null ? [] : [{ key: 'weight', label: 'Peso', value: `${Number(product.weight).toLocaleString('es-BO', { maximumFractionDigits: 3 })} kg` }];
    return groupStoreSpecs([...product.specs, ...weight]);
  });
  protected readonly hasSpecs = computed(() => this.specs().essential.length + this.specs().advanced.length > 0);

  // ---- "En simple", the measure check and the drawing

  /** What the part is called, from its top category. */
  protected readonly noun = computed(() => {
    const root = this.product()?.categoryPath[0]?.slug;
    return root === 'rodamientos' ? 'rodamiento' : root === 'retenes-y-sellos' ? 'retén' : 'repuesto';
  });
  protected readonly summary = computed(() => {
    const product = this.product();
    if (!product) return [];
    const sides: Record<string, string> = { d: 'por dentro', D: 'por fuera', B: 'de ancho' };
    return [
      { label: '¿Para qué sirve?', value: storePurpose(product.categoryPath) },
      { label: '¿Es sellado?', value: sealAnswer(product.specs) },
      { label: 'Temperatura de trabajo', value: temperatureAnswer(product.specs) },
      { label: 'Medidas', value: this.measures().map((m) => `${m.value} mm ${sides[m.symbol]}`).join(' · ') || null },
    ].filter((row): row is { label: string; value: string } => row.value !== null);
  });
  /** The measure the drawing shows: the row hovered, focused or tapped, or the line pointed at on the drawing. */
  protected readonly highlighted = linkedSignal<string, BearingMeasure | null>({ source: this.slug, computation: () => null });

  // ---- 3D view

  protected readonly has3d = computed(() => {
    const product = this.product();
    return !!product && isDeepGrooveBallBearing(product.categoryPath, product.specs);
  });
  /** Real photos come first; without any, the illustrative model is shown where there is one. */
  protected readonly view = linkedSignal<{ slug: string; initial: 'photo' | '3d' }, 'photo' | '3d'>({
    source: () => ({ slug: this.slug(), initial: this.has3d() && !this.product()?.photos.length ? '3d' : 'photo' }),
    computation: (source) => source.initial,
  });
  protected readonly apart = linkedSignal({ source: this.slug, computation: () => false });

  /** The model weighs megabytes: it loads by itself only on a wide screen with motion and without data saver. */
  private readonly autoLoad3d = signal(false);
  private readonly asked3d = linkedSignal({ source: this.slug, computation: () => false });
  protected readonly load3d = computed(() => this.autoLoad3d() || this.asked3d());

  protected show3d(): void {
    this.view.set('3d');
    this.asked3d.set(true);
  }

  // ---- pickup: one list of branches, with the stock of this part and the data of the shop

  protected readonly pickup = computed(() => {
    const shops = this.branchList.hasValue() ? this.branchList.value() : [];
    const stock = this.product()?.branches ?? [];
    const withStock = stock.map((b) => ({ id: b.branchId, name: b.name, city: b.city, stock: branchStock(b.level, b.quantity), info: shops.find((s) => s.id === b.branchId) ?? null }));
    const others = shops.filter((s) => !stock.some((b) => b.branchId === s.id)).map((s) => ({ id: s.id, name: s.name, city: s.city, stock: null, info: s }));
    return [...withStock, ...others];
  });
  protected mapUrl(latitude: number, longitude: number): string {
    return `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`;
  }
  protected readonly datasheetUrl = computed(() => {
    const file = this.product()?.datasheet;
    return file ? this.api.datasheetUrl(file) : null;
  });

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
    afterNextRender(() => {
      if (typeof matchMedia !== 'function') return;
      const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
      const light = matchMedia('(max-width: 767px), (prefers-reduced-motion: reduce)').matches || !!connection?.saveData;
      this.autoLoad3d.set(!light);
    });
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

  protected add(product: Pick<StoreProductCard, 'id' | 'code' | 'name' | 'slug' | 'photo' | 'category' | 'price' | 'stock'>, quantity: number, pressed?: Element): void {
    if (product.stock.level !== 'out') this.cart.add(product, Math.min(quantity, product.stock.quantity), pressed);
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
