import { booleanAttribute, ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { StorePartGlyph } from '@rodasoft/domain';
import { ButtonComponent } from '../button/button.component';
import { FLAG_COUNTRIES, FlagComponent, type FlagCountry } from '../flag/flag.component';
import { GlassPanelComponent } from '../glass-panel/glass-panel.component';
import { IconComponent } from '../icon/icon.component';
import { PartGlyphComponent } from '../part-glyph/part-glyph.component';
import { PhotoErrorDirective } from '../photo-error/photo-error.directive';
import { StockBadgeComponent, type StockBadgeLevel } from '../stock-badge/stock-badge.component';

/**
 * Product card of the online store catalog: photo (or a drawing of its family while there is none), brand, name, code, measures, price, a
 * stock badge and an "Agregar" button. The name is the card's link (stretched `::after`, one accessible name); the button sits above it, so the
 * card has two interactive elements and no nesting. All visible texts come from the screen (Spanish copy lives in the app), the price already
 * formatted. `add` only reports the click: the cart arrives in a later block.
 */
@Component({
  selector: 'rs-product-card',
  imports: [PartGlyphComponent, GlassPanelComponent, RouterLink, ButtonComponent, FlagComponent, IconComponent, PhotoErrorDirective, StockBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './product-card.component.html',
  styleUrl: './product-card.component.scss',
})
export class ProductCardComponent {
  readonly name = input.required<string>();
  readonly code = input.required<string>();
  readonly brand = input('');
  /** ISO 3166-1 alpha-2 code of the industry (country of origin), drawn as its flag; a country without artwork shows its code. */
  readonly country = input<string | null>(null);
  /** Accessible name and tooltip of the flag: "Industria: Suecia". */
  readonly countryLabel = input('');
  /** Router link of the product page. */
  readonly link = input.required<string | readonly string[]>();
  /** Family of the product, for the placeholder. */
  readonly glyph = input<StorePartGlyph>('bearing');
  /** Photo URL; without one (or when it fails to load) the drawing of `glyph` stands in. */
  readonly photo = input<string | null>(null);
  /** Measures line, e.g. "25 × 52 × 15 mm". */
  readonly measures = input('');
  /** The price, formatted ("Bs 85,00"). */
  readonly price = input.required<string>();
  readonly stockLevel = input<StockBadgeLevel>('in_stock');
  readonly stockLabel = input.required<string>();
  readonly featured = input(false, { transform: booleanAttribute });
  /** Visible text of the featured ribbon. */
  readonly featuredLabel = input('');
  readonly addLabel = input.required<string>();
  /** Accessible name of the add button: "Agregar 6205-2RS al carrito". */
  readonly addAriaLabel = input<string | null>(null);
  /** The product cannot be added (no stock). */
  readonly addDisabled = input(false, { transform: booleanAttribute });
  /** Carries the pressed button: Safari does not focus it, and the screen may animate from it. */
  readonly add = output<HTMLElement>();

  protected readonly photoFailed = signal(false);
  protected readonly flag = computed<FlagCountry | null>(() => FLAG_COUNTRIES.find((c) => c === this.country()) ?? null);
  /** The code line is redundant when the name already carries the code ("Rodamiento 6203-2RS" + "6203-2RS"). */
  protected readonly showCode = computed(() => !this.name().toLowerCase().includes(this.code().trim().toLowerCase()));
}
