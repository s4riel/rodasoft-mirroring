import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { RecordStatus } from '@prisma/client';
import { CacheService } from '../../common/cache/cache.service';
import { LayeredCache } from '../../common/cache/layered-cache';
import { PrismaService } from '../../common/prisma/prisma.service';

@Injectable()
export class CompaniesService {
  private readonly cache;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() cacheService?: CacheService,
  ) {
    const options = { name: 'company-id-by-slug', ttlMs: 60_000, maxEntries: 1_000 };
    this.cache = cacheService ? cacheService.create<string>(options) : new LayeredCache<string>(options);
  }

  /** slug → id, cached for 60 s in the process and in Redis (companies almost never change). */
  async idBySlug(slug: string): Promise<string> {
    return this.cache.get(slug, async () => {
      const company = await this.prisma.company.findFirst({
        where: { slug, status: RecordStatus.ACTIVE },
        select: { id: true },
      });
      if (!company) throw new NotFoundException({ code: 'COMPANY_NOT_FOUND', message: `Company "${slug}" does not exist` });
      return company.id;
    });
  }

  /** Drops a slug (or all of them) after a company changes status or slug. */
  invalidateSlug(slug?: string) {
    void this.cache.invalidate(slug);
  }

  /** Public data to paint the sign-in screen (BC-01, BC-01d). */
  async getPublic(slug: string) {
    const c = await this.prisma.company.findFirst({
      where: { slug, status: RecordStatus.ACTIVE },
      select: { slug: true, tradeName: true, brand: true },
    });
    if (!c) throw new NotFoundException({ code: 'COMPANY_NOT_FOUND', message: `Company "${slug}" does not exist` });
    return c;
  }
}
