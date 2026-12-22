/**
 * Integration test of the ERP side of the online catalog (HU-TIE-02) against the real Postgres (DATABASE_URL): the list and its counts,
 * publishing rules, slug conflicts, the stock cap, bulk actions, audit and outbox, and tenant isolation.
 */
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../common/audit/audit.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { tenantExtension } from '../../common/prisma/tenant.extension';
import { CompaniesService } from '../tenancy/companies.service';
import { StoreCatalogService } from './store-catalog.service';
import { WebCatalogService } from './web-catalog.service';

const run = randomUUID().slice(0, 8);
let current: string | null = null;

class TestPrisma extends PrismaClient {
  readonly tenant = this.$extends(tenantExtension(() => current));
}
const base = new TestPrisma();
const prisma = base as unknown as PrismaService;
const cls = { get: (k: string) => (k === 'companyId' ? current : null) } as never;
const catalog = new StoreCatalogService(prisma, cls, new CompaniesService(prisma));
const service = new WebCatalogService(prisma, cls, new AuditService(prisma, cls), new OutboxService(prisma, cls), catalog);

async function codeOf(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (err) {
    return (err as { getResponse(): { code: string } }).getResponse().code;
  }
}

describe('WebCatalogService (integration, real Postgres)', () => {
  const companyIds: string[] = [];
  let companyId: string;
  let otherCompanyId: string;
  const product: Record<string, string> = {};

  async function setup(tag: string) {
    const company = await base.company.create({ data: { slug: `wc-${tag}-${run}`, legalName: tag, tradeName: tag, nit: `WC${tag}${run}`.slice(0, 20) } });
    companyIds.push(company.id);
    const brand = await base.brand.create({ data: { companyId: company.id, name: 'SKF' } });
    const category = await base.category.create({ data: { companyId: company.id, name: 'Rodamientos' } });
    const make = (sku: string, extra: object = {}) =>
      base.product.create({
        data: { companyId: company.id, sku, manufacturerCode: sku, brandId: brand.id, categoryId: category.id, name: `Rodamiento ${sku}`, salePrice: '10.00', cost: '6.0000', ...extra },
      });
    return { company, make, brand };
  }

  beforeAll(async () => {
    const a = await setup('a');
    companyId = a.company.id;
    product['draftless'] = (await a.make('A1')).id; // active, no slug
    product['other'] = (await a.make('A2', { slug: 'taken-slug' })).id;
    product['inactive'] = (await a.make('A3', { status: 'INACTIVE', slug: 'a3' })).id;
    product['draft'] = (await a.make('A4', { status: 'DRAFT' })).id;
    const branch = await base.branch.create({ data: { companyId, code: 0, name: 'Central' } });
    const open = await base.warehouse.create({ data: { companyId, branchId: branch.id, code: 'W1', name: 'Open', isMain: true } });
    const closed = await base.warehouse.create({ data: { companyId, branchId: branch.id, code: 'W2', name: 'Closed', visibleInStore: false } });
    await base.stockLevel.create({ data: { companyId, productId: product['draftless'], warehouseId: open.id, quantity: 9, reserved: 2 } });
    await base.stockLevel.create({ data: { companyId, productId: product['draftless'], warehouseId: closed.id, quantity: 100 } });
    const b = await setup('b');
    otherCompanyId = b.company.id;
    product['foreign'] = (await b.make('B1')).id;
  });

  afterAll(async () => {
    for (const id of companyIds) {
      await base.auditLog.deleteMany({ where: { companyId: id } });
      await base.outboxEvent.deleteMany({ where: { companyId: id } });
      await base.stockLevel.deleteMany({ where: { companyId: id } });
      await base.product.deleteMany({ where: { companyId: id } });
      await base.warehouse.deleteMany({ where: { companyId: id } });
      await base.branch.deleteMany({ where: { companyId: id } });
      await base.category.deleteMany({ where: { companyId: id } });
      await base.brand.deleteMany({ where: { companyId: id } });
      await base.company.delete({ where: { id } });
    }
    await base.$disconnect();
  });

  beforeEach(() => {
    current = companyId;
  });

  it('lists active and inactive products (not drafts) with counts and the stock of the store warehouses only', async () => {
    const list = await service.list({});
    expect(list.items.map((i) => i.sku).sort()).toEqual(['A1', 'A2', 'A3']);
    expect(list.counts).toEqual({ all: 3, published: 0, hidden: 3, featured: 0 });
    const a1 = list.items.find((i) => i.sku === 'A1');
    expect(a1).toMatchObject({ availableStock: 7, visibleStock: 7, storeStockCap: null, isPublished: false });
    expect(JSON.stringify(list)).not.toMatch(/6\.0000|"cost"/);
    expect((await service.list({ search: 'a2' })).items.map((i) => i.sku)).toEqual(['A2']);
  });

  it('publishes an active product, builds its missing slug, audits it and queues an event', async () => {
    const item = await service.update(product['draftless'], { isPublished: true, featured: true });
    expect(item).toMatchObject({ isPublished: true, featured: true, slug: 'rodamiento-a1-a1' });
    expect((await service.list({ visibility: 'published' })).items.map((i) => i.sku)).toEqual(['A1']);
    expect((await service.list({ visibility: 'featured' })).total).toBe(1);
    const audit = await base.auditLog.findFirst({ where: { companyId, action: 'store.product.visibility', entityId: product['draftless'] } });
    expect(audit?.after).toMatchObject({ isPublished: true, featured: true });
    expect(audit?.before).toMatchObject({ isPublished: false });
    expect(await base.outboxEvent.count({ where: { companyId, type: 'store.product.visibility-changed' } })).toBeGreaterThan(0);
  });

  it('caps the visible stock and removes the cap with null', async () => {
    const capped = await service.update(product['draftless'], { storeStockCap: 3 });
    expect(capped).toMatchObject({ availableStock: 7, visibleStock: 3, storeStockCap: 3 });
    const uncapped = await service.update(product['draftless'], { storeStockCap: null });
    expect(uncapped).toMatchObject({ visibleStock: 7, storeStockCap: null });
  });

  it('refuses to publish an inactive product and a slug another product uses', async () => {
    expect(await codeOf(service.update(product['inactive'], { isPublished: true }))).toBe('PRODUCT_NOT_ACTIVE');
    expect(await codeOf(service.update(product['draftless'], { slug: 'taken-slug' }))).toBe('SLUG_TAKEN');
    expect(await codeOf(service.update(randomUUID(), { featured: true }))).toBe('PRODUCT_NOT_FOUND');
  });

  it('saves a custom slug and the SEO texts, and clears them', async () => {
    const saved = await service.update(product['draftless'], { slug: 'mi-rodamiento', seoTitle: 'Titulo', seoDescription: 'Descripcion' });
    expect(saved).toMatchObject({ slug: 'mi-rodamiento', seoTitle: 'Titulo', seoDescription: 'Descripcion' });
    const cleared = await service.update(product['draftless'], { seoTitle: null, seoDescription: null });
    expect(cleared).toMatchObject({ seoTitle: null, seoDescription: null });
  });

  it('bulk publishes the active ones, reports the others and hides again', async () => {
    const result = await service.bulk({ ids: [product['draftless'], product['other'], product['inactive'], randomUUID()], action: 'publish' });
    expect(result.updated).toBe(1);
    expect(result.skipped.map((s) => s.reason).sort()).toEqual(['NOT_ACTIVE', 'NOT_FOUND']);
    expect((await service.list({})).counts.published).toBe(2);
    const hidden = await service.bulk({ ids: [product['draftless'], product['other']], action: 'hide' });
    expect(hidden).toMatchObject({ updated: 2, skipped: [] });
    expect((await service.list({})).counts.published).toBe(0);
    await service.bulk({ ids: [product['other']], action: 'feature' });
    // A1 was featured by the publish test above
    expect((await service.list({ visibility: 'featured' })).items.map((i) => i.sku).sort()).toEqual(['A1', 'A2']);
    await service.bulk({ ids: [product['other']], action: 'unfeature' });
  });

  it("never touches or shows another company's product", async () => {
    expect((await service.list({})).items.some((i) => i.sku === 'B1')).toBe(false);
    expect(await codeOf(service.update(product['foreign'], { featured: true }))).toBe('PRODUCT_NOT_FOUND');
    const result = await service.bulk({ ids: [product['foreign']], action: 'publish' });
    expect(result).toEqual({ updated: 0, skipped: [{ id: product['foreign'], reason: 'NOT_FOUND' }] });
    current = otherCompanyId;
    expect((await service.list({})).items.map((i) => i.sku)).toEqual(['B1']);
  });
});
