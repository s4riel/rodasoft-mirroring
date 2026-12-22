import { Injectable } from '@nestjs/common';
import { RecordStatus } from '@prisma/client';
import type { StoreCategory, StorePing } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../common/cls';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CompaniesService } from '../tenancy/companies.service';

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

  /** Active categories with at least one published, active product in them or in a child category. */
  async categories(): Promise<StoreCategory[]> {
    const [categories, counts] = await Promise.all([
      this.prisma.tenant.category.findMany({
        where: { status: RecordStatus.ACTIVE },
        select: { id: true, name: true, parentId: true, icon: true, sortOrder: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.tenant.product.groupBy({
        by: ['categoryId'],
        where: { isPublished: true, status: 'ACTIVE' },
        _count: { _all: true },
      }),
    ]);
    const own = new Map(counts.map((c) => [c.categoryId, c._count._all]));
    const byId = new Map(categories.map((c) => [c.id, c]));
    const total = new Map<string, number>();
    // a product counts for its category and for every ancestor
    for (const [categoryId, n] of own) {
      const seen = new Set<string>();
      for (let id: string | null | undefined = categoryId; id && !seen.has(id); id = byId.get(id)?.parentId) {
        seen.add(id);
        total.set(id, (total.get(id) ?? 0) + n);
      }
    }
    return categories
      .filter((c) => (total.get(c.id) ?? 0) > 0)
      .map((c) => ({ id: c.id, name: c.name, parentId: c.parentId, icon: c.icon, productCount: total.get(c.id) ?? 0 }));
  }
}
