import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, inject, Injector, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Decimal } from '@rodasoft/domain';
import { BearingGuideComponent, ButtonComponent, CartLineComponent, GlassPanelComponent, IconComponent, StoreStateComponent, WorkshopSceneComponent } from '@rodasoft/ui';
import { CHECKOUT_ROUTE, injectWhatsappOrderLink } from '../../cart/checkout-link';
import { CartStore, type CartLineView } from '../../cart/cart.store';
import { injectUnknownPartWhatsapp } from '../../core/store-whatsapp';
import { StoreApiClient } from '../../data-access/store-api.client';

/** HU-WEB-09 · The cart (`/carrito`). Client-rendered and not indexed. */
@Component({
  selector: 'rs-cart-page',
  imports: [RouterLink, BearingGuideComponent, ButtonComponent, CartLineComponent, GlassPanelComponent, IconComponent, StoreStateComponent, WorkshopSceneComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './cart.page.html',
  styleUrl: './cart.page.scss',
})
export class CartPage {
  protected readonly cart = inject(CartStore);
  private readonly api = inject(StoreApiClient);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly checkoutRoute = CHECKOUT_ROUTE;
  protected readonly whatsappOrder = injectWhatsappOrderLink();
  /** false once the server says the company takes no payments: WhatsApp is then the way to finish */
  protected readonly canPayOnline = computed(() => this.cart.quote()?.paymentMethods.length !== 0);
  protected readonly guideWhatsapp = injectUnknownPartWhatsapp();
  /** what changed, for screen readers */
  protected readonly announcement = signal('');

  /** codes the amounts leave out, because their line has a problem */
  protected readonly leftOut = computed(() =>
    this.cart
      .lines()
      .filter((line) => line.notForSale || line.availableQuantity !== null)
      .map((line) => line.code)
      .join(', '),
  );

  protected readonly totals = computed(() => {
    const quote = this.cart.quote();
    if (!quote) return null;
    const rounding = Decimal.of(quote.roundingAmount);
    return {
      subtotal: Decimal.of(quote.subtotal).format(),
      rounding: rounding.isZero() ? null : rounding.format(),
      total: Decimal.of(quote.total).format(),
    };
  });

  constructor() {
    this.cart.hydrate();
    this.cart.setMini(false);
    inject(DestroyRef).onDestroy(this.cart.watch());
  }

  protected money(amount: string | null): string {
    return amount ? Decimal.of(amount).format() : '';
  }

  protected photo(file: string | null): string | null {
    return file ? this.api.photoUrl(file) : null;
  }

  protected setQuantity(line: CartLineView, quantity: number): void {
    this.cart.setQuantity(line.productId, quantity);
    this.announcement.set(`${line.code}: cantidad ${quantity}.`);
  }

  /** The "Cambiar a N" button leaves with its notice: the focus stays on its line. */
  protected lower(line: CartLineView, quantity: number): void {
    this.setQuantity(line, quantity);
    this.focus(this.lineSelector(line.productId));
  }

  /** The "Reintentar" button leaves while the server is asked: the focus goes to the summary it was in. */
  protected retry(): void {
    this.cart.retry();
    this.focus('.summary h2');
  }

  protected remove(line: CartLineView): void {
    this.cart.remove(line.productId);
    this.announcement.set(`${line.code} se quitó del carrito. Puedes deshacerlo.`);
    // the pressed button is gone: the way back is the next thing to do, also when the cart is now empty
    this.focus('.undo button');
  }

  protected undo(): void {
    const item = this.cart.removed()?.item;
    if (!item) return;
    this.cart.undoRemove();
    this.announcement.set(`${item.code} volvió al carrito.`);
    this.focus(this.lineSelector(item.productId));
  }

  private lineSelector(productId: string): string {
    return `li[data-line="${productId}"]:not(.leaving)`;
  }

  private focus(selector: string): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.injector });
  }
}
