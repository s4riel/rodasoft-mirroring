import { activeFilterCount, canonicalPath, formatPrice, measuresLabel, parseFilters, stockLabel, toApiQuery, toQueryParams } from './catalog-query';

const params = (query: string) => new URLSearchParams(query);

describe('catalog query', () => {
  it('reads every filter from the URL', () => {
    const f = parseFilters(params('marca=skf,nsk&sector=mineria&d=25&D=52&B=15.5&stock=1&min=10&max=200&orden=precio-asc&pagina=3'));
    expect(f).toEqual({ brands: ['skf', 'nsk'], sectors: ['mineria'], d: 25, D: 52, B: 15.5, inStock: true, priceMin: 10, priceMax: 200, sort: 'price_asc', page: 3 });
  });

  it('ignores invalid values and falls back to defaults', () => {
    const f = parseFilters(params('marca=SKF;DROP&d=abc&D=-4&orden=zzz&pagina=0&stock=yes'));
    expect(f).toMatchObject({ brands: [], d: null, D: null, sort: 'featured', page: 1, inStock: false });
  });

  it('writes a clean URL: defaults are left out and the page resets are explicit', () => {
    const f = parseFilters(params(''));
    expect(Object.values(toQueryParams(f)).every((v) => v === null)).toBe(true);
    expect(toQueryParams({ ...f, brands: ['skf'], inStock: true, sort: 'price_desc', page: 2 })).toMatchObject({ marca: 'skf', stock: '1', orden: 'precio-desc', pagina: '2' });
  });

  it('round-trips through the URL', () => {
    const f = parseFilters(params('marca=skf&d=25&stock=1&orden=nombre&pagina=2'));
    const query = Object.entries(toQueryParams(f)).flatMap(([k, v]) => (v === null ? [] : [`${k}=${v}`]));
    expect(parseFilters(params(query.join('&')))).toEqual(f);
  });

  it('builds the API query with the category and only the filters that are set', () => {
    const f = parseFilters(params('marca=skf,nsk&d=25&stock=1&min=10'));
    expect(toApiQuery(f, 'rodamientos', 24)).toEqual({ category: 'rodamientos', brand: 'skf,nsk', d: 25, inStock: true, priceMin: 10, sort: 'featured', page: 1, pageSize: 24 });
    expect(toApiQuery(parseFilters(params('')), null, 24)).toEqual({ sort: 'featured', page: 1, pageSize: 24 });
  });

  it('counts applied filters, not the sort or the page', () => {
    expect(activeFilterCount(parseFilters(params('orden=nombre&pagina=4')))).toBe(0);
    expect(activeFilterCount(parseFilters(params('marca=skf,nsk&sector=mineria&d=25&stock=1&min=1&max=9')))).toBe(6);
  });

  it('points the canonical URL at the category path, with the page only from the second', () => {
    expect(canonicalPath(null, 1)).toBe('/productos');
    expect(canonicalPath('rodamientos', 1)).toBe('/productos/rodamientos');
    expect(canonicalPath('rodamientos', 3)).toBe('/productos/rodamientos?pagina=3');
  });

  it('formats price, measures and stock in Spanish', () => {
    expect(formatPrice('85')).toMatch(/^Bs\u00a085,00$/);
    expect(measuresLabel({ d: 25, D: 52, B: 15 })).toBe('25 × 52 × 15 mm');
    expect(measuresLabel({ d: 25, D: null, B: null })).toBe('25 mm');
    expect(measuresLabel(null)).toBe('');
    expect(stockLabel({ quantity: 0, level: 'out' })).toBe('Agotado');
    expect(stockLabel({ quantity: 3, level: 'low' })).toBe('Últimas 3');
    expect(stockLabel({ quantity: 40, level: 'in_stock' })).toBe('En stock');
  });
});
