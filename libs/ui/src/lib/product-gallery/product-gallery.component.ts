import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, signal } from '@angular/core';
import type { StorePartGlyph } from '@rodasoft/domain';
import { ImageViewerComponent } from '../image-viewer/image-viewer.component';
import { PartGlyphComponent } from '../part-glyph/part-glyph.component';
import { PhotoErrorDirective } from '../photo-error/photo-error.directive';

const BALLS = 8;
/** Ball centres of the placeholder bearing, clockwise from the top (viewBox 240 × 240, pitch radius 68). */
const PLACEHOLDER_BALLS = Array.from({ length: BALLS }, (_, i) => {
  const angle = (i * 2 * Math.PI) / BALLS - Math.PI / 2;
  return { x: +(120 + 68 * Math.cos(angle)).toFixed(2), y: +(120 + 68 * Math.sin(angle)).toFixed(2) };
});

/**
 * Photo gallery of a store product page: the photo on a lit stage, thumbnails when there are several, and `rs-image-viewer` on click.
 * Without a photo (or when it fails to load) a drawing of its family (`glyph`; a steel bearing by default) with `placeholderLabel` stands in. Texts come from the screen.
 */
@Component({
  selector: 'rs-product-gallery',
  imports: [PartGlyphComponent, ImageViewerComponent, PhotoErrorDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './product-gallery.component.html',
  styleUrl: './product-gallery.component.scss',
})
export class ProductGalleryComponent {
  /** Photo URLs, main one first. */
  readonly images = input<readonly string[]>([]);
  /** Alternative text of the main photo. */
  readonly alt = input.required<string>();
  /** Family of the product, for the placeholder. */
  readonly glyph = input<StorePartGlyph>('bearing');
  /** Visible caption of the placeholder. */
  readonly placeholderLabel = input('');
  /** Accessible name of the button that opens the viewer. */
  readonly openLabel = input('');
  /** Accessible name of each thumbnail: "{thumbLabel} 2". */
  readonly thumbLabel = input('');
  readonly closeLabel = input('');
  readonly previousLabel = input('');
  readonly nextLabel = input('');

  protected readonly balls = PLACEHOLDER_BALLS;
  protected readonly open = signal(false);
  private readonly failed = linkedSignal<readonly string[], ReadonlySet<string>>({ source: this.images, computation: () => new Set() });
  protected readonly usable = computed(() => this.images().filter((src) => !this.failed().has(src)));
  protected readonly index = linkedSignal({ source: this.images, computation: () => 0 });
  protected readonly current = computed(() => this.usable()[this.index()] ?? this.usable()[0] ?? null);

  protected fail(src: string): void {
    this.failed.update((set) => new Set(set).add(src));
    this.index.set(0);
  }
}
