import { Injectable } from '@nestjs/common';
import { Prisma, RecordStatus } from '@prisma/client';
import {
  attributeValueText,
  compareEquivalents,
  EQUIVALENCE_COMPARED_KEYS,
  shareBranchStock,
  storeMeasuresConflict,
  storeStockLevel,
  type EquivalenceComparable,
  type StoreAlternative,
  type StoreAlternativeDifference,
  type StoreBranchStock,
  type StoreDimensions,
  type StoreProductCard,
  type StoreProductPage,
  type StoreSpec,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../common/cls';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StoreProductsService } from './store-products.service';
import { fileNameOfKey } from './store-slugs';

/** Never public even when a category defines them as a field; the measures are shown apart. */
const PRIVATE_SPEC_KEYS = new Set(['tariffCode', 'supplierName', 'sectors', 'innerDiameter', 'outerDiameter', 'width']);
const RELATED_LIMIT = 4;
const ALTERNATIVES_LIMIT = 12;
const MEASURES = [
  ['d', 'innerDiameter'],
  ['D', 'outerDiameter'],
  ['B', 'width'],
] as const;

const SOURCE_SELECT = {
  id: true,
  sku: true,
  categoryId: true,
  attributes: true,
  datasheetUrl: true,
  storeStockCap: true,
  dimensions: { select: { innerDiameter: true, outerDiameter: true, width: true, weight: true } },
  category: { select: { parentId: true } },
} satisfies Prisma.ProductSelect;

type Source = Prisma.ProductGetPayload<{ select: typeof SOURCE_SELECT }>;

interface Comparable extends EquivalenceComparable {
  brand: string;
}

/** What the product page shows beyond the catalog card (HU-WEB-04). Public data only: every select lists its fields. */
@Injectable()
export class StoreProductDetailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly products: StoreProductsService,
  ) {}

  async page(slug: string): Promise<StoreProductPage> {
    // 404 for anything the store does not show
    const detail = await this.products.detail(slug);
    const source = await this.prisma.tenant.product.findFirstOrThrow({ where: { id: detail.id }, select: SOURCE_SELECT });
    const definitions = await this.definitions(source);
    const [branches, equivalents] = await Promise.all([this.branches(source, detail.stock.quantity), this.equivalents(source, detail, definitions)]);
    const related = await this.related(detail, new Set([detail.id, ...equivalents.map((e) => e.product.id)]));
    return {
      ...detail,
      sku: source.sku,
      specs: this.specs(source, definitions),
      weight: source.dimensions?.weight?.toString() ?? null,
      branches,
      datasheet: this.datasheetFile(source.datasheetUrl),
      equivalents,
      related,
    };
  }

  /** Whether a published product of this company uses the stored datasheet, so a draft's file is never served. */
  async isPublishedDatasheet(file: string): Promise<boolean> {
    const hit = await this.prisma.tenant.product.findFirst({
      where: { isPublished: true, status: 'ACTIVE', datasheetUrl: `${this.cls.get('companyId')}/datasheet/${file}` },
      select: { id: true },
    });
    return Boolean(hit);
  }

  private datasheetFile(key: string | null): string | null {
    return key?.startsWith(`${this.cls.get('companyId')}/datasheet/`) && key.endsWith('.pdf') ? fileNameOfKey(key) : null;
  }

  /** The category's fields (the parent's when it has none), in sheet order. */
  private async definitions(source: Source) {
    const read = (categoryId: string) =>
      this.prisma.tenant.attributeDefinition.findMany({
        where: { categoryId },
        orderBy: [{ step: 'asc' }, { sortOrder: 'asc' }, { key: 'asc' }],
        select: { key: true, label: true, type: true, unit: true },
      });
    const own = await read(source.categoryId);
    return own.length || !source.category.parentId ? own : read(source.category.parentId);
  }

  private specs(source: Source, definitions: Awaited<ReturnType<StoreProductDetailService['definitions']>>): StoreSpec[] {
    const attributes = asRecord(source.attributes);
    return definitions.flatMap((d) => {
      if (PRIVATE_SPEC_KEYS.has(d.key)) return [];
      const text = attributeValueText(attributes[d.key]);
      return text === null ? [] : [{ key: d.key, label: d.label, value: d.unit ? `${text} ${d.unit}` : text }];
    });
  }

  /** The branches the website lists, each with its share of the visible stock (see `shareBranchStock`). */
  private async branches(source: Source, total: number): Promise<StoreBranchStock[]> {
    const rows = await this.prisma.tenant.branch.findMany({
      where: { status: RecordStatus.ACTIVE, OR: [{ webProfile: null }, { webProfile: { isVisible: true } }] },
      select: { id: true, name: true, city: true },
      orderBy: { code: 'asc' },
    });
    const levels = await this.prisma.tenant.stockLevel.findMany({
      where: { productId: source.id, warehouse: { visibleInStore: true, status: RecordStatus.ACTIVE } },
      select: { quantity: true, reserved: true, warehouse: { select: { branchId: true } } },
    });
    const available = rows.map((branch) =>
      levels.filter((l) => l.warehouse.branchId === branch.id).reduce((sum, l) => sum + Math.max(0, l.quantity - l.reserved), 0),
    );
    const shares = shareBranchStock(total, available);
    const unstated = source.storeStockCap !== null && total > 0;
    return rows.map((branch, i) => ({
      branchId: branch.id,
      name: branch.name,
      city: branch.city,
      quantity: shares[i],
      level: shares[i] === 0 && unstated ? 'ask' : storeStockLevel(shares[i]),
    }));
  }

  /** Approved links to published products. The sellers' `notes` are never read. */
  private async equivalents(
    source: Source,
    detail: StoreProductCard,
    definitions: Awaited<ReturnType<StoreProductDetailService['definitions']>>,
  ): Promise<StoreAlternative[]> {
    const links = await this.prisma.tenant.equivalence.findMany({
      where: { approvedAt: { not: null }, OR: [{ productAId: source.id }, { productBId: source.id }] },
      select: { productAId: true, productBId: true, substitute: true },
    });
    if (!links.length) return [];
    const substitute = new Map(links.map((l) => [l.productAId === source.id ? l.productBId : l.productAId, l.substitute]));
    const others = await this.prisma.tenant.product.findMany({
      where: { id: { in: [...substitute.keys()] }, isPublished: true, status: 'ACTIVE', slug: { not: null } },
      select: {
        id: true,
        categoryId: true,
        attributes: true,
        brand: { select: { name: true } },
        dimensions: { select: { innerDiameter: true, outerDiameter: true, width: true } },
      },
    });
    const labels = Object.fromEntries(definitions.map((d) => [d.key, d.label]));
    const own: Comparable = { ...comparable(source), brand: detail.brand.name };
    const offered = new Map<string, { kind: StoreAlternative['kind']; differences: StoreAlternativeDifference[] }>();
    for (const row of others) {
      const other: Comparable = { ...comparable(row), brand: row.brand.name };
      const measures = measureDifferences(own, other);
      const isSubstitute = substitute.get(row.id) === true;
      // a measure that contradicts means it is not a technical equivalent, whatever the link says
      if (!isSubstitute && storeMeasuresConflict(storeDimensions(own), storeDimensions(other))) continue;
      offered.set(row.id, {
        kind: isSubstitute ? 'substitute' : 'equivalent',
        differences: [
          ...(own.brand === other.brand ? [] : [{ label: 'Marca', source: own.brand, other: other.brand }]),
          ...measures,
          ...specDifferences(own, other, labels),
        ],
      });
    }
    const cards = await this.products.cards([...offered.keys()]);
    return cards
      .map((product) => ({ product, ...(offered.get(product.id) as Pick<StoreAlternative, 'kind' | 'differences'>) }))
      .sort(
        (a, b) =>
          Number(b.product.stock.quantity > 0) - Number(a.product.stock.quantity > 0) ||
          Number(a.kind === 'substitute') - Number(b.kind === 'substitute') ||
          a.product.name.localeCompare(b.product.name) ||
          a.product.id.localeCompare(b.product.id),
      )
      .slice(0, ALTERNATIVES_LIMIT);
  }

  private async related(detail: StoreProductCard, exclude: ReadonlySet<string>): Promise<StoreProductCard[]> {
    const list = await this.products.list({ category: detail.category.slug, pageSize: RELATED_LIMIT + exclude.size });
    return list.items.filter((card) => !exclude.has(card.id)).slice(0, RELATED_LIMIT);
  }
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

function comparable(row: {
  categoryId: string;
  attributes: Prisma.JsonValue;
  dimensions: { innerDiameter: Prisma.Decimal | null; outerDiameter: Prisma.Decimal | null; width: Prisma.Decimal | null } | null;
}): EquivalenceComparable {
  const d = row.dimensions;
  return {
    categoryId: row.categoryId,
    attributes: asRecord(row.attributes),
    dimensions: d
      ? { innerDiameter: d.innerDiameter?.toString() ?? null, outerDiameter: d.outerDiameter?.toString() ?? null, width: d.width?.toString() ?? null }
      : null,
  };
}

const millimetres = (value: string | null | undefined): number | null => (value ? Number(value) : null);

const storeDimensions = ({ dimensions }: EquivalenceComparable): StoreDimensions => ({
  d: millimetres(dimensions?.innerDiameter),
  D: millimetres(dimensions?.outerDiameter),
  B: millimetres(dimensions?.width),
});

const measureText = (value: string | null | undefined): string | null => (value ? `${Number(value).toLocaleString('es-BO', { maximumFractionDigits: 3 })} mm` : null);

/** d, D and B that differ (a missing one against a value differs; missing on both does not). */
function measureDifferences(a: EquivalenceComparable, b: EquivalenceComparable): StoreAlternativeDifference[] {
  return MEASURES.flatMap(([label, field]) => {
    const source = measureText(a.dimensions?.[field]);
    const other = measureText(b.dimensions?.[field]);
    return source === other ? [] : [{ label, source, other }];
  });
}

/** Seal, clearance, tolerance, cage and loads. Compared with the category check off, so two subcategories still list them. */
function specDifferences(a: EquivalenceComparable, b: EquivalenceComparable, labels: Record<string, string>): StoreAlternativeDifference[] {
  const measures = { innerDiameter: '1', outerDiameter: '1', width: '1' };
  const same = (x: EquivalenceComparable) => ({ categoryId: '', dimensions: measures, attributes: x.attributes });
  return compareEquivalents(same(a), same(b), labels)
    .differences.filter((d) => (EQUIVALENCE_COMPARED_KEYS as readonly string[]).includes(d.key) && d.label !== d.key)
    // the comparison gives the stored text; a number reads with a comma, as in the specifications
    .map((d) => ({ label: d.label, source: attributeValueText(a.attributes[d.key]), other: attributeValueText(b.attributes[d.key]) }));
}
