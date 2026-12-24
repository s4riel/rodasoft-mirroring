import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { StoreCheckoutQuote, StoreQuoteLine } from '@rodasoft/domain';
import { of, Subject, throwError } from 'rxjs';
import { StoreApiClient } from '../data-access/store-api.client';
import { CART_KEY, parseCart, type CartProduct } from './cart-storage';
import { CartStore, QUOTE_DEBOUNCE_MS } from './cart.store';

const product = (id: string, price = '10.00'): CartProduct => ({
  id,
  code: id.toUpperCase(),
  name: `Producto ${id}`,
  slug: id,
  photo: null,
  category: { slug: 'rodamientos', name: 'Rodamientos' },
  price,
});

const line = (productId: string, changes: Partial<StoreQuoteLine> = {}): StoreQuoteLine => ({
  productId,
  name: productId,
  code: productId,
  quantity: 1,
  unitPrice: '10.00',
  lineTotal: '10.00',
  available: true,
  reason: null,
  availableQuantity: null,
  ...changes,
});

const quote = (lines: StoreQuoteLine[]): StoreCheckoutQuote => ({
  lines,
  subtotal: '10.00',
  roundingAmount: '0.00',
  total: '10.00',
  pickupPoints: [],
  shippingZones: [],
  paymentMethods: [],
  expiryHours: 24,
  gatheredFromBranches: false,
});

const stored = () => parseCart(localStorage.getItem(CART_KEY));

describe('cart storage', () => {
  it('reads nothing from a corrupt, foreign or older value', () => {
    for (const raw of [null, '', 'not json', '[]', '{"v":0,"items":[]}', '{"v":1,"items":{}}']) expect(parseCart(raw)).toEqual([]);
  });

  it('keeps the good lines and drops the broken and repeated ones', () => {
    const good = { productId: 'a', quantity: 2, code: 'A', name: 'A', slug: 'a', seenPrice: 'free' };
    const raw = JSON.stringify({ v: 1, items: [good, good, null, { ...good, productId: 'b', quantity: -1 }, { productId: 'c', quantity: 1 }] });
    expect(parseCart(raw)).toEqual([{ ...good, photo: null, glyph: 'bearing', seenPrice: null }]);
  });
});

describe('CartStore', () => {
  const api = { quote: jest.fn() };
  const create = () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), { provide: StoreApiClient, useValue: api }] });
    return TestBed.inject(CartStore);
  };
  const settle = () => jest.advanceTimersByTime(QUOTE_DEBOUNCE_MS);

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    localStorage.clear();
    api.quote.mockReturnValue(of(quote([line('a')])));
  });
  afterEach(() => jest.useRealTimers());

  it('adds, sums quantities and remembers them in the browser', () => {
    const cart = create();
    cart.add(product('a'), 2);
    cart.add(product('a'), 1);
    cart.add(product('b'), 1);

    expect(cart.count()).toBe(4);
    expect(stored().map((i) => [i.productId, i.quantity])).toEqual([['a', 3], ['b', 1]]);
    expect(api.quote).not.toHaveBeenCalled();
  });

  it('keeps what was stored when something is added before the cart was read', () => {
    create().add(product('a'), 1);
    TestBed.resetTestingModule();

    const cart = create();
    cart.add(product('b'), 1);

    expect(cart.count()).toBe(2);
  });

  it('asks once after a burst of changes, only while a screen watches', () => {
    const cart = create();
    cart.add(product('a'), 1);
    const stop = cart.watch();
    cart.setQuantity('a', 2);
    cart.setQuantity('a', 3);
    settle();

    expect(api.quote).toHaveBeenCalledTimes(1);
    expect(api.quote).toHaveBeenCalledWith([{ productId: 'a', quantity: 3 }]);
    expect(cart.status()).toBe('ready');

    stop();
    cart.setQuantity('a', 4);
    settle();
    expect(api.quote).toHaveBeenCalledTimes(1);
  });

  it('lets the last question win over a slower older one', () => {
    const first = new Subject<StoreCheckoutQuote>();
    const second = new Subject<StoreCheckoutQuote>();
    api.quote.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const cart = create();
    cart.add(product('a'), 1);
    cart.watch();
    settle();
    cart.setQuantity('a', 2);
    settle();

    second.next(quote([line('a', { unitPrice: '12.00' })]));
    first.next(quote([line('a', { unitPrice: '11.00' })]));

    expect(cart.lines()[0]?.unitPrice).toBe('12.00');
    expect(cart.lines()[0]?.lineTotal).toBe('24.00');
  });

  it('takes prices from the server and says when one changed', () => {
    api.quote.mockReturnValue(of(quote([line('a', { unitPrice: '15.00' })])));
    const cart = create();
    cart.add(product('a', '10.00'), 1);
    cart.watch();
    settle();

    expect(cart.lines()[0]).toMatchObject({ unitPrice: '15.00', previousPrice: '10.00' });
    expect(stored()[0]?.seenPrice).toBe('15.00');
  });

  it('never changes a quantity on its own when there is less stock, and cannot be finished', () => {
    api.quote.mockReturnValue(of(quote([line('a', { available: false, reason: 'INSUFFICIENT_STOCK', availableQuantity: 2 })])));
    const cart = create();
    cart.add(product('a'), 5);
    cart.watch();
    settle();

    expect(cart.lines()[0]).toMatchObject({ quantity: 5, availableQuantity: 2, lineTotal: null });
    expect(cart.canFinish()).toBe(false);
    cart.setQuantity('a', 2);
    settle();
    expect(cart.lines()[0]?.availableQuantity).toBeNull();
  });

  it('keeps the cart through a network error and asks again on retry', () => {
    api.quote.mockReturnValueOnce(throwError(() => new Error('offline')));
    const cart = create();
    cart.add(product('a'), 1);
    cart.watch();
    settle();
    expect(cart.status()).toBe('error');
    expect(cart.count()).toBe(1);

    cart.retry();
    settle();
    expect(cart.status()).toBe('ready');
  });

  it('puts a removed line back where it was', () => {
    const cart = create();
    for (const id of ['a', 'b', 'c']) cart.add(product(id), 1);
    cart.remove('b');
    expect(stored().map((i) => i.productId)).toEqual(['a', 'c']);

    cart.undoRemove();
    expect(stored().map((i) => i.productId)).toEqual(['a', 'b', 'c']);
    expect(cart.removed()).toBeNull();
  });

  it('follows the changes made in another tab', () => {
    const cart = create();
    cart.add(product('a'), 1);
    const other = [{ productId: 'z', quantity: 7, code: 'Z', name: 'Z', slug: 'z' }];
    localStorage.setItem(CART_KEY, JSON.stringify({ v: 1, items: other }));

    window.dispatchEvent(new StorageEvent('storage', { key: CART_KEY }));

    expect(cart.count()).toBe(7);
  });

  it('works in memory when the browser blocks storage', () => {
    const get = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    const set = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const cart = create();
    cart.add(product('a'), 1);
    expect(cart.count()).toBe(1);
    get.mockRestore();
    set.mockRestore();
  });
});
