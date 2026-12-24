import { booleanAttribute, ChangeDetectionStrategy, Component, input, linkedSignal, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { StorePartGlyph } from '@rodasoft/domain';
import { IconComponent } from '../icon/icon.component';
import { PartGlyphComponent } from '../part-glyph/part-glyph.component';
import { PhotoErrorDirective } from '../photo-error/photo-error.directive';
import { QtyStepperComponent } from '../qty-stepper/qty-stepper.component';

/**
 * One line of the store cart: photo (or the drawing of its family), name and code, unit price, quantity, line total and "remove".
 * `compact` is the read-only line of the mini cart. Every text and amount arrives already written from the screen; projected
 * content is the notices of the line.
 */
@Component({
  selector: 'rs-cart-line',
  imports: [RouterLink, IconComponent, PartGlyphComponent, PhotoErrorDirective, QtyStepperComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.compact]': 'compact()', '[class.unavailable]': 'unavailable()' },
  templateUrl: './cart-line.component.html',
  styleUrl: './cart-line.component.scss',
})
export class CartLineComponent {
  readonly name = input.required<string>();
  readonly code = input.required<string>();
  readonly link = input<readonly string[] | null>(null);
  readonly photo = input<string | null>(null);
  readonly glyph = input<StorePartGlyph>('bearing');
  /** "Bs 85,00 c/u"; empty while the price is not known. */
  readonly unitPrice = input('');
  /** Formatted line total; empty while it is not known. */
  readonly total = input('');
  readonly quantity = input.required<number>();
  /** "En tu carrito: 2", shown by the compact line in place of the stepper. */
  readonly quantityText = input('');
  readonly quantityLabel = input('');
  readonly decrementLabel = input('');
  readonly incrementLabel = input('');
  readonly removeLabel = input('');
  readonly compact = input(false, { transform: booleanAttribute });
  readonly unavailable = input(false, { transform: booleanAttribute });
  /** The amounts are being checked again. */
  readonly busy = input(false, { transform: booleanAttribute });
  readonly quantityChange = output<number>();
  readonly remove = output<void>();

  protected readonly shown = linkedSignal(() => this.quantity());
  protected readonly photoFailed = signal(false);

  protected change(value: number): void {
    this.shown.set(value);
    if (value !== this.quantity()) this.quantityChange.emit(value);
  }
}
