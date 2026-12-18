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

/** How the ERP formats a cell of a report table: money `Bs 1.234,56`, a count, a percentage or plain text. */
export type ReportColumnKind = 'text' | 'money' | 'number' | 'percent' | 'date';

/** One column of a report table. The API decides which columns exist (a user without `inventory.costs.view` never gets the cost ones). */
export interface ReportColumn {
  key: string;
  /** Spanish header (UI content). */
  label: string;
  kind: ReportColumnKind;
}

/** A row of a report table: `id` plus one value per column (money and decimals as text). */
export type ReportRow = { id: string } & Record<string, string | number | null>;

/** The one shape every report endpoint answers with, so the ERP has a single page template. */
export interface ReportResult<Row> {
  /** The columns of the table, in order. */
  columns?: ReportColumn[];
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

/** The payment methods of a sale (HU-VEN-09). */
export type ReportPaymentMethod = 'CASH' | 'QR' | 'CARD' | 'TRANSFER' | 'CREDIT';

/** "Digital" = QR, card and transfer (master plan §5.3); cash and credit are their own groups. */
export const isDigitalMethod = (method: ReportPaymentMethod): boolean => method === 'QR' || method === 'CARD' || method === 'TRANSFER';

export interface PaymentGroups {
  cash: Decimal;
  digital: Decimal;
  credit: Decimal;
}

/** Splits payments into cash, digital and credit (HU-REP-07). Amounts are what the sale kept: the caller subtracts the cash change. */
export function groupPaymentMethods(payments: readonly { method: ReportPaymentMethod; amount: string }[]): PaymentGroups {
  const groups: PaymentGroups = { cash: Decimal.zero(), digital: Decimal.zero(), credit: Decimal.zero() };
  for (const payment of payments) {
    const amount = Decimal.of(payment.amount);
    if (payment.method === 'CASH') groups.cash = groups.cash.add(amount);
    else if (payment.method === 'CREDIT') groups.credit = groups.credit.add(amount);
    else groups.digital = groups.digital.add(amount);
  }
  return groups;
}

/** Net sales = gross − approved returns − price adjustments (credit notes that do not come from a return). */
export function netSales(parts: { gross: Decimal; returns: Decimal; adjustments: Decimal }): Decimal {
  return parts.gross.sub(parts.returns).sub(parts.adjustments);
}

/** Margin over sales as a percentage with two decimals; `null` when there are no sales. */
export function salesMarginPercent(sales: Decimal, cost: Decimal): Decimal | null {
  if (sales.isZero()) return null;
  return sales.sub(cost).mul(100, 6).div(sales, 2);
}

/** Inventory turnover = cost of sales / average inventory; days of inventory = days / turnover. `null` without inventory or without sales. */
export function inventoryTurnover(input: { costOfSales: Decimal; averageInventory: Decimal; days: number }): { turnover: Decimal | null; daysOfInventory: Decimal | null } {
  if (input.averageInventory.isZero() || input.averageInventory.isNegative()) return { turnover: null, daysOfInventory: null };
  const turnover = input.costOfSales.mul(1, 6).div(input.averageInventory, 2);
  if (turnover.isZero()) return { turnover, daysOfInventory: null };
  return { turnover, daysOfInventory: Decimal.of(input.days, 6).div(turnover, 1) };
}

// ── Finance (HU-REP-04) ──

export type CashFlowGranularity = 'week' | 'month';
export const CASH_FLOW_GRANULARITIES: readonly CashFlowGranularity[] = ['week', 'month'];

export type CashFlowDirection = 'IN' | 'OUT';

/** One group of money that moved on a business day: what the report sums per period and concept. */
export interface CashFlowRow {
  /** The La Paz business day (`YYYY-MM-DD`). */
  day: string;
  /** The concept the money belongs to ("Cobranzas", "Pagos a proveedores"…). */
  concept: string;
  direction: CashFlowDirection;
  /** Bs, a positive Decimal as text; the direction says whether it came in or went out. */
  amount: string;
}

export interface CashFlowBucket {
  /** First day of the period (a Monday for weeks, the 1st for months). */
  start: string;
  /** Last day of the period. */
  end: string;
  inflow: string;
  outflow: string;
  net: string;
  /** Per concept: the amount that moved in this period (positive). */
  byConcept: Record<string, string>;
}

const mondayOf = (day: string): string => {
  const date = new Date(parseDay(day));
  const sinceMonday = (date.getUTCDay() + 6) % 7;
  return toDay(parseDay(day) - sinceMonday * DAY_MS);
};

/**
 * Groups money movements into weeks (Monday to Sunday) or calendar months and sums them. Every period that touches `from`..`to` is returned,
 * the empty ones too, so a chart has no holes. Movements outside the range are ignored. Days are La Paz business days, so no time zone maths.
 */
export function cashFlowBuckets(rows: readonly CashFlowRow[], granularity: CashFlowGranularity, from: string, to: string): CashFlowBucket[] {
  const startOf = (day: string): string => (granularity === 'week' ? mondayOf(day) : `${day.slice(0, 7)}-01`);
  const endOf = (start: string): string => {
    if (granularity === 'week') return toDay(parseDay(start) + 6 * DAY_MS);
    const date = new Date(parseDay(start));
    return toDay(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
  };
  const nextStart = (start: string): string => toDay(parseDay(endOf(start)) + DAY_MS);

  const sums = new Map<string, { inflow: Decimal; outflow: Decimal; byConcept: Map<string, Decimal> }>();
  for (let start = startOf(from); start <= to; start = nextStart(start)) sums.set(start, { inflow: Decimal.zero(), outflow: Decimal.zero(), byConcept: new Map() });
  for (const row of rows) {
    if (row.day < from || row.day > to) continue;
    const bucket = sums.get(startOf(row.day));
    if (!bucket) continue;
    const amount = Decimal.of(row.amount);
    if (row.direction === 'IN') bucket.inflow = bucket.inflow.add(amount);
    else bucket.outflow = bucket.outflow.add(amount);
    bucket.byConcept.set(row.concept, (bucket.byConcept.get(row.concept) ?? Decimal.zero()).add(amount));
  }
  return [...sums.entries()].map(([start, s]) => ({
    start,
    end: endOf(start),
    inflow: s.inflow.toString(),
    outflow: s.outflow.toString(),
    net: s.inflow.sub(s.outflow).toString(),
    byConcept: Object.fromEntries([...s.byConcept.entries()].map(([concept, amount]) => [concept, amount.toString()])),
  }));
}

/** Gross profit = net sales − cost of sales, and the margin over net sales as a percentage with two decimals (`null` without sales). */
export function grossProfit(net: Decimal, cost: Decimal): { profit: Decimal; marginPct: Decimal | null } {
  const profit = net.sub(cost);
  return { profit, marginPct: net.isZero() ? null : profit.mul(100, 6).div(net, 2) };
}
