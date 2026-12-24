import { storePartGlyph, type StorePartGlyph, type StoreProductCard } from '@rodasoft/domain';

/** What the browser keeps of a cart line: the product, how many, and enough to draw it before the server answers. */
export interface CartItem {
  productId: string;
  quantity: number;
  code: string;
  name: string;
  slug: string;
  photo: string | null;
  glyph: StorePartGlyph;
  /** unit price the buyer last saw, only to tell them when it changed; amounts always come from the quote */
  seenPrice: string | null;
}

export type CartProduct = Pick<StoreProductCard, 'id' | 'code' | 'name' | 'slug' | 'photo' | 'category'> & { price?: string };

export const CART_KEY = 'rs-cart';
export const CART_VERSION = 1;
/** the limits of `POST /store/checkout/quote` */
export const CART_MAX_LINES = 500;
export const CART_MAX_QUANTITY = 1_000_000;

export const clampQuantity = (quantity: number): number => Math.min(CART_MAX_QUANTITY, Math.max(1, Math.floor(quantity) || 1));

export const cartItemOf = (product: CartProduct, quantity: number): CartItem => ({
  productId: product.id,
  quantity: clampQuantity(quantity),
  code: product.code,
  name: product.name,
  slug: product.slug,
  photo: product.photo,
  glyph: storePartGlyph([product.category]),
  seenPrice: product.price ?? null,
});

const text = (value: unknown): value is string => typeof value === 'string';
const money = (value: unknown): value is string => text(value) && /^\d+(\.\d+)?$/.test(value);

/** A corrupt or foreign value is an empty cart, and a broken line is dropped: the stored cart is never trusted. */
export function parseCart(raw: string | null): CartItem[] {
  try {
    const stored = JSON.parse(raw ?? 'null') as { v?: unknown; items?: unknown } | null;
    if (stored?.v !== CART_VERSION || !Array.isArray(stored.items)) return [];
    const seen = new Set<string>();
    return (stored.items as (Record<string, unknown> | null)[])
      .flatMap((item): CartItem[] => {
        const { productId, quantity, code, name, slug, photo, glyph, seenPrice } = item ?? {};
        if (!text(productId) || seen.has(productId) || !Number.isInteger(quantity) || (quantity as number) < 1) return [];
        if (!text(code) || !text(name) || !text(slug)) return [];
        seen.add(productId);
        return [
          {
            productId,
            quantity: clampQuantity(quantity as number),
            code,
            name,
            slug,
            photo: text(photo) ? photo : null,
            glyph: (text(glyph) ? glyph : 'bearing') as StorePartGlyph,
            seenPrice: money(seenPrice) ? seenPrice : null,
          },
        ];
      })
      .slice(0, CART_MAX_LINES);
  } catch {
    return [];
  }
}

/** Reading or writing storage throws in some browsers (blocked, private mode, full): the cart then lives in memory only. */
export function readCart(storage: Pick<Storage, 'getItem'> | null): CartItem[] {
  try {
    return parseCart(storage?.getItem(CART_KEY) ?? null);
  } catch {
    return [];
  }
}

export function writeCart(storage: Pick<Storage, 'setItem'> | null, items: readonly CartItem[]): void {
  try {
    storage?.setItem(CART_KEY, JSON.stringify({ v: CART_VERSION, items }));
  } catch {
    // the cart stays in memory
  }
}
