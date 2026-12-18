import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { summarize } from '../charts/chart-geometry';

export interface ShareSegment {
  key: string;
  label: string;
  /** Size of the segment. A plain number used only to compute its share. */
  value: number;
  /** The text for the value (for money, the caller formats its Decimal); defaults to the number. */
  display?: string;
  /** Fixed `--chart-n` color (1-6) so an entity keeps its color when others are filtered out; defaults to its position. */
  color?: number;
}

/**
 * Stacked proportion bar with its legend (payment methods, stock composition). Segments are separated by a 2 px gap, the legend names every
 * segment with its value and share (identity is never color alone). `role="img"` with a summary `ariaLabel`.
 *
 *   <rs-share-bar [segments]="methods" ariaLabel="Ventas por medio de pago" />
 */
@Component({
  selector: 'rs-share-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './share-bar.component.html',
  styleUrl: './share-bar.component.scss',
})
export class ShareBarComponent {
  readonly segments = input.required<readonly ShareSegment[]>();
  readonly ariaLabel = input('');
  readonly subject = input('Distribución');
  readonly valueFormat = input<(value: number) => string>((value) => String(value));

  protected readonly total = computed(() => this.segments().reduce((sum, s) => sum + Math.max(0, s.value), 0));

  protected readonly parts = computed(() => {
    const total = this.total();
    return this.segments().map((segment, index) => {
      const pct = total > 0 ? (Math.max(0, segment.value) / total) * 100 : 0;
      return {
        ...segment,
        pct,
        pctText: `${pct.toFixed(1).replace('.', ',')} %`,
        text: segment.display ?? this.valueFormat()(segment.value),
        color: Math.min(Math.max(segment.color ?? index + 1, 1), 6),
      };
    });
  });

  protected readonly label = computed(
    () => this.ariaLabel() || summarize(this.subject(), this.parts().map((p) => p.label), this.parts().map((p) => `${p.text} (${p.pctText})`)),
  );
}
