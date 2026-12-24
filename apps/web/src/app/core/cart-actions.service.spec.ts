import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CartStore } from '../cart/cart.store';
import { StoreApiClient } from '../data-access/store-api.client';
import { CartActions } from './cart-actions.service';

describe('CartActions', () => {
  it('adds to the cart and opens the mini cart', () => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), { provide: StoreApiClient, useValue: {} }] });
    const cart = TestBed.inject(CartStore);

    TestBed.inject(CartActions).add({ id: 'a', code: '6205', name: 'Rodamiento', slug: 'r', photo: null, category: { slug: 'x', name: 'X' } }, 2);

    expect(cart.count()).toBe(2);
    expect(cart.lastAddedId()).toBe('a');
    expect(cart.miniOpen()).toBe(true);
  });
});
