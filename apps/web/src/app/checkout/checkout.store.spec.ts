import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { CreateStoreOrderInput } from '@rodasoft/domain';
import { of, Subject, throwError } from 'rxjs';
import { parseCart, CART_KEY } from '../cart/cart-storage';
import { CartStore, QUOTE_DEBOUNCE_MS } from '../cart/cart.store';
import { OrderApi } from '../data-access/order.api';
import { StoreApiClient } from '../data-access/store-api.client';
import { ORDERS_KEY } from '../order/order-tokens';
import { ATTEMPT_KEY, PENDING_KEY, REPLAY_MS } from './checkout-attempt';
import { DRAFT_KEY } from './checkout-draft';
import { CheckoutStore } from './checkout.store';
import { checkoutQuote, filledDraft, orderView, storeCart, storeDraft } from './checkout.testing';

const refusal = (status: number, code = '', details?: unknown) => throwError(() => new HttpErrorResponse({ status, error: { code, details } }));
const offline = () => throwError(() => new HttpErrorResponse({ status: 0 }));
const created = () => of({ token: 'secret-token', order: orderView() });

describe('CheckoutStore', () => {
  const api = { quote: jest.fn() };
  const orders = { create: jest.fn() };
  let cart: InstanceType<typeof CartStore>;
  let router: Router;

  async function start(): Promise<CheckoutStore> {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideRouter([]), { provide: StoreApiClient, useValue: api }, { provide: OrderApi, useValue: orders }],
    });
    router = TestBed.inject(Router);
    jest.spyOn(router, 'navigate').mockResolvedValue(true);
    cart = TestBed.inject(CartStore);
    const store = TestBed.inject(CheckoutStore);
    cart.watch();
    await store.enter();
    quoteArrives();
    return store;
  }

  const quoteArrives = () => {
    TestBed.tick();
    jest.advanceTimersByTime(QUOTE_DEBOUNCE_MS);
  };
  const sent = (call: number) => orders.create.mock.calls[call] as [CreateStoreOrderInput, string];

  beforeEach(() => {
    jest.useFakeTimers();
    jest.resetAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    api.quote.mockReturnValue(of(checkoutQuote()));
    orders.create.mockReturnValue(created());
    storeCart();
    storeDraft(filledDraft());
  });
  afterEach(() => jest.useRealTimers());

  it('creates the order, keeps the token, forgets the personal data and only then empties the cart', async () => {
    const store = await start();
    await store.confirm();

    expect(sent(0)[0]).toEqual({
      items: [{ productId: 'a', quantity: 2 }],
      fulfillment: { type: 'PICKUP', branchId: 'b1' },
      contact: { name: 'Compradora de Prueba', phone: '70000000' },
      billing: { documentType: 1, documentNumber: '1234567', name: 'Compradora de Prueba' },
      paymentMethod: 'QR',
      expectedTotal: '170.00',
    });
    expect(sent(0)[1]).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.parse(localStorage.getItem(ORDERS_KEY) as string)).toEqual([{ code: 'PED-000001', token: 'secret-token' }]);
    expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(sessionStorage.getItem(ATTEMPT_KEY)).toBeNull();
    expect(parseCart(localStorage.getItem(CART_KEY))).toEqual([]);
    expect(router.navigate).toHaveBeenCalledWith(['/pedido', 'PED-000001'], { replaceUrl: true, fragment: undefined });
    expect(JSON.stringify(localStorage)).not.toContain('Compradora');
  });

  it('adds the zone cost to the total it expects, and nothing for a zone to be agreed', async () => {
    storeDraft(filledDraft({ fulfillment: 'DELIVERY', zoneId: 'z1', address: ' Calle 2 ' }));
    const store = await start();
    expect(store.payable()).toBe('185.50');
    orders.create.mockReturnValue(refusal(409, 'TOO_MANY_UNPAID_ORDERS'));
    await store.confirm();
    expect(sent(0)[0]).toMatchObject({ expectedTotal: '185.50', fulfillment: { type: 'DELIVERY', zoneId: 'z1', address: 'Calle 2' } });

    store.patch({ zoneId: 'z2' });
    expect(store.shipping()?.cost).toBeNull();
    expect(store.payable()).toBe('170.00');
  });

  it('sends one order for a double click', async () => {
    const answer = new Subject<unknown>();
    orders.create.mockReturnValue(answer);
    const store = await start();
    const first = store.confirm();
    const second = store.confirm();
    expect(orders.create).toHaveBeenCalledTimes(1);
    answer.next({ token: 't', order: orderView() });
    answer.complete();
    await Promise.all([first, second]);
  });

  it('asks again with the same key and body after a lost answer, and nothing else can be sent meanwhile', async () => {
    orders.create.mockReturnValueOnce(offline());
    const store = await start();
    await store.confirm();
    expect(store.phase()).toBe('unknown');
    expect(parseCart(localStorage.getItem(CART_KEY))).toHaveLength(1);
    store.patch({ name: 'Otro nombre' });
    await store.confirm();
    expect(orders.create).toHaveBeenCalledTimes(1);

    await store.confirmPending();
    expect(sent(1)).toEqual(sent(0));
    expect(store.phase()).toBe('placed');
  });

  it('settles by itself a purchase that a reload left without an answer, even if the cart now shows no stock', async () => {
    orders.create.mockReturnValueOnce(new Subject());
    const store = await start();
    void store.confirm();
    const first = sent(0);
    TestBed.resetTestingModule();
    // the first request reserved the units, so the quote now says there are none
    api.quote.mockReturnValue(of(checkoutQuote({ lines: [{ ...checkoutQuote().lines[0]!, available: false, reason: 'INSUFFICIENT_STOCK', availableQuantity: 0 }] })));

    const reloaded = await start();

    expect(sent(1)).toEqual(first);
    expect(reloaded.phase()).toBe('placed');
  });

  it('keeps the key while the repeat is throttled or the server fails', async () => {
    orders.create.mockReturnValueOnce(refusal(500)).mockReturnValueOnce(refusal(429, 'TOO_MANY_REQUESTS'));
    const store = await start();
    await store.confirm();
    await store.confirmPending();
    expect(store.phase()).toBe('unknown');
    expect(sessionStorage.getItem(ATTEMPT_KEY)).not.toBeNull();
    await store.confirmPending();
    expect(sent(2)).toEqual(sent(0));
  });

  it('shows the new total after PRICE_CHANGED and never accepts it by itself; the new body gets a new key', async () => {
    orders.create.mockReturnValueOnce(refusal(409, 'PRICE_CHANGED', { total: '180.00' }));
    const store = await start();
    api.quote.mockReturnValue(of(checkoutQuote({ total: '180.00', subtotal: '180.00' })));
    await store.confirm();

    expect(store.problem()?.message).toContain('Ahora son Bs 180,00 (antes Bs 170,00)');
    quoteArrives();
    expect(orders.create).toHaveBeenCalledTimes(1);
    expect(store.payable()).toBe('180.00');

    await store.confirm();
    expect(sent(1)[0].expectedTotal).toBe('180.00');
    expect(sent(1)[1]).not.toBe(sent(0)[1]);
  });

  it('names the products that ran out and leads to the cart', async () => {
    orders.create.mockReturnValue(refusal(409, 'INSUFFICIENT_STOCK', { productIds: ['a'] }));
    const store = await start();
    await store.confirm();
    expect(store.problem()).toMatchObject({ cartLink: true, message: 'Ajusta en tu carrito: 6205 (Rodamiento 6205).' });
    expect(store.phase()).toBe('editing');
  });

  it('goes back to the field the server refused', async () => {
    orders.create.mockReturnValue(refusal(400, 'INVALID_BILLING_DOCUMENT', { reason: 'FORMAT' }));
    const store = await start();
    await store.confirm();
    expect(store.step()).toBe(1);
    expect(store.errors().documentNumber).toContain('El CI');
    store.patch({ documentNumber: '7654321' });
    expect(store.errors().documentNumber).toBeUndefined();
  });

  it('drops the zone that is no longer offered', async () => {
    storeDraft(filledDraft({ fulfillment: 'DELIVERY', zoneId: 'z1', address: 'Calle 2' }));
    orders.create.mockReturnValue(refusal(400, 'SHIPPING_ZONE_UNAVAILABLE'));
    const store = await start();
    await store.confirm();
    expect(store.step()).toBe(2);
    expect(store.draft().zoneId).toBeNull();
  });

  it('does not let a step be skipped with something missing', async () => {
    storeDraft(filledDraft({ step: 1, phone: 'abc' }));
    const store = await start();
    expect(store.errors()).toEqual({});
    expect(store.goTo(3)).toBe(false);
    expect(store.step()).toBe(1);
    expect(store.errors().phone).toContain('Revisa el teléfono');
  });

  it('gives a link to the order when its page does not open', async () => {
    const store = await start();
    jest.spyOn(router, 'navigate').mockRejectedValue(new Error('chunk'));
    await store.confirm();
    expect(store.stranded()).toEqual({ code: 'PED-000001', href: '/pedido/PED-000001' });
  });

  it('takes the same key for the same purchase in another tab, and forgets it once answered', async () => {
    orders.create.mockReturnValueOnce(offline());
    const store = await start();
    await store.confirm();
    expect(localStorage.getItem(PENDING_KEY)).not.toContain('Compradora');
    // another tab: the same cart and storage, its own session
    TestBed.resetTestingModule();
    sessionStorage.clear();
    storeDraft(filledDraft());
    const other = await start();
    await other.confirm();
    expect(sent(1)).toEqual(sent(0));
    expect(localStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it('does not send an old attempt again until the buyer asks', async () => {
    orders.create.mockReturnValueOnce(offline());
    const store = await start();
    await store.confirm();
    TestBed.resetTestingModule();
    jest.advanceTimersByTime(REPLAY_MS);

    const later = await start();
    expect(orders.create).toHaveBeenCalledTimes(1);
    expect(later.phase()).toBe('unknown');
    await later.confirmPending();
    expect(sent(1)).toEqual(sent(0));
  });

  it('keeps the key when a repeat is answered by something that says nothing about the first request', async () => {
    orders.create.mockReturnValueOnce(offline()).mockReturnValueOnce(refusal(403));
    const store = await start();
    await store.confirm();
    await store.confirmPending();
    expect(store.phase()).toBe('unknown');
    expect(sessionStorage.getItem(ATTEMPT_KEY)).not.toBeNull();
  });

  it('keeps what was typed for this tab only', async () => {
    const store = await start();
    store.patch({ notes: 'Llamar antes' });
    TestBed.tick();
    expect(sessionStorage.getItem(DRAFT_KEY)).toContain('Llamar antes');
    expect(JSON.stringify(localStorage)).not.toContain('Llamar antes');
  });
});
