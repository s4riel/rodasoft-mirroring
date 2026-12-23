import { Prisma } from '@prisma/client';
import type { ParsedStoreSearch, RelaxedStoreSearch, StoreSealKind, StoreSearchSize } from '@rodasoft/domain';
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

// ---- forgiving search (only when the query as typed finds no product)

/** Prefixes of the `seal` field of the catalog per plain word. */
const SEAL_PREFIXES: Record<StoreSealKind, string[]> = {
  rubber: ['2rs%', 'ddu%', 'llu%'],
  metal: ['2z%', 'zz%'],
  closed: ['2rs%', 'ddu%', 'llu%', '2z%', 'zz%'],
  open: ['abierto%'],
};

const MEASURE_COLUMNS = ['inner_diameter', 'outer_diameter', 'width'] as const;

const nearMeasure = (column: (typeof MEASURE_COLUMNS)[number], value: number) =>
  Prisma.sql`d.${Prisma.raw(column)} BETWEEN ${value - MEASURE_TOLERANCE} AND ${value + MEASURE_TOLERANCE}`;

/** The condition on `products p` of a rewritten query; null when it asks for nothing. */
export function relaxedCondition(companyId: string, q: RelaxedStoreSearch): Prisma.Sql | null {
  const all: Prisma.Sql[] = [];
  const sets: Prisma.Sql[] = [];
  if (q.words.length) sets.push(wordsIds(companyId, q.words));
  if (q.size) sets.push(sizeIds(companyId, q.size));
  if (q.measure !== null) {
    const measure = q.measure;
    // one lookup per column, so each can use the (company_id, d, D, B) index
    sets.push(
      Prisma.join(
        MEASURE_COLUMNS.map((column) => Prisma.sql`SELECT d.product_id AS id FROM product_dimensions d WHERE d.company_id = ${companyId}::uuid AND ${nearMeasure(column, measure)}`),
        ' UNION ',
      ),
    );
  }
  for (const ids of sets) all.push(Prisma.sql`p.id IN (SELECT id FROM (${ids}) r)`);
  if (q.seal) all.push(Prisma.sql`lower(p.attributes->>'seal') LIKE ANY(${SEAL_PREFIXES[q.seal]}::text[])`);
  return all.length ? Prisma.join(all, ' AND ') : null;
}

/** A single measure is first the inner diameter (the shaft), then the outer one, then the width; a code among the words ranks as usual. */
export function relaxedRank(q: RelaxedStoreSearch, ranked: ParsedStoreSearch): Prisma.Sql {
  if (q.measure !== null) {
    const measure = q.measure;
    const has = (column: (typeof MEASURE_COLUMNS)[number]) =>
      Prisma.sql`EXISTS (SELECT 1 FROM product_dimensions d WHERE d.product_id = p.id AND ${nearMeasure(column, measure)})`;
    return Prisma.sql`CASE WHEN ${has('inner_diameter')} THEN 0 WHEN ${has('outer_diameter')} THEN 1 ELSE 2 END`;
  }
  return searchRank(ranked);
}

/**
 * The catalog word closest to a mistyped one, among the words of published product names (found through the trigram index), their
 * brands and categories, and the synonyms. Only published products feed it, so it can never reveal a hidden name.
 */
export function closestWordQuery(companyId: string, word: string, synonyms: string[], minimum: number): Prisma.Sql {
  const isPublic = Prisma.sql`p.company_id = ${companyId}::uuid AND p.is_published AND p.status = 'ACTIVE' AND p.slug IS NOT NULL`;
  return Prisma.sql`
    WITH texts AS (
      (SELECT ${normalized('p.name')} AS text FROM products p
        WHERE p.id IN (SELECT p.id FROM products p WHERE ${word} <% ${normalized('p.name')}) AND ${isPublic}
        LIMIT 200)
      UNION SELECT ${normalized('b.name')} FROM brands b
        WHERE b.company_id = ${companyId}::uuid AND EXISTS (SELECT 1 FROM products p WHERE p.brand_id = b.id AND ${isPublic})
      UNION SELECT ${normalized('c.name')} FROM categories c
        WHERE c.company_id = ${companyId}::uuid AND EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id AND ${isPublic})
      UNION SELECT unnest(${synonyms}::text[])
    ), words AS (
      SELECT DISTINCT regexp_split_to_table(text, '[^a-z]+') AS word FROM texts
    )
    SELECT word FROM words
    WHERE similarity(word, ${word}) >= ${minimum}
    ORDER BY similarity(word, ${word}) DESC, word ASC
    LIMIT 1`;
}
