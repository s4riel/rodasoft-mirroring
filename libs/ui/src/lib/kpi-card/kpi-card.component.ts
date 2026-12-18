import { booleanAttribute, ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { IconComponent } from '../icon/icon.component';
import type { IconName } from '../icon/icons';

export type KpiTrend = 'positive' | 'negative' | 'neutral';
/** `metric` is the Figma KpiCard (large mono value); `stat` is the Figma "Stat" card of the invoicing screens (small label, 14 px semibold value). */
export type KpiVariant = 'metric' | 'stat';
/** The tint of a metric card: a `--chart-n` series color (1-6), or a status when the figure is a warning. */
export type KpiAccent = 1 | 2 | 3 | 4 | 5 | 6 | 'success' | 'warning' | 'danger';

// sparkline geometry in viewBox units
const SPARK_W = 96;
const SPARK_H = 32;

/**
 * Figma: KpiCard Trend=Positive|Negative|Neutral, State=Default|Hover|Focus|Disabled. Title, mono value and a trend
 * line (period comparison). The trend only tints the line: the text must say the change ("+12% vs. mes anterior").
 * Hover and Focus are CSS (`:hover`, `:focus-visible` when the host is focusable); Disabled keeps the reading.
 *
 * A metric card can also carry an `icon`, an `accent` tint, a `delta` chip ("+12,4 %", with an arrow that follows the
 * trend) with its `deltaNote` ("vs. período anterior"), and a `spark` series drawn as a small line beside the value.
 *   <rs-kpi-card label="Venta neta" value="Bs 128.450,00" icon="currency" [accent]="1" delta="+12,4 %" trend="positive" deltaNote="vs. período anterior" />
 */
@Component({
  selector: 'rs-kpi-card',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-trend]': 'trend()',
    '[attr.data-variant]': 'variant()',
    '[attr.data-accent]': 'accent()',
    '[attr.aria-disabled]': 'disabled() || null',
  },
  templateUrl: './kpi-card.component.html',
  styleUrl: './kpi-card.component.scss',
})
export class KpiCardComponent {
  /** Figma Title. */
  readonly label = input.required<string>();
  readonly value = input.required<string>();
  /** Trend line text. */
  readonly note = input('');
  readonly trend = input<KpiTrend>('neutral');
  readonly variant = input<KpiVariant>('metric');
  readonly disabled = input(false, { transform: booleanAttribute });
  /** Icon in a tinted badge before the title. */
  readonly icon = input<IconName | null>(null);
  /** Tint of the card, its badge and its sparkline. */
  readonly accent = input<KpiAccent | null>(null);
  /** The change against the comparison, already formatted ("+12,4 %"); its arrow and color follow `trend`. */
  readonly delta = input('');
  /** What the delta compares with ("vs. período anterior"). */
  readonly deltaNote = input('');
  /** Values over time, oldest first, drawn as a small line beside the value (two or more). */
  readonly spark = input<readonly number[]>([]);

  protected readonly sparkW = SPARK_W;
  protected readonly sparkH = SPARK_H;
  protected readonly arrow = computed(() => (this.trend() === 'positive' ? '↑' : this.trend() === 'negative' ? '↓' : ''));

  /** The sparkline as an SVG path, scaled to its own minimum and maximum, or null when there is no series. */
  protected readonly sparkPath = computed(() => {
    const values = this.spark().filter((value) => Number.isFinite(value));
    if (values.length < 2) return null;
    const min = Math.min(...values);
    const range = Math.max(...values) - min || 1;
    const step = SPARK_W / (values.length - 1);
    // 2 units of air above and below so the stroke is not cut
    const y = (value: number) => 2 + (SPARK_H - 4) * (1 - (value - min) / range);
    return values.map((value, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)},${y(value).toFixed(1)}`).join(' ');
  });
}
