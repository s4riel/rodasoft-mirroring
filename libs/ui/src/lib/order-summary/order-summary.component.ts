import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import { IconComponent } from '../icon/icon.component';

export interface OrderSummaryLine {
  name: string;
  /** second line: quantity, unit price, code */
  detail: string;
  total: string;
}

export interface OrderSummaryRow {
  label: string;
  value: string;
}

let nextId = 0;

/**
 * The lines and amounts of a store order (checkout side panel and order page). Below `lg` it folds behind a button that shows the
 * total; from `lg` it is always open. Amounts arrive formatted; projected content goes under the total (notes, delivery data).
 */
@Component({
  selector: 'rs-order-summary',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './order-summary.component.html',
  styleUrl: './order-summary.component.scss',
})
export class OrderSummaryComponent {
  readonly heading = input.required<string>();
  readonly lines = input<readonly OrderSummaryLine[]>([]);
  readonly rows = input<readonly OrderSummaryRow[]>([]);
  readonly totalLabel = input.required<string>();
  readonly total = input.required<string>();
  /** text of the button that unfolds it on small screens */
  readonly toggleLabel = input.required<string>();

  protected readonly open = signal(false);
  protected readonly bodyId = `rs-order-summary-${nextId++}`;
}
