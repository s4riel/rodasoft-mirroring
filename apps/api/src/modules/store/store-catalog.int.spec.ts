/**
 * Integration test of the public store endpoints (S0) against the real Postgres (DATABASE_URL).
 * Creates two throw-away companies and removes them at the end, so it is safe to run against the dev database.
 */
import { NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { tenantExtension } from '../../common/prisma/tenant.extension';
import { CompaniesService } from '../tenancy/companies.service';
import { StoreCatalogService } from './store-catalog.service';
import { StoreTenantGuard } from './store-tenant.guard';

const run = randomUUID().slice(0, 8);
const store = new Map<string, string | null>([['companyId', null], ['companySlug', null]]);

class TestPrisma extends PrismaClient {
  readonly tenant = this.$extends(tenantExtension(() => store.get('companyId') ?? null));
}
const base = new TestPrisma();
const prisma = base as unknown as PrismaService;
const cls = { get: (k: string) => store.get(k) ?? null, set: (k: string, v: string | null) => void store.set(k, v) } as never;
const companies = new CompaniesService(prisma);
const catalog = new StoreCatalogService(prisma, cls, companies);
const guard = new StoreTenantGuard(cls, companies);

const slugs = { a: `st-a-${run}`, b: `st-b-${run}` };
const ids: Record<string, { companyId: string; root: string; child: string; empty: string }> = {};

async function setup(key: 'a' | 'b') {
  const company = await base.company.create({
    data: { slug: slugs[key], legalName: key, tradeName: key, nit: `ST${key}${run}`.slice(0, 20) },
  });
  const companyId = company.id;
  const brand = await base.brand.create({ data: { companyId, name: 'SKF' } });
  const root = await base.category.create({ data: { companyId, name: 'Rodamientos' } });
  const child = await base.category.create({ data: { companyId, name: 'Rígidos', parentId: root.id } });
  const empty = await base.category.create({ data: { companyId, name: 'Sin publicar' } });
  const product = (sku: string, extra: object) =>
    base.product.create({
      data: { companyId, sku, slug: sku.toLowerCase(), manufacturerCode: sku, brandId: brand.id, categoryId: child.id, name: sku, salePrice: '10.00', cost: '6.0000', ...extra },
    });
  await product(`P1-${key}`, { isPublished: true });
  await product(`P2-${key}`, { isPublished: true });
  await product(`P3-${key}`, { isPublished: false });
  await product(`P4-${key}`, { isPublished: true, status: 'INACTIVE' });
  await base.product.create({
    data: { companyId, sku: `P5-${key}`, manufacturerCode: `P5-${key}`, brandId: brand.id, categoryId: empty.id, name: 'x', salePrice: '1.00' },
  });
  ids[key] = { companyId, root: root.id, child: child.id, empty: empty.id };
}

const asRequest = (slug: string | null) => {
  store.set('companySlug', slug);
  store.set('companyId', null);
};

beforeAll(async () => {
  await setup('a');
  await setup('b');
});

afterAll(async () => {
  for (const key of ['a', 'b'] as const) {
    const companyId = ids[key]?.companyId;
    if (!companyId) continue;
    await base.product.deleteMany({ where: { companyId } });
    await base.category.deleteMany({ where: { companyId, parentId: { not: null } } });
    await base.category.deleteMany({ where: { companyId } });
    await base.brand.deleteMany({ where: { companyId } });
    await base.company.delete({ where: { id: companyId } });
  }
  await base.$disconnect();
});

describe('StoreTenantGuard', () => {
  it('sets the company of the slug the request named', async () => {
    asRequest(slugs.a);
    await expect(guard.canActivate()).resolves.toBe(true);
    expect(store.get('companyId')).toBe(ids['a'].companyId);
  });

  it('answers 404 for an unknown company', async () => {
    asRequest(`nope-${run}`);
    await expect(guard.canActivate()).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('StoreCatalogService', () => {
  it('ping names the company and brand', async () => {
    asRequest(slugs.a);
    await guard.canActivate();
    await expect(catalog.ping()).resolves.toEqual({ status: 'ok', company: slugs.a, brand: 'rodalaser' });
  });

  it('categories counts only published ACTIVE products, rolls them up to the parent and hides empty ones', async () => {
    asRequest(slugs.a);
    await guard.canActivate();
    const result = await catalog.categories();
    expect(result.map((c) => [c.name, c.productCount, c.parentId]).sort()).toEqual([
      ['Rodamientos', 2, null],
      ['Rígidos', 2, ids['a'].root],
    ]);
  });

  it('does not leak the other company and exposes no cost field', async () => {
    asRequest(slugs.b);
    await guard.canActivate();
    const result = await catalog.categories();
    expect(result.every((c) => [ids['b'].root, ids['b'].child].includes(c.id))).toBe(true);
    for (const c of result) expect(Object.keys(c).sort()).toEqual(['icon', 'id', 'name', 'parentId', 'productCount']);
  });
});
