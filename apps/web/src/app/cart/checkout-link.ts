import { inject, type Signal } from '@angular/core';
import { Decimal } from '@rodasoft/domain';
import { injectStoreWhatsapp } from '../core/store-whatsapp';
import { CartStore, type CartLineView } from './cart.store';

/** how many lines the message writes: a `wa.me` link has a length limit */
const MESSAGE_LINES = 40;

/** The order as a message; a very long cart is summarised. */
export function cartMessage(lines: readonly CartLineView[], total: string | null): string {
  const shown = lines.slice(0, MESSAGE_LINES).map((line) => `• ${line.quantity} × ${line.code} — ${line.name}`);
  if (lines.length > shown.length) shown.push(`… y ${lines.length - shown.length} productos más`);
  return ['Hola Rodalaser, quiero hacer este pedido:', ...shown, ...(total ? [`Total en la tienda: ${Decimal.of(total).format()}`] : [])].join('\n');
}

/** Where the cart's main button leads. */
export const CHECKOUT_ROUTE = '/checkout';

/** The other way to finish, and the only one while the company has not set up how to be paid. Call it in an injection context. */
export function injectWhatsappOrderLink(): Signal<string> {
  const cart = inject(CartStore);
  return injectStoreWhatsapp(() => cartMessage(cart.lines(), cart.canFinish() ? (cart.quote()?.total ?? null) : null));
}
