import { slugify } from '@rodasoft/domain';

/**
 * URL keys for records that have no slug column (categories and brands). The key is the slugified name; when two records give the same
 * one the later in `items` order gets `-2`, `-3`… Callers pass the items in a stable order (sort order, name, id) and every record of the
 * company, active or not, so a key does not move when another record is deactivated.
 */
export function uniqueSlugs<T extends { id: string }>(items: readonly T[], nameOf: (item: T) => string, fallback: string): Map<string, string> {
  const taken = new Set<string>();
  const byId = new Map<string, string>();
  for (const item of items) {
    const base = slugify(nameOf(item)) || fallback;
    let slug = base;
    for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
    taken.add(slug);
    byId.set(item.id, slug);
  }
  return byId;
}

/** The file name of a stored key (`<company>/photo/<file>`), which is what the public file endpoint takes. */
export function fileNameOfKey(key: string): string {
  return key.split('/').pop() ?? key;
}

/** Decimal(14,2) as the plain string the contracts carry. */
export function money(value: { toFixed(places: number): string } | string | number): string {
  return typeof value === 'object' ? value.toFixed(2) : Number(value).toFixed(2);
}
