import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { inject, Injectable, InjectionToken, REQUEST } from '@angular/core';
import type {
  CartLine,
  StoreBrand,
  StoreCategory,
  StoreCheckoutQuote,
  StorePing,
  StoreProductList,
  StoreProductPage,
  StoreProductQuery,
  StoreSearchResponse,
  StoreSector,
  StoreSuggestResponse,
} from '@rodasoft/domain';

/** Base URL of the API (with `/api/v1`). Browser: its own origin, proxied to the API; server: the API's own address (see `app.config.server.ts`). */
export const STORE_API_URL = new InjectionToken<string>('STORE_API_URL', {
  // absolute (same origin) so the request URL equals the one made on the server once the transfer-cache origin map is applied
  factory: () => `${inject(DOCUMENT).location?.origin ?? ''}/api/v1`,
});

export type StoreQuery = Record<string, string | number | boolean | undefined>;

/**
 * Base client of the public `/store/*` endpoints. The company is chosen by the API from the host (forwarded during SSR). GET responses made during SSR are replayed in the
 * browser by Angular's HTTP transfer cache, so hydration does not fetch them twice.
 */
@Injectable({ providedIn: 'root' })
export class StoreApiClient {
  private readonly http = inject(HttpClient);
  private readonly base = inject(STORE_API_URL).replace(/\/+$/, '');
  private readonly request = inject(REQUEST, { optional: true });

  get<T>(path: string, query: StoreQuery = {}) {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) if (value !== undefined) params = params.set(key, String(value));
    return this.http.get<T>(`${this.base}/store/${path.replace(/^\/+/, '')}`, {
      params,
      headers: this.hostHeaders(),
    });
  }

  /** Prices and stock of a cart, always from the server (HU-WEB-09). */
  quote(items: CartLine[], pickupBranchId?: string) {
    // the pickup branch decides whether the goods have to be gathered from others
    const body = pickupBranchId ? { items, pickupBranchId } : { items };
    return this.http.post<StoreCheckoutQuote>(`${this.base}/store/checkout/quote`, body, { headers: this.hostHeaders() });
  }

  /**
   * The API picks the company from the host (see `resolveCompanySlug`). In the browser the proxy keeps the host as is; on the server the
   * call goes straight to the API, so the store's own host is forwarded. Company slugs differ between environments, so the brand is not used.
   */
  private hostHeaders(): HttpHeaders {
    const host = this.request?.headers.get('x-forwarded-host') ?? this.request?.headers.get('host');
    return host ? new HttpHeaders({ 'X-Forwarded-Host': host }) : new HttpHeaders();
  }

  ping() {
    return this.get<StorePing>('ping');
  }

  categories() {
    return this.get<StoreCategory[]>('categories');
  }

  brands() {
    return this.get<StoreBrand[]>('brands');
  }

  sectors() {
    return this.get<StoreSector[]>('sectors');
  }

  products(query: StoreProductQuery) {
    return this.get<StoreProductList>('products', query as StoreQuery);
  }

  product(slug: string) {
    return this.get<StoreProductPage>(`products/${encodeURIComponent(slug)}`);
  }

  /** Public URL of a product datasheet (PDF); same origin, like the photos. */
  datasheetUrl(file: string): string {
    return `/api/v1/store/files/datasheet/${encodeURIComponent(file)}`;
  }

  search(q: string, page = 1) {
    return this.get<StoreSearchResponse>('search', { q, page: page > 1 ? page : undefined });
  }

  suggest(q: string) {
    return this.get<StoreSuggestResponse>('search/suggest', { q });
  }

  /** Public URL of a product photo file (served by the API and proxied like the rest of `/api/v1`). */
  photoUrl(file: string): string {
    // same origin as the page: the server-side render must not print the API's own address into the HTML
    return `/api/v1/store/files/photo/${encodeURIComponent(file)}`;
  }
}
