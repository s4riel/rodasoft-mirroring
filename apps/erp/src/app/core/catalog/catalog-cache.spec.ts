import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AuthService } from '../auth/auth.service';
import { TenantService } from '../tenant.service';
import { CATALOG_TTL_MS, CatalogCache } from './catalog-cache';
import { catalogCacheInterceptor } from './catalog-cache.interceptor';

describe('catalog cache', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let cache: CatalogCache;
  const user = signal<{ id: string } | null>({ id: 'u1' });

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([catalogCacheInterceptor])),
        provideHttpClientTesting(),
        { provide: TenantService, useValue: { slug: 'rodalaser' } },
        { provide: AuthService, useValue: { user } },
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    cache = TestBed.inject(CatalogCache);
    user.set({ id: 'u1' });
  });

  afterEach(() => backend.verify());

  it('serves the second read of a catalog from memory', () => {
    const seen: unknown[] = [];
    http.get('/api/v1/settings/branches').subscribe((v) => seen.push(v));
    backend.expectOne('/api/v1/settings/branches').flush([{ id: 'b1' }]);
    http.get('/api/v1/settings/branches').subscribe((v) => seen.push(v));
    backend.expectNone('/api/v1/settings/branches');
    expect(seen).toEqual([[{ id: 'b1' }], [{ id: 'b1' }]]);
  });

  it('shares one request between concurrent readers', () => {
    http.get('/api/v1/accounting/accounts').subscribe();
    http.get('/api/v1/accounting/accounts').subscribe();
    backend.expectOne('/api/v1/accounting/accounts').flush([]);
  });

  it('does not cache what is not a catalog', () => {
    http.get('/api/v1/sales/sales').subscribe();
    backend.expectOne('/api/v1/sales/sales').flush({});
    http.get('/api/v1/sales/sales').subscribe();
    backend.expectOne('/api/v1/sales/sales').flush({});
  });

  it('forgets the entry after a write to its resource', () => {
    http.get('/api/v1/settings/branches').subscribe();
    backend.expectOne('/api/v1/settings/branches').flush([]);
    http.post('/api/v1/settings/branches', {}).subscribe();
    backend.expectOne('/api/v1/settings/branches').flush({});
    http.get('/api/v1/settings/branches').subscribe();
    backend.expectOne('/api/v1/settings/branches').flush([{ id: 'new' }]);
  });

  it('does not keep failures', () => {
    http.get('/api/v1/settings/branches').subscribe({ error: () => undefined });
    backend.expectOne('/api/v1/settings/branches').flush('no', { status: 500, statusText: 'x' });
    http.get('/api/v1/settings/branches').subscribe();
    backend.expectOne('/api/v1/settings/branches').flush([]);
  });

  it('keys by user and expires after the TTL', () => {
    http.get('/api/v1/settings/branches').subscribe();
    backend.expectOne('/api/v1/settings/branches').flush([]);
    user.set({ id: 'u2' });
    http.get('/api/v1/settings/branches').subscribe();
    backend.expectOne('/api/v1/settings/branches').flush([]);
    expect(cache.get('x', 0)).toBeNull();
    cache.set('k', cache.ruleFor('/api/v1/settings/branches')!, null as never, 0);
    expect(cache.get('k', CATALOG_TTL_MS + 1)).toBeNull();
  });
});
