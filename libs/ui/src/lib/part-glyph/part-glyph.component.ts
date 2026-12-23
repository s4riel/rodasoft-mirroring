import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { StorePartGlyph } from '@rodasoft/domain';

/**
 * A line drawing of a kind of part, for a product without a photo. Decorative: the name next to it says what the product is. It takes
 * the text colour and the size of its host.
 */
@Component({
  selector: 'rs-part-glyph',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-kind]': 'kind()' },
  templateUrl: './part-glyph.component.html',
  styleUrl: './part-glyph.component.scss',
})
export class PartGlyphComponent {
  readonly kind = input<StorePartGlyph>('bearing');
}
