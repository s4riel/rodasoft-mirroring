import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { BrandTileComponent } from '../brand-tile/brand-tile.component';

export interface MarqueeBrand {
  name: string;
  /** Brand page: `<linkBase>/<slug>`. */
  slug: string;
  /** Optional logo; without it the tile draws the name as a text wordmark. */
  logo?: string | null;
  /** Intrinsic size of the logo file, for the exact box (defaults 120 x 40). */
  logoWidth?: number;
  logoHeight?: number;
  /** Visual balance multiplier for the logo height (default 1). */
  logoScale?: number;
}

/**
 * Infinite auto-scrolling strip of brand logos (store Home). The track holds the list twice and slides by exactly one copy with a
 * CSS `translateX` animation (compositor only, no JS timers), so the loop is seamless; the second copy is `aria-hidden` and its
 * links are out of the tab order. It pauses while hovered or while anything inside has focus, fades out at both edges, and under
 * `prefers-reduced-motion` it does not move at all: only the first copy shows, as a horizontally scrollable row.
 * Every item is a link `<linkBase>/<slug>` named after the brand.
 */
@Component({
  selector: 'rs-logo-marquee',
  imports: [BrandTileComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './logo-marquee.component.html',
  styleUrl: './logo-marquee.component.scss',
})
export class LogoMarqueeComponent {
  readonly items = input.required<readonly MarqueeBrand[]>();
  readonly linkBase = input('/marcas');
  /** Accessible name of the list. */
  readonly label = input.required<string>();
  /** Seconds for one full loop. */
  readonly duration = input(36);
}
