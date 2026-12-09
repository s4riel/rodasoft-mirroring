import { ChangeDetectionStrategy, Component, input } from '@angular/core';

let nextId = 0;

/**
 * Two panes side by side, each with a heading, a count and its own scroll (the bank reconciliation puts the statement on one side and the books on the
 * other). The content of each pane goes in the `slot="start"` and `slot="end"` elements; below the `md` breakpoint the panes stack.
 * `libs/ui` is its source of truth.
 */
@Component({
  selector: 'rs-split-pane',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './split-pane.component.html',
  styleUrl: './split-pane.component.scss',
})
export class SplitPaneComponent {
  /** Unique per instance so several panes on one page keep their `aria-labelledby` apart. */
  protected readonly uid = `rs-split-pane-${nextId++}`;
  readonly startLabel = input.required<string>();
  readonly endLabel = input.required<string>();
  /** The number shown next to each heading; omitted: none. */
  readonly startCount = input<number | null>(null);
  readonly endCount = input<number | null>(null);
}
