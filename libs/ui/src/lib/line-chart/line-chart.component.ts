import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { labelIndexes, niceAxis, summarize } from '../charts/chart-geometry';

export interface LinePoint {
  /** The day, month or category on the x axis. */
  label: string;
  /** Height of the point. A plain number used only to draw it. */
  value: number;
  /** The text for the value (for money, the caller formats its Decimal); defaults to the number. */
  display?: string;
}

const WIDTH = 640;
const HEIGHT = 280;
const PAD = { top: 12, right: 12, bottom: 32, left: 56 };

/**
 * Time series drawn in SVG: one 2 px line, an optional `compare` line (the previous period, dashed and gray, aligned point by point) and a
 * hover marker per point. `role="img"` with a summary `ariaLabel`; the table below the chart is the text alternative.
 *
 *   <rs-line-chart [points]="days" [compare]="previous" ariaLabel="Ventas por día" />
 */
@Component({
  selector: 'rs-line-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-color]': 'color()' },
  templateUrl: './line-chart.component.html',
  styleUrl: './line-chart.component.scss',
})
export class LineChartComponent {
  readonly points = input.required<readonly LinePoint[]>();
  /** The previous period, one point per point of `points` (same order). */
  readonly compare = input<readonly LinePoint[] | null>(null);
  readonly ariaLabel = input('');
  readonly subject = input('Gráfico de líneas');
  readonly valueFormat = input<(value: number) => string>((value) => String(value));
  readonly seriesLabel = input('Período actual');
  readonly compareLabel = input('Período anterior');
  /** Which `--chart-n` color (1-6) paints the line. */
  readonly color = input(1);

  protected readonly width = WIDTH;
  protected readonly height = HEIGHT;
  protected readonly pad = PAD;

  protected readonly label = computed(
    () => this.ariaLabel() || summarize(this.subject(), this.points().map((p) => p.label), this.points().map((p) => this.text(p))),
  );

  protected readonly plot = computed(() => {
    const points = this.points();
    const compare = this.compare() ?? [];
    // a net flow can be negative: the axis covers every value and keeps 0 as a tick, where the baseline goes
    const axis = niceAxis([...points.map((p) => p.value), ...compare.map((p) => p.value)]);
    const innerW = WIDTH - PAD.left - PAD.right;
    const innerH = HEIGHT - PAD.top - PAD.bottom;
    const x = (i: number, count: number) => PAD.left + (count > 1 ? (innerW / (count - 1)) * i : innerW / 2);
    const y = (value: number) => PAD.top + innerH - ((value - axis.min) / (axis.max - axis.min)) * innerH;
    const path = (list: readonly LinePoint[]) => list.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i, list.length).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
    const shown = labelIndexes(points.length, Math.max(2, Math.floor(innerW / 80)));
    return {
      line: path(points),
      compareLine: compare.length > 1 ? path(compare) : '',
      grid: axis.ticks.map((value) => ({ y: y(value), label: this.valueFormat()(value) })),
      dots: points.map((p, i) => ({
        cx: x(i, points.length),
        cy: y(p.value),
        title: `${p.label}: ${this.text(p)}${compare[i] ? ` · ${this.compareLabel()}: ${this.text(compare[i])}` : ''}`,
        axis: shown.has(i) ? p.label : null,
      })),
      baseline: y(0),
      bottom: PAD.top + innerH,
    };
  });

  private text(point: LinePoint): string {
    return point.display ?? this.valueFormat()(point.value);
  }
}
