import { Decimal } from './money';
import { creditReductionOf } from './receivables';
import { creditBalance, creditSaleOwed, type CreditSaleFigures } from './credit-balance';

const sale = (over: Partial<CreditSaleFigures> = {}): CreditSaleFigures => ({
  status: 'COMPLETED',
  amount: '490.00',
  dueDate: '2026-12-01',
  creditReduction: '0.00',
  ...over,
});

describe('creditSaleOwed', () => {
  it('owes the whole credit until a return reduces it', () => {
    expect(creditSaleOwed(sale()).toString()).toBe('490.00');
  });

  it('takes the credit reduction of the returns off the debt, never below zero', () => {
    expect(creditSaleOwed(sale({ creditReduction: '245.00' })).toString()).toBe('245.00');
    expect(creditSaleOwed(sale({ creditReduction: '490.00' })).toString()).toBe('0.00');
    expect(creditSaleOwed(sale({ creditReduction: '600.00' })).toString()).toBe('0.00');
  });

  it('owes nothing once the sale is cancelled, and still owes while a cancellation is only requested', () => {
    expect(creditSaleOwed(sale({ status: 'CANCELLED' })).toString()).toBe('0.00');
    expect(creditSaleOwed(sale({ status: 'CANCELLATION_PENDING' })).toString()).toBe('490.00');
  });
});

describe('a return of a sale paid half in cash and half on credit', () => {
  it('only reduces the credit by what exceeds the cash the sale collected (50 cash + 50 credit, return 30: still 50 owed)', () => {
    expect(creditReductionOf(Decimal.of('30.00'), Decimal.of('50.00')).toString()).toBe('0.00');
    expect(creditSaleOwed(sale({ amount: '50.00', creditReduction: creditReductionOf(Decimal.of('30.00'), Decimal.of('50.00')).toString() })).toString()).toBe('50.00');
  });

  it('reduces the credit once the returns exceed the cash (return 70 of 50 cash + 50 credit: 20 less owed)', () => {
    const reduction = creditReductionOf(Decimal.of('70.00'), Decimal.of('50.00'));
    expect(reduction.toString()).toBe('20.00');
    expect(creditSaleOwed(sale({ amount: '50.00', creditReduction: reduction.toString() })).toString()).toBe('30.00');
  });

  it('subtracts what the collections applied', () => {
    expect(creditSaleOwed(sale({ amount: '50.00', allocated: '20.00' })).toString()).toBe('30.00');
  });
});

describe('creditBalance', () => {
  it('is zero for a customer without credit sales', () => {
    expect(creditBalance('c1', [], '2026-11-12')).toEqual({ customerId: 'c1', balance: '0.00', overdue: '0.00', openSales: 0, nextDueDate: null });
  });

  it('adds the open sales, splits the overdue part and names the earliest due date', () => {
    const result = creditBalance(
      'c1',
      [
        sale({ amount: '100.00', dueDate: '2026-11-01' }),
        sale({ amount: '300.00', dueDate: '2026-12-01', creditReduction: '50.00' }),
        sale({ amount: '999.00', dueDate: '2026-11-05', status: 'CANCELLED' }),
        sale({ amount: '80.00', dueDate: '2026-11-20', creditReduction: '80.00' }),
      ],
      '2026-11-12',
    );
    expect(result).toEqual({ customerId: 'c1', balance: '350.00', overdue: '100.00', openSales: 2, nextDueDate: '2026-11-01' });
  });

  it('does not count the due day itself as overdue', () => {
    expect(creditBalance('c1', [sale({ dueDate: '2026-11-12' })], '2026-11-12').overdue).toBe('0.00');
  });
});
