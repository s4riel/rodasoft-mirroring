import {
  addDays,
  crmMessage,
  describeRules,
  discountText,
  formatBs,
  formatDateTime,
  formatDay,
  formatTime,
  initialsOf,
  laPazIso,
  parseCreditStatus,
  parseTerm,
  segmentRuleTexts,
  termOptions,
  termText,
  weekdayLabel,
} from './crm-format';

describe('crm format', () => {
  it('writes days and times in La Paz', () => {
    expect(formatDay('2026-11-24')).toBe('24/11/2026');
    expect(formatDay(null)).toBe('—');
    expect(formatDateTime('2026-11-24T14:30:00.000Z')).toBe('24/11/2026 10:30');
    expect(formatTime('2026-11-24T03:30:00.000Z')).toBe('23:30');
    expect(laPazIso('2026-11-24', '10:30')).toBe('2026-11-24T14:30:00.000Z');
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(weekdayLabel('2026-11-23')).toBe('lun 23');
  });

  it('writes money with the Bolivian separators', () => {
    expect(formatBs('1234.5')).toBe('Bs 1.234,50');
    expect(formatBs(null)).toBe('Bs 0,00');
  });

  it('says the term as the list shows it', () => {
    expect(termText({ kind: 'CASH' })).toBe('Contado');
    expect(termText({ kind: 'DAYS', days: 30 })).toBe('30 días');
    expect(termText({ kind: 'UNTIL', day: '2026-11-30' })).toBe('Hasta 30/11/2026');
    expect(termOptions([5, 15]).map((option) => option.label)).toEqual(['Contado', '5 días', '15 días', 'Fecha personalizada']);
    expect(parseTerm('UNTIL')).toBe('UNTIL');
    expect(parseTerm('15')).toBe('15');
    expect(parseTerm('mañana')).toBeNull();
    expect(parseCreditStatus('OVERDUE')).toBe('OVERDUE');
    expect(parseCreditStatus('x')).toBeNull();
  });

  it('says the discount and the initials', () => {
    expect(discountText({ type: 'PERCENT', value: '10.00' })).toBe('10 %');
    expect(discountText({ type: 'AMOUNT', value: '15.50' })).toBe('Bs 15,50 por venta');
    expect(discountText({ type: 'NONE', value: '0.00' })).toBe('—');
    expect(initialsOf('Ana Rojas Pérez')).toBe('AP');
    expect(initialsOf('Ana')).toBe('A');
  });

  it('describes the rules of a segment in words', () => {
    const names = { sector: (id: string) => (id === 's1' ? 'Minería' : '?'), seller: () => 'Ana' };
    expect(segmentRuleTexts({ sectorId: 's1', lastPurchaseOverDays: 60, minDiscountPercent: '5', creditTerm: { mode: 'DAYS', days: 30 }, assignedUserId: 'u1' }, names)).toEqual([
      'Sector Minería',
      'Sin compra hace más de 60 días',
      'Descuento desde 5 %',
      'Plazo 30 días',
      'Vendedor Ana',
    ]);
    expect(describeRules({}, names)).toBe('Sin reglas');
    expect(describeRules({ sectorId: 's1', lastPurchaseOverDays: 60 }, names)).toBe('Sector Minería · Sin compra hace más de 60 días');
  });

  it('translates the API codes into Spanish, falling back to the shared ones and then to the server text', () => {
    expect(crmMessage({ code: 'CUSTOMER_DOCUMENT_DUPLICATED', message: 'x' })).toBe('Ya existe un cliente con este documento.');
    expect(crmMessage({ code: 'CREDIT_OVERDUE', message: 'The customer has an overdue balance' })).toContain('saldo');
    expect(crmMessage({ code: 'SOMETHING_NEW', message: 'English text' })).toBe('English text');
  });
});
