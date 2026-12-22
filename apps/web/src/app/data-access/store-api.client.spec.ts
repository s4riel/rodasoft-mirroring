import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { REQUEST } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { STORE_API_URL, StoreApiClient } from './store-api.client';

describe('StoreApiClient', () => {
  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: STORE_API_URL, useValue: 'http://api.test/api/v1/' }],
    }),
  );

  it('calls /store/<path> under the base URL with the defined params and no host header in the browser', () => {
    const http = TestBed.inject(HttpTestingController);
    TestBed.inject(StoreApiClient).get('categories', { q: 'x', skip: undefined, page: 2 }).subscribe();
    const req = http.expectOne((r) => r.url === 'http://api.test/api/v1/store/categories');
    expect(req.request.params.get('q')).toBe('x');
    expect(req.request.params.has('skip')).toBe(false);
    expect(req.request.params.get('page')).toBe('2');
    expect(req.request.headers.has('X-Forwarded-Host')).toBe(false);
    http.verify();
  });

  it('forwards the request host during SSR', () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: STORE_API_URL, useValue: 'http://api.test/api/v1' },
        { provide: REQUEST, useValue: { headers: new Map([['host', 'rodamentin.example']]) } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    TestBed.inject(StoreApiClient).ping().subscribe();
    const req = http.expectOne('http://api.test/api/v1/store/ping');
    expect(req.request.headers.get('X-Forwarded-Host')).toBe('rodamentin.example');
  });
});
