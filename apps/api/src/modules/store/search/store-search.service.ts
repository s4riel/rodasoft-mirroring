import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  clampStorePage,
  compactSearchCode,
  normalizeSearchText,
  parseStoreSearch,
  STORE_SEARCH_PAGE_SIZE,
  storeEquivalentDifferences,
  storeMeasuresConflict,
  STORE_SUGGEST_MIN_LENGTH,
  type ParsedStoreSearch,
  type StoreDimensions,
  type StoreEquivalent,
  type StoreEquivalentGroup,
  type StoreProductCard,
  type StoreSearchNews,
  type StoreSearchResponse,
  type StoreSearchTerm,
  type StoreSuggestResponse,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { StoreCatalogService } from '../store-catalog.service';
import { StoreProductsService, VISIBLE_STOCK } from '../store-products.service';
import { compacted, searchCondition, searchRank } from './store-search.sql';

const SUGGEST_PRODUCTS = 6;
const SUGGEST_OTHERS = 3;
const MAX_SOURCES = 5;
const MAX_EQUIVALENTS = 12;
/** A shorter code would take half the catalog as "the searched product". */
const MIN_PREFIX_LENGTH = 3;
const NEWS_SCANNED = 200;

interface Row {
  id: string;
  qty: number;
}

interface SourceRow extends Row {
  public: boolean;
  exact: boolean;
}

/**
 * Search of the online store (HU-WEB-18, HU-WEB-05). Only published ACTIVE products are returned, as the cards of the catalog, so visible
 * stock and prices are the same everywhere. A product that is not public is only ever used to find its public equivalents: nothing of it
 * leaves the API.
 */
@Injectable()
export class StoreSearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly catalog: StoreCatalogService,
    private readonly products: StoreProductsService,
  ) {}

  async search(query: string, requestedPage?: number): Promise<StoreSearchResponse> {
    const parsed = parseStoreSearch(query);
    const page = clampStorePage(requestedPage);
    const first = page === 1;
    const [found, equivalents, terms, news] = await Promise.all([
      this.find(parsed, page, STORE_SEARCH_PAGE_SIZE),
      first ? this.equivalents(query) : [],
      first ? this.terms(parsed) : { categories: [], brands: [] },
      first ? this.news(parsed) : [],
    ]);
    return {
      query,
      products: await this.products.cardsForRows(found.rows),
      total: found.total,
      page,
      pageSize: STORE_SEARCH_PAGE_SIZE,
      pageCount: Math.max(1, Math.ceil(found.total / STORE_SEARCH_PAGE_SIZE)),
      equivalents,
      categories: terms.categories,
      brands: terms.brands,
      news,
    };
  }

  async suggest(query: string): Promise<StoreSuggestResponse> {
    if (query.trim().length < STORE_SUGGEST_MIN_LENGTH) return { query, products: [], equivalents: [], categories: [], brands: [] };
    const parsed = parseStoreSearch(query);
    const [found, groups, terms] = await Promise.all([this.find(parsed, 1, SUGGEST_PRODUCTS), this.equivalents(query), this.terms(parsed)]);
    const products = await this.products.cardsForRows(found.rows);
    const listed = new Set(products.map((p) => p.id));
    const equivalents: StoreProductCard[] = [];
    for (const { product } of groups.flatMap((g) => g.items)) {
      if (equivalents.length === SUGGEST_OTHERS) break;
      if (listed.has(product.id)) continue;
      listed.add(product.id);
      equivalents.push(product);
    }
    return { query, products, equivalents, categories: terms.categories, brands: terms.brands };
  }

  private async find(q: ParsedStoreSearch, page: number, pageSize: number): Promise<{ rows: Row[]; total: number }> {
    const match = searchCondition(this.companyId(), q);
    if (!match) return { rows: [], total: 0 };
    const from = Prisma.sql`FROM products p`;
    const where = Prisma.sql`p.company_id = ${this.companyId()}::uuid AND p.is_published AND p.status = 'ACTIVE' AND p.slug IS NOT NULL AND ${match}`;
    const rows = await this.prisma.$queryRaw<(Row & { total: number })[]>(Prisma.sql`
      SELECT p.id, COALESCE(s.qty, 0) AS qty, count(*) OVER ()::int AS total
      ${from}
      ${VISIBLE_STOCK}
      WHERE ${where}
      ORDER BY ${searchRank(q)}, (COALESCE(s.qty, 0) > 0) DESC, p.featured DESC, p.name ASC, p.id ASC
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`);
    if (rows[0] || page === 1) return { rows, total: rows[0]?.total ?? 0 };
    // a page past the end returns no rows, so the window count is not there
    const [count] = await this.prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n ${from} WHERE ${where}`);
    return { rows, total: count?.n ?? 0 };
  }

  // ---- equivalences

  /**
   * The products whose code was searched, each with its public equivalents. The code is matched exactly; only public products are also
   * matched by prefix (`6205` finds `6205-2RS`), so a hidden code cannot be guessed piece by piece.
   */
  private async equivalents(query: string): Promise<StoreEquivalentGroup[]> {
    const sources = await this.sources(query);
    if (!sources.length) return [];
    const sourceIds = sources.map((s) => s.id);
    const links = await this.prisma.tenant.equivalence.findMany({
      where: { approvedAt: { not: null }, OR: [{ productAId: { in: sourceIds } }, { productBId: { in: sourceIds } }] },
      // never `notes`: they are written for sellers
      select: { productAId: true, productBId: true, substitute: true },
    });
    if (!links.length) return [];
    const otherIds = [...new Set(links.flatMap((l) => [l.productAId, l.productBId]))];
    const [publicRows, hiddenDimensions] = await Promise.all([
      this.prisma.$queryRaw<Row[]>(Prisma.sql`
        SELECT p.id, COALESCE(s.qty, 0) AS qty FROM products p ${VISIBLE_STOCK}
        WHERE p.company_id = ${this.companyId()}::uuid AND p.is_published AND p.status = 'ACTIVE' AND p.slug IS NOT NULL
          AND p.id = ANY(${otherIds}::uuid[])`),
      this.prisma.tenant.productDimension.findMany({
        where: { productId: { in: sourceIds } },
        select: { productId: true, innerDiameter: true, outerDiameter: true, width: true },
      }),
    ]);
    const cards = new Map((await this.products.cardsForRows(publicRows)).map((card) => [card.id, card]));
    const dimensions = new Map<string, StoreDimensions>(
      hiddenDimensions.map((d) => [
        d.productId,
        {
          d: d.innerDiameter === null ? null : Number(d.innerDiameter),
          D: d.outerDiameter === null ? null : Number(d.outerDiameter),
          B: d.width === null ? null : Number(d.width),
        },
      ]),
    );

    const groups: StoreEquivalentGroup[] = [];
    for (const source of sources) {
      const card = source.public ? (cards.get(source.id) ?? null) : null;
      const items: StoreEquivalent[] = [];
      for (const link of links) {
        const otherId = link.productAId === source.id ? link.productBId : link.productBId === source.id ? link.productAId : null;
        const other = otherId ? cards.get(otherId) : undefined;
        if (!other || other.id === source.id) continue;
        // as at the point of sale, a link with other measures is only offered when it is declared a substitute
        if (!link.substitute && storeMeasuresConflict(dimensions.get(source.id) ?? null, other.dimensions)) continue;
        items.push({ product: other, substitute: link.substitute, differences: card ? storeEquivalentDifferences(card, other) : null });
      }
      if (!items.length) continue;
      items.sort(
        (a, b) =>
          Number(b.product.stock.quantity > 0) - Number(a.product.stock.quantity > 0) ||
          Number(a.substitute) - Number(b.substitute) ||
          a.product.brand.name.localeCompare(b.product.brand.name) ||
          a.product.code.localeCompare(b.product.code),
      );
      groups.push({ code: card?.code ?? query.trim(), source: card, items: items.slice(0, MAX_EQUIVALENTS) });
    }
    return groups;
  }

  private async sources(query: string): Promise<SourceRow[]> {
    // the whole text, and each chunk with a digit ("skf 6205-2rs" → "6205-2rs")
    const codes = [...new Set([query, ...query.split(/\s+/).filter((chunk) => /\d/.test(chunk))].map(compactSearchCode))].filter((c) => c.length >= 2);
    if (!codes.length) return [];
    const prefixes = codes.filter((c) => c.length >= MIN_PREFIX_LENGTH).map((c) => `${c}%`);
    const code = compacted('p.manufacturer_code');
    const exact = Prisma.sql`(${code} = ANY(${codes}::text[]) OR ${compacted('p.sku')} = ANY(${codes}::text[]))`;
    const isPublic = Prisma.sql`(p.is_published AND p.status = 'ACTIVE' AND p.slug IS NOT NULL)`;
    const rows = await this.prisma.$queryRaw<SourceRow[]>(Prisma.sql`
      SELECT p.id, 0 AS qty, ${isPublic} AS public, ${exact} AS exact
      FROM products p
      WHERE p.company_id = ${this.companyId()}::uuid
        -- the candidates come from the code indexes (no company filter inside, see store-search.sql.ts)
        AND p.id IN (SELECT p.id FROM products p WHERE ${exact} OR ${code} LIKE ANY(${prefixes}::text[]))
        AND (${exact} OR (${isPublic} AND ${code} LIKE ANY(${prefixes}::text[])))
        AND EXISTS (SELECT 1 FROM equivalences e WHERE e.company_id = p.company_id AND e.approved_at IS NOT NULL
          AND (e.product_a_id = p.id OR e.product_b_id = p.id))
      ORDER BY ${exact} DESC, ${isPublic} DESC, p.manufacturer_code ASC, p.id ASC
      LIMIT ${MAX_SOURCES}`);
    const exactOnes = rows.filter((r) => r.exact);
    return exactOnes.length ? exactOnes : rows;
  }

  // ---- other types of result

  /** Categories and brands (with published products) whose name starts with a word of the query. */
  private async terms(q: ParsedStoreSearch): Promise<{ categories: StoreSearchTerm[]; brands: StoreSearchTerm[] }> {
    const words = q.words.filter((w) => w.length >= 3 && !/^\d+$/.test(w));
    if (!words.length) return { categories: [], brands: [] };
    const [categories, brands] = await Promise.all([this.catalog.categories(), this.catalog.brands()]);
    const matching = (items: StoreSearchTerm[]) =>
      items
        .filter((item) => normalizeSearchText(item.name).split(/[^a-z0-9]+/).some((part) => words.some((w) => part.startsWith(w))))
        .slice(0, SUGGEST_OTHERS)
        .map(({ slug, name, productCount }) => ({ slug, name, productCount }));
    return { categories: matching(categories), brands: matching(brands) };
  }

  /** Published news with every word in the title or summary. */
  private async news(q: ParsedStoreSearch): Promise<StoreSearchNews[]> {
    if (!q.words.length) return [];
    const posts = await this.prisma.tenant.storeNewsPost.findMany({
      where: { isPublished: true },
      select: { slug: true, title: true, summary: true },
      orderBy: { publishedAt: 'desc' },
      take: NEWS_SCANNED,
    });
    return posts
      .filter((post) => {
        const text = normalizeSearchText(`${post.title} ${post.summary}`);
        return q.words.every((w) => text.includes(w));
      })
      .slice(0, SUGGEST_OTHERS);
  }

  private companyId(): string {
    return this.cls.get('companyId') as string;
  }
}
