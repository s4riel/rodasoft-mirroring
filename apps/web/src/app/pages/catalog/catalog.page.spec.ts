import { ViewportScroller } from '@angular/common';
import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, NavigationEnd, provideRouter, Router, Scroll } from '@angular/router';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { SeoService } from '../../core/seo.service';
import { SiteContentApi } from '../../data-access/site-content.api';
import { StoreApiClient } from '../../data-access/store-api.client';
import { CatalogPage } from './catalog.page';

const CATEGORY = { id: 'c1', slug: 'rodamientos', name: 'Rodamientos', parentId: null, productCount: 27 };
const EMPTY_LIST = { items: [], total: 0, page: 1, pageSize: 24, pageCount: 0, priceBounds: null };
const down = () => throwError(() => ({ status: 500 }));

describe('CatalogPage', () => {
  const api = { categories: jest.fn(), brands: jest.fn(), sectors: jest.fn(), products: jest.fn(), photoUrl: jest.fn() };
  const seo = { set: jest.fn() };

  const query = new BehaviorSubject(convertToParamMap({}));

  async function render(slug?: string): Promise<ComponentFixture<CatalogPage>> {
    TestBed.configureTestingModule({
      imports: [CatalogPage],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: StoreApiClient, useValue: api },
        { provide: SeoService, useValue: seo },
        { provide: SiteContentApi, useValue: { branches: () => of([]) } },
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap(slug ? { categoria: slug } : {})), queryParamMap: query } },
      ],
    });
    const fixture = TestBed.createComponent(CatalogPage);
    await fixture.whenStable();
    return fixture;
  }
  const text = (fixture: ComponentFixture<CatalogPage>) => (fixture.nativeElement as HTMLElement).textContent ?? '';

  beforeEach(() => {
    jest.clearAllMocks();
    query.next(convertToParamMap({}));
    api.categories.mockReturnValue(of([CATEGORY]));
    api.brands.mockReturnValue(of([]));
    api.sectors.mockReturnValue(of([]));
    api.products.mockReturnValue(of(EMPTY_LIST));
  });

  it('shows the error state, not a count of zero, when the API is down', async () => {
    for (const read of [api.categories, api.brands, api.sectors, api.products]) read.mockImplementation(down);
    const fixture = await render();
    expect(text(fixture)).toContain('No pudimos cargar los productos');
    expect(text(fixture)).not.toContain('0 productos');
  });

  it('loads the products when the buyer retries', async () => {
    api.products.mockImplementationOnce(down);
    const fixture = await render();
    const retry = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find((b) => b.textContent?.includes('Reintentar'));
    retry?.click();
    await fixture.whenStable();
    expect(text(fixture)).not.toContain('No pudimos cargar los productos');
    expect(text(fixture)).toContain('0 productos');
  });

  it('keeps the price control on screen while a filter reloads the products', async () => {
    const list = { ...EMPTY_LIST, priceBounds: { min: '57.00', max: '465.50' } };
    api.products.mockReturnValueOnce(of(list));
    const fixture = await render();
    const control = () => (fixture.nativeElement as HTMLElement).querySelector('rs-price-range');
    const first = control();
    expect(first).not.toBeNull();
    const pending = new Subject<typeof list>();
    api.products.mockReturnValueOnce(pending);
    query.next(convertToParamMap({ max: '300' }));
    fixture.detectChanges();
    expect(api.products).toHaveBeenLastCalledWith(expect.objectContaining({ priceMax: 300 }));
    expect(control()).toBe(first);
    pending.next(list);
    pending.complete();
    await fixture.whenStable();
    expect(control()).toBe(first);
  });

  it('offers to clear the filters only while some is applied', async () => {
    const fixture = await render();
    const clear = () => (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.clear');
    expect(clear()).toBeNull();
    query.next(convertToParamMap({ max: '300', marca: 'skf' }));
    await fixture.whenStable();
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    clear()?.click();
    expect(navigate).toHaveBeenCalledWith([], expect.objectContaining({ queryParams: expect.objectContaining({ max: null, marca: null }) }));
  });

  it.each([
    ['goes back to the first product from deep in the list', 900, -500, 400],
    ['does not move when the list starts below', 100, 250, 100],
  ])('after a filter, %s', async (_, scrolled, listTop, expected) => {
    api.products.mockReturnValue(of({ ...EMPTY_LIST, priceBounds: { min: '57.00', max: '465.50' } }));
    const fixture = await render();
    const host = fixture.nativeElement as HTMLElement;
    const scroller = TestBed.inject(ViewportScroller);
    const router = TestBed.inject(Router);
    jest.spyOn(scroller, 'getScrollPosition').mockReturnValue([0, scrolled]);
    const scrollTo = jest.spyOn(scroller, 'scrollToPosition').mockImplementation(() => undefined);
    jest.spyOn(host.querySelector('.results') as HTMLElement, 'getBoundingClientRect').mockReturnValue({ top: listTop } as DOMRect);
    jest.spyOn(router, 'navigate').mockResolvedValue(true);
    const max = host.querySelectorAll<HTMLInputElement>('rs-price-range .num')[1];
    max.value = '300';
    max.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    (router.events as Subject<unknown>).next(new Scroll(new NavigationEnd(1, '/', '/'), null, null));
    await Promise.resolve();
    expect(scrollTo).toHaveBeenLastCalledWith([0, expected]);
  });

  it('does not call a category unknown when the categories could not be read', async () => {
    api.categories.mockImplementation(down);
    const fixture = await render('rodamientos');
    expect(text(fixture)).not.toContain('No encontramos esa categoría');
    expect(seo.set).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Catálogo de rodamientos y repuestos · Rodalaser' }));
  });

  it('says so when the category does not exist', async () => {
    const fixture = await render('no-existe');
    expect(text(fixture)).toContain('No encontramos esa categoría');
  });
});
