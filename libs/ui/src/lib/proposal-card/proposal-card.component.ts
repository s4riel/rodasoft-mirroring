import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent } from '../button/button.component';
import { GlassPanelComponent } from '../glass-panel/glass-panel.component';
import { IconComponent } from '../icon/icon.component';
import { TiltDirective } from '../tilt/tilt.directive';

/**
 * Sector "proposal card" of the store Home: a glass card over a full-bleed photo with a small red uppercase label (the sector, the
 * `h3`), a larger value statement and one compact secondary call to action. The whole card is the link: the call to action is a
 * stretched link (its `::after` covers the card), so there is one interactive element, one accessible name and no nesting.
 * The card tilts toward the pointer (CSS variables set by `rsTilt`) only while hovered with a mouse, and is flat at rest.
 */
@Component({
  selector: 'rs-proposal-card',
  imports: [GlassPanelComponent, RouterLink, ButtonComponent, IconComponent],
  hostDirectives: [TiltDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './proposal-card.component.html',
  styleUrl: './proposal-card.component.scss',
})
export class ProposalCardComponent {
  /** The sector name: the card's heading, shown as a small red uppercase label. */
  readonly title = input.required<string>();
  /** The one-line value statement, shown large. */
  readonly subtitle = input('');
  /** Visible label of the call to action (the count can be merged in: "Ver 1.240 productos"). */
  readonly ctaLabel = input.required<string>();
  /** Full accessible name of the card link when the visible label is not enough on its own ("Ver repuestos de minería, 1.240 productos"). */
  readonly ctaAriaLabel = input<string | null>(null);
  readonly ctaLink = input.required<string | readonly string[]>();
  /** Query parameters of the link (a catalog filter, e.g. `{ sector: 'mineria' }`). */
  readonly ctaQueryParams = input<Record<string, string> | null>(null);
  /**
   * Base path of a background photo, without extension (`/images/home/sector-mineria`): the card loads `<base>.avif` / `<base>.webp`
   * lazily and covers the card with it. The left side is darkened for the text; the right side stays light so the subject shows.
   * When it is missing or fails to load, the card falls back to its plain gradient.
   */
  readonly image = input<string | null>(null);
  /** CSS `object-position` of the photo, to keep its subject visible when the card crops it (default: right centre). */
  readonly imagePosition = input('right center');
  protected readonly imageFailed = signal(false);
}
