import { booleanAttribute, ChangeDetectionStrategy, Component, input, output } from '@angular/core';

export type BearingMeasure = 'd' | 'D' | 'B';

/**
 * Bearing section drawing: outer ring labelled `D`, inner ring labelled `d` (HU-VEN-04), and optionally the side view labelled `B`. Extracted from the inventory product
 * sheet so that the POS sheet draws the same thing. It draws in `currentColor` and fills its box, so the parent sets the size,
 * the colour and the panel behind it. Decorative: the same measurements are always written next to it.
 * Not in Figma as a component yet: flagged as "estimated" in `docs/ui-library.md`.
 *   <rs-bearing-diagram outerDiameter="52" innerDiameter="25" />
 */
@Component({
  selector: 'rs-bearing-diagram',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', '[attr.data-highlight]': 'highlight()' },
  templateUrl: './bearing-diagram.component.html',
  styleUrl: './bearing-diagram.component.scss',
})
export class BearingDiagramComponent {
  /** Outer diameter as it is written next to the `D` ("52", "52 mm"). */
  readonly outerDiameter = input.required<string>();
  /** Inner diameter as it is written next to the `d`. */
  readonly innerDiameter = input.required<string>();
  /** Width, written next to the `B`; when given, the side view of the section is drawn next to the front view. */
  readonly width = input<string | null>(null);
  /** Dimension lines and pointer areas (the store). Off in the ERP, which keeps the plain drawing. */
  readonly interactive = input(false, { transform: booleanAttribute });
  /** The measure whose dimension line draws itself. */
  readonly highlight = input<BearingMeasure | null>(null);
  /** Balls in the side view; off for parts that have none (a seal). */
  readonly balls = input(true, { transform: booleanAttribute });
  /** The pointer is over (or tapped) a measure of the drawing; null when it leaves. A pointer extra: the rows carry the same for keyboard. */
  readonly pointed = output<BearingMeasure | null>();
}
