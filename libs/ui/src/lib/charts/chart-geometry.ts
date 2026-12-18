/** Pure geometry shared by the charts. Values are plain numbers used only to place marks; the text shown comes from the caller. */

/** Colors of a chart: `--chart-1…6`, assigned by position and never cycled. */
export const CHART_COLOR_COUNT = 6;

/** The CSS color of the n-th series (0-based). Past the sixth there is no color: fold the rest into "Otros". */
export function chartColor(index: number): string {
  return `var(--chart-${Math.min(Math.max(index, 0), CHART_COLOR_COUNT - 1) + 1})`;
}

/** The smallest "round" number (1, 2, 2.5, 5 × 10ⁿ) that is not under `max`, so the axis ends on a clean tick. */
export function niceMax(max: number): number {
  if (!(max > 0)) return 1;
  const exponent = Math.floor(Math.log10(max));
  const base = 10 ** exponent;
  for (const step of [1, 2, 2.5, 5, 10]) if (step * base >= max) return step * base;
  return 10 * base;
}

/** `count + 1` evenly spaced ticks from 0 to `max`. */
export function ticks(max: number, count = 4): number[] {
  return Array.from({ length: count + 1 }, (_, i) => (max / count) * i);
}

/**
 * The value axis for values that may be negative (a net cash flow): a round step and the multiples of it that cover every value and 0,
 * so 0 is always one of the ticks. With no negative value it matches `niceMax` and `ticks`.
 */
export function niceAxis(values: readonly number[], count = 4): { min: number; max: number; ticks: number[] } {
  const finite = values.filter((v) => Number.isFinite(v));
  const low = Math.min(0, ...finite);
  const high = Math.max(0, ...finite);
  if (low === 0) {
    const max = niceMax(high);
    return { min: 0, max, ticks: ticks(max, count) };
  }
  const step = niceMax((high - low) / count);
  const min = Math.floor(low / step) * step;
  const max = Math.max(Math.ceil(high / step) * step, min + step);
  const n = Math.round((max - min) / step);
  return { min, max, ticks: Array.from({ length: n + 1 }, (_, i) => min + step * i) };
}

/** Position of `value` between 0 and `max` over `length` pixels. */
export function scale(value: number, max: number, length: number): number {
  return max > 0 ? (Math.max(0, value) / max) * length : 0;
}

/** Indexes of the labels to print so that at most `max` fit: the first, the last and an even spread between. */
export function labelIndexes(count: number, max: number): Set<number> {
  if (count <= max) return new Set(Array.from({ length: count }, (_, i) => i));
  const picked = new Set<number>([0, count - 1]);
  const step = (count - 1) / (max - 1);
  for (let i = 1; i < max - 1; i++) picked.add(Math.round(i * step));
  return picked;
}

/** The sentence a screen reader gets in place of the picture. */
export function summarize(subject: string, labels: readonly string[], values: readonly string[], limit = 5): string {
  const parts = labels.slice(0, limit).map((label, i) => `${label}: ${values[i]}`);
  const more = labels.length > limit ? ` y ${labels.length - limit} más` : '';
  return `${subject}. ${parts.join('; ')}${more}.`;
}
