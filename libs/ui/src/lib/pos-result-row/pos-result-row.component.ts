import { booleanAttribute, ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { ButtonComponent } from '../button/button.component';
import { FLAG_COUNTRIES, FlagComponent, type FlagCountry } from '../flag/flag.component';
import { IconButtonComponent } from '../icon-button/icon-button.component';
import { IconComponent } from '../icon/icon.component';
import { ProductThumbComponent } from '../product-thumb/product-thumb.component';
import { StockFlagComponent } from '../stock-flag/stock-flag.component';
import { TooltipDirective } from '../tooltip/tooltip.directive';

/** Stock of the result: `ok` shows only the label, `low` adds the warning flag, `out` the danger flag and text. */
export type PosResultStockLevel = 'ok' | 'low' | 'out';

/**
 * One POS search result: the product photo, the code with the industry (flag and country name), the brand logo (its
 * initials without one) and the description with the specs on ONE line, ellipsed, whose full text is in a tooltip on hover
 * and focus; then the stock in the register's branch, the price, the eye button (product sheet) and Agregar. `Stock=None`
 * swaps the action for Equivalentes when `showEquivalents` is on; with it off the Agregar button stays, disabled.
 * Every text comes from the app.
 *   <rs-pos-result-row code="6205-2RS" description="Rodamiento rígido de bolas · SKF" specs="25 × 52 × 15 mm" brandInitials="SK"
 *     photoUrl="…" brandLogoUrl="…" countryCode="SE" countryName="Suecia"
 *     stockLabel="24 en Central" stockLevel="ok" price="Bs 245,00" addLabel="Agregar" (add)="add(p)" />
 */
@Component({
  selector: 'rs-pos-result-row',
  imports: [ButtonComponent, FlagComponent, IconButtonComponent, IconComponent, ProductThumbComponent, StockFlagComponent, TooltipDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-stock]': 'stockLevel()' },
  templateUrl: './pos-result-row.component.html',
  styleUrl: './pos-result-row.component.scss',
})
export class PosResultRowComponent {
  readonly code = input.required<string>();
  readonly description = input<string>('');
  /** Measures and main technical values ("25 × 52 × 15 mm · Rodamientos"), written after the description on the same line. */
  readonly specs = input<string>('');
  /** Monogram shown while the brand has no logo (or its image does not load). */
  readonly brandInitials = input<string>('');
  /** Photo of the product; without one the thumb shows its placeholder glyph. */
  readonly photoUrl = input<string | null>(null);
  readonly brandLogoUrl = input<string | null>(null);
  /** Names the logo for assistive technology. */
  readonly brandName = input<string>('');
  /** ISO code of the industry; a code without a drawn flag shows only the name. */
  readonly countryCode = input<string | null>(null);
  readonly countryName = input<string>('');
  /** "24 en Central", "Agotado aquí". */
  readonly stockLabel = input.required<string>();
  readonly stockLevel = input<PosResultStockLevel>('ok');
  /** Formatted price ("Bs 245,00"). */
  readonly price = input.required<string>();
  readonly addLabel = input.required<string>();
  /** Accessible name of the add button when it needs more than its text ("Agregar 6205-2RS"). */
  readonly addAriaLabel = input<string>('');
  /** Figma "Detalle" (eye) button, HU-VEN-04. */
  readonly showDetail = input(false, { transform: booleanAttribute });
  readonly detailLabel = input<string>('');
  /** Figma Stock=None action, HU-VEN-03. */
  readonly showEquivalents = input(false, { transform: booleanAttribute });
  readonly equivalentsLabel = input<string>('');
  /** Disables Agregar for a reason the row cannot see (a request in flight). Out of stock disables it anyway. */
  readonly addDisabled = input(false, { transform: booleanAttribute });

  readonly add = output<void>();
  readonly detail = output<void>();
  readonly equivalents = output<void>();

  /** The logo that failed to load: the monogram takes its place. */
  protected readonly logoFailed = signal(false);
  protected readonly flag = computed(() => {
    const code = this.countryCode();
    return code && (FLAG_COUNTRIES as readonly string[]).includes(code) ? (code as FlagCountry) : null;
  });
  /** Description and specs as one line; the tooltip carries the same text in full. */
  protected readonly line = computed(() => [this.description(), this.specs()].filter(Boolean).join(' · '));
  protected readonly isOut = computed(() => this.stockLevel() === 'out');
  protected readonly swapsToEquivalents = computed(() => this.isOut() && this.showEquivalents());
  protected readonly flagLevel = computed(() => (this.isOut() ? 'out' : 'low'));
}
