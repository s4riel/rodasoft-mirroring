import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, inject, input, signal } from '@angular/core';
import { labelIndexes, niceAxis, summarize } from '../charts/chart-geometry';

export interface LinePoint {
  /** The day, month or category on the x axis. */
  label: string;
  /** Height of the point. A plain number used only to draw it. */
  value: number;
  /** The text for the value (for money, the caller formats its Decimal); defaults to the number. */
  display?: string;
}

/** Width before the first measure (and in tests): the SVG is then drawn at the width of its box, so 1 unit is 1 px. */
const DEFAULT_WIDTH = 640;
const HEIGHT = 280;
const PAD = { top: 12, right: 24, bottom: 32 }; // right: half of the last date label, centered on the last point
/** Room per character of a tick label at the 12 px axis font, plus the gap to the plot. */
const TICK_CHAR = 7;
const TICK_GAP = 10;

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

  /** Measured width of the host: drawing at the real size keeps the 12 px labels at 12 px instead of scaling them with the chart. */
  protected readonly width = signal(DEFAULT_WIDTH);
  protected readonly height = HEIGHT;

  private readonly axis = computed(() => niceAxis([...this.points().map((p) => p.value), ...(this.compare() ?? []).map((p) => p.value)]));
  /** The left padding fits the longest tick label ("Bs 1.000,00"), so it is never clipped. */
  protected readonly pad = computed(() => {
    const longest = Math.max(0, ...this.axis().ticks.map((value) => this.valueFormat()(value).length));
    return { ...PAD, left: longest * TICK_CHAR + TICK_GAP };
  });

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(([entry]) => {
        const measured = Math.round(entry?.contentRect.width ?? 0);
        if (measured > 0) this.width.set(measured);
      });
      observer.observe(host);
      destroyRef.onDestroy(() => observer.disconnect());
    });
  }

  protected readonly label = computed(
    () => this.ariaLabel() || summarize(this.subject(), this.points().map((p) => p.label), this.points().map((p) => this.text(p))),
  );

  protected readonly plot = computed(() => {
    const points = this.points();
    const compare = this.compare() ?? [];
    // a net flow can be negative: the axis covers every value and keeps 0 as a tick, where the baseline goes
    const axis = this.axis();
    const pad = this.pad();
    const innerW = this.width() - pad.left - pad.right;
    const innerH = HEIGHT - pad.top - pad.bottom;
    const x = (i: number, count: number) => pad.left + (count > 1 ? (innerW / (count - 1)) * i : innerW / 2);
    const y = (value: number) => pad.top + innerH - ((value - axis.min) / (axis.max - axis.min)) * innerH;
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
      bottom: pad.top + innerH,
    };
  });

  private text(point: LinePoint): string {
    return point.display ?? this.valueFormat()(point.value);
  }
}
