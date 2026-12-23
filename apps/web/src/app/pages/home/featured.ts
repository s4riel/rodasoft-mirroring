import type { StoreProductCard, StoreProductPage } from '@rodasoft/domain';
import { catchError, map, type Observable, of, switchMap } from 'rxjs';
import type { StoreApiClient } from '../../data-access/store-api.client';

/** The bearing the Home shows. `page` is null when its detail could not be read: the card alone still tells price, stock and size. */
export interface HomeFeatured {
  card: StoreProductCard;
  page: StoreProductPage | null;
}

const BALL_BEARINGS = 'rigidos-de-bolas';

/** A bearing with stock and measures: a featured ball bearing first, then any featured one, then any ball bearing. */
export function pickFeatured(cards: readonly StoreProductCard[]): StoreProductCard | null {
  const shown = cards.filter((c) => c.stock.level !== 'out' && c.dimensions?.d != null && c.dimensions.D != null);
  const ball = (c: StoreProductCard) => c.category.slug === BALL_BEARINGS;
  return shown.find((c) => c.featured && ball(c)) ?? shown.find((c) => c.featured) ?? shown.find(ball) ?? shown[0] ?? null;
}

/** null when the store has nothing to show or does not answer; it never fails, so the Home always renders. */
export function loadFeatured(api: Pick<StoreApiClient, 'products' | 'product'>): Observable<HomeFeatured | null> {
  return api.products({ sort: 'featured', inStock: true, pageSize: 24 }).pipe(
    switchMap((list) => {
      const card = pickFeatured(list.items);
      if (!card) return of(null);
      return api.product(card.slug).pipe(
        catchError(() => of(null)),
        map((page) => ({ card, page })),
      );
    }),
    catchError(() => of(null)),
  );
}
