import { afterNextRender, ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ToastOutletComponent } from '@rodasoft/ui';
import { CartMiniComponent } from './cart/cart-mini.component';
import { CartStore } from './cart/cart.store';
import { BrandService } from './core/brand.service';
import { SiteFooterComponent } from './layout/site-footer.component';
import { SiteHeaderComponent } from './layout/site-header.component';

@Component({
  selector: 'rs-root',
  imports: [RouterOutlet, CartMiniComponent, ToastOutletComponent, SiteHeaderComponent, SiteFooterComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rs-site-header [brand]="brand.brand.name" />
    <main id="main-content"><router-outlet /></main>
    <rs-site-footer [brand]="brand.brand.name" />
    @defer (when cart.miniOpen()) {
      <rs-cart-mini />
    }
    <rs-toast-outlet />
  `,
})
export class App {
  protected readonly brand = inject(BrandService);
  protected readonly cart = inject(CartStore);

  constructor() {
    // read after the first render, so the server's page and the browser's hydrate the same
    afterNextRender(() => this.cart.hydrate());
  }
}
