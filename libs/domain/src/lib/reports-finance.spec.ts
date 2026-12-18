import { Decimal } from './money';
import { cashFlowBuckets, grossProfit, type CashFlowRow } from './reports';

const row = (day: string, concept: string, direction: 'IN' | 'OUT', amount: string): CashFlowRow => ({ day, concept, direction, amount });

describe('cashFlowBuckets', () => {
  it('groups by Monday-based week and keeps empty weeks', () => {
    // 2026-12-07 is a Monday; 2026-12-13 a Sunday; the next week is empty; 2026-12-21 starts the last one
    const buckets = cashFlowBuckets(
      [row('2026-12-07', 'Cobranzas', 'IN', '100.00'), row('2026-12-13', 'Cobranzas', 'IN', '50.50'), row('2026-12-21', 'Gastos de caja', 'OUT', '30.00')],
      'week',
      '2026-12-07',
      '2026-12-23',
    );
    expect(buckets.map((b) => [b.start, b.end, b.inflow, b.outflow, b.net])).toEqual([
      ['2026-12-07', '2026-12-13', '150.50', '0.00', '150.50'],
      ['2026-12-14', '2026-12-20', '0.00', '0.00', '0.00'],
      ['2026-12-21', '2026-12-27', '0.00', '30.00', '-30.00'],
    ]);
    expect(buckets[0].byConcept).toEqual({ Cobranzas: '150.50' });
  });

  it('starts the first week on the Monday before a range that begins midweek', () => {
    const [first] = cashFlowBuckets([row('2026-12-10', 'A', 'IN', '1.00')], 'week', '2026-12-09', '2026-12-10');
    expect(first.start).toBe('2026-12-07');
    expect(first.inflow).toBe('1.00');
  });

  it('groups by calendar month, including February and year ends', () => {
    const buckets = cashFlowBuckets([row('2026-01-31', 'A', 'IN', '10.00'), row('2026-02-01', 'A', 'OUT', '4.00'), row('2026-03-15', 'B', 'IN', '2.00')], 'month', '2026-01-15', '2026-03-31');
    expect(buckets.map((b) => [b.start, b.end, b.net])).toEqual([
      ['2026-01-01', '2026-01-31', '10.00'],
      ['2026-02-01', '2026-02-28', '-4.00'],
      ['2026-03-01', '2026-03-31', '2.00'],
    ]);
  });

  it('ignores movements outside the range and returns empty periods for no movements', () => {
    const buckets = cashFlowBuckets([row('2026-11-30', 'A', 'IN', '99.00')], 'month', '2026-12-01', '2026-12-31');
    expect(buckets).toHaveLength(1);
    expect(buckets[0].inflow).toBe('0.00');
    expect(buckets[0].byConcept).toEqual({});
  });
});

describe('grossProfit', () => {
  it('is net sales less the cost of sales, with the margin over net sales', () => {
    const { profit, marginPct } = grossProfit(Decimal.of('1000.00'), Decimal.of('640.00'));
    expect(profit.toString()).toBe('360.00');
    expect(marginPct?.toString()).toBe('36.00');
  });

  it('has no margin without sales', () => {
    const { profit, marginPct } = grossProfit(Decimal.zero(), Decimal.of('10.00'));
    expect(profit.toString()).toBe('-10.00');
    expect(marginPct).toBeNull();
  });

  it('keeps a negative margin when the cost is above the sales', () => {
    expect(grossProfit(Decimal.of('100.00'), Decimal.of('125.00')).marginPct?.toString()).toBe('-25.00');
  });
});
