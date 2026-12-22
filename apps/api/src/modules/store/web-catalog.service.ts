import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  clampStorePage,
  productSlug,
  type WebCatalogBulkResponse,
  type WebCatalogItem,
  type WebCatalogListResponse,
  type WebCatalogUpdateRequest,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../common/audit/audit.service';
import type { AppClsStore } from '../../common/cls';
import { OutboxService } from '../../common/outbox/outbox.service';
import { PrismaService, type TenantTransaction } from '../../common/prisma/prisma.service';
import { StoreCatalogService } from './store-catalog.service';
import { money } from './store-slugs';
import { WEB_CATALOG_PAGE_SIZE_MAX, type WebCatalogBulkDto, type WebCatalogQueryDto } from './web-catalog.dto';

const DEFAULT_PAGE_SIZE = 25;

/** Columns the ERP screen reads. Cost never appears here. */
const SELECT = {
  id: true,
  sku: true,
  manufacturerCode: true,
  name: true,
  salePrice: true,
  status: true,
  isPublished: true,
  featured: true,
  slug: true,
  seoTitle: true,
  seoDescription: true,
  storeStockCap: true,
  brand: { select: { name: true } },
  category: { select: { name: true } },
} as const satisfies Prisma.ProductSelect;

type Row = Prisma.ProductGetPayload<{ select: typeof SELECT }>;

/**
 * HU-TIE-02: what Management shows in the online store. Publishing needs an ACTIVE product with a slug (a missing slug is built from the
 * name and SKU); the visible stock is the available stock of the warehouses enabled for the store under an optional manual cap.
 * Every change is audited and queues an outbox event.
 */
@Injectable()
export class WebCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly catalog: StoreCatalogService,
  ) {}

  async list(query: WebCatalogQueryDto): Promise<WebCatalogListResponse> {
    const page = clampStorePage(query.page);
    const pageSize = Math.min(query.pageSize ?? DEFAULT_PAGE_SIZE, WEB_CATALOG_PAGE_SIZE_MAX);
    const where = await this.where(query);
    const base: Prisma.ProductWhereInput = { status: { in: ['ACTIVE', 'INACTIVE'] } };

    const [total, rows, all, published, featured] = await Promise.all([
      this.prisma.tenant.product.count({ where }),
      this.prisma.tenant.product.findMany({
        where,
        select: SELECT,
        orderBy: [{ isPublished: 'desc' }, { name: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.tenant.product.count({ where: base }),
      this.prisma.tenant.product.count({ where: { ...base, isPublished: true } }),
      this.prisma.tenant.product.count({ where: { ...base, featured: true } }),
    ]);
    const stock = await this.availableStock(rows.map((r) => r.id));
    return {
      items: rows.map((r) => this.toItem(r, stock.get(r.id) ?? 0)),
      total,
      page,
      pageSize,
      counts: { all, published, hidden: all - published, featured },
    };
  }

  async update(id: string, dto: WebCatalogUpdateRequest): Promise<WebCatalogItem> {
    try {
      const row = await this.prisma.tenant.$transaction(async (tx) => {
        const before = await tx.product.findFirst({ where: { id }, select: SELECT });
        if (!before) throw new NotFoundException({ code: 'PRODUCT_NOT_FOUND', message: 'The product does not exist' });
        const data = this.changes(before, dto);
        const after = await tx.product.update({ where: { id }, data, select: SELECT });
        await this.record(tx, before, after);
        return after;
      });
      return this.toItem(row, (await this.availableStock([row.id])).get(row.id) ?? 0);
    } catch (err) {
      throw this.translate(err);
    }
  }

  /** Publish, hide or feature many products at once. Products that cannot be published are skipped and reported, the rest are applied. */
  async bulk(dto: WebCatalogBulkDto): Promise<WebCatalogBulkResponse> {
    const ids = [...new Set(dto.ids)];
    try {
      return await this.prisma.tenant.$transaction(async (tx) => {
        const rows = await tx.product.findMany({ where: { id: { in: ids } }, select: SELECT, orderBy: { id: 'asc' } });
        const found = new Map(rows.map((r) => [r.id, r]));
        const skipped: WebCatalogBulkResponse['skipped'] = ids.filter((id) => !found.has(id)).map((id) => ({ id, reason: 'NOT_FOUND' as const }));
        let updated = 0;
        for (const before of rows) {
          const patch: WebCatalogUpdateRequest =
            dto.action === 'publish' ? { isPublished: true } : dto.action === 'hide' ? { isPublished: false } : { featured: dto.action === 'feature' };
          if (dto.action === 'publish' && before.status !== 'ACTIVE') {
            skipped.push({ id: before.id, reason: 'NOT_ACTIVE' });
            continue;
          }
          const data = this.changes(before, patch);
          if (!Object.keys(data).length) continue;
          const after = await tx.product.update({ where: { id: before.id }, data, select: SELECT });
          await this.record(tx, before, after);
          updated++;
        }
        return { updated, skipped };
      });
    } catch (err) {
      throw this.translate(err);
    }
  }

  /** Only the fields that really change; publishing builds a missing slug. */
  private changes(before: Row, dto: WebCatalogUpdateRequest): Prisma.ProductUpdateInput {
    const data: Prisma.ProductUpdateInput = {};
    const publish = dto.isPublished ?? before.isPublished;
    if (dto.isPublished !== undefined && dto.isPublished !== before.isPublished) {
      if (dto.isPublished && before.status !== 'ACTIVE') {
        throw new UnprocessableEntityException({ code: 'PRODUCT_NOT_ACTIVE', message: 'Only an active product can be published' });
      }
      data.isPublished = dto.isPublished;
    }
    if (dto.featured !== undefined && dto.featured !== before.featured) data.featured = dto.featured;
    if (dto.slug !== undefined && dto.slug !== before.slug) data.slug = dto.slug;
    if (publish && !before.slug && data.slug === undefined) data.slug = productSlug(before.name, before.sku);
    if (dto.seoTitle !== undefined && dto.seoTitle !== before.seoTitle) data.seoTitle = dto.seoTitle;
    if (dto.seoDescription !== undefined && dto.seoDescription !== before.seoDescription) data.seoDescription = dto.seoDescription;
    if (dto.storeStockCap !== undefined && dto.storeStockCap !== before.storeStockCap) data.storeStockCap = dto.storeStockCap;
    const userId = this.cls.get('userId');
    if (Object.keys(data).length && userId) data.updatedBy = { connect: { id: userId } };
    return data;
  }

  private async record(tx: TenantTransaction, before: Row, after: Row): Promise<void> {
    const snapshot = (r: Row) => ({
      isPublished: r.isPublished,
      featured: r.featured,
      slug: r.slug,
      seoTitle: r.seoTitle,
      seoDescription: r.seoDescription,
      storeStockCap: r.storeStockCap,
    });
    await this.audit.log(
      { action: 'store.product.visibility', entity: 'Product', entityId: after.id, before: snapshot(before), after: snapshot(after) },
      tx as unknown as Prisma.TransactionClient,
    );
    await this.outbox.publish(
      'store.product.visibility-changed',
      { productId: after.id, isPublished: after.isPublished, featured: after.featured, userId: this.cls.get('userId') ?? null },
      { tx, companyId: this.cls.get('companyId') },
    );
  }

  private async where(query: WebCatalogQueryDto): Promise<Prisma.ProductWhereInput> {
    const and: Prisma.ProductWhereInput[] = [{ status: { in: ['ACTIVE', 'INACTIVE'] } }];
    if (query.search) {
      and.push({
        OR: [
          { manufacturerCode: { contains: query.search, mode: 'insensitive' } },
          { sku: { contains: query.search, mode: 'insensitive' } },
          { name: { contains: query.search, mode: 'insensitive' } },
        ],
      });
    }
    if (query.visibility === 'published') and.push({ isPublished: true });
    if (query.visibility === 'hidden') and.push({ isPublished: false });
    if (query.visibility === 'featured') and.push({ featured: true });
    if (query.brandId) and.push({ brandId: query.brandId });
    if (query.categoryId) {
      // a root category also takes its sub-categories
      const index = await this.catalog.categoryIndex();
      and.push({ categoryId: { in: [query.categoryId, ...index.rows.filter((c) => c.parentId === query.categoryId).map((c) => c.id)] } });
    }
    return { AND: and };
  }

  /** Available units (on hand - reserved) per product in the warehouses enabled for the store. */
  private async availableStock(ids: string[]): Promise<Map<string, number>> {
    if (!ids.length) return new Map();
    const rows = await this.prisma.$queryRaw<{ id: string; qty: number }[]>(Prisma.sql`
      SELECT sl.product_id AS id, COALESCE(SUM(GREATEST(sl.quantity - sl.reserved, 0)), 0)::int AS qty
      FROM stock_levels sl
      JOIN warehouses w ON w.id = sl.warehouse_id
      WHERE sl.product_id = ANY(${ids}::uuid[]) AND w.visible_in_store AND w.status = 'ACTIVE'
      GROUP BY sl.product_id`);
    return new Map(rows.map((r) => [r.id, r.qty]));
  }

  private toItem(r: Row, available: number): WebCatalogItem {
    return {
      id: r.id,
      sku: r.sku,
      code: r.manufacturerCode,
      name: r.name,
      brandName: r.brand.name,
      categoryName: r.category.name,
      salePrice: money(r.salePrice),
      status: r.status,
      isPublished: r.isPublished,
      featured: r.featured,
      slug: r.slug,
      seoTitle: r.seoTitle,
      seoDescription: r.seoDescription,
      storeStockCap: r.storeStockCap,
      availableStock: available,
      visibleStock: r.storeStockCap === null ? available : Math.min(available, r.storeStockCap),
    };
  }

  private translate(err: unknown): unknown {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return new ConflictException({ code: 'SLUG_TAKEN', message: 'Another product already uses this slug' });
    }
    return err;
  }
}
