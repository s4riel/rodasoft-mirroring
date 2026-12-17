import { Decimal } from './money';
import { KARDEX_MAX_RANGE_DAYS, kardexRangeError } from './kardex';

/** Longest date range one report request may cover. */
export const REPORT_MAX_DAYS = KARDEX_MAX_RANGE_DAYS; // the one limit `kardexRangeError` enforces

const DAY_MS = 24 * 60 * 60 * 1000;
const pad = (n: number): string => String(n).padStart(2, '0');
const toDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const parseDay = (day: string): number => Date.parse(`${day}T00:00:00Z`);

export type ReportFormat = 'xlsx' | 'pdf';
export const REPORT_FORMATS: readonly ReportFormat[] = ['xlsx', 'pdf'];

/** A range of business days (`America/La_Paz`), both ends included. */
export interface ReportRange {
  from: string;
  to: string;
}

export type ReportUnit = 'BOB' | 'count' | 'percent' | 'days';

export interface ReportKpi {
  key: string;
  /** Decimal as text (money "1280.00", a count "12"). */
  value: string;
  /** The same figure over the comparison range, when one was asked. */
  previous?: string;
  unit: ReportUnit;
}

export interface ReportSeries {
  key: string;
  label: string;
  /** `x` is a day, a month or a category; `y` a Decimal as text. */
  points: { x: string; y: string }[];
  /** The previous period aligned point by point, drawn dashed. */
  compare?: { x: string; y: string }[];
}

/** The one shape every report endpoint answers with, so the ERP has a single page template. */
export interface ReportResult<Row> {
  range: ReportRange;
  comparison?: ReportRange;
  kpis: ReportKpi[];
  series?: ReportSeries[];
  rows: Row[];
  totals?: Partial<Row>;
  page?: { page: number; size: number; total: number };
  generatedAt: string;
}

export type ReportRangeError = 'INVALID_DATE' | 'FROM_AFTER_TO' | 'RANGE_TOO_LONG';

/** Why a range cannot be used, or `null` when it can. */
export function reportRangeError(range: ReportRange): ReportRangeError | null {
  return kardexRangeError(range);
}

/** Number of days the range covers, both ends included. */
export function reportRangeDays(from: string, to: string): number {
  return Math.round((parseDay(to) - parseDay(from)) / DAY_MS) + 1;
}

/**
 * The range to compare against: `period` is the same length immediately before `from`; `month` is the previous
 * calendar month of `from` (clamped to its last day, so 31 Mar → 28 Feb).
 */
export function previousRange(from: string, to: string, mode: 'period' | 'month'): ReportRange {
  if (mode === 'period') {
    const days = reportRangeDays(from, to);
    const start = parseDay(from);
    return { from: toDay(start - days * DAY_MS), to: toDay(start - DAY_MS) };
  }
  const shift = (day: string): string => {
    const date = new Date(parseDay(day));
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() - 1;
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const shifted = new Date(Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay)));
    return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
  };
  return { from: shift(from), to: shift(to) };
}

/** Change against the previous period: the absolute `delta` and the `pct` (two decimals), `null` when `previous` is zero. */
export function periodDelta(current: Decimal, previous: Decimal): { delta: Decimal; pct: Decimal | null } {
  const delta = current.sub(previous);
  if (previous.isZero()) return { delta, pct: null };
  // against the size of the previous figure, so a loss that shrank reads as an improvement
  const base = previous.isNegative() ? previous.neg() : previous;
  return { delta, pct: delta.mul(100, 6).div(base, 2) };
}
