import { ChangeDetectionStrategy, Component, computed, effect, inject, untracked } from '@angular/core';
import { Decimal } from '@rodasoft/domain';
import { CartLineComponent, MiniCartComponent } from '@rodasoft/ui';
import { StoreApiClient } from '../data-access/store-api.client';
import { CartStore } from './cart.store';

/** Connects the mini cart to the store: the line just added and the subtotal of the whole cart. */
@Component({
  selector: 'rs-cart-mini',
  imports: [MiniCartComponent, CartLineComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './cart-mini.component.html',
})
export class CartMiniComponent {
  protected readonly cart = inject(CartStore);
  private readonly api = inject(StoreApiClient);

  protected readonly line = computed(() => this.cart.lines().find((l) => l.productId === this.cart.lastAddedId()) ?? null);
  protected readonly subtotal = computed(() => {
    const quote = this.cart.quote();
    return quote ? Decimal.of(quote.subtotal).format() : '';
  });

  constructor() {
    // amounts are only asked for while the panel is on screen
    effect((onCleanup) => {
      if (this.cart.miniOpen()) onCleanup(untracked(() => this.cart.watch()));
    });
  }

  protected photo(file: string | null): string | null {
    return file ? this.api.photoUrl(file) : null;
  }

  protected money(amount: string | null): string {
    return amount ? Decimal.of(amount).format() : '';
  }
}
