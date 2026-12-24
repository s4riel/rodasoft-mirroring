import { DOCUMENT } from '@angular/common';
import { inject, Injectable } from '@angular/core';
import type { CartProduct } from '../cart/cart-storage';
import { CartStore } from '../cart/cart.store';
import { flyToCart } from '../cart/fly-to-cart';

/** The one place the store's "Agregar al carrito" buttons go through (HU-WEB-09). */
@Injectable({ providedIn: 'root' })
export class CartActions {
  private readonly cart = inject(CartStore);
  private readonly document = inject(DOCUMENT);

  /** Adds, shows the item travelling from the pressed button to the cart and then the mini cart. */
  add(product: CartProduct, quantity = 1, pressed?: Element | null): void {
    this.cart.add(product, quantity);
    const wait = flyToCart(this.document, pressed);
    if (wait) setTimeout(() => this.cart.openMini(), wait);
    else this.cart.openMini();
  }
}
