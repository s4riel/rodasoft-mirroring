import type { BrandMode } from './tenancy';

/**
 * Public contracts of the online store (`/store/*`, no token). Only fields safe for anonymous visitors: never costs, suppliers,
 * tariff or SIN codes. Prices and stock DTOs arrive with the catalog block.
 */

/** `GET /store/ping`: proves the public + tenant path works. */
export interface StorePing {
  status: 'ok';
  /** company slug resolved from the host or the `X-Company` header */
  company: string;
  brand: BrandMode;
}

/** `GET /store/categories`: active categories with at least one published product (directly or in a child). */
export interface StoreCategory {
  id: string;
  name: string;
  /** URL key of `/productos/<slug>`, derived from the name (unique among the company's categories) */
  slug: string;
  parentId: string | null;
  icon: string;
  /** published, active products in the category and its children */
  productCount: number;
}

const ACCENTS: Record<string, string> = {
  á: 'a', à: 'a', ä: 'a', â: 'a', é: 'e', è: 'e', ë: 'e', ê: 'e', í: 'i', ì: 'i', ï: 'i', î: 'i',
  ó: 'o', ò: 'o', ö: 'o', ô: 'o', ú: 'u', ù: 'u', ü: 'u', û: 'u', ñ: 'n', ç: 'c',
};

/** URL-safe slug: lowercase ASCII, words joined by `-`. Mirrors the SQL backfill of the store migration. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[áàäâéèëêíìïîóòöôúùüûñç]/g, (c) => ACCENTS[c] ?? c)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Product slug: readable name plus the company-unique SKU, so it never collides inside a company. */
export function productSlug(name: string, sku: string): string {
  return [slugify(name), slugify(sku)].filter(Boolean).join('-');
}

/** Sectors a product can be tagged with in the ERP wizard (`WIZARD_SECTORS`), as the store names them. */
export const STORE_SECTOR_NAMES = ['Minería', 'Transporte', 'Industria', 'Agrícola', 'Automotriz'] as const;

/** `GET /store/sectors`: a sector with the published products tagged with it. */
export interface StoreSector {
  slug: string;
  name: string;
  productCount: number;
}

/** `GET /store/brands`: brands with at least one published product. */
export interface StoreBrand {
  slug: string;
  name: string;
  /** logo file the ERP stored, when there is one (the web keeps its own marks for the Home strip) */
  logoUrl: string | null;
  productCount: number;
}

/** Stock the store shows: from the warehouses enabled for the store, optionally capped by the product's `storeStockCap`. */
export type StoreStockLevel = 'in_stock' | 'low' | 'out';

/** At or below this many units a product shows as "low stock" in the store. */
export const STORE_LOW_STOCK_UNITS = 5;

export function storeStockLevel(quantity: number): StoreStockLevel {
  return quantity <= 0 ? 'out' : quantity <= STORE_LOW_STOCK_UNITS ? 'low' : 'in_stock';
}

/** Measures in millimetres (`d` inner, `D` outer, `B` width); each null when the product lacks it. */
export interface StoreDimensions {
  d: number | null;
  D: number | null;
  B: number | null;
}

/** A product as the catalog list shows it. Never carries cost, supplier or tariff data. */
export interface StoreProductCard {
  id: string;
  slug: string;
  /** manufacturer code, the one customers search by (6205-2RS) */
  code: string;
  name: string;
  brand: { slug: string; name: string };
  category: { slug: string; name: string };
  /** industry (country of origin): the product's own, else the one of its brand; `code` is ISO 3166-1 alpha-2 */
  country: { code: string; name: string } | null;
  /** sale price in Bs, a decimal string with 2 places (money never travels as a float) */
  price: string;
  /** stored photo file name, served by `GET /store/files/photo/:file`; null while the product has none */
  photo: string | null;
  stock: { quantity: number; level: StoreStockLevel };
  featured: boolean;
  dimensions: StoreDimensions | null;
}

export const STORE_SORTS = ['featured', 'price_asc', 'price_desc', 'name', 'newest'] as const;
export type StoreSort = (typeof STORE_SORTS)[number];

export const STORE_DEFAULT_PAGE_SIZE = 24;
export const STORE_MAX_PAGE_SIZE = 48;

/** Query of `GET /store/products`. Every filter is optional and they combine with AND; multi-value ones are comma separated. */
export interface StoreProductQuery {
  /** category slug; includes the products of its sub-categories */
  category?: string;
  brand?: string;
  sector?: string;
  /** inner diameter d, outer diameter D and width B in mm (matched within 0.05 mm) */
  d?: number;
  D?: number;
  B?: number;
  /** only products with visible stock */
  inStock?: boolean;
  priceMin?: number;
  priceMax?: number;
  sort?: StoreSort;
  page?: number;
  pageSize?: number;
}

export interface StoreProductList {
  items: StoreProductCard[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  /** cheapest and dearest price of the products that match the other filters (for the price slider); null when none match */
  priceBounds: { min: string; max: string } | null;
}

/** `GET /store/products/:slug`: the card plus what the product page needs first; S3 extends it. */
export interface StoreProductDetail extends StoreProductCard {
  seoTitle: string | null;
  seoDescription: string | null;
  sectors: string[];
  unit: string;
  photos: string[];
  /** root first: the chain of the product's category, for the breadcrumb */
  categoryPath: { slug: string; name: string }[];
}

/** Page clamp shared by the API and the web. */
export function clampStorePage(value: number | undefined): number {
  return Number.isInteger(value) && (value as number) >= 1 ? (value as number) : 1;
}

export function clampStorePageSize(value: number | undefined): number {
  return Number.isInteger(value) && (value as number) >= 1 ? Math.min(value as number, STORE_MAX_PAGE_SIZE) : STORE_DEFAULT_PAGE_SIZE;
}

/** ERP side of HU-TIE-02: what Management controls per product for the store. */
export interface WebCatalogItem {
  id: string;
  sku: string;
  code: string;
  name: string;
  brandName: string;
  categoryName: string;
  salePrice: string;
  status: 'ACTIVE' | 'INACTIVE' | 'DRAFT';
  isPublished: boolean;
  featured: boolean;
  slug: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  /** manual cap of the visible stock; null = no cap */
  storeStockCap: number | null;
  /** stock of the warehouses enabled for the store (available = on hand - reserved) */
  availableStock: number;
  /** what the store shows: the available stock under the cap */
  visibleStock: number;
}

export type WebCatalogVisibility = 'all' | 'published' | 'hidden' | 'featured';

export interface WebCatalogQuery {
  search?: string;
  visibility?: WebCatalogVisibility;
  categoryId?: string;
  brandId?: string;
  page?: number;
  pageSize?: number;
}

export interface WebCatalogListResponse {
  items: WebCatalogItem[];
  total: number;
  page: number;
  pageSize: number;
  /** counts for the tabs, regardless of the current filter */
  counts: { all: number; published: number; hidden: number; featured: number };
}

export type WebCatalogBulkAction = 'publish' | 'hide' | 'feature' | 'unfeature';

export interface WebCatalogUpdateRequest {
  isPublished?: boolean;
  featured?: boolean;
  slug?: string;
  seoTitle?: string | null;
  seoDescription?: string | null;
  storeStockCap?: number | null;
}

export interface WebCatalogBulkRequest {
  ids: string[];
  action: WebCatalogBulkAction;
}

/** Why a product was left out of a bulk action. */
export type WebCatalogSkipReason = 'NOT_ACTIVE' | 'NOT_FOUND';

export interface WebCatalogBulkResponse {
  updated: number;
  skipped: { id: string; reason: WebCatalogSkipReason }[];
}
