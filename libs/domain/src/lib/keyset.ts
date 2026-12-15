/**
 * Keyset (cursor) pagination for big, append-mostly tables (sales, stock movements, invoices, journal entries).
 * `page`/`skip` makes Postgres walk and discard every skipped row and needs a `count(*)` per request; a cursor
 * resumes right after the last row seen using the sort index, so the cost does not grow with the page number.
 *
 * The sort is always `(<field> DESC, id DESC)` (newest first, `id` breaks ties), and the cursor is an opaque string.
 */

export const KEYSET_LIMIT_DEFAULT = 25;
export const KEYSET_LIMIT_MAX = 100;

/** One page of a cursor-paginated list; `nextCursor` is null on the last page. */
export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
  limit: number;
}

export interface KeysetPosition {
  /** Value of the sort field of the last row (a date for every list today). */
  at: Date;
  id: string;
}

export function clampKeysetLimit(value: number | undefined, max = KEYSET_LIMIT_MAX, fallback = KEYSET_LIMIT_DEFAULT): number {
  if (!value || !Number.isFinite(value) || value < 1) return Math.min(fallback, max);
  return Math.min(Math.floor(value), max);
}

// The domain lib has no DOM/Node typings (no btoa/Buffer): the cursor is the JSON made URL-safe with percent-encoding.
const toToken = (text: string): string => encodeURIComponent(text);
const fromToken = (value: string): string => decodeURIComponent(value);

export function encodeCursor(position: KeysetPosition): string {
  return toToken(JSON.stringify([position.at.toISOString(), position.id]));
}

/** Returns null for anything that is not a cursor this module produced (the caller answers 400). */
export function decodeCursor(cursor: string): KeysetPosition | null {
  try {
    const parsed: unknown = JSON.parse(fromToken(cursor));
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [iso, id] = parsed as [unknown, unknown];
    if (typeof iso !== 'string' || typeof id !== 'string') return null;
    const at = new Date(iso);
    if (Number.isNaN(at.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) return null;
    return { at, id };
  } catch {
    return null;
  }
}

/**
 * Where-fragment (Prisma-compatible) selecting the rows strictly after `position` in `(field DESC, id DESC)` order.
 * Combine it with the list filters through `AND`.
 */
export function keysetAfter<K extends string>(field: K, position: KeysetPosition) {
  return {
    OR: [{ [field]: { lt: position.at } }, { [field]: position.at, id: { lt: position.id } }],
  } as { OR: Record<string, unknown>[] };
}

/**
 * Turns the `limit + 1` rows fetched into a page: the extra row only proves there is a next page and is dropped.
 * `positionOf` extracts the sort value and id of a row to build the next cursor.
 */
export function toCursorPage<T, R>(rows: R[], limit: number, map: (row: R) => T, positionOf: (row: R) => KeysetPosition): CursorPage<T> {
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const last = pageRows[pageRows.length - 1];
  return {
    items: pageRows.map(map),
    nextCursor: hasMore && last ? encodeCursor(positionOf(last)) : null,
    limit,
  };
}
