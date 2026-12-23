import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { SeoService } from '../../core/seo.service';
import { SiteContentApi } from '../../data-access/site-content.api';
import { StoreApiClient } from '../../data-access/store-api.client';
import { matchingPages } from './search-pages';
import { SearchPage } from './search.page';

const card = (code: string) => ({
  id: code,
  slug: code.toLowerCase(),
  code,
  name: `Rodamiento ${code}`,
  brand: { slug: 'skf', name: 'SKF' },
  category: { slug: 'r', name: 'R' },
  country: null,
  price: '85.00',
  photo: null,
  stock: { quantity: 9, level: 'in_stock' },
  featured: false,
  dimensions: null,
});
const EMPTY = { query: 'zz', products: [], total: 0, page: 1, pageSize: 24, pageCount: 1, equivalents: [], categories: [], brands: [], news: [] };

describe('SearchPage', () => {
  const api = { search: jest.fn(), suggest: jest.fn(), photoUrl: jest.fn() };
  const content = { branches: jest.fn() };
  const seo = { set: jest.fn() };
  const query = new BehaviorSubject(convertToParamMap({}));
  let fixture: ComponentFixture<SearchPage>;

  async function render(params: Record<string, string>) {
    query.next(convertToParamMap(params));
    TestBed.configureTestingModule({
      imports: [SearchPage],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: StoreApiClient, useValue: api },
        { provide: SiteContentApi, useValue: content },
        { provide: SeoService, useValue: seo },
        { provide: ActivatedRoute, useValue: { queryParamMap: query } },
      ],
    });
    fixture = TestBed.createComponent(SearchPage);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    api.search.mockReturnValue(of(EMPTY));
    content.branches.mockReturnValue(of([]));
  });

  it('searches the query and page of the URL and stays out of search engines', async () => {
    await render({ q: ' 6205 ', pagina: '2' });
    expect(api.search).toHaveBeenCalledWith('6205', 2);
    expect(seo.set).toHaveBeenLastCalledWith(expect.objectContaining({ path: '/buscar', noindex: true, title: expect.stringContaining('6205') }));
  });

  it('does not search without a query', async () => {
    const el = await render({});
    expect(api.search).not.toHaveBeenCalled();
    expect(el.querySelector('input')).not.toBeNull();
  });

  it('helps the buyer go on when nothing matches', async () => {
    const el = await render({ q: 'zz-9' });
    expect(el.textContent).toContain('No encontramos esa pieza');
    const whatsapp = el.querySelector<HTMLAnchorElement>('a[href*="wa.me"]');
    expect(decodeURIComponent(whatsapp?.href ?? '')).toContain('zz-9');
    expect(el.querySelector('a[href="/productos"]')).not.toBeNull();
  });

  it('offers the same help when only a category matches', async () => {
    api.search.mockReturnValue(of({ ...EMPTY, categories: [{ slug: 'rodamientos', name: 'Rodamientos', productCount: 3 }] }));
    const el = await render({ q: 'rodamiento de rueda' });
    expect(el.textContent).toContain('No encontramos esa pieza');
    expect(el.querySelector('rs-bearing-guide')).not.toBeNull();
  });

  it('shows the error state and retries', async () => {
    api.search.mockReturnValueOnce(throwError(() => ({ status: 500 })));
    const el = await render({ q: '6205' });
    expect(el.textContent).toContain('No pudimos completar la búsqueda');
    Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Reintentar'))?.click();
    await fixture.whenStable();
    expect(el.textContent).toContain('No encontramos esa pieza');
  });

  it('lists products, equivalents with their differences, terms, news and pages', async () => {
    api.search.mockReturnValue(
      of({
        ...EMPTY,
        total: 1,
        products: [card('6205-2RS')],
        equivalents: [
          {
            code: '6205-2RS',
            source: card('6205-2RS'),
            items: [
              { product: card('6205DDU'), substitute: false, differences: [{ key: 'brand', source: 'SKF', other: 'NSK' }] },
              { product: card('6305-2RS'), substitute: true, differences: [{ key: 'D', source: '52', other: '62' }] },
            ],
          },
        ],
        categories: [{ slug: 'rodamientos', name: 'Rodamientos', productCount: 3 }],
        news: [{ slug: 'n1', title: 'Novedad de envíos', summary: 'Resumen' }],
      }),
    );
    const el = await render({ q: 'envios' });
    const text = el.textContent ?? '';
    for (const part of ['Equivalentes de 6205-2RS', 'Sustituto', 'Marca: NSK (buscado: SKF)', 'D: 62 mm (buscado: 52 mm)', 'Novedad de envíos']) expect(text).toContain(part);
    expect(el.querySelector('a[href="/productos/rodamientos"]')).not.toBeNull();
    expect(el.querySelector('a[href="/politicas"]')).not.toBeNull();
    expect(el.querySelectorAll('rs-product-card')).toHaveLength(3);
  });

  it('goes back to the first page when the URL asks for one past the end', async () => {
    api.search.mockReturnValue(of({ ...EMPTY, total: 3, page: 9 }));
    query.next(convertToParamMap({ q: '6205', pagina: '9' }));
    const navigate = jest.fn().mockResolvedValue(true);
    api.search.mockClear();
    await render({ q: '6205', pagina: '9' }).then(() => undefined);
    jest.spyOn(TestBed.inject(Router), 'navigate').mockImplementation(navigate);
    api.search.mockReturnValue(of({ ...EMPTY, total: 3, page: 8 }));
    query.next(convertToParamMap({ q: '6205', pagina: '8' }));
    await fixture.whenStable();
    expect(navigate).toHaveBeenCalledWith([], expect.objectContaining({ queryParams: { q: '6205' }, replaceUrl: true }));
  });
});

describe('matchingPages', () => {
  it('matches the pages of the site by their words, without accents', () => {
    expect(matchingPages('envíos').map((p) => p.link)).toEqual(['/politicas']);
    expect(matchingPages('sucursal').map((p) => p.link)).toEqual(['/contacto']);
    expect(matchingPages('6205')).toEqual([]);
  });
});
