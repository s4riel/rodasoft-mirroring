import { Decimal } from './money';
import { DEFAULT_ROLES, PERMISSIONS, PERMISSION_REPLACEMENTS } from './permissions';
import { REPORT_MAX_DAYS, groupPaymentMethods, inventoryTurnover, isDigitalMethod, salesMarginPercent, netSales, periodDelta, previousRange, reportRangeDays, reportRangeError } from './reports';

describe('report ranges', () => {
  it('counts both ends', () => {
    expect(reportRangeDays('2026-12-01', '2026-12-01')).toBe(1);
    expect(reportRangeDays('2026-12-01', '2026-12-31')).toBe(31);
  });

  it('validates the range', () => {
    expect(reportRangeError({ from: '2026-12-01', to: '2026-12-31' })).toBeNull();
    expect(reportRangeError({ from: '2026-12-02', to: '2026-12-01' })).toBe('FROM_AFTER_TO');
    expect(reportRangeError({ from: '2026-02-31', to: '2026-03-01' })).toBe('INVALID_DATE');
    expect(reportRangeError({ from: '2026-01-01', to: '2027-01-02' })).toBe('RANGE_TOO_LONG');
    expect(REPORT_MAX_DAYS).toBe(366);
  });

  it('takes the same-length period just before', () => {
    expect(previousRange('2026-12-11', '2026-12-20', 'period')).toEqual({ from: '2026-12-01', to: '2026-12-10' });
    expect(previousRange('2026-03-01', '2026-03-31', 'period')).toEqual({ from: '2026-01-29', to: '2026-02-28' });
  });

  it('takes the previous calendar month', () => {
    expect(previousRange('2026-12-01', '2026-12-31', 'month')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(previousRange('2026-03-01', '2026-03-31', 'month')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(previousRange('2026-01-15', '2026-01-20', 'month')).toEqual({ from: '2025-12-15', to: '2025-12-20' });
  });
});

describe('periodDelta', () => {
  it('gives the change and its percentage', () => {
    const { delta, pct } = periodDelta(Decimal.of('150.00'), Decimal.of('100.00'));
    expect(delta.toString()).toBe('50.00');
    expect(pct?.toString()).toBe('50.00');
  });

  it('has no percentage when the previous figure is zero', () => {
    const { delta, pct } = periodDelta(Decimal.of('10.00'), Decimal.zero());
    expect(delta.toString()).toBe('10.00');
    expect(pct).toBeNull();
  });

  it('keeps the sign of a drop', () => {
    expect(periodDelta(Decimal.of('75.00'), Decimal.of('100.00')).pct?.toString()).toBe('-25.00');
  });
});

describe('report permissions', () => {
  const areas = ['sales', 'inventory', 'purchasing', 'finance', 'fiscal'].map((a) => `reports.${a}.view`);

  it('has one permission per area and no reports.view', () => {
    for (const key of areas) expect(PERMISSIONS).toHaveProperty([key]);
    expect(PERMISSIONS).not.toHaveProperty(['reports.view']);
  });

  it('replaces reports.view with the five keys', () => {
    expect([...(PERMISSION_REPLACEMENTS['reports.view'] ?? [])].sort()).toEqual([...areas].sort());
  });

  it('gives the accountant every area and the warehouse only inventory', () => {
    expect(DEFAULT_ROLES['accountant'].permissions).toEqual(expect.arrayContaining(areas as never[]));
    expect(DEFAULT_ROLES['warehouse'].permissions.filter((p) => p.startsWith('reports.'))).toEqual(['reports.inventory.view']);
    for (const role of ['admin', 'management']) expect(DEFAULT_ROLES[role].permissions).toEqual(expect.arrayContaining(areas as never[]));
  });
});

describe('payments, net sales, margin and turnover', () => {
  it('splits cash, digital and credit', () => {
    const groups = groupPaymentMethods([
      { method: 'CASH', amount: '100.00' },
      { method: 'QR', amount: '40.50' },
      { method: 'CARD', amount: '9.50' },
      { method: 'TRANSFER', amount: '10.00' },
      { method: 'CREDIT', amount: '300.00' },
    ]);
    expect(groups.cash.toString()).toBe('100.00');
    expect(groups.digital.toString()).toBe('60.00');
    expect(groups.credit.toString()).toBe('300.00');
    expect(isDigitalMethod('CASH')).toBe(false);
  });

  it('subtracts returns and adjustments from gross sales', () => {
    expect(netSales({ gross: Decimal.of('1000'), returns: Decimal.of('120.50'), adjustments: Decimal.of('9.50') }).toString()).toBe('870.00');
  });

  it('margin is null without sales', () => {
    expect(salesMarginPercent(Decimal.zero(), Decimal.of('5'))).toBeNull();
    expect(salesMarginPercent(Decimal.of('200'), Decimal.of('150'))?.toString()).toBe('25.00');
  });

  it('turnover and days of inventory', () => {
    const result = inventoryTurnover({ costOfSales: Decimal.of('600'), averageInventory: Decimal.of('300'), days: 30 });
    expect(result.turnover?.toString()).toBe('2.00');
    expect(result.daysOfInventory?.toString()).toBe('15.0');
    expect(inventoryTurnover({ costOfSales: Decimal.of('5'), averageInventory: Decimal.zero(), days: 30 })).toEqual({ turnover: null, daysOfInventory: null });
    expect(inventoryTurnover({ costOfSales: Decimal.zero(), averageInventory: Decimal.of('5'), days: 30 }).daysOfInventory).toBeNull();
  });
});
