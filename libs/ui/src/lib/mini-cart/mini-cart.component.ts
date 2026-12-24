import { booleanAttribute, ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent } from '../actions-forms';
import { DrawerComponent } from '../drawer/drawer.component';

/**
 * The "added to the cart" panel of the store: a drawer with the projected line, the subtotal, "see the cart" and "keep buying".
 * Focus, Escape and scroll lock come from `rs-drawer`.
 */
@Component({
  selector: 'rs-mini-cart',
  imports: [DrawerComponent, ButtonComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './mini-cart.component.html',
  styleUrl: './mini-cart.component.scss',
})
export class MiniCartComponent {
  readonly open = model(false);
  readonly heading = input.required<string>();
  readonly subtotalLabel = input.required<string>();
  /** Formatted; empty while it is not known. */
  readonly subtotal = input('');
  readonly busy = input(false, { transform: booleanAttribute });
  readonly viewLabel = input.required<string>();
  readonly viewLink = input.required<string>();
  readonly continueLabel = input.required<string>();
  readonly closeLabel = input('Cerrar');
}
