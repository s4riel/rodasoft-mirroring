import type { Prisma } from '@prisma/client';

/** What the rule reads of a product. */
export const ONLINE_SALE_SELECT = { id: true, isPublished: true, status: true, slug: true } satisfies Prisma.ProductSelect;

export type OnlineSaleProduct = Prisma.ProductGetPayload<{ select: typeof ONLINE_SALE_SELECT }>;

/**
 * The single answer to "can this be sold online?", used by the quote and by the order.
 *
 * Merge point with the catalog block (S1): once `Product.storeStockCap` exists, add it to `ONLINE_SALE_SELECT` and refuse a
 * quantity above the cap here (`quantity` is already passed), so the checkout never sells more than the store shows.
 */
export function canBeSoldOnline(product: OnlineSaleProduct, quantity: number): boolean {
  return product.isPublished && product.status === 'ACTIVE' && Boolean(product.slug) && quantity > 0;
}
