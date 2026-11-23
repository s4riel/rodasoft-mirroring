import { daysBetween, paymentTotal, payableBalance, payableStatus, payablesAging, validateAllocations } from './purchasing-payables';
import { InvalidTransitionError, supplierPaymentMachine } from './state-machine';

describe('daysBetween', () => {
  it('counts whole La Paz days, negative backwards', () => {
    expect(daysBetween('2026-11-01', '2026-11-12')).toBe(11);
    expect(daysBetween('2026-11-12', '2026-11-01')).toBe(-11);
    expect(daysBetween('2026-12-25', '2027-01-05')).toBe(11);
    expect(daysBetween('2026-11-12', '2026-11-12')).toBe(0);
  });
});

describe('payableStatus (CO-21)', () => {
  const today = '2026-11-20';

  it('is "Pagada" when nothing is owed, whatever the date', () => {
    expect(payableStatus('2026-01-01', '0.00', today, 7)).toBe('PAID');
    expect(payableStatus('2027-01-01', '0.00', today, 7)).toBe('PAID');
  });

  it('is "Vencida" after the due date and "Por vencer" within the window, today included', () => {
    expect(payableStatus('2026-11-19', '100.00', today, 7)).toBe('OVERDUE');
    expect(payableStatus('2026-11-20', '100.00', today, 7)).toBe('DUE_SOON');
    expect(payableStatus('2026-11-27', '100.00', today, 7)).toBe('DUE_SOON');
    expect(payableStatus('2026-11-28', '100.00', today, 7)).toBe('CURRENT');
  });

  it('follows the window the company configured', () => {
    expect(payableStatus('2026-12-05', '100.00', today, 15)).toBe('DUE_SOON');
    expect(payableStatus('2026-12-05', '100.00', today, 7)).toBe('CURRENT');
    expect(payableStatus('2026-11-21', '100.00', today, 0)).toBe('CURRENT');
  });
});

describe('payablesAging (CO-21)', () => {
  const today = '2026-11-20';
  const doc = (date: string, balance: string, exchangeRate = '1.0000') => ({ date, balance, exchangeRate });

  it('puts each document in the bucket of its age, with the edges at 30, 31, 60, 61, 90 and 91 days', () => {
    const documents = [
      doc('2026-11-20', '1.00'), // 0 days
      doc('2026-10-21', '2.00'), // 30 days
      doc('2026-10-20', '4.00'), // 31 days
      doc('2026-09-21', '8.00'), // 60 days
      doc('2026-09-20', '16.00'), // 61 days
      doc('2026-08-22', '32.00'), // 90 days
      doc('2026-08-21', '64.00'), // 91 days
    ];
    expect(payablesAging(documents, today)).toEqual({ bucket0to30: '3.00', bucket31to60: '12.00', bucket61to90: '48.00', over90: '64.00', total: '127.00' });
  });

  it('converts every document to Bs with its own rate', () => {
    const aging = payablesAging([doc('2026-11-01', '100.00', '6.9600'), doc('2026-11-01', '50.00', '6.9100'), doc('2026-11-01', '10.00')], today);
    expect(aging.bucket0to30).toBe('1051.50'); // 696 + 345.5 + 10
    expect(aging.total).toBe('1051.50');
  });

  it('is zero without documents', () => {
    expect(payablesAging([], today)).toEqual({ bucket0to30: '0.00', bucket31to60: '0.00', bucket61to90: '0.00', over90: '0.00', total: '0.00' });
  });
});

describe('balance and total of a payment', () => {
  it('lowers the balance by what the paid payments applied', () => {
    expect(payableBalance('4800.00', '0.00')).toBe('4800.00');
    expect(payableBalance('4800.00', '1800.50')).toBe('2999.50');
    expect(payableBalance('4800.00', '4800.00')).toBe('0.00');
  });

  it('adds the allocations', () => {
    expect(paymentTotal([{ amount: '100.10' }, { amount: '0.20' }])).toBe('100.30');
    expect(paymentTotal([])).toBe('0.00');
  });
});

describe('validateAllocations (HU-COM-06)', () => {
  const line = (amount: string, balance = '1000.00', invoiceId = 'i1') => ({ invoiceId, amount, balance });

  it('accepts a partial amount, the whole balance and several invoices', () => {
    expect(validateAllocations([line('400.00')], true)).toBeNull();
    expect(validateAllocations([line('1000.00')], true)).toBeNull();
    expect(validateAllocations([line('400.00', '1000.00', 'i1'), line('50.00', '50.00', 'i2')], true)).toBeNull();
  });

  it('refuses none, an amount that is not above zero, and an invoice twice', () => {
    expect(validateAllocations([], true)).toBe('EMPTY');
    expect(validateAllocations([line('0.00')], true)).toBe('AMOUNT_INVALID');
    expect(validateAllocations([line('-5.00')], true)).toBe('AMOUNT_INVALID');
    expect(validateAllocations([line('12.345')], true)).toBe('AMOUNT_INVALID');
    expect(validateAllocations([line('10.00'), line('20.00')], true)).toBe('DUPLICATE_INVOICE');
  });

  it('refuses more than what is owed', () => {
    expect(validateAllocations([line('1000.01')], true)).toBe('EXCEEDS_BALANCE');
    expect(validateAllocations([line('10.00', '0.00')], true)).toBe('EXCEEDS_BALANCE');
  });

  it('refuses a partial amount when the company does not allow them', () => {
    expect(validateAllocations([line('400.00')], false)).toBe('PARTIAL_NOT_ALLOWED');
    expect(validateAllocations([line('1000.00')], false)).toBeNull();
  });
});

describe('supplierPaymentMachine', () => {
  it('pays or cancels a scheduled payment', () => {
    expect(supplierPaymentMachine.next('SCHEDULED', 'pay')).toBe('PAID');
    expect(supplierPaymentMachine.next('SCHEDULED', 'cancel')).toBe('CANCELLED');
  });

  it('is final once paid or cancelled', () => {
    expect(() => supplierPaymentMachine.next('PAID', 'cancel')).toThrow(InvalidTransitionError);
    expect(() => supplierPaymentMachine.next('PAID', 'pay')).toThrow(InvalidTransitionError);
    expect(() => supplierPaymentMachine.next('CANCELLED', 'pay')).toThrow(InvalidTransitionError);
    expect(supplierPaymentMachine.events('PAID')).toEqual([]);
  });
});
