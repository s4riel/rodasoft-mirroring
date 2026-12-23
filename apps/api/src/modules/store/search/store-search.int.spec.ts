/**
 * Integration test of the store search (S2) against the real Postgres (DATABASE_URL). Creates two throw-away companies with the same
 * codes and removes them at the end.
 */
import { PrismaClient } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { randomUUID } from 'node:crypto';
import type { PrismaService } from '../../../common/prisma/prisma.service';
import { tenantExtension } from '../../../common/prisma/tenant.extension';
import { CompaniesService } from '../../tenancy/companies.service';
import { StoreCatalogService } from '../store-catalog.service';
import { StoreProductsService } from '../store-products.service';
import { StoreSearchQueryDto, StoreSuggestQueryDto } from './store-search.dto';
import { StoreSearchService } from './store-search.service';

const run = randomUUID().slice(0, 8);
const context = new Map<string, string | null>([['companyId', null]]);

class TestPrisma extends PrismaClient {
  readonly tenant = this.$extends(tenantExtension(() => context.get('companyId') ?? null));
}
const base = new TestPrisma();
const prisma = base as unknown as PrismaService;
const cls = { get: (k: string) => context.get(k) ?? null } as never;
const catalog = new StoreCatalogService(prisma, cls, new CompaniesService(prisma));
const search = new StoreSearchService(prisma, cls, catalog, new StoreProductsService(prisma, cls, catalog));

const companies: Record<'a' | 'b', string> = { a: '', b: '' };

interface Extra {
  brand?: 'skf' | 'nsk';
  isPublished?: boolean;
  status?: 'ACTIVE' | 'INACTIVE';
  name?: string;
  stock?: number;
  dims?: [number, number, number];
}

async function setup(key: 'a' | 'b') {
  const company = await base.company.create({
    data: { slug: `se-${key}-${run}`, legalName: key, tradeName: key, nit: `SE${key}${run}`.slice(0, 20) },
  });
  const companyId = company.id;
  companies[key] = companyId;
  const country = await base.country.create({ data: { companyId, code: 'SE', name: 'Suecia' } });
  const brands = {
    skf: await base.brand.create({ data: { companyId, name: 'SKF', countryId: country.id } }),
    nsk: await base.brand.create({ data: { companyId, name: 'NSK', countryId: country.id } }),
  };
  const category = await base.category.create({ data: { companyId, name: 'Rodamientos rígidos' } });
  const branch = await base.branch.create({ data: { companyId, code: 0, name: 'Central' } });
  const warehouse = await base.warehouse.create({
    data: { companyId, branchId: branch.id, code: 'W1', name: 'Open', isMain: true, visibleInStore: true },
  });

  const product = async (code: string, extra: Extra = {}) => {
    const sku = `RL-${code}-${key}`;
    const row = await base.product.create({
      data: {
        companyId,
        sku,
        slug: `${code}-${key}`.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        manufacturerCode: code,
        brandId: brands[extra.brand ?? 'skf'].id,
        categoryId: category.id,
        name: extra.name ?? `Rodamiento ${code}`,
        salePrice: '10.00',
        cost: '6.0000',
        supplierName: 'SECRET-SUPPLIER',
        tariffCode: 'SECRET-TARIFF',
        isPublished: extra.isPublished ?? true,
        status: extra.status ?? 'ACTIVE',
      },
    });
    const [d, D, B] = extra.dims ?? [25, 52, 15];
    await base.productDimension.create({ data: { productId: row.id, companyId, innerDiameter: d, outerDiameter: D, width: B } });
    if (extra.stock) await base.stockLevel.create({ data: { companyId, productId: row.id, warehouseId: warehouse.id, quantity: extra.stock } });
    return row;
  };

  const main = await product('6205-2RS', { stock: 4 });
  const nskEmpty = await product('6205DDU', { brand: 'nsk' });
  const nskStocked = await product('6205VV', { brand: 'nsk', stock: 9 });
  const substitute = await product('6305-2RS', { stock: 2, dims: [25, 62, 17] });
  const wrongSize = await product('6206-2RS', { stock: 2, dims: [30, 62, 16] });
  const pending = await product('PEND-1', { stock: 2 });
  const draft = await product('HIDDEN-99', { isPublished: false, name: 'SECRET-DRAFT' });
  const inactive = await product('OLD-77', { status: 'INACTIVE', name: 'SECRET-OLD' });
  await product('RET-01', { name: 'Retén agrícola 25,4', dims: [25.4, 40, 7.5] });

  const link = (x: string, y: string, extra: { substitute?: boolean; approved?: boolean; notes?: string } = {}) => {
    const [productAId, productBId] = [x, y].sort();
    return base.equivalence.create({
      data: {
        companyId,
        productAId,
        productBId,
        substitute: extra.substitute ?? false,
        approvedAt: extra.approved === false ? null : new Date(),
        notes: extra.notes ?? 'SECRET-NOTES',
      },
    });
  };
  await link(main.id, nskEmpty.id);
  await link(main.id, nskStocked.id);
  await link(main.id, substitute.id, { substitute: true });
  await link(main.id, wrongSize.id);
  await link(main.id, pending.id, { approved: false });
  await link(main.id, draft.id);
  await link(draft.id, nskStocked.id);
  await link(inactive.id, main.id);

  await base.storeNewsPost.create({
    data: { companyId, slug: 'sellos', title: 'Cómo elegir un rodamiento sellado', summary: 's', body: 'b', isPublished: true },
  });
  await base.storeNewsPost.create({ data: { companyId, slug: 'borrador', title: 'Rodamiento borrador', summary: 's', body: 'b' } });
}

beforeAll(async () => {
  await setup('a');
  await setup('b');
  context.set('companyId', companies.a);
});

afterAll(async () => {
  for (const companyId of Object.values(companies)) {
    if (!companyId) continue;
    await base.equivalence.deleteMany({ where: { companyId } });
    await base.stockLevel.deleteMany({ where: { companyId } });
    await base.productDimension.deleteMany({ where: { companyId } });
    await base.product.deleteMany({ where: { companyId } });
    await base.storeNewsPost.deleteMany({ where: { companyId } });
    await base.warehouse.deleteMany({ where: { companyId } });
    await base.branch.deleteMany({ where: { companyId } });
    await base.category.deleteMany({ where: { companyId } });
    await base.brand.deleteMany({ where: { companyId } });
    await base.country.deleteMany({ where: { companyId } });
    await base.company.delete({ where: { id: companyId } });
  }
  await base.$disconnect();
});

const codes = async (q: string) => (await search.search(q)).products.map((p) => p.code);

describe('store search', () => {
  it.each(['6205-2RS', '6205 2rs', '62052RS', '  6205-2rs ', 'rl-6205-2rs', 'skf 6205-2rs', 'Rodamiento 6205 SKF'])(
    'finds the product by "%s"',
    async (q) => {
      expect((await codes(q))[0]).toBe('6205-2RS');
    },
  );

  it.each(['25x52x15', '25 52 15', '25*52*15', '25 x 52 x 15', '25.0x52x15'])('finds by size "%s"', async (q) => {
    const found = await codes(q);
    expect(found).toEqual(expect.arrayContaining(['6205-2RS', '6205DDU', '6205VV', 'PEND-1']));
    expect(found).not.toContain('6305-2RS');
    expect(found).not.toContain('6206-2RS');
  });

  it.each(['25,4x40x7,5', '25.4x40x7.5', '25,4 40 7.5', 'reten AGRICOLA', 'Retén agrícola'])('finds the seal by "%s"', async (q) => {
    expect(await codes(q)).toEqual(['RET-01']);
  });

  it('puts the products with stock first among the equal matches', async () => {
    const found = (await search.search('6205')).products;
    const stocked = found.map((p) => p.stock.quantity > 0);
    expect(stocked).toEqual([...stocked].sort((a, b) => Number(b) - Number(a)));
  });

  it('returns brands, categories and published news by name', async () => {
    const result = await search.search('rodamiento');
    expect(result.categories.map((c) => c.name)).toEqual(['Rodamientos rígidos']);
    expect(result.news.map((n) => n.slug)).toEqual(['sellos']);
    expect((await search.search('nsk')).brands.map((b) => b.name)).toEqual(['NSK']);
  });

  it('lists the equivalents with their differences, in stock first and substitutes apart', async () => {
    const [group] = (await search.search('6205-2RS')).equivalents;
    expect(group.source?.code).toBe('6205-2RS');
    expect(group.items.map((i) => [i.product.code, i.substitute])).toEqual([
      ['6205VV', false],
      ['6305-2RS', true],
      ['6205DDU', false],
    ]);
    expect(group.items[1].differences).toEqual([
      { key: 'D', source: '52', other: '62' },
      { key: 'B', source: '15', other: '17' },
    ]);
    expect(group.items[0].differences).toEqual([{ key: 'brand', source: 'SKF', other: 'NSK' }]);
  });

  it('finds the equivalents of a published code by its beginning', async () => {
    expect((await search.search('6205')).equivalents.map((g) => g.code)).toContain('6205-2RS');
  });

  it('shows the public equivalents of a hidden code without anything of the hidden product', async () => {
    for (const q of ['hidden-99', 'OLD77']) {
      const result = await search.search(q);
      expect(result.products).toEqual([]);
      expect(result.equivalents).toHaveLength(1);
      expect(result.equivalents[0]).toMatchObject({ code: q, source: null });
      expect(result.equivalents[0].items.every((i) => i.differences === null)).toBe(true);
      expect(JSON.stringify(result)).not.toContain('SECRET');
    }
  });

  it('does not match a hidden code by its beginning', async () => {
    expect((await search.search('HIDDEN')).equivalents).toEqual([]);
  });

  it('never publishes drafts, unapproved links or private fields', async () => {
    for (const q of ['6205', 'rodamiento', 'secret', '25x52x15', 'hidden-99', '6205-2RS']) {
      const result = await search.search(q);
      const json = JSON.stringify([result, await search.suggest(q)]);
      for (const secret of ['SECRET', 'HIDDEN-99"', '"cost"', 'borrador', '"notes"', 'supplier', 'tariff']) expect(json).not.toContain(secret);
    }
    const [group] = (await search.search('6205-2RS')).equivalents;
    expect(group.items.map((i) => i.product.code)).not.toContain('PEND-1');
  });

  it('answers only with the company of the request', async () => {
    const mine = new Set((await base.product.findMany({ where: { companyId: companies.a }, select: { id: true } })).map((p) => p.id));
    for (const q of ['6205', '25x52x15', 'hidden-99']) {
      const result = await search.search(q);
      const ids = [...result.products, ...result.equivalents.flatMap((g) => g.items.map((i) => i.product))].map((p) => p.id);
      expect(ids.length).toBeGreaterThan(0);
      expect(ids.every((id) => mine.has(id))).toBe(true);
    }
  });

  it.each(["' OR 1=1 --", '%', '_', "6205'; DROP TABLE products; --", '\\', '%_%_', '6205\u0000', '{}[]', '25x52x15) OR (1=1'])(
    'takes "%s" as plain text',
    async (q) => {
      await expect(search.search(q)).resolves.toBeDefined();
      await expect(search.suggest(q)).resolves.toBeDefined();
    },
  );

  it('does not treat wildcards as "everything"', async () => {
    for (const q of ['%', '%%%', '_', '!!!']) expect((await search.search(q)).total).toBe(0);
  });

  it('limits the autocomplete and ignores a single character', async () => {
    expect((await search.suggest('6')).products).toEqual([]);
    const result = await search.suggest('rodamiento');
    expect(result.products).toHaveLength(6);
    expect((await search.suggest('hidden-99')).equivalents.map((p) => p.code)).toEqual(['6205VV', '6205-2RS']);
  });

  it('keeps the total on a page past the end', async () => {
    const past = await search.search('6205', 9);
    expect(past.products).toEqual([]);
    expect(past.total).toBeGreaterThan(0);
    expect(past.equivalents).toEqual([]);
  });

  it('bounds the input', async () => {
    const errors = async (type: typeof StoreSearchQueryDto | typeof StoreSuggestQueryDto, value: object) =>
      (await validate(plainToInstance(type as typeof StoreSearchQueryDto, value))).map((e) => e.property);
    expect(await errors(StoreSuggestQueryDto, { q: 'a'.repeat(81) })).toEqual(['q']);
    expect(await errors(StoreSuggestQueryDto, { q: ['a', 'b'] })).toEqual(['q']);
    expect(await errors(StoreSearchQueryDto, { q: 'x', page: '0' })).toEqual(['page']);
    expect(await errors(StoreSearchQueryDto, {})).toEqual(['q']);
    expect(await errors(StoreSearchQueryDto, { q: '6205', page: '2' })).toEqual([]);
  });
});

describe('forgiving store search', () => {
  it.each(['ruleman 6205', 'rulimán 6205', 'rodaje 6205', 'balinera 6205', 'rodamineto 6205'])('finds bearings for "%s" and says so', async (q) => {
    const result = await search.search(q);
    expect(result.products.map((p) => p.code)).toEqual(expect.arrayContaining(['6205-2RS', '6205DDU', '6205VV']));
    expect(result.correctedQuery).toBe('rodamiento 6205');
  });

  it('corrects a single mistyped word', async () => {
    const result = await search.search('rodamineto');
    expect(result.total).toBeGreaterThan(0);
    expect(result.correctedQuery).toBe('rodamiento');
  });

  it('takes one measure as the inner diameter first', async () => {
    const result = await search.search('25 mm');
    expect(result.correctedQuery).toBe('medida de 25 mm');
    expect(result.products.map((p) => p.code)).toContain('6205-2RS');
    expect(result.products.map((p) => p.code)).not.toContain('6206-2RS');
    // the outer diameter and the width count too, after the inner one
    expect((await search.search('62 mm')).products.map((p) => p.code).sort()).toEqual(['6206-2RS', '6305-2RS']);
  });

  it('maps seal words to the seal field', async () => {
    await base.product.updateMany({ where: { companyId: companies.a, manufacturerCode: '6205-2RS' }, data: { attributes: { seal: '2RS (goma, contacto)' } } });
    await base.product.updateMany({ where: { companyId: companies.a, manufacturerCode: '6205VV' }, data: { attributes: { seal: '2Z (metálico)' } } });
    const found = async (q: string) => (await search.search(q)).products.map((p) => p.code).sort();
    expect(await found('rodamiento sellado')).toEqual(['6205-2RS']);
    expect(await found('rodamiento blindado')).toEqual(['6205VV']);
    expect(await found('rodamiento con tapa')).toEqual(['6205-2RS', '6205VV']);
    expect(await found('rodamiento abierto')).toEqual([]);
  });

  it('guesses nothing for words without data', async () => {
    for (const q of ['alternador', 'bomba de agua', 'rodamiento de rueda']) {
      const result = await search.search(q);
      expect(result.total).toBe(0);
      expect(result.correctedQuery).toBeUndefined();
    }
  });

  it('keeps the queries that already find products as they were', async () => {
    for (const q of ['6205', '6205-2RS', 'rodamiento', '25x52x15']) expect((await search.search(q)).correctedQuery).toBeUndefined();
  });

  it('never corrects towards a hidden or inactive name', async () => {
    for (const q of ['secrte', 'secret', 'drafft', 'secret-darft']) {
      const result = await search.search(q);
      expect(result.total).toBe(0);
      expect(result.correctedQuery).toBeUndefined();
    }
  });

  it('corrects in the autocomplete too', async () => {
    const result = await search.suggest('ruleman');
    expect(result.correctedQuery).toBe('rodamiento');
    expect(result.products.length).toBeGreaterThan(0);
  });
});
