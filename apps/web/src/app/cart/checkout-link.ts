import { computed, inject, type Signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Decimal, whatsappUrl } from '@rodasoft/domain';
import { WHATSAPP } from '../core/site-placeholders';
import { SiteContentApi } from '../data-access/site-content.api';
import { CartStore, type CartLineView } from './cart.store';

/** how many lines the message writes: a `wa.me` link has a length limit */
const MESSAGE_LINES = 40;

/** The order as a message; a very long cart is summarised. */
export function cartMessage(lines: readonly CartLineView[], total: string | null): string {
  const shown = lines.slice(0, MESSAGE_LINES).map((line) => `• ${line.quantity} × ${line.code} — ${line.name}`);
  if (lines.length > shown.length) shown.push(`… y ${lines.length - shown.length} productos más`);
  return ['Hola Rodalaser, quiero hacer este pedido:', ...shown, ...(total ? [`Total en la tienda: ${Decimal.of(total).format()}`] : [])].join('\n');
}

/**
 * Where the cart's main button leads. There is no checkout screen yet, so the order is finished by WhatsApp.
 * **Block S5 connects here**: return the checkout route instead and change the button of the cart page.
 * Call it in an injection context.
 */
export function injectCheckoutLink(): Signal<string> {
  const content = inject(SiteContentApi);
  const cart = inject(CartStore);
  const branches = rxResource({ stream: () => content.branches() });
  return computed(() => {
    const phone = (branches.hasValue() ? branches.value().find((b) => b.whatsapp)?.whatsapp : null) ?? WHATSAPP.phone;
    return whatsappUrl(phone, cartMessage(cart.lines(), cart.canFinish() ? (cart.quote()?.total ?? null) : null));
  });
}
