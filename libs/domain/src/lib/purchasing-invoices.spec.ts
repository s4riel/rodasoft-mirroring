import { amountInBob, payableDueDate, purchaseInvoiceFigures, purchaseVatCredit, validatePurchaseInvoice } from './purchasing-invoices';
import { InvalidTransitionError, purchaseInvoiceMachine } from './state-machine';

describe('purchaseVatCredit (HU-COM-05)', () => {
  it('is 13 % of the total, which already includes the VAT', () => {
    expect(purchaseVatCredit('4800.00')).toBe('624.00');
    expect(purchaseVatCredit('100.00')).toBe('13.00');
    expect(purchaseVatCredit('0.00')).toBe('0.00');
  });

  it('rounds half up to cents', () => {
    expect(purchaseVatCredit('10.05')).toBe('1.31'); // 1.3065
    expect(purchaseVatCredit('0.04')).toBe('0.01'); // 0.0052
    expect(purchaseVatCredit('0.03')).toBe('0.00'); // 0.0039
  });
});

describe('payableDueDate (CO-19)', () => {
  it('is the date plus the term in days', () => {
    expect(payableDueDate('2026-10-13', 30)).toBe('2026-11-12');
    expect(payableDueDate('2026-10-13', 0)).toBe('2026-10-13');
    expect(payableDueDate('2026-12-20', 30)).toBe('2027-01-19');
    expect(payableDueDate('2028-02-01', 28)).toBe('2028-02-29');
  });
});

describe('amountInBob', () => {
  it('multiplies by the rate of the document, to cents', () => {
    expect(amountInBob('1000.00', '6.9600')).toBe('6960.00');
    expect(amountInBob('4800.00', '1.0000')).toBe('4800.00');
    expect(amountInBob('0.33', '6.9600')).toBe('2.30');
  });
});

describe('purchaseInvoiceFigures', () => {
  const base = { origin: 'DOMESTIC', nitStatus: 'VERIFIED', withVatCredit: true, total: '4800.00', exchangeRate: '1.0000' } as const;

  it('gives the credit of a domestic invoice with a verified NIT, and writes the book', () => {
    expect(purchaseInvoiceFigures(base)).toEqual({ status: 'REGISTERED', vatCredit: '624.00', writesBook: true, bookStatus: 'VALID', bookTotal: '4800.00', bookVatCredit: '624.00' });
  });

  it('takes no credit when it was not asked for', () => {
    expect(purchaseInvoiceFigures({ ...base, withVatCredit: false })).toMatchObject({ status: 'REGISTERED', vatCredit: '0.00', bookStatus: 'VALID', bookVatCredit: '0.00' });
  });

  it('keeps an observed NIT observed, with no credit until it is fixed (CO-20)', () => {
    expect(purchaseInvoiceFigures({ ...base, nitStatus: 'OBSERVED' })).toEqual({ status: 'OBSERVED', vatCredit: '0.00', writesBook: true, bookStatus: 'OBSERVED', bookTotal: '4800.00', bookVatCredit: '0.00' });
  });

  it('writes the book in Bs and takes the credit of the Bs total', () => {
    expect(purchaseInvoiceFigures({ ...base, total: '1000.00', exchangeRate: '6.9600' })).toMatchObject({ vatCredit: '130.00', bookTotal: '6960.00', bookVatCredit: '904.80' });
  });

  it('gives a foreign supplier no credit and no entry', () => {
    expect(purchaseInvoiceFigures({ ...base, origin: 'FOREIGN', nitStatus: 'NOT_APPLICABLE', total: '900.00', exchangeRate: '6.9600' })).toMatchObject({
      status: 'REGISTERED',
      vatCredit: '0.00',
      writesBook: false,
      bookTotal: '6264.00',
      bookVatCredit: '0.00',
    });
  });
});

describe('validatePurchaseInvoice', () => {
  const ok = { origin: 'DOMESTIC', invoiceNumber: '12345', authorizationCode: '3004005001', date: '2026-10-13', total: '4800.00' } as const;

  it('accepts a complete invoice', () => {
    expect(validatePurchaseInvoice(ok)).toEqual([]);
  });

  it('asks for the number, the authorization of a domestic supplier, the date and a total above zero', () => {
    expect(validatePurchaseInvoice({ ...ok, invoiceNumber: ' ' })).toEqual([{ field: 'invoiceNumber', error: 'REQUIRED' }]);
    expect(validatePurchaseInvoice({ ...ok, authorizationCode: '' })).toEqual([{ field: 'authorizationCode', error: 'REQUIRED' }]);
    expect(validatePurchaseInvoice({ ...ok, origin: 'FOREIGN', authorizationCode: '' })).toEqual([]);
    expect(validatePurchaseInvoice({ ...ok, date: '' })).toEqual([{ field: 'date', error: 'REQUIRED' }]);
    expect(validatePurchaseInvoice({ ...ok, date: '2026-02-30' })).toEqual([{ field: 'date', error: 'INVALID' }]);
    expect(validatePurchaseInvoice({ ...ok, total: '0.00' })).toEqual([{ field: 'total', error: 'INVALID' }]);
    expect(validatePurchaseInvoice({ ...ok, total: '12.345' })).toEqual([{ field: 'total', error: 'INVALID' }]);
    expect(validatePurchaseInvoice({ ...ok, total: '' })).toEqual([{ field: 'total', error: 'REQUIRED' }]);
    expect(validatePurchaseInvoice({ ...ok, invoiceNumber: 'x'.repeat(41) })).toEqual([{ field: 'invoiceNumber', error: 'TOO_LONG' }]);
  });
});

describe('purchaseInvoiceMachine', () => {
  it('registers a draft, observed or not, and fixes an observed one', () => {
    expect(purchaseInvoiceMachine.next('DRAFT', 'register')).toBe('REGISTERED');
    expect(purchaseInvoiceMachine.next('DRAFT', 'registerObserved')).toBe('OBSERVED');
    expect(purchaseInvoiceMachine.next('OBSERVED', 'fixNit')).toBe('REGISTERED');
  });

  it('voids a registered or observed invoice, and nothing else', () => {
    expect(purchaseInvoiceMachine.next('REGISTERED', 'void')).toBe('VOIDED');
    expect(purchaseInvoiceMachine.next('OBSERVED', 'void')).toBe('VOIDED');
    expect(() => purchaseInvoiceMachine.next('DRAFT', 'void')).toThrow(InvalidTransitionError);
    expect(() => purchaseInvoiceMachine.next('REGISTERED', 'fixNit')).toThrow(InvalidTransitionError);
    expect(() => purchaseInvoiceMachine.next('VOIDED', 'register')).toThrow(InvalidTransitionError);
    expect(purchaseInvoiceMachine.events('VOIDED')).toEqual([]);
  });
});
