import { STORE_SORTS, type StoreDimensions, type StoreProductCard, type StoreProductQuery, type StoreSort, type StoreStockLevel } from '@rodasoft/domain';

/** The filters of the catalog as the URL carries them (`?marca=skf,nsk&sector=mineria&d=25&stock=1&min=10&max=200&orden=precio-asc&pagina=2`). */
export interface CatalogFilters {
  brands: string[];
  sectors: string[];
  d: number | null;
  D: number | null;
  B: number | null;
  inStock: boolean;
  priceMin: number | null;
  priceMax: number | null;
  sort: StoreSort;
  page: number;
}

export const DEFAULT_SORT: StoreSort = 'featured';

/** URL value of each sort (Spanish, readable in a shared link). */
const SORT_PARAM: Record<StoreSort, string> = {
  featured: 'destacados',
  price_asc: 'precio-asc',
  price_desc: 'precio-desc',
  name: 'nombre',
  newest: 'nuevos',
};
export const SORT_LABELS: Record<StoreSort, string> = {
  featured: 'Destacados',
  price_asc: 'Precio: menor a mayor',
  price_desc: 'Precio: mayor a menor',
  name: 'Nombre (A-Z)',
  newest: 'Más nuevos',
};

type Params = { get(name: string): string | null };

const SLUG_LIST = /^[a-z0-9-]+(,[a-z0-9-]+)*$/;
const slugs = (value: string | null): string[] => (value && SLUG_LIST.test(value) ? value.split(',') : []);
const positive = (value: string | null): number | null => {
  const n = value === null || value.trim() === '' ? NaN : Number(value.replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** Reads the URL query; anything invalid is ignored, so a mistyped link still shows the catalog. */
export function parseFilters(params: Params): CatalogFilters {
  const sort = STORE_SORTS.find((s) => SORT_PARAM[s] === params.get('orden')) ?? DEFAULT_SORT;
  const page = Number(params.get('pagina'));
  return {
    brands: slugs(params.get('marca')),
    sectors: slugs(params.get('sector')),
    d: positive(params.get('d')),
    D: positive(params.get('D')),
    B: positive(params.get('B')),
    inStock: params.get('stock') === '1',
    priceMin: positive(params.get('min')),
    priceMax: positive(params.get('max')),
    sort,
    page: Number.isInteger(page) && page >= 1 ? page : 1,
  };
}

/** The URL query of the filters; defaults are left out so the clean catalog has a clean URL. */
export function toQueryParams(f: CatalogFilters): Record<string, string | null> {
  return {
    marca: f.brands.length ? f.brands.join(',') : null,
    sector: f.sectors.length ? f.sectors.join(',') : null,
    d: f.d === null ? null : String(f.d),
    D: f.D === null ? null : String(f.D),
    B: f.B === null ? null : String(f.B),
    stock: f.inStock ? '1' : null,
    min: f.priceMin === null ? null : String(f.priceMin),
    max: f.priceMax === null ? null : String(f.priceMax),
    orden: f.sort === DEFAULT_SORT ? null : SORT_PARAM[f.sort],
    pagina: f.page > 1 ? String(f.page) : null,
  };
}

/** The API query of the filters, for a category slug or the whole catalog. */
export function toApiQuery(f: CatalogFilters, category: string | null, pageSize: number): StoreProductQuery {
  return {
    ...(category ? { category } : {}),
    ...(f.brands.length ? { brand: f.brands.join(',') } : {}),
    ...(f.sectors.length ? { sector: f.sectors.join(',') } : {}),
    ...(f.d !== null ? { d: f.d } : {}),
    ...(f.D !== null ? { D: f.D } : {}),
    ...(f.B !== null ? { B: f.B } : {}),
    ...(f.inStock ? { inStock: true } : {}),
    ...(f.priceMin !== null ? { priceMin: f.priceMin } : {}),
    ...(f.priceMax !== null ? { priceMax: f.priceMax } : {}),
    sort: f.sort,
    page: f.page,
    pageSize,
  };
}

/** How many filters are applied (the sort and the page are not filters). */
export function activeFilterCount(f: CatalogFilters): number {
  return f.brands.length + f.sectors.length + [f.d, f.D, f.B].filter((m) => m !== null).length + (f.inStock ? 1 : 0) + (f.priceMin !== null || f.priceMax !== null ? 1 : 0);
}

/**
 * Canonical path of a catalog view: the category (or `/productos`), plus `?pagina=N` from page 2 (each page lists different products).
 * Filtered views point at the unfiltered path, so shared filter links do not compete with it.
 */
export function canonicalPath(category: string | null, page: number): string {
  const base = category ? `/productos/${category}` : '/productos';
  return page > 1 ? `${base}?pagina=${page}` : base;
}

/** "Bs 85,00" from the API's decimal string. */
export function formatPrice(price: string): string {
  return `Bs\u00a0${Number(price).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const mm = (n: number) => n.toLocaleString('es-BO', { maximumFractionDigits: 3 });

/** "25 × 52 × 15 mm" with the measures the product has. */
export function measuresLabel(dims: StoreDimensions | null): string {
  if (!dims) return '';
  const parts = [dims.d, dims.D, dims.B].filter((v): v is number => v !== null).map(mm);
  return parts.length ? `${parts.join(' × ')} mm` : '';
}

export function stockLabel(stock: StoreProductCard['stock']): string {
  const level: StoreStockLevel = stock.level;
  return level === 'out' ? 'Agotado' : level === 'low' ? `Últimas ${stock.quantity}` : 'En stock';
}
