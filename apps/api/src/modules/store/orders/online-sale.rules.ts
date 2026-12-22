import type { Prisma } from '@prisma/client';

/** What the rule reads of a product. */
export const ONLINE_SALE_SELECT = { id: true, isPublished: true, status: true, slug: true, storeStockCap: true } satisfies Prisma.ProductSelect;

export type OnlineSaleProduct = Prisma.ProductGetPayload<{ select: typeof ONLINE_SALE_SELECT }>;

/** The single answer to "can this be sold online?", used by the quote and by the order. */
export function canBeSoldOnline(product: OnlineSaleProduct, quantity: number): boolean {
  return product.isPublished && product.status === 'ACTIVE' && Boolean(product.slug) && quantity > 0;
}

/** Whether the quantity is above the stock the ERP lets the store show, so the checkout never sells more than the buyer sees. */
export function exceedsWebStock(product: Pick<OnlineSaleProduct, 'storeStockCap'>, quantity: number): boolean {
  return product.storeStockCap !== null && quantity > product.storeStockCap;
}
