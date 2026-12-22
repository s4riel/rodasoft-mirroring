import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export type StockBadgeLevel = 'in_stock' | 'low' | 'out';

/**
 * Stock status of a product in the online store: a coloured dot and a short text ("En stock", "Últimas 3", "Agotado"). The colour is never
 * the only cue, the text always says it. The text comes from the screen (Spanish copy lives in the app).
 */
@Component({
  selector: 'rs-stock-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-level]': 'level()' },
  templateUrl: './stock-badge.component.html',
  styleUrl: './stock-badge.component.scss',
})
export class StockBadgeComponent {
  readonly level = input<StockBadgeLevel>('in_stock');
  /** Visible text. */
  readonly label = input.required<string>();
}
