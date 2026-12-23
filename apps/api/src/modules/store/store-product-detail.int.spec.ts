/**
 * Integration test of the product page (S3, HU-WEB-04) against the real Postgres (DATABASE_URL). Creates two throw-away companies and
 * removes them at the end.
 */
import { NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { tenantExtension } from '../../common/prisma/tenant.extension';
import { CompaniesService } from '../tenancy/companies.service';
import { StoreCatalogService } from './store-catalog.service';
import { StoreProductDetailService } from './store-product-detail.service';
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
const pages = new StoreProductDetailService(prisma, cls, products);
const guard = new StoreTenantGuard(cls, companies);

const slugs = { a: `pd-a-${run}`, b: `pd-b-${run}` };
const companyIds: Record<'a' | 'b', string> = { a: '', b: '' };
const ids: Record<string, string> = {};

async function setup(key: 'a' | 'b') {
  const company = await base.company.create({ data: { slug: slugs[key], legalName: key, tradeName: key, nit: `PD${key}${run}`.slice(0, 20) } });
  const companyId = company.id;
  companyIds[key] = companyId;
  const skf = await base.brand.create({ data: { companyId, name: 'SKF' } });
  const nsk = await base.brand.create({ data: { companyId, name: 'NSK' } });
  const root = await base.category.create({ data: { companyId, name: 'Rodamientos', icon: 'bearing' } });
  const leaf = await base.category.create({ data: { companyId, name: 'Rígidos', icon: 'bearing', parentId: root.id } });
  const definitions = [
    { key: 'seal', label: 'Protección / sello' },
    { key: 'tariffCode', label: 'Partida arancelaria' },
    { key: 'supplierName', label: 'Proveedor' },
  ];
  for (const [sortOrder, d] of definitions.entries()) {
    await base.attributeDefinition.create({ data: { companyId, categoryId: leaf.id, type: 'TEXT', step: 3, sortOrder, ...d } });
  }

  const branches: { branch: { id: string }; warehouse: { id: string } }[] = [];
  for (const [code, name, visible] of [[0, 'Central', true], [1, 'Sur', true], [2, 'Depósito interno', false]] as const) {
    const branch = await base.branch.create({ data: { companyId, code, name, city: 'Cochabamba' } });
    if (!visible) await base.storeBranchProfile.create({ data: { companyId, branchId: branch.id, isVisible: false } });
    const warehouse = await base.warehouse.create({ data: { companyId, branchId: branch.id, code: `W${code}`, name, visibleInStore: true } });
    branches.push({ branch, warehouse });
  }
  const offStore = await base.warehouse.create({ data: { companyId, branchId: branches[0].branch.id, code: 'OFF', name: 'Merma', visibleInStore: false } });

  const make = async (sku: string, opts: Partial<{ published: boolean; brandId: string; d: number; datasheet: boolean; cap: number; stock: number[] }> = {}) => {
    const product = await base.product.create({
      data: {
        companyId,
        sku: `${sku}-${key}`,
        manufacturerCode: `${sku}-${key}`,
        brandId: opts.brandId ?? skf.id,
        categoryId: leaf.id,
        name: `Rodamiento ${sku}`,
        slug: `${sku}-${key}`.toLowerCase(),
        salePrice: '20.00',
        cost: '6.0000',
        supplierName: 'Proveedor SECRETO',
        tariffCode: '8482.10',
        attributes: { seal: sku === 'EQ1' ? '2Z' : '2RS', tariffCode: '8482.10', supplierName: 'Proveedor SECRETO', cost: '6' },
        isPublished: opts.published ?? true,
        storeStockCap: opts.cap ?? null,
        datasheetUrl: opts.datasheet ? `${companyId}/datasheet/${sku}-${key}_v1.pdf` : null,
      },
    });
    await base.productDimension.create({ data: { companyId, productId: product.id, innerDiameter: opts.d ?? 25, outerDiameter: 52, width: 15, weight: 0.13 } });
    for (const [i, quantity] of (opts.stock ?? []).entries()) {
      await base.stockLevel.create({ data: { companyId, productId: product.id, warehouseId: branches[i].warehouse.id, quantity } });
    }
    ids[`${sku}-${key}`] = product.id;
    return product;
  };

  const main = await make('MAIN', { datasheet: true, stock: [10, 6] });
  await base.stockLevel.create({ data: { companyId, productId: main.id, warehouseId: offStore.id, quantity: 50 } });
  await base.stockLevel.update({ where: { productId_warehouseId: { productId: main.id, warehouseId: branches[0].warehouse.id } }, data: { reserved: 4 } });
  await make('EQ0', { brandId: nsk.id });
  await make('EQ1', { brandId: nsk.id, stock: [3] });
  await make('SUB', { d: 30, stock: [1] });
  await make('WRONG', { d: 30, stock: [1] });
  await make('PEND', { stock: [1] });
  await make('HIDDEN', { published: false, datasheet: true, stock: [1] });
  await make('REL', { stock: [2] });

  const link = async (other: string, extra: { approved?: boolean; substitute?: boolean } = {}) => {
    const [productAId, productBId] = [main.id, ids[`${other}-${key}`]].sort();
    await base.equivalence.create({
      data: { companyId, productAId, productBId, approvedAt: extra.approved === false ? null : new Date(), substitute: extra.substitute ?? false, notes: 'NOTA INTERNA' },
    });
  };
  await link('EQ0');
  await link('EQ1');
  await link('SUB', { substitute: true });
  await link('WRONG');
  await link('PEND', { approved: false });
  await link('HIDDEN');
}

async function request(key: 'a' | 'b') {
  store.set('companySlug', slugs[key]);
  store.set('companyId', null);
  await guard.canActivate();
}

beforeAll(async () => {
  await setup('a');
  await setup('b');
});

afterAll(async () => {
  for (const companyId of Object.values(companyIds).filter(Boolean)) {
    const where = { companyId };
    await base.equivalence.deleteMany({ where });
    await base.stockLevel.deleteMany({ where });
    await base.productDimension.deleteMany({ where });
    await base.product.deleteMany({ where });
    await base.attributeDefinition.deleteMany({ where });
    await base.warehouse.deleteMany({ where });
    await base.storeBranchProfile.deleteMany({ where });
    await base.branch.deleteMany({ where });
    await base.category.deleteMany({ where: { companyId, parentId: { not: null } } });
    await base.category.deleteMany({ where });
    await base.brand.deleteMany({ where });
    await base.company.delete({ where: { id: companyId } });
  }
  await base.$disconnect();
});

describe('StoreProductDetailService', () => {
  beforeEach(() => request('a'));

  it('answers the public fields only: no cost, supplier, tariff or seller notes', async () => {
    const page = await pages.page('main-a');
    expect(Object.keys(page).sort()).toEqual([
      'branches', 'brand', 'category', 'categoryPath', 'code', 'country', 'datasheet', 'dimensions', 'equivalents', 'featured', 'id', 'name',
      'photo', 'photos', 'price', 'related', 'sectors', 'seoDescription', 'seoTitle', 'sku', 'slug', 'specs', 'stock', 'unit', 'weight',
    ]);
    for (const item of page.equivalents) expect(Object.keys(item).sort()).toEqual(['differences', 'kind', 'product']);
    for (const branch of page.branches) expect(Object.keys(branch).sort()).toEqual(['branchId', 'city', 'level', 'name', 'quantity']);
    expect(page.specs).toEqual([{ key: 'seal', label: 'Protección / sello', value: '2RS' }]);
    expect(page.weight).toBe('0.13');
    expect(JSON.stringify(page)).not.toMatch(/SECRETO|8482|NOTA INTERNA|cost|6\.0000|supplier|tariff/i);
  });

  it('gives the stock of each website branch from store warehouses, without reservations or hidden branches', async () => {
    const page = await pages.page('main-a');
    expect(page.stock.quantity).toBe(12);
    expect(page.branches.map((b) => [b.name, b.quantity, b.level])).toEqual([
      ['Central', 6, 'in_stock'],
      ['Sur', 6, 'in_stock'],
    ]);
  });

  it('never shows more than the cap across the branches', async () => {
    await base.product.update({ where: { id: ids['MAIN-a'] }, data: { storeStockCap: 3 } });
    try {
      const page = await pages.page('main-a');
      expect(page.stock.quantity).toBe(3);
      expect(page.branches.map((b) => b.quantity)).toEqual([2, 1]);
      await base.product.update({ where: { id: ids['MAIN-a'] }, data: { storeStockCap: 1 } });
      const one = await pages.page('main-a');
      expect(one.branches.map((b) => [b.quantity, b.level])).toEqual([[1, 'low'], [0, 'ask']]);
      await base.product.update({ where: { id: ids['MAIN-a'] }, data: { storeStockCap: 0 } });
      expect((await pages.page('main-a')).branches.map((b) => b.level)).toEqual(['out', 'out']);
    } finally {
      await base.product.update({ where: { id: ids['MAIN-a'] }, data: { storeStockCap: null } });
    }
  });

  it('offers only approved links to published products, with stock first and the substitute told apart', async () => {
    const { equivalents } = await pages.page('main-a');
    expect(equivalents.map((e) => [e.product.code, e.kind])).toEqual([
      ['EQ1-a', 'equivalent'],
      ['SUB-a', 'substitute'],
      ['EQ0-a', 'equivalent'],
    ]);
    expect(equivalents[0].differences).toEqual([
      { label: 'Marca', source: 'SKF', other: 'NSK' },
      { label: 'Protección / sello', source: '2RS', other: '2Z' },
    ]);
    expect(equivalents[1].differences).toEqual([{ label: 'd', source: '25 mm', other: '30 mm' }]);
  });

  it('lists related products of the category without the product, its equivalents or hidden ones', async () => {
    const page = await pages.page('main-a');
    const offered = page.equivalents.map((e) => e.product.code);
    expect(page.related.length).toBeGreaterThan(0);
    for (const card of page.related) {
      expect(['MAIN-a', 'HIDDEN-a', ...offered]).not.toContain(card.code);
      expect(card.code.endsWith('-a')).toBe(true);
    }
  });

  it('answers 404 for a hidden product and for the other company', async () => {
    await expect(pages.page('hidden-a')).rejects.toBeInstanceOf(NotFoundException);
    await expect(pages.page('main-b')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('serves only the datasheet of a published product of the company', async () => {
    expect((await pages.page('main-a')).datasheet).toBe('MAIN-a_v1.pdf');
    await expect(pages.isPublishedDatasheet('MAIN-a_v1.pdf')).resolves.toBe(true);
    await expect(pages.isPublishedDatasheet('HIDDEN-a_v1.pdf')).resolves.toBe(false);
    await expect(pages.isPublishedDatasheet('MAIN-b_v1.pdf')).resolves.toBe(false);
  });
});
