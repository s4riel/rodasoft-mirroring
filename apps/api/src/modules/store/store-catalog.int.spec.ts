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
import { StoreProductsService } from './store-products.service';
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
const products = new StoreProductsService(prisma, cls, catalog);
const guard = new StoreTenantGuard(cls, companies);

const slugs = { a: `st-a-${run}`, b: `st-b-${run}` };
const ids: Record<string, { companyId: string; root: string; child: string; empty: string }> = {};

async function setup(key: 'a' | 'b') {
  const company = await base.company.create({
    data: { slug: slugs[key], legalName: key, tradeName: key, nit: `ST${key}${run}`.slice(0, 20) },
  });
  const companyId = company.id;
  const sweden = await base.country.create({ data: { companyId, code: 'SE', name: 'Suecia' } });
  const japan = await base.country.create({ data: { companyId, code: 'JP', name: 'Japón' } });
  const brand = await base.brand.create({ data: { companyId, name: 'SKF', countryId: sweden.id } });
  const root = await base.category.create({ data: { companyId, name: 'Rodamientos' } });
  const child = await base.category.create({ data: { companyId, name: 'Rígidos', parentId: root.id } });
  const empty = await base.category.create({ data: { companyId, name: 'Sin publicar' } });
  const branch = await base.branch.create({ data: { companyId, code: 0, name: 'Central' } });
  const open = await base.warehouse.create({ data: { companyId, branchId: branch.id, code: 'W1', name: 'Open', isMain: true, visibleInStore: true } });
  const closed = await base.warehouse.create({ data: { companyId, branchId: branch.id, code: 'W2', name: 'Closed', visibleInStore: false } });
  const product = (sku: string, extra: object) =>
    base.product.create({
      data: { companyId, sku, slug: sku.toLowerCase(), manufacturerCode: sku, brandId: brand.id, categoryId: child.id, name: sku, salePrice: '10.00', cost: '6.0000', ...extra },
    });
  const p1 = await product(`P1-${key}`, { isPublished: true, sectors: ['Minería'], featured: true, salePrice: '20.00' });
  const p2 = await product(`P2-${key}`, { isPublished: true, sectors: ['Industria', 'Minería'], storeStockCap: 3, countryId: japan.id });
  await product(`P3-${key}`, { isPublished: false });
  await product(`P4-${key}`, { isPublished: true, status: 'INACTIVE' });
  await base.productDimension.create({ data: { productId: p1.id, companyId, innerDiameter: '25', outerDiameter: '52', width: '15' } });
  await base.productDimension.create({ data: { productId: p2.id, companyId, innerDiameter: '30', outerDiameter: '62', width: '16' } });
  // P1: 10 on hand with 4 reserved in the store warehouse (6 visible) plus 50 in a warehouse the store does not use; P2 has 8 but a cap of 3
  await base.stockLevel.create({ data: { companyId, productId: p1.id, warehouseId: open.id, quantity: 10, reserved: 4 } });
  await base.stockLevel.create({ data: { companyId, productId: p1.id, warehouseId: closed.id, quantity: 50 } });
  await base.stockLevel.create({ data: { companyId, productId: p2.id, warehouseId: open.id, quantity: 8 } });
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
    await base.stockLevel.deleteMany({ where: { companyId } });
    await base.productDimension.deleteMany({ where: { companyId } });
    await base.product.deleteMany({ where: { companyId } });
    await base.warehouse.deleteMany({ where: { companyId } });
    await base.branch.deleteMany({ where: { companyId } });
    await base.category.deleteMany({ where: { companyId, parentId: { not: null } } });
    await base.category.deleteMany({ where: { companyId } });
    await base.brand.deleteMany({ where: { companyId } });
    await base.country.deleteMany({ where: { companyId } });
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
    for (const c of result) expect(Object.keys(c).sort()).toEqual(['icon', 'id', 'name', 'parentId', 'productCount', 'slug']);
  });
});

describe('StoreCatalogService brands, sectors and category slugs', () => {
  beforeEach(async () => {
    asRequest(slugs.a);
    await guard.canActivate();
  });

  it('gives each category a slug from its name and lists brands and sectors with their published counts', async () => {
    const categories = await catalog.categories();
    expect(categories.map((c) => c.slug).sort()).toEqual(['rigidos', 'rodamientos']);
    await expect(catalog.brands()).resolves.toEqual([{ slug: 'skf', name: 'SKF', logoUrl: null, productCount: 2 }]);
    const sectors = await catalog.sectors();
    expect(sectors.find((x) => x.slug === 'mineria')?.productCount).toBe(2);
    expect(sectors.find((x) => x.slug === 'industria')?.productCount).toBe(1);
    expect(sectors.find((x) => x.slug === 'agricola')?.productCount).toBe(0);
  });
});

describe('StoreProductsService', () => {
  beforeEach(async () => {
    asRequest(slugs.a);
    await guard.canActivate();
  });

  it('lists only published, ACTIVE products of the company with public fields and the visible stock', async () => {
    const list = await products.list({});
    expect(list.total).toBe(2);
    expect(list.items.map((i) => i.code)).toEqual(['P1-a', 'P2-a']);
    const [p1, p2] = list.items;
    // 6 = 10 on hand - 4 reserved in the store warehouse; the 50 of the other warehouse do not count
    expect(p1.stock).toEqual({ quantity: 6, level: 'in_stock' });
    // 8 available under a cap of 3
    expect(p2.stock).toEqual({ quantity: 3, level: 'low' });
    expect(p1.price).toBe('20.00');
    expect(p1.dimensions).toEqual({ d: 25, D: 52, B: 15 });
    expect(p1.brand).toEqual({ slug: 'skf', name: 'SKF' });
    // the industry is the brand's country unless the product has its own
    expect(p1.country).toEqual({ code: 'SE', name: 'Suecia' });
    expect(p2.country).toEqual({ code: 'JP', name: 'Japón' });
    for (const item of list.items) {
      expect(Object.keys(item).sort()).toEqual(['brand', 'category', 'code', 'country', 'dimensions', 'featured', 'id', 'name', 'photo', 'price', 'slug', 'stock']);
    }
    expect(JSON.stringify(list)).not.toMatch(/cost|6\.0000|supplier|tariff/i);
    expect(list.priceBounds).toEqual({ min: '10.00', max: '20.00' });
  });

  it('filters by category (with its children), brand, sector and measures, and they combine', async () => {
    expect((await products.list({ category: 'rodamientos' })).total).toBe(2);
    expect((await products.list({ category: 'rigidos' })).total).toBe(2);
    expect((await products.list({ category: 'sin-publicar' })).total).toBe(0);
    expect((await products.list({ category: 'does-not-exist' })).total).toBe(0);
    expect((await products.list({ brand: 'skf' })).total).toBe(2);
    expect((await products.list({ brand: 'nope' })).total).toBe(0);
    expect((await products.list({ sector: 'industria' })).items.map((i) => i.code)).toEqual(['P2-a']);
    expect((await products.list({ sector: 'mineria,industria' })).total).toBe(2);
    expect((await products.list({ d: 25 })).items.map((i) => i.code)).toEqual(['P1-a']);
    expect((await products.list({ d: 25.04, D: 52 })).total).toBe(1);
    expect((await products.list({ d: 25, D: 62 })).total).toBe(0);
    expect((await products.list({ sector: 'mineria', B: 16 })).items.map((i) => i.code)).toEqual(['P2-a']);
  });

  it('filters by stock and price, sorts and paginates', async () => {
    expect((await products.list({ inStock: true })).total).toBe(2);
    expect((await products.list({ priceMin: 15 })).items.map((i) => i.code)).toEqual(['P1-a']);
    expect((await products.list({ priceMax: 15 })).items.map((i) => i.code)).toEqual(['P2-a']);
    expect((await products.list({ sort: 'price_asc' })).items.map((i) => i.code)).toEqual(['P2-a', 'P1-a']);
    expect((await products.list({ sort: 'price_desc' })).items.map((i) => i.code)).toEqual(['P1-a', 'P2-a']);
    const second = await products.list({ page: 2, pageSize: 1, sort: 'name' });
    expect(second).toMatchObject({ total: 2, page: 2, pageSize: 1, pageCount: 2 });
    expect(second.items.map((i) => i.code)).toEqual(['P2-a']);
    expect(await products.list({ page: 9, pageSize: 1 })).toMatchObject({ total: 2, items: [] });
  });

  it('inStock leaves out a product whose visible stock is zero', async () => {
    await base.product.updateMany({ where: { companyId: ids['a'].companyId, sku: 'P2-a' }, data: { storeStockCap: 0 } });
    try {
      expect((await products.list({ inStock: true })).items.map((i) => i.code)).toEqual(['P1-a']);
      const all = await products.list({});
      expect(all.items.find((i) => i.code === 'P2-a')?.stock).toEqual({ quantity: 0, level: 'out' });
    } finally {
      await base.product.updateMany({ where: { companyId: ids['a'].companyId, sku: 'P2-a' }, data: { storeStockCap: 3 } });
    }
  });

  it('returns the detail of a published product with its category path and 404 for a hidden one', async () => {
    const detail = await products.detail('p1-a');
    expect(detail).toMatchObject({ code: 'P1-a', unit: 'UN', sectors: ['Minería'], stock: { quantity: 6 } });
    expect(detail.categoryPath.map((c) => c.slug)).toEqual(['rodamientos', 'rigidos']);
    await expect(products.detail('p3-a')).rejects.toBeInstanceOf(NotFoundException);
    await expect(products.detail('p4-a')).rejects.toBeInstanceOf(NotFoundException);
  });

  it("does not show another company's products", async () => {
    asRequest(slugs.b);
    await guard.canActivate();
    const list = await products.list({});
    expect(list.items.every((i) => i.code.endsWith('-b'))).toBe(true);
    await expect(products.detail('p1-a')).rejects.toBeInstanceOf(NotFoundException);
  });
});
