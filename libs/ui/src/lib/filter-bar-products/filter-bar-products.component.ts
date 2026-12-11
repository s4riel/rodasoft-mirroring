import { booleanAttribute, ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FilterPanelChip, FilterPanelComponent } from '../filter-panel/filter-panel.component';
import { IconComponent } from '../icon/icon.component';
import { InputDirective, InputGroupComponent } from '../input/input.component';

/**
 * Figma: FilterBar/Products. Search field + "clear" action on the first row; the filter selects
 * (Industry, Category, Subcategory, Brand, Status) are projected into `[rsFilters]`.
 * With `inline`, the Figma FilterBar of the list screens (e.g. Transferencias): search, filters and "clear" in one row.
 * Below `md`, when `filtersLabel` is set, the filters collapse behind a "Filtros (n)" button that opens an `rs-filter-panel` drawer (the search takes the full row,
 * `clear` moves into the drawer, and the applied filters are shown as `chips`).
 * All visible text comes from the screen.
 */
@Component({
  selector: 'rs-filter-bar-products',
  imports: [IconComponent, InputDirective, InputGroupComponent, NgTemplateOutlet, FilterPanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-inline]': 'inline() ? "" : null' },
  templateUrl: './filter-bar-products.component.html',
  styleUrl: './filter-bar-products.component.scss',
})
export class FilterBarProductsComponent {
  /** One row: search, then the filters, then "clear". Without it the filters sit on a second row. */
  readonly inline = input(false, { transform: booleanAttribute });
  readonly search = model('');
  readonly searchPlaceholder = input('');
  readonly searchLabel = input('');
  readonly clearLabel = input('');
  /** Disables the clear action while nothing is applied. */
  readonly clearDisabled = input(false, { transform: booleanAttribute });
  /** Text of the button that opens the filters below `md`; without it the filters stay inline at every width. */
  readonly filtersLabel = input('');
  readonly filtersApplyLabel = input('');
  readonly filtersCloseLabel = input('');
  readonly filtersRemoveLabel = input('');
  /** Number of applied filters, shown in the button. */
  readonly filterCount = input(0);
  /** Applied filters shown as chips while collapsed. */
  readonly chips = input<readonly FilterPanelChip[]>([]);
  readonly chipRemoved = output<string>();
  /** Emits when the user presses the clear action. */
  readonly cleared = output<void>();

  protected onSearch(event: Event) {
    this.search.set((event.target as HTMLInputElement).value);
  }
}
