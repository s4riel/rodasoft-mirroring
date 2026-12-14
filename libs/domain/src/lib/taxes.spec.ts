import { isBalanced } from './accounting-entries';
import { iueProvisionEntry, itSettlementEntry, supplierPaymentEntry, taxPaymentEntry, vatSettlementEntry, type BuildResult, type RoleResolver } from './accounting-postings';
import { taxReturnMachine, vatPeriodMachine } from './state-machine';
import {
  bankingRisk,
  exceedsBankingThreshold,
  f200Figures,
  f400Figures,
  formatWithholdingNumber,
  iueFigures,
  isTaxHolidayText,
  isTaxPeriodOf,
  nextBusinessDay,
  nitLastDigit,
  parseTaxHolidays,
  taxDueDate,
  taxDueState,
  validateIueAdjustments,
  withholdingFor,
  type WithholdingRates,
} from './taxes';

const resolver: RoleResolver = (role) => `acc:${role}`;

function lines(result: BuildResult) {
  if (!result.ok) throw new Error(`not built: ${JSON.stringify(result)}`);
  expect(isBalanced(result.entry.lines)).toBe(true);
  return result.entry.lines.map((entry) => `${entry.accountId.slice(4)} D${entry.debit} C${entry.credit}`);
}

describe('tax due dates', () => {
  it('falls on day 13 plus the last digit of the NIT, in the month after the period', () => {
    expect(taxDueDate('F200', '2026-12', '1020304050', [])).toBe('2027-01-13');
    expect(taxDueDate('F200', '2026-12', '102030405', [])).toBe('2027-01-18');
    expect(taxDueDate('F400', '2026-06', '10203049', [])).toBe('2026-07-22');
    expect(taxDueDate('F570', '2026-07', '1020304050', [])).toBe('2026-08-13');
  });

  it('reads the last digit of a NIT with separators and rejects one without digits', () => {
    expect(nitLastDigit('102-030-4057')).toBe(7);
    expect(nitLastDigit('sin nit')).toBeNull();
    expect(taxDueDate('F200', '2026-07', 'sin nit', [])).toBeNull();
  });

  it('rolls a weekend or a holiday to the next business day', () => {
    // 14 Nov 2026 is a Saturday and 15 a Sunday
    expect(taxDueDate('F200', '2026-10', '1', [])).toBe('2026-11-16');
    expect(taxDueDate('F200', '2026-10', '2', [])).toBe('2026-11-16');
    expect(taxDueDate('F200', '2026-10', '0', ['2026-11-13'])).toBe('2026-11-16');
    expect(nextBusinessDay('2026-11-13', [])).toBe('2026-11-13');
  });

  it('puts the yearly IUE 120 days after the end of the fiscal year', () => {
    expect(taxDueDate('F500', '2026', '1020304050', [], '2026-12-31')).toBe('2027-04-30');
    expect(taxDueDate('F500', '2026', '1020304050', [])).toBeNull();
  });

  it('refuses a period that does not belong to the form', () => {
    expect(isTaxPeriodOf('F500', '2026-12')).toBe(false);
    expect(isTaxPeriodOf('F200', '2026')).toBe(false);
    expect(taxDueDate('F200', '2026', '1', [])).toBeNull();
  });

  it('parses the holiday text and drops what is not a day', () => {
    expect(parseTaxHolidays('2026-12-25, 2026-01-01;nada 2026-13-40')).toEqual(['2026-01-01', '2026-12-25']);
    expect(isTaxHolidayText('2026-12-25, 2026-01-01')).toBe(true);
    expect(isTaxHolidayText('navidad')).toBe(false);
    expect(isTaxHolidayText('')).toBe(true);
  });

  it('classifies a due date for the calendar', () => {
    expect(taxDueState('PAID', '2026-11-13', '2026-11-20', 3)).toMatchObject({ state: 'PAID' });
    expect(taxDueState('FILED', '2026-11-13', '2026-11-10', 3)).toMatchObject({ state: 'FILED' });
    expect(taxDueState('DRAFT', '2026-11-13', '2026-11-14', 3)).toEqual({ state: 'OVERDUE', days: -1 });
    expect(taxDueState('DRAFT', '2026-11-13', '2026-11-10', 3)).toEqual({ state: 'DUE_SOON', days: 3 });
    expect(taxDueState('DRAFT', '2026-11-13', '2026-11-09', 3)).toEqual({ state: 'PENDING', days: 4 });
  });
});

describe('F-200 · IVA', () => {
  it('pays what the debit exceeds the credit and the carried balance by', () => {
    expect(f200Figures({ fiscalDebit: '1000.00', vatCredit: '400.00', carriedIn: '100.00' })).toMatchObject({ creditAvailable: '500.00', creditUsed: '500.00', toPay: '500.00', carryForward: '0.00' });
  });

  it('carries forward the credit the debit did not use', () => {
    expect(f200Figures({ fiscalDebit: '300.00', vatCredit: '400.00', carriedIn: '100.00' })).toMatchObject({ creditUsed: '300.00', toPay: '0.00', carryForward: '200.00' });
  });

  it('starts from the configured credit in the first month and handles an empty month', () => {
    expect(f200Figures({ fiscalDebit: '0.00', vatCredit: '0.00', carriedIn: '250.00' })).toMatchObject({ creditUsed: '0.00', toPay: '0.00', carryForward: '250.00' });
  });
});

describe('F-400 · IT', () => {
  it('charges the rate on the income and offsets it with the IUE credit', () => {
    expect(f400Figures({ grossIncome: '10000.00', itRatePercent: '3', iueAvailable: '0.00' })).toMatchObject({ itDue: '300.00', iueCompensated: '0.00', toPay: '300.00' });
    expect(f400Figures({ grossIncome: '10000.00', itRatePercent: '3', iueAvailable: '100.00' })).toMatchObject({ iueCompensated: '100.00', toPay: '200.00' });
    expect(f400Figures({ grossIncome: '10000.00', itRatePercent: '3', iueAvailable: '500.00' })).toMatchObject({ iueCompensated: '300.00', toPay: '0.00' });
  });

  it('never goes negative with a month of net credit notes', () => {
    expect(f400Figures({ grossIncome: '-50.00', itRatePercent: '3', iueAvailable: '0.00' })).toMatchObject({ grossIncome: '0.00', itDue: '0.00', toPay: '0.00' });
  });
});

describe('F-500 · IUE', () => {
  it('adds the adjustments to the result and applies the rate', () => {
    expect(iueFigures('1000.00', [{ description: 'Gasto no deducible', amount: '200.00' }, { description: 'Ingreso exento', amount: '-100.00' }], '25')).toMatchObject({ adjustmentsTotal: '100.00', taxableResult: '1100.00', iue: '275.00' });
  });

  it('pays nothing on a loss', () => {
    expect(iueFigures('-500.00', [], '25')).toMatchObject({ taxableResult: '0.00', iue: '0.00' });
  });

  it('validates the adjustments', () => {
    expect(validateIueAdjustments([{ description: 'Gasto', amount: '10.00' }])).toEqual([]);
    expect(validateIueAdjustments([{ description: ' ', amount: '10.00' }])).toContain('DESCRIPTION_REQUIRED');
    expect(validateIueAdjustments([{ description: 'Gasto', amount: 'abc' }])).toContain('AMOUNT_INVALID');
  });
});

describe('withholdings of a purchase without invoice', () => {
  const rates: WithholdingRates = { GOODS: { iue: '5', it: '3' }, SERVICES: { iue: '12.5', it: '3' } };

  it('takes the withholding out of the amount', () => {
    expect(withholdingFor('1000.00', 'GOODS', rates, false)).toEqual({ base: '1000.00', iueAmount: '50.00', itAmount: '30.00', total: '80.00', netToSupplier: '920.00', grossedUp: false });
    expect(withholdingFor('1000.00', 'SERVICES', rates, false)).toMatchObject({ iueAmount: '125.00', itAmount: '30.00', total: '155.00', netToSupplier: '845.00' });
  });

  it('assumes the withholding: the supplier gets the whole amount and the base is grossed up', () => {
    const goods = withholdingFor('1000.00', 'GOODS', rates, true);
    expect(goods).toMatchObject({ base: '1086.96', total: '86.96', netToSupplier: '1000.00', grossedUp: true });
    expect(Number(goods.iueAmount) + Number(goods.itAmount)).toBeCloseTo(86.96, 2);
    const services = withholdingFor('1000.00', 'SERVICES', rates, true);
    expect(services).toMatchObject({ base: '1183.43', total: '183.43', netToSupplier: '1000.00' });
    expect(Number(services.iueAmount) + Number(services.itAmount)).toBeCloseTo(183.43, 2);
  });

  it('numbers the vouchers RT-0001', () => {
    expect(formatWithholdingNumber(1)).toBe('RT-0001');
    expect(formatWithholdingNumber(12345)).toBe('RT-12345');
  });
});

describe('banking control', () => {
  const purchase = (id: string, total: string, bankPaid: string) => ({ id, total, vatCredit: '0.00', bankPaid });

  it('reports the invoices at or above the threshold that were not paid completely through the bank', () => {
    const risk = bankingRisk([purchase('a', '60000.00', '0.00'), purchase('b', '60000.00', '60000.00'), purchase('c', '40000.00', '0.00'), purchase('d', '50000.00', '20000.00')], '50000');
    expect(risk.map((row) => [row.id, row.unbanked])).toEqual([['a', '60000.00'], ['d', '30000.00']]);
  });

  it('warns at the threshold, not below it', () => {
    expect(exceedsBankingThreshold('50000.00', '50000')).toBe(true);
    expect(exceedsBankingThreshold('49999.99', '50000')).toBe(false);
  });
});

describe('tax entries', () => {
  it('settles the IVA: debit cleared against credit and payable', () => {
    expect(lines(vatSettlementEntry({ period: '2026-10', fiscalDebit: '1000.00', creditUsed: '500.00', toPay: '500.00' }, resolver))).toEqual(['vat.debit D1000.00 C0.00', 'vat.credit D0.00 C500.00', 'vat.payable D0.00 C500.00']);
  });

  it('settles the IT against the IUE credit', () => {
    expect(lines(itSettlementEntry({ period: '2026-10', iueCompensated: '100.00' }, resolver))).toEqual(['it.payable D100.00 C0.00', 'iue.receivable D0.00 C100.00']);
  });

  it('provisions the IUE', () => {
    expect(lines(iueProvisionEntry({ year: '2026', iue: '275.00' }, resolver))).toEqual(['iue.expense D275.00 C0.00', 'iue.payable D0.00 C275.00']);
  });

  it('pays a return from the bank and turns the IUE paid into credit', () => {
    const base = { label: 'F-200', period: '2026-10', payableRole: 'vat.payable', amount: '500.00', bankRoles: ['bank:a1', 'bank.bob'], bankAccountId: 'a1' };
    expect(lines(taxPaymentEntry(base, resolver))).toEqual(['vat.payable D500.00 C0.00', 'bank:a1 D0.00 C500.00']);
    expect(lines(taxPaymentEntry({ ...base, payableRole: 'iue.payable', iueCredit: true }, resolver))).toEqual(['iue.payable D500.00 C0.00', 'bank:a1 D0.00 C500.00', 'iue.receivable D500.00 C0.00', 'iue.compensation D0.00 C500.00']);
  });

  it('pays a supplier without invoice net of the withholding, or the whole amount when the company assumes it', () => {
    const base = { number: 'P-1', supplierId: 'sup', currency: 'BOB' as const, paymentRate: '1.0000', bankRoles: ['bank:a1', 'bank.bob'] };
    const net = supplierPaymentEntry({ ...base, allocations: [{ amount: '1000.00', invoiceRate: '1.0000' }], withholdings: [{ iueAmount: '50.00', itAmount: '30.00', grossedUp: false }] }, resolver);
    expect(lines(net)).toEqual(['ap.suppliers D1000.00 C0.00', 'withholdings.payable D0.00 C80.00', 'bank:a1 D0.00 C920.00']);
    const assumed = supplierPaymentEntry({ ...base, allocations: [{ amount: '1000.00', invoiceRate: '1.0000' }], withholdings: [{ iueAmount: '54.35', itAmount: '32.61', grossedUp: true }] }, resolver);
    expect(lines(assumed)).toEqual(['ap.suppliers D1000.00 C0.00', 'withholdings.assumed D86.96 C0.00', 'withholdings.payable D0.00 C86.96', 'bank:a1 D0.00 C1000.00']);
  });
});

describe('state machines of the taxes', () => {
  it('files, pays and reopens a return; a paid one is final', () => {
    expect(taxReturnMachine.next('DRAFT', 'file')).toBe('FILED');
    expect(taxReturnMachine.next('FILED', 'pay')).toBe('PAID');
    expect(taxReturnMachine.next('FILED', 'reopen')).toBe('DRAFT');
    expect(taxReturnMachine.events('PAID')).toEqual([]);
    expect(() => taxReturnMachine.next('DRAFT', 'pay')).toThrow();
  });

  it('gives the VAT period back to CLOSED when its F-200 is reopened', () => {
    expect(vatPeriodMachine.next('FILED', 'unfile')).toBe('CLOSED');
  });
});
