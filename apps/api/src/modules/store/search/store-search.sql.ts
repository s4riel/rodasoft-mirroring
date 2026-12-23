import { Prisma } from '@prisma/client';
import type { ParsedStoreSearch, StoreSearchSize } from '@rodasoft/domain';
import { MEASURE_TOLERANCE } from '../store-products.service';

/**
 * SQL side of the matching rules. Catalog texts are lowercased and stripped of accents with `translate`, the same as `normalizeSearchText`
 * does with the query; codes also lose their separators, as `compactSearchCode` does. Only constants go through `Prisma.raw`: every value
 * typed by the buyer travels as a parameter.
 */
const ACCENTED = 'áàäâãéèëêíìïîóòöôõúùüûñç';
const PLAIN = 'aaaaaeeeeiiiiooooouuuunc';
/** Characters of `translate` with no counterpart are deleted. */
const SEPARATORS = ` -./\\_,;:()[]{}+*#''"&`;

const normalized = (column: string) => Prisma.raw(`translate(lower(${column}), '${ACCENTED}', '${PLAIN}')`);
export const compacted = (column: string) => Prisma.raw(`translate(lower(${column}), '${ACCENTED}${SEPARATORS}', '${PLAIN}')`);

/** Words and codes come from `[a-z0-9]` only, so they carry no `LIKE` wildcard. */
const contains = (value: string) => `%${value}%`;

/*
 * Each rule is its own `SELECT` of product ids, so every one can use the trigram expression indexes of the migration
 * `20261223100000_store_search` (the expressions there must stay identical to the ones built here). A single `OR` across the joined tables
 * would normalize every product of the company on each keystroke.
 *
 * The product lookups carry no company filter on purpose: with it the planner reads by company and normalizes row by row instead of using
 * the text index (217 ms against 2 ms with 20 000 products). The outer query of `searchCondition`'s caller always filters by company.
 */

/** Ids with the word in their name, codes, brand or category. */
function wordIds(companyId: string, word: string): Prisma.Sql {
  const like = contains(word);
  return Prisma.sql`
    SELECT p.id FROM products p
      WHERE ${normalized('p.name')} LIKE ${like} OR ${compacted('p.manufacturer_code')} LIKE ${like} OR ${compacted('p.sku')} LIKE ${like}
    UNION
    SELECT p.id FROM products p WHERE p.company_id = ${companyId}::uuid
      AND p.brand_id = ANY(ARRAY(SELECT b.id FROM brands b WHERE b.company_id = ${companyId}::uuid AND ${normalized('b.name')} LIKE ${like}))
    UNION
    SELECT p.id FROM products p WHERE p.company_id = ${companyId}::uuid
      AND p.category_id = ANY(ARRAY(SELECT c.id FROM categories c WHERE c.company_id = ${companyId}::uuid AND ${normalized('c.name')} LIKE ${like}))`;
}

/** Ids with every word. */
function wordsIds(companyId: string, words: string[]): Prisma.Sql {
  return Prisma.join(
    words.map((word) => Prisma.sql`SELECT id FROM (${wordIds(companyId, word)}) w`),
    ' INTERSECT ',
  );
}

function sizeIds(companyId: string, size: StoreSearchSize): Prisma.Sql {
  const near = (column: string, value: number) => Prisma.sql`d.${Prisma.raw(column)} BETWEEN ${value - MEASURE_TOLERANCE} AND ${value + MEASURE_TOLERANCE}`;
  const conditions = [near('inner_diameter', size.d), near('outer_diameter', size.D)];
  if (size.B !== undefined) conditions.push(near('width', size.B));
  return Prisma.sql`SELECT d.product_id AS id FROM product_dimensions d WHERE d.company_id = ${companyId}::uuid AND ${Prisma.join(conditions, ' AND ')}`;
}

/** The condition on `products p` for a query; null when nothing can match. */
export function searchCondition(companyId: string, q: ParsedStoreSearch): Prisma.Sql | null {
  const any: Prisma.Sql[] = [];
  if (q.size) {
    const sized = sizeIds(companyId, q.size);
    any.push(q.restWords.length ? Prisma.sql`SELECT id FROM (${sized}) s INTERSECT ${wordsIds(companyId, q.restWords)}` : sized);
  }
  if (q.words.length) any.push(wordsIds(companyId, q.words));
  if (q.code.length >= 2) {
    const like = contains(q.code);
    any.push(Prisma.sql`SELECT p.id FROM products p WHERE ${compacted('p.manufacturer_code')} LIKE ${like} OR ${compacted('p.sku')} LIKE ${like}`);
  }
  if (!any.length) return null;
  return Prisma.sql`p.id IN (${Prisma.join(any.map((ids) => Prisma.sql`SELECT id FROM (${ids}) m`), ' UNION ')})`;
}

/** 0 exact code, 1 code prefix, 2 code contains, 3 the rest. */
export function searchRank(q: ParsedStoreSearch): Prisma.Sql {
  if (!q.code) return Prisma.sql`3`;
  const code = compacted('p.manufacturer_code');
  const sku = compacted('p.sku');
  return Prisma.sql`CASE
    WHEN ${code} = ${q.code} OR ${sku} = ${q.code} THEN 0
    WHEN ${code} LIKE ${`${q.code}%`} THEN 1
    WHEN ${code} LIKE ${contains(q.code)} THEN 2
    ELSE 3 END`;
}
