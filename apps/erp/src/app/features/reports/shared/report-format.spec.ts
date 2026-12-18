import { formatCell, formatKpi, formatMoney, formatNumber, kpiDelta, kpiView, tableColumns, tableRows, tableTotals } from './report-format';

describe('report format', () => {
  it('writes money and numbers the Bolivian way', () => {
    expect(formatMoney('1234567.5')).toBe('Bs 1.234.567,50');
    expect(formatMoney('-12.3')).toBe('Bs -12,30');
    expect(formatNumber('36')).toBe('36');
    expect(formatNumber('15.5')).toBe('15,5');
    expect(formatKpi('percent', '12.50')).toBe('12,50 %');
    expect(formatKpi('days', '15.5')).toBe('15,5 d');
    expect(formatKpi('BOB', '50.00')).toBe('Bs 50,00');
  });

  it('formats each kind of cell and shows a dash for a missing value', () => {
    expect(formatCell('money', '20.00')).toBe('Bs 20,00');
    expect(formatCell('percent', '40')).toBe('40 %');
    expect(formatCell('date', '2026-12-03')).toBe('03/12/2026');
    expect(formatCell('text', 'Ana')).toBe('Ana');
    expect(formatCell('number', null)).toBe('—');
  });

  it('turns the API columns, rows and totals into table cells', () => {
    const columns = [
      { key: 'name', label: 'Sucursal', kind: 'text' as const },
      { key: 'net', label: 'Venta neta', kind: 'money' as const },
    ];
    expect(tableColumns(columns)).toEqual([
      { key: 'name', label: 'Sucursal', type: 'text', primary: true },
      { key: 'net', label: 'Venta neta', type: 'number', primary: false },
    ]);
    expect(tableRows(columns, [{ id: 'b0', name: 'Central', net: '20.00' }])).toEqual([{ id: 'b0', cells: { name: 'Central', net: 'Bs 20,00' } }]);
    expect(tableTotals(columns, { net: '50.00' })).toEqual({ name: 'Total', net: 'Bs 50,00' });
    expect(tableTotals(columns, undefined)).toBeNull();
  });

  it('says the change against the previous period, in the direction that is good for the KPI', () => {
    expect(kpiDelta('1125.00', '1000.00')).toEqual({ delta: '+12,5 %', trend: 'positive' });
    expect(kpiDelta('900.00', '1000.00')).toEqual({ delta: '-10,0 %', trend: 'negative' });
    expect(kpiDelta('900.00', '1000.00', true)).toEqual({ delta: '-10,0 %', trend: 'positive' });
    expect(kpiDelta('50.00', '-100.00')).toEqual({ delta: '+150,0 %', trend: 'positive' });
    expect(kpiDelta('10.00', '0.00')).toEqual({ delta: '', trend: 'neutral' });
    expect(kpiDelta('10.00', undefined)).toEqual({ delta: '', trend: 'neutral' });
  });

  it('gives each KPI its icon and color, and paints a count of problems red only when there are some', () => {
    expect(kpiView({ key: 'net-sales', value: '1125.00', previous: '1000.00', unit: 'BOB' }, 0)).toEqual({ key: 'net-sales', label: 'Venta neta', value: 'Bs 1.125,00', icon: 'currency', accent: 1, delta: '+12,5 %', trend: 'positive' });
    expect(kpiView({ key: 'units', value: '5', unit: 'count' }, 1).accent).toBe(3);
    expect(kpiView({ key: 'below-minimum', value: '4', unit: 'count' }, 3).accent).toBe('danger');
    expect(kpiView({ key: 'below-minimum', value: '0', unit: 'count' }, 3).accent).toBe('success');
  });
});
