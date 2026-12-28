import { DOCUMENT } from '@angular/common';
import { computed, DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { patchState, signalStore, withComputed, withHooks, withMethods, withState } from '@ngrx/signals';
import { Decimal, type StoreCheckoutQuote, type StoreQuoteLine } from '@rodasoft/domain';
import { catchError, debounceTime, map, of, Subject, switchMap } from 'rxjs';
import { StoreApiClient } from '../data-access/store-api.client';
import { CART_KEY, CART_MAX_LINES, cartItemOf, clampQuantity, readCart, writeCart, type CartItem, type CartProduct } from './cart-storage';

export const QUOTE_DEBOUNCE_MS = 300;

export type QuoteStatus = 'idle' | 'loading' | 'ready' | 'error';

interface CartState {
  /** false until the browser's cart was read: never true on the server */
  ready: boolean;
  items: CartItem[];
  quote: StoreCheckoutQuote | null;
  status: QuoteStatus;
  /** previous unit price of the lines whose price changed, by product */
  previousPrices: Record<string, string>;
  removed: { item: CartItem; index: number } | null;
  /** product of the last "add", shown by the mini cart */
  lastAddedId: string | null;
  miniOpen: boolean;
  /** branch chosen at the checkout, sent with the quote; null anywhere else */
  pickupBranchId: string | null;
}

export interface CartLineView extends CartItem {
  /** what the server says about this product; null until it answered */
  quoted: StoreQuoteLine | null;
  unitPrice: string | null;
  lineTotal: string | null;
  notForSale: boolean;
  /** units on sale when the line asks for more */
  availableQuantity: number | null;
  previousPrice: string | null;
}

export function cartLines(items: readonly CartItem[], quote: StoreCheckoutQuote | null, previousPrices: Record<string, string>): CartLineView[] {
  const quoted = new Map(quote?.lines.map((line) => [line.productId, line]));
  return items.map((item) => {
    const line = quoted.get(item.productId) ?? null;
    const unitPrice = line?.unitPrice ?? null;
    // the server said how many there are: it still holds after the buyer changes the quantity
    const availableQuantity = line && line.availableQuantity !== null && item.quantity > line.availableQuantity ? line.availableQuantity : null;
    const notForSale = line?.reason === 'NOT_FOR_SALE';
    return {
      ...item,
      quoted: line,
      unitPrice,
      lineTotal: unitPrice && !notForSale && availableQuantity === null ? Decimal.of(unitPrice).mul(item.quantity).toString() : null,
      notForSale,
      availableQuantity,
      previousPrice: previousPrices[item.productId] ?? null,
    };
  });
}

const initialState: CartState = { ready: false, items: [], quote: null, status: 'idle', previousPrices: {}, removed: null, lastAddedId: null, miniOpen: false, pickupBranchId: null };

/**
 * The store's cart (HU-WEB-09). The browser keeps products and quantities; prices, names and stock come from the quote, asked
 * again (debounced, last answer wins) while a screen is watching. Quantities only change when the buyer changes them.
 */
export const CartStore = signalStore(
  { providedIn: 'root' },
  withState<CartState>(initialState),
  withComputed(({ items, quote, previousPrices, status }) => ({
    count: computed(() => items().reduce((sum, item) => sum + item.quantity, 0)),
    lines: computed(() => cartLines(items(), quote(), previousPrices())),
    stale: computed(() => status() === 'loading' || status() === 'error'),
  })),
  withComputed(({ lines, status, quote }) => ({
    hasProblems: computed(() => lines().some((line) => line.notForSale || line.availableQuantity !== null)),
    /** The buyer can go on: every line was quoted and can be sold as it is. */
    canFinish: computed(() => status() === 'ready' && quote() !== null && lines().length > 0 && lines().every((line) => line.lineTotal !== null)),
  })),
  withMethods((store) => {
    const api = inject(StoreApiClient);
    const document = inject(DOCUMENT);
    const destroyRef = inject(DestroyRef);
    const ask = new Subject<void>();
    let watchers = 0;

    const storage = (): Storage | null => {
      try {
        return document.defaultView?.localStorage ?? null;
      } catch {
        return null;
      }
    };

    const refresh = () => {
      if (watchers === 0 || !store.ready()) return;
      if (store.items().length === 0) {
        patchState(store, { quote: null, status: 'idle' });
      } else {
        patchState(store, { status: 'loading' });
      }
      ask.next();
    };

    const accept = (quote: StoreCheckoutQuote) => {
      const prices = new Map(quote.lines.map((line) => [line.productId, line.unitPrice]));
      const previousPrices = { ...store.previousPrices() };
      const items = store.items().map((item) => {
        const price = prices.get(item.productId);
        if (!price || price === item.seenPrice) return item;
        if (item.seenPrice && !Decimal.of(item.seenPrice).eq(Decimal.of(price))) previousPrices[item.productId] = item.seenPrice;
        return { ...item, seenPrice: price };
      });
      patchState(store, { quote, items, previousPrices, status: 'ready' });
      writeCart(storage(), items);
    };

    ask
      .pipe(
        debounceTime(QUOTE_DEBOUNCE_MS),
        // a newer question cancels the older one, so a late answer never overwrites a newer cart
        switchMap(() => {
          const items = store.items().map(({ productId, quantity }) => ({ productId, quantity }));
          if (!items.length) return of(null);
          const branch = store.pickupBranchId();
          return (branch ? api.quote(items, branch) : api.quote(items)).pipe(
            map((quote) => ({ quote, error: null as unknown })),
            catchError((error: unknown) => of({ quote: null, error })),
          );
        }),
        takeUntilDestroyed(destroyRef),
      )
      .subscribe((answer) => {
        if (!answer) return;
        if (answer.quote) accept(answer.quote);
        else if (store.pickupBranchId() && (answer.error as { error?: { code?: string } } | null)?.error?.code === 'PICKUP_POINT_UNAVAILABLE') {
          // the branch stopped taking pickups: ask again without it, and the checkout drops it from its options
          patchState(store, { pickupBranchId: null });
          refresh();
        } else patchState(store, { status: 'error' });
      });

    const save = (items: CartItem[], extra: Partial<CartState> = {}) => {
      patchState(store, { items, ...extra });
      writeCart(storage(), items);
      refresh();
    };

    /** Reads the browser's cart; safe to call more than once, and a no-op on the server. */
    const hydrate = () => {
      if (store.ready() || !document.defaultView) return;
      patchState(store, { ready: true, items: readCart(storage()) });
      refresh();
    };

    return {
      hydrate,
      /** Another tab changed the cart. */
      reload(): void {
        patchState(store, { items: readCart(storage()), removed: null });
        refresh();
      },
      add(product: CartProduct, quantity: number): void {
        hydrate();
        const found = store.items().find((item) => item.productId === product.id);
        const items = found
          ? store.items().map((item) => (item === found ? { ...item, quantity: clampQuantity(item.quantity + quantity) } : item))
          : [...store.items(), cartItemOf(product, quantity)].slice(0, CART_MAX_LINES);
        save(items, { lastAddedId: product.id, removed: null });
      },
      setQuantity(productId: string, quantity: number): void {
        save(store.items().map((item) => (item.productId === productId ? { ...item, quantity: clampQuantity(quantity) } : item)));
      },
      remove(productId: string): void {
        const index = store.items().findIndex((item) => item.productId === productId);
        const item = store.items()[index];
        if (!item) return;
        save(
          store.items().filter((other) => other !== item),
          { removed: { item, index } },
        );
      },
      undoRemove(): void {
        const removed = store.removed();
        if (!removed || store.items().some((item) => item.productId === removed.item.productId)) return;
        const items = [...store.items()];
        items.splice(removed.index, 0, removed.item);
        save(items, { removed: null });
      },
      setPickupBranch(pickupBranchId: string | null): void {
        if (pickupBranchId === store.pickupBranchId()) return;
        patchState(store, { pickupBranchId });
        refresh();
      },
      /** An order was created: what it took leaves the cart; anything added meanwhile stays. */
      removeOrdered(ordered: readonly { productId: string; quantity: number }[]): void {
        hydrate();
        const taken = new Map(ordered.map((line) => [line.productId, line.quantity]));
        const items = store.items().flatMap((item) => {
          const left = item.quantity - (taken.get(item.productId) ?? 0);
          return left > 0 ? [{ ...item, quantity: left }] : [];
        });
        save(items, { removed: null, previousPrices: {}, lastAddedId: null, miniOpen: false });
      },
      openMini(): void {
        patchState(store, { miniOpen: true });
      },
      setMini(miniOpen: boolean): void {
        patchState(store, { miniOpen });
      },
      retry: refresh,
      /** A screen that shows amounts calls this while it lives; returns how to stop. */
      watch(): () => void {
        watchers++;
        refresh();
        let done = false;
        return () => {
          if (!done) watchers--;
          done = true;
        };
      },
    };
  }),
  withHooks({
    onInit(store) {
      const window = inject(DOCUMENT).defaultView;
      const onStorage = (event: StorageEvent) => {
        if (store.ready() && (event.key === CART_KEY || event.key === null)) store.reload();
      };
      window?.addEventListener('storage', onStorage);
      inject(DestroyRef).onDestroy(() => window?.removeEventListener('storage', onStorage));
    },
  }),
);
