import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

/**
 * A brand of the "brands we distribute" strip: a link tile showing a monochrome text wordmark, or the brand's logo when `logo`
 * is given (shown in one flat colour so every brand weighs the same). Muted at rest, brighter on hover and focus. Never ships
 * third-party logo files by itself: the logo path must point at an SVG the client is authorised to use.
 */
@Component({
  selector: 'rs-brand-tile',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './brand-tile.component.html',
  styleUrl: './brand-tile.component.scss',
})
export class BrandTileComponent {
  readonly name = input.required<string>();
  readonly link = input.required<string | readonly string[]>();
  /** Optional logo (e.g. `/images/brands/skf.svg`); without it the name is drawn as a wordmark. */
  readonly logo = input<string | null>(null);
  /** `false` takes the link out of the tab order (a decorative duplicate, e.g. the second copy of a marquee). */
  readonly focusable = input(true);
  /** Intrinsic size of the logo file: reserves the exact box (no layout shift) and gives the aspect ratio. */
  readonly logoWidth = input(120);
  readonly logoHeight = input(40);
  /** Visual balance: multiplies the logo's maximum height (square marks look bigger than wordmarks, so they get < 1). */
  readonly logoScale = input(1);
}
