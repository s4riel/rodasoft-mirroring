import type { StoreProductCard } from '@rodasoft/domain';
import { firstValueFrom, of, throwError } from 'rxjs';
import { loadFeatured, pickFeatured } from './featured';

const card = (code: string, extra: Partial<StoreProductCard> = {}): StoreProductCard => ({
  id: code,
  slug: code.toLowerCase(),
  code,
  name: code,
  brand: { slug: 'skf', name: 'SKF' },
  category: { slug: 'rigidos-de-bolas', name: 'Rígidos de bolas' },
  country: null,
  price: '85.00',
  photo: null,
  stock: { quantity: 9, level: 'in_stock' },
  featured: false,
  dimensions: { d: 25, D: 52, B: 15 },
  ...extra,
});

const list = (items: StoreProductCard[]) => of({ items, total: items.length, page: 1, pageSize: 24, pageCount: 1, priceBounds: null });

describe('Home featured bearing', () => {
  it('prefers a featured ball bearing with stock and measures', () => {
    const conical = card('30205', { featured: true, category: { slug: 'rodillos-conicos', name: 'C' } });
    expect(pickFeatured([conical, card('OUT', { featured: true, stock: { quantity: 0, level: 'out' } }), card('6205', { featured: true })])?.code).toBe('6205');
    expect(pickFeatured([card('A'), conical])?.code).toBe('30205');
    expect(pickFeatured([card('belt', { dimensions: null })])).toBeNull();
  });

  it('reads the detail of the chosen one and keeps the card when that fails', async () => {
    const api = { products: jest.fn(() => list([card('6205')])), product: jest.fn(() => throwError(() => new Error('down'))) };
    expect(await firstValueFrom(loadFeatured(api as never))).toEqual({ card: card('6205'), page: null });
  });

  it('is empty, not an error, when the API fails or the store has nothing', async () => {
    const down = { products: () => throwError(() => new Error('down')), product: jest.fn() };
    expect(await firstValueFrom(loadFeatured(down as never))).toBeNull();
    const empty = { products: () => list([]), product: jest.fn() };
    expect(await firstValueFrom(loadFeatured(empty as never))).toBeNull();
    expect(empty.product).not.toHaveBeenCalled();
  });
});
