import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  clampStorePage,
  clampStorePageSize,
  slugify,
  STORE_SECTOR_NAMES,
  storeStockLevel,
  type StoreProductCard,
  type StoreProductDetail,
  type StoreProductList,
  type StoreProductQuery,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../common/cls';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StoreCatalogService } from './store-catalog.service';
import { fileNameOfKey, money } from './store-slugs';

/** A measure matches within this many mm (the typed value is rounded by people, the catalog keeps 3 decimals). */
export const MEASURE_TOLERANCE = 0.05;

/**
 * Visible stock of a product: the available units (on hand - reserved) of the warehouses enabled for the store, under the product's
 * manual cap. One lateral subquery shared by the list, its filters and the detail, so the number is the same everywhere.
 */
export const VISIBLE_STOCK = Prisma.sql`
  LEFT JOIN LATERAL (
    SELECT LEAST(COALESCE(SUM(GREATEST(sl.quantity - sl.reserved, 0)), 0), COALESCE(p.store_stock_cap, 2147483647))::int AS qty
    FROM stock_levels sl
    JOIN warehouses w ON w.id = sl.warehouse_id
    WHERE sl.product_id = p.id AND w.visible_in_store AND w.status = 'ACTIVE'
  ) s ON true`;

const ORDER_BY: Record<NonNullable<StoreProductQuery['sort']>, Prisma.Sql> = {
  featured: Prisma.sql`p.featured DESC, (COALESCE(s.qty, 0) > 0) DESC, p.name ASC, p.id ASC`,
  price_asc: Prisma.sql`p.sale_price ASC, p.name ASC, p.id ASC`,
  price_desc: Prisma.sql`p.sale_price DESC, p.name ASC, p.id ASC`,
  name: Prisma.sql`p.name ASC, p.id ASC`,
  newest: Prisma.sql`p.created_at DESC, p.id ASC`,
};

const csv = (value: string | undefined): string[] => (value ? value.split(',').filter(Boolean) : []);

/** Public product list and detail. Raw SQL only for the id/stock/order of the page (it needs the stock join); the rows come from Prisma with explicit selects. */
@Injectable()
export class StoreProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly catalog: StoreCatalogService,
  ) {}

  async list(query: StoreProductQuery): Promise<StoreProductList> {
    const page = clampStorePage(query.page);
    const pageSize = clampStorePageSize(query.pageSize);
    const [categories, brands] = await Promise.all([this.catalog.categoryIndex(), this.catalog.brandIndex()]);

    const filters = await this.filters(query, categories, brands);
    const where = this.where(filters, true);
    const sort = ORDER_BY[query.sort ?? 'featured'];

    const rows = await this.prisma.$queryRaw<{ id: string; qty: number; total: number }[]>(Prisma.sql`
      SELECT p.id, COALESCE(s.qty, 0) AS qty, count(*) OVER ()::int AS total
      FROM products p
      LEFT JOIN product_dimensions d ON d.product_id = p.id
      ${VISIBLE_STOCK}
      WHERE ${where}
      ORDER BY ${sort}
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`);

    // a page past the end returns no rows, so the window count is not there
    const total = rows[0]?.total ?? (page > 1 ? await this.count(filters) : 0);
    const bounds = await this.prisma.$queryRaw<{ min: Prisma.Decimal | null; max: Prisma.Decimal | null }[]>(Prisma.sql`
      SELECT min(p.sale_price) AS min, max(p.sale_price) AS max
      FROM products p
      LEFT JOIN product_dimensions d ON d.product_id = p.id
      ${VISIBLE_STOCK}
      WHERE ${this.where(filters, false)}`);

    const items = await this.hydrate(rows, categories, brands);
    const first = bounds[0];
    return {
      items,
      total,
      page,
      pageSize,
      pageCount: Math.max(1, Math.ceil(total / pageSize)),
      priceBounds: first?.min && first.max ? { min: money(first.min), max: money(first.max) } : null,
    };
  }

  async detail(slug: string): Promise<StoreProductDetail> {
    const product = await this.prisma.tenant.product.findFirst({
      where: { slug, isPublished: true, status: 'ACTIVE' },
      select: { id: true, seoTitle: true, seoDescription: true, sectors: true, unit: true, photos: true, categoryId: true },
    });
    if (!product) throw new NotFoundException({ code: 'PRODUCT_NOT_FOUND', message: 'The product does not exist or is not published' });
    const [categories, brands] = await Promise.all([this.catalog.categoryIndex(), this.catalog.brandIndex()]);
    const stock = await this.prisma.$queryRaw<{ id: string; qty: number }[]>(Prisma.sql`
      SELECT p.id, COALESCE(s.qty, 0) AS qty FROM products p ${VISIBLE_STOCK} WHERE p.id = ${product.id}::uuid`);
    const [card] = await this.hydrate(stock, categories, brands);
    const byId = new Map(categories.rows.map((c) => [c.id, c]));
    const categoryPath: { slug: string; name: string }[] = [];
    for (let id: string | null | undefined = product.categoryId; id && categoryPath.length < 4; id = byId.get(id)?.parentId) {
      const row = byId.get(id);
      if (!row) break;
      categoryPath.unshift({ slug: categories.slugById.get(id) as string, name: row.name });
    }
    return {
      ...card,
      seoTitle: product.seoTitle,
      seoDescription: product.seoDescription,
      sectors: product.sectors,
      unit: product.unit,
      photos: this.photoList(product.photos).map(fileNameOfKey),
      categoryPath,
    };
  }

  /** Cards of the published products among `ids`, in that order, with the visible stock. */
  async cards(ids: readonly string[]): Promise<StoreProductCard[]> {
    if (!ids.length) return [];
    const stock = await this.prisma.$queryRaw<{ id: string; qty: number }[]>(Prisma.sql`
      SELECT p.id, COALESCE(s.qty, 0) AS qty FROM products p ${VISIBLE_STOCK}
      WHERE p.company_id = ${this.cls.get('companyId')}::uuid AND p.id = ANY(${[...ids]}::uuid[])
        AND p.is_published AND p.status = 'ACTIVE' AND p.slug IS NOT NULL`);
    const qty = new Map(stock.map((r) => [r.id, r.qty]));
    return this.cardsForRows(ids.filter((id) => qty.has(id)).map((id) => ({ id, qty: qty.get(id) as number })));
  }

  /** Cards of rows already known to be published, in that order. `qty` is the `VISIBLE_STOCK` of each. */
  async cardsForRows(rows: { id: string; qty: number }[]): Promise<StoreProductCard[]> {
    if (!rows.length) return [];
    const [categories, brands] = await Promise.all([this.catalog.categoryIndex(), this.catalog.brandIndex()]);
    return this.hydrate(rows, categories, brands);
  }

  /** Whether a published product of this company uses the stored photo, so the public file endpoint never serves a draft's image. */
  async isPublishedPhoto(file: string): Promise<boolean> {
    const companyId = this.cls.get('companyId');
    const hit = await this.prisma.tenant.product.findFirst({
      where: { isPublished: true, status: 'ACTIVE', photos: { array_contains: `${companyId}/photo/${file}` } },
      select: { id: true },
    });
    return Boolean(hit);
  }

  private photoList(photos: Prisma.JsonValue): string[] {
    return Array.isArray(photos) ? photos.filter((p): p is string => typeof p === 'string') : [];
  }

  private async count(filters: Filters): Promise<number> {
    const [row] = await this.prisma.$queryRaw<{ n: number }[]>(Prisma.sql`
      SELECT count(*)::int AS n FROM products p
      LEFT JOIN product_dimensions d ON d.product_id = p.id
      ${VISIBLE_STOCK}
      WHERE ${this.where(filters, true)}`);
    return row?.n ?? 0;
  }

  /** The rows of a page, in the order the SQL gave, with names and the visible stock. */
  private async hydrate(
    rows: { id: string; qty: number }[],
    categories: Awaited<ReturnType<StoreCatalogService['categoryIndex']>>,
    brands: Awaited<ReturnType<StoreCatalogService['brandIndex']>>,
  ): Promise<StoreProductCard[]> {
    if (!rows.length) return [];
    const products = await this.prisma.tenant.product.findMany({
      where: { id: { in: rows.map((r) => r.id) } },
      select: {
        id: true,
        slug: true,
        manufacturerCode: true,
        name: true,
        brandId: true,
        categoryId: true,
        salePrice: true,
        photos: true,
        featured: true,
        country: { select: { code: true, name: true } },
        brand: { select: { country: { select: { code: true, name: true } } } },
        dimensions: { select: { innerDiameter: true, outerDiameter: true, width: true } },
      },
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    const categoryName = new Map(categories.rows.map((c) => [c.id, c.name]));
    const brandName = new Map(brands.rows.map((b) => [b.id, b.name]));
    const cards: StoreProductCard[] = [];
    for (const row of rows) {
      const p = byId.get(row.id);
      if (!p?.slug) continue;
      const dims = p.dimensions;
      cards.push({
        id: p.id,
        slug: p.slug,
        code: p.manufacturerCode,
        name: p.name,
        brand: { slug: brands.slugById.get(p.brandId) as string, name: brandName.get(p.brandId) as string },
        category: { slug: categories.slugById.get(p.categoryId) as string, name: categoryName.get(p.categoryId) as string },
        country: p.country ?? p.brand.country,
        price: money(p.salePrice),
        photo: this.photoList(p.photos).map(fileNameOfKey)[0] ?? null,
        stock: { quantity: row.qty, level: storeStockLevel(row.qty) },
        featured: p.featured,
        dimensions: dims
          ? {
              d: dims.innerDiameter ? Number(dims.innerDiameter) : null,
              D: dims.outerDiameter ? Number(dims.outerDiameter) : null,
              B: dims.width ? Number(dims.width) : null,
            }
          : null,
      });
    }
    return cards;
  }

  /** Resolves the slugs of the query to ids once. An unknown slug becomes an empty list, which matches nothing. */
  private async filters(
    query: StoreProductQuery,
    categories: Awaited<ReturnType<StoreCatalogService['categoryIndex']>>,
    brands: Awaited<ReturnType<StoreCatalogService['brandIndex']>>,
  ): Promise<Filters> {
    const sectorNames = new Map(STORE_SECTOR_NAMES.map((n) => [slugify(n), n as string]));
    return {
      companyId: this.cls.get('companyId') as string,
      categoryIds: query.category ? categories.withChildren(query.category) : null,
      brandIds: query.brand ? csv(query.brand).flatMap((s) => brands.idBySlug.get(s) ?? []) : null,
      sectors: query.sector ? csv(query.sector).flatMap((s) => sectorNames.get(s) ?? []) : null,
      d: query.d,
      D: query.D,
      B: query.B,
      inStock: query.inStock === true,
      priceMin: query.priceMin,
      priceMax: query.priceMax,
    };
  }

  /** `withPrice = false` leaves the price bounds out: the slider range is the one of the rest of the filters. */
  private where(f: Filters, withPrice: boolean): Prisma.Sql {
    const conditions: Prisma.Sql[] = [Prisma.sql`p.company_id = ${f.companyId}::uuid`, Prisma.sql`p.is_published`, Prisma.sql`p.status = 'ACTIVE'`, Prisma.sql`p.slug IS NOT NULL`];
    if (f.categoryIds) conditions.push(Prisma.sql`p.category_id = ANY(${f.categoryIds}::uuid[])`);
    if (f.brandIds) conditions.push(Prisma.sql`p.brand_id = ANY(${f.brandIds}::uuid[])`);
    if (f.sectors) conditions.push(Prisma.sql`p.sectors && ${f.sectors}::text[]`);
    const measures: [string, number | undefined][] = [
      ['inner_diameter', f.d],
      ['outer_diameter', f.D],
      ['width', f.B],
    ];
    for (const [column, value] of measures) {
      if (value === undefined) continue;
      conditions.push(Prisma.sql`d.${Prisma.raw(column)} BETWEEN ${value - MEASURE_TOLERANCE} AND ${value + MEASURE_TOLERANCE}`);
    }
    if (f.inStock) conditions.push(Prisma.sql`COALESCE(s.qty, 0) > 0`);
    if (withPrice && f.priceMin !== undefined) conditions.push(Prisma.sql`p.sale_price >= ${f.priceMin}`);
    if (withPrice && f.priceMax !== undefined) conditions.push(Prisma.sql`p.sale_price <= ${f.priceMax}`);
    return Prisma.join(conditions, ' AND ');
  }
}

interface Filters {
  companyId: string;
  categoryIds: string[] | null;
  brandIds: string[] | null;
  sectors: string[] | null;
  d?: number;
  D?: number;
  B?: number;
  inStock: boolean;
  priceMin?: number;
  priceMax?: number;
}
