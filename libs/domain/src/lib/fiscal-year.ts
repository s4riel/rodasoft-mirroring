/** Fiscal years and their monthly periods (HU-CON-08). A fiscal year is named after the calendar year in which it ends. Days are `YYYY-MM-DD` (La Paz). */

export const FISCAL_YEAR_END_PATTERN = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

const pad = (n: number): string => String(n).padStart(2, '0');
const lastDayOfMonth = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** `MM-DD` that exists in a leap year (so `02-29` is accepted). */
export function isValidFiscalYearEnd(value: unknown): value is string {
  if (typeof value !== 'string' || !FISCAL_YEAR_END_PATTERN.test(value)) return false;
  const [month, day] = value.split('-').map(Number) as [number, number];
  return day <= lastDayOfMonth(2024, month);
}

export interface FiscalYearRange {
  year: number;
  startDate: string;
  endDate: string;
}

/** The last day of the year ends in `year`; `02-29` falls on the 28th in a common year. */
function endOf(yearEnd: string, year: number): string {
  const [month, day] = yearEnd.split('-').map(Number) as [number, number];
  return `${year}-${pad(month)}-${pad(Math.min(day, lastDayOfMonth(year, month)))}`;
}

function nextDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/** `fiscalYearRange('12-31', 2026)` → 2026-01-01…2026-12-31; `('03-31', 2026)` → 2025-04-01…2026-03-31. */
export function fiscalYearRange(yearEnd: string, year: number): FiscalYearRange {
  return { year, startDate: nextDay(endOf(yearEnd, year - 1)), endDate: endOf(yearEnd, year) };
}

export interface PeriodRange {
  /** `YYYY-MM` of the month the period belongs to. */
  period: string;
  startDate: string;
  endDate: string;
}

/** The 12 monthly periods of a fiscal year, in order. */
export function periodsOfFiscalYear(yearEnd: string, year: number): PeriodRange[] {
  const range = fiscalYearRange(yearEnd, year);
  let [y, m] = range.startDate.split('-').map(Number) as [number, number];
  const periods: PeriodRange[] = [];
  for (let i = 0; i < 12; i++) {
    const first = `${y}-${pad(m)}-01`;
    const last = `${y}-${pad(m)}-${pad(lastDayOfMonth(y, m))}`;
    periods.push({ period: `${y}-${pad(m)}`, startDate: first, endDate: i === 11 ? range.endDate : last });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return periods;
}

/** The fiscal year a day falls in. */
export function fiscalYearOfDay(yearEnd: string, day: string): number {
  const year = Number(day.slice(0, 4));
  return day <= endOf(yearEnd, year) ? year : year + 1;
}

/** The year to create next: the one after the last, or the current one when there is none. */
export function nextFiscalYear(existing: readonly number[], currentYear: number): number {
  return existing.length === 0 ? currentYear : Math.max(...existing) + 1;
}

/** Years must be consecutive: a new one is the next after the last (or any, when the company has none). */
export function isConsecutiveFiscalYear(existing: readonly number[], year: number): boolean {
  return existing.length === 0 || year === Math.max(...existing) + 1;
}
