import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { slugify, STORE_SECTOR_NAMES, type StoreBrand, type StoreCategory, type StorePing, type StoreSector } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../common/cls';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CompaniesService } from '../tenancy/companies.service';
import { uniqueSlugs } from './store-slugs';

/** Categories of the company with their URL keys; the tree has two levels (a root and its sub-categories). */
export interface CategoryIndex {
  rows: { id: string; name: string; parentId: string | null; icon: string; sortOrder: number; active: boolean }[];
  slugById: Map<string, string>;
  idBySlug: Map<string, string>;
  /** the category and its children, by slug */
  withChildren(slug: string): string[];
}

/** Public read side of the store. Every select lists its fields: costs, suppliers and tariff codes never leave the API. */
@Injectable()
export class StoreCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly companies: CompaniesService,
  ) {}

  async ping(): Promise<StorePing> {
    const slug = this.cls.get('companySlug') ?? '';
    const company = await this.companies.getPublic(slug);
    return { status: 'ok', company: company.slug, brand: company.brand as StorePing['brand'] };
  }

  /** Every category of the company (any status, so the URL keys stay put) with its slug. */
  async categoryIndex(): Promise<CategoryIndex> {
    const rows = (
      await this.prisma.tenant.category.findMany({
        select: { id: true, name: true, parentId: true, icon: true, sortOrder: true, status: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      })
    ).map((c) => ({ id: c.id, name: c.name, parentId: c.parentId, icon: c.icon, sortOrder: c.sortOrder, active: c.status === 'ACTIVE' }));
    const slugById = uniqueSlugs(rows, (c) => c.name, 'categoria');
    const idBySlug = new Map([...slugById].map(([id, slug]) => [slug, id]));
    return {
      rows,
      slugById,
      idBySlug,
      withChildren: (slug) => {
        const id = idBySlug.get(slug);
        return id ? [id, ...rows.filter((c) => c.parentId === id).map((c) => c.id)] : [];
      },
    };
  }

  /** Active categories with at least one published, active product in them or in a child category. */
  async categories(): Promise<StoreCategory[]> {
    const [index, counts] = await Promise.all([
      this.categoryIndex(),
      this.prisma.tenant.product.groupBy({
        by: ['categoryId'],
        where: { isPublished: true, status: 'ACTIVE' },
        _count: { _all: true },
      }),
    ]);
    const own = new Map(counts.map((c) => [c.categoryId, c._count._all]));
    const byId = new Map(index.rows.map((c) => [c.id, c]));
    const total = new Map<string, number>();
    // a product counts for its category and for every ancestor
    for (const [categoryId, n] of own) {
      const seen = new Set<string>();
      for (let id: string | null | undefined = categoryId; id && !seen.has(id); id = byId.get(id)?.parentId) {
        seen.add(id);
        total.set(id, (total.get(id) ?? 0) + n);
      }
    }
    return index.rows
      .filter((c) => c.active && (total.get(c.id) ?? 0) > 0)
      .map((c) => ({
        id: c.id,
        name: c.name,
        slug: index.slugById.get(c.id) as string,
        parentId: c.parentId,
        icon: c.icon,
        productCount: total.get(c.id) ?? 0,
      }));
  }

  /** Every brand of the company with its URL key; the order is stable (name, id). */
  async brandIndex() {
    const rows = await this.prisma.tenant.brand.findMany({
      select: { id: true, name: true, logoUrl: true, status: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    const slugById = uniqueSlugs(rows, (b) => b.name, 'marca');
    return { rows, slugById, idBySlug: new Map([...slugById].map(([id, slug]) => [slug, id])) };
  }

  /** Active brands with at least one published, active product. */
  async brands(): Promise<StoreBrand[]> {
    const [index, counts] = await Promise.all([
      this.brandIndex(),
      this.prisma.tenant.product.groupBy({ by: ['brandId'], where: { isPublished: true, status: 'ACTIVE' }, _count: { _all: true } }),
    ]);
    const own = new Map(counts.map((c) => [c.brandId, c._count._all]));
    return index.rows
      .filter((b) => b.status === 'ACTIVE' && (own.get(b.id) ?? 0) > 0)
      .map((b) => ({ slug: index.slugById.get(b.id) as string, name: b.name, logoUrl: b.logoUrl, productCount: own.get(b.id) ?? 0 }));
  }

  /** The sectors of the ERP wizard with the published, active products tagged with each (all five are listed, even with 0). */
  async sectors(): Promise<StoreSector[]> {
    const companyId = this.cls.get('companyId');
    const rows = await this.prisma.$queryRaw<{ sector: string; n: number }[]>(Prisma.sql`
      SELECT s AS sector, count(*)::int AS n
      FROM products p, unnest(p.sectors) AS s
      WHERE p.company_id = ${companyId}::uuid AND p.is_published AND p.status = 'ACTIVE'
      GROUP BY s`);
    const counts = new Map(rows.map((r) => [r.sector, r.n]));
    return STORE_SECTOR_NAMES.map((name) => ({ slug: slugify(name), name, productCount: counts.get(name) ?? 0 }));
  }
}
