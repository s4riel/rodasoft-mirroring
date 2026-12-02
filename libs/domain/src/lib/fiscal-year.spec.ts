import { fiscalYearOfDay, fiscalYearRange, isConsecutiveFiscalYear, isValidFiscalYearEnd, nextFiscalYear, periodsOfFiscalYear } from './fiscal-year';

describe('fiscal years', () => {
  it('a calendar year runs from January to December', () => {
    expect(fiscalYearRange('12-31', 2026)).toEqual({ year: 2026, startDate: '2026-01-01', endDate: '2026-12-31' });
  });

  it('a year that ends in March starts in April of the year before', () => {
    expect(fiscalYearRange('03-31', 2026)).toEqual({ year: 2026, startDate: '2025-04-01', endDate: '2026-03-31' });
  });

  it('handles a leap year end', () => {
    expect(fiscalYearRange('02-29', 2024).endDate).toBe('2024-02-29');
    expect(fiscalYearRange('02-29', 2025).endDate).toBe('2025-02-28');
    expect(fiscalYearRange('02-29', 2025).startDate).toBe('2024-03-01');
  });

  it('has twelve monthly periods', () => {
    const periods = periodsOfFiscalYear('12-31', 2026);
    expect(periods).toHaveLength(12);
    expect(periods[0]).toEqual({ period: '2026-01', startDate: '2026-01-01', endDate: '2026-01-31' });
    expect(periods[1]?.endDate).toBe('2026-02-28');
    expect(periods[11]).toEqual({ period: '2026-12', startDate: '2026-12-01', endDate: '2026-12-31' });
  });

  it('crosses the calendar year when it ends in March', () => {
    const periods = periodsOfFiscalYear('03-31', 2026);
    expect(periods.map((p) => p.period)).toEqual(['2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03']);
    expect(periods[11]?.endDate).toBe('2026-03-31');
  });

  it('puts a day in the year in which its fiscal year ends', () => {
    expect(fiscalYearOfDay('12-31', '2026-06-15')).toBe(2026);
    expect(fiscalYearOfDay('03-31', '2026-03-31')).toBe(2026);
    expect(fiscalYearOfDay('03-31', '2026-04-01')).toBe(2027);
  });

  it('asks for consecutive years', () => {
    expect(nextFiscalYear([], 2026)).toBe(2026);
    expect(nextFiscalYear([2025, 2026], 2026)).toBe(2027);
    expect(isConsecutiveFiscalYear([2026], 2027)).toBe(true);
    expect(isConsecutiveFiscalYear([2026], 2028)).toBe(false);
    expect(isConsecutiveFiscalYear([], 2030)).toBe(true);
  });

  it('validates the year end', () => {
    expect(isValidFiscalYearEnd('12-31')).toBe(true);
    expect(isValidFiscalYearEnd('02-30')).toBe(false);
    expect(isValidFiscalYearEnd('13-01')).toBe(false);
    expect(isValidFiscalYearEnd(1231)).toBe(false);
  });
});
