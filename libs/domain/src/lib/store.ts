import type { BrandMode } from './tenancy';

/**
 * Public contracts of the online store (`/store/*`, no token). Only fields safe for anonymous visitors: never costs, suppliers,
 * tariff or SIN codes. Prices and stock DTOs arrive with the catalog block.
 */

/** `GET /store/ping`: proves the public + tenant path works. */
export interface StorePing {
  status: 'ok';
  /** company slug resolved from the host or the `X-Company` header */
  company: string;
  brand: BrandMode;
}

/** `GET /store/categories`: active categories with at least one published product (directly or in a child). */
export interface StoreCategory {
  id: string;
  name: string;
  parentId: string | null;
  icon: string;
  /** published, active products in the category and its children */
  productCount: number;
}

const ACCENTS: Record<string, string> = {
  á: 'a', à: 'a', ä: 'a', â: 'a', é: 'e', è: 'e', ë: 'e', ê: 'e', í: 'i', ì: 'i', ï: 'i', î: 'i',
  ó: 'o', ò: 'o', ö: 'o', ô: 'o', ú: 'u', ù: 'u', ü: 'u', û: 'u', ñ: 'n', ç: 'c',
};

/** URL-safe slug: lowercase ASCII, words joined by `-`. Mirrors the SQL backfill of the store migration. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[áàäâéèëêíìïîóòöôúùüûñç]/g, (c) => ACCENTS[c] ?? c)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Product slug: readable name plus the company-unique SKU, so it never collides inside a company. */
export function productSlug(name: string, sku: string): string {
  return [slugify(name), slugify(sku)].filter(Boolean).join('-');
}
