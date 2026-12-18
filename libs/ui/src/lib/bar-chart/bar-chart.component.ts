import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { labelIndexes, niceMax, scale, summarize, ticks } from '../charts/chart-geometry';

export interface BarChartItem {
  label: string;
  /** Size of the bar. A plain number used only to draw it. */
  value: number;
  /** The text for the value (for money, the caller formats its Decimal); defaults to the number. */
  display?: string;
  /** The same figure in the previous period, drawn as a lighter bar beside this one. */
  compare?: number;
  compareDisplay?: string;
}

interface Layout {
  max: number;
  gridLines: { y: number; label: string }[];
}

// geometry of the vertical chart in viewBox units
const WIDTH = 640;
const HEIGHT = 280;
const PAD = { top: 12, right: 8, bottom: 32, left: 56 };

/**
 * Bar chart drawn in SVG with the `--chart-*` tokens: `horizontal` is the ranking (a row per item, label · bar · value, "top N"),
 * `vertical` is a series per month or day. Pass `compare` on the items for the previous period. The picture is `role="img"` with a
 * summary `ariaLabel`; the table the screen shows below it is the text alternative.
 *
 *   <rs-bar-chart orientation="horizontal" [items]="top" ariaLabel="Top 5 productos por venta" />
 */
@Component({
  selector: 'rs-bar-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-orientation]': 'orientation()', '[attr.data-color]': 'color()' },
  templateUrl: './bar-chart.component.html',
  styleUrl: './bar-chart.component.scss',
})
export class BarChartComponent {
  readonly items = input.required<readonly BarChartItem[]>();
  readonly orientation = input<'horizontal' | 'vertical'>('horizontal');
  /** What the picture says in one sentence; when empty a summary of the first items is built. */
  readonly ariaLabel = input('');
  /** Names the subject for the built summary. */
  readonly subject = input('Gráfico de barras');
  /** Text of the value of an item that has no `display`. */
  readonly valueFormat = input<(value: number) => string>((value) => String(value));
  /** Legend text of the main and the comparison series, shown only when some item has a comparison. */
  readonly seriesLabel = input('Período actual');
  readonly compareLabel = input('Período anterior');
  /** Which `--chart-n` color (1-6) paints the bars. */
  readonly color = input(1);

  protected readonly width = WIDTH;
  protected readonly height = HEIGHT;
  protected readonly pad = PAD;
  protected readonly hasCompare = computed(() => this.items().some((item) => item.compare !== undefined));

  /** Index of the largest item: its bar keeps the full color and the others are lighter, so the leader reads first. */
  private readonly leader = computed(() => {
    const items = this.items();
    return items.reduce((best, item, i) => (item.value > (items[best]?.value ?? -Infinity) ? i : best), 0);
  });

  private readonly max = computed(() => niceMax(Math.max(0, ...this.items().flatMap((item) => [item.value, item.compare ?? 0]))));

  protected readonly rows = computed(() => {
    const max = this.max();
    const lead = this.leader();
    return this.items().map((item, i) => ({
      ...item,
      leader: i === lead,
      text: this.text(item.display, item.value),
      compareText: item.compare === undefined ? null : this.text(item.compareDisplay, item.compare),
      pct: scale(item.value, max, 100),
      comparePct: scale(item.compare ?? 0, max, 100),
    }));
  });

  protected readonly label = computed(
    () => this.ariaLabel() || summarize(this.subject(), this.rows().map((r) => r.label), this.rows().map((r) => r.text)),
  );

  /** Vertical geometry: the bars, the gridlines and the labels that fit. */
  protected readonly plot = computed(() => {
    const max = this.max();
    const items = this.items();
    const innerW = WIDTH - PAD.left - PAD.right;
    const innerH = HEIGHT - PAD.top - PAD.bottom;
    const slot = items.length ? innerW / items.length : innerW;
    const paired = this.hasCompare();
    const barW = Math.max(2, Math.min(40, (slot * 0.6) / (paired ? 2 : 1)));
    const shown = labelIndexes(items.length, Math.max(2, Math.floor(innerW / 64)));
    const layout: Layout = {
      max,
      gridLines: ticks(max).map((value) => ({ y: PAD.top + innerH - scale(value, max, innerH), label: this.valueFormat()(value) })),
    };
    const lead = this.leader();
    const bars = items.map((item, i) => {
      const center = PAD.left + slot * i + slot / 2;
      const h = scale(item.value, max, innerH);
      const ch = scale(item.compare ?? 0, max, innerH);
      const mainX = paired ? center - barW - 1 : center - barW / 2;
      return {
        label: item.label,
        text: this.text(item.display, item.value),
        compareText: item.compare === undefined ? null : this.text(item.compareDisplay, item.compare),
        x: mainX,
        y: PAD.top + innerH - h,
        h,
        compareX: center + 1,
        compareY: PAD.top + innerH - ch,
        compareH: ch,
        w: barW,
        labelX: center,
        showLabel: shown.has(i),
        leader: i === lead,
      };
    });
    return { layout, bars, baseline: PAD.top + innerH };
  });

  /** A bar with its two top corners rounded and its foot flat on the baseline. */
  protected topRounded(x: number, y: number, w: number, h: number): string {
    if (h <= 0) return '';
    const r = Math.min(4, w / 2, h);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }

  private text(display: string | undefined, value: number): string {
    return display ?? this.valueFormat()(value);
  }
}
