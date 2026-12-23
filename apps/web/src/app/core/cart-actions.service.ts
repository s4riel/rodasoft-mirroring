import { inject, Injectable } from '@angular/core';
import type { StoreProductCard } from '@rodasoft/domain';
import { ToastService } from '@rodasoft/ui';

/** The one place the store's "Agregar al carrito" buttons go through. The cart arrives in block S4 and connects here. */
@Injectable({ providedIn: 'root' })
export class CartActions {
  private readonly toast = inject(ToastService);

  /** Until S4 the click only answers, and says that nothing was added. */
  add(product: Pick<StoreProductCard, 'id' | 'code'>, quantity = 1): void {
    const what = quantity > 1 ? `${quantity} × ${product.code} no se agregaron` : `${product.code} no se agregó`;
    this.toast.info(`El carrito estará disponible pronto. ${what}.`);
  }
}
