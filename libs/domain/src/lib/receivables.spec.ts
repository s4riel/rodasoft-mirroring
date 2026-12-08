import {
  agingBucketOf,
  agingBuckets,
  autoAllocate,
  conversionsBySale,
  convertedToStoreCredit,
  creditConversion,
  creditReductionOf,
  customerReceivable,
  openItemOwed,
  openItemsOf,
  splitSaleReturns,
  statementLines,
  storeCreditBalance,
  validateCollection,
  type OpenItemFigures,
  type StatementEvent,
} from './receivables';
import { Decimal } from './money';
import { collectionMachine, storeCreditRefundMachine } from './state-machine';

const item = (over: Partial<OpenItemFigures> = {}): OpenItemFigures => ({
  id: 'i1',
  kind: 'SALE',
  documentNumber: 'V-000001',
  date: '2026-11-01',
  dueDate: '2026-12-01',
  status: 'COMPLETED',
  amount: '100.00',
  creditReduction: '0.00',
  allocated: '0.00',
  ...over,
});

describe('openItemOwed', () => {
  it('owes credit less reductions and collections, never below zero', () => {
    expect(openItemOwed(item()).toString()).toBe('100.00');
    expect(openItemOwed(item({ creditReduction: '30.00', allocated: '20.00' })).toString()).toBe('50.00');
    expect(openItemOwed(item({ creditReduction: '90.00', allocated: '20.00' })).toString()).toBe('0.00');
  });

  it('owes nothing once the sale is cancelled, and an opening line has no status', () => {
    expect(openItemOwed(item({ status: 'CANCELLED' })).toString()).toBe('0.00');
    expect(openItemOwed(item({ kind: 'OPENING', status: null })).toString()).toBe('100.00');
  });
});

describe('creditReductionOf and splitSaleReturns', () => {
  it('50 cash + 50 credit, return 30: nothing reduces the credit', () => {
    expect(creditReductionOf(Decimal.of('30.00'), Decimal.of('50.00')).toString()).toBe('0.00');
  });

  it('the sum of the splits equals the single reduction', () => {
    const splits = splitSaleReturns(
      [
        { id: 'r2', total: '30.00', at: '2026-11-03T10:00:00Z' },
        { id: 'r1', total: '40.00', at: '2026-11-02T10:00:00Z' },
      ],
      '50.00',
    );
    expect(splits).toEqual([
      { id: 'r1', paidOut: '40.00', onCredit: '0.00' },
      { id: 'r2', paidOut: '10.00', onCredit: '20.00' },
    ]);
    expect(creditReductionOf(Decimal.of('70.00'), Decimal.of('50.00')).toString()).toBe('20.00');
  });
});

describe('customerReceivable', () => {
  it('adds the open items, splits the overdue part and names the earliest due date', () => {
    const result = customerReceivable(
      'c1',
      [item({ id: 'a', amount: '100.00', dueDate: '2026-11-01' }), item({ id: 'b', amount: '300.00', dueDate: '2026-12-10' }), item({ id: 'c', status: 'CANCELLED' }), item({ id: 'd', amount: '40.00', allocated: '40.00' })],
      '2026-12-01',
    );
    expect(result).toEqual({ customerId: 'c1', balance: '400.00', overdue: '100.00', openSales: 2, nextDueDate: '2026-11-01' });
  });

  it('openItemsOf lists only what is owed, oldest due date first', () => {
    const list = openItemsOf([item({ id: 'b', dueDate: '2026-12-10' }), item({ id: 'a', dueDate: '2026-11-01' }), item({ id: 'z', allocated: '100.00' })]);
    expect(list.map((i) => i.id)).toEqual(['a', 'b']);
    expect(list[0]?.owed).toBe('100.00');
  });
});

describe('aging', () => {
  it.each([
    ['2026-12-01', 'CURRENT'],
    ['2026-11-30', 'DAYS_1_30'],
    ['2026-11-01', 'DAYS_1_30'],
    ['2026-10-31', 'DAYS_31_60'],
    ['2026-10-02', 'DAYS_31_60'],
    ['2026-10-01', 'DAYS_61_90'],
    ['2026-09-02', 'DAYS_61_90'],
    ['2026-09-01', 'OVER_90'],
  ])('an item due on %s is %s on 2026-12-01', (due, bucket) => {
    expect(agingBucketOf(due, '2026-12-01')).toBe(bucket);
  });

  it('adds each item into its bucket and the total', () => {
    const totals = agingBuckets([item({ id: 'a', dueDate: '2026-12-05', amount: '10.00' }), item({ id: 'b', dueDate: '2026-11-20', amount: '20.00' }), item({ id: 'c', dueDate: '2026-08-01', amount: '30.00' }), item({ id: 'd', status: 'CANCELLED' })], '2026-12-01');
    expect(totals).toEqual({ CURRENT: '10.00', DAYS_1_30: '20.00', DAYS_31_60: '0.00', DAYS_61_90: '0.00', OVER_90: '30.00', total: '60.00' });
  });
});

describe('validateCollection', () => {
  const items = [
    { id: 'a', owed: '100.00' },
    { id: 'b', owed: '50.00' },
  ];
  const draft = (over: Partial<Parameters<typeof validateCollection>[0]> = {}) => ({
    tenders: [{ method: 'CASH' as const, amount: '100.00' }],
    allocations: [{ itemId: 'a', amount: '100.00' }],
    ...over,
  });

  it('accepts a full payment', () => {
    expect(validateCollection(draft(), items, '0.00', true)).toBeNull();
  });

  it('refuses empty drafts, bad amounts and repeated items', () => {
    expect(validateCollection(draft({ allocations: [] }), items, '0.00', true)).toBe('NO_ALLOCATIONS');
    expect(validateCollection(draft({ tenders: [] }), items, '0.00', true)).toBe('NO_TENDERS');
    expect(validateCollection(draft({ tenders: [{ method: 'CASH', amount: '0.00' }] }), items, '0.00', true)).toBe('AMOUNT_INVALID');
    expect(validateCollection(draft({ allocations: [{ itemId: 'a', amount: '50.00' }, { itemId: 'a', amount: '50.00' }] }), items, '0.00', true)).toBe('DUPLICATE_ITEM');
    expect(validateCollection(draft({ allocations: [{ itemId: 'zz', amount: '100.00' }] }), items, '0.00', true)).toBe('ITEM_NOT_OPEN');
  });

  it('the tenders must equal the allocations', () => {
    expect(validateCollection(draft({ tenders: [{ method: 'CASH', amount: '90.00' }] }), items, '0.00', true)).toBe('TOTALS_MISMATCH');
  });

  it('refuses more than an item owes', () => {
    expect(validateCollection(draft({ tenders: [{ method: 'CASH', amount: '100.01' }], allocations: [{ itemId: 'a', amount: '100.01' }] }), items, '0.00', true)).toBe('EXCEEDS_BALANCE');
  });

  it('a partial payment needs the setting', () => {
    const partial = draft({ tenders: [{ method: 'CASH', amount: '40.00' }], allocations: [{ itemId: 'a', amount: '40.00' }] });
    expect(validateCollection(partial, items, '0.00', true)).toBeNull();
    expect(validateCollection(partial, items, '0.00', false)).toBe('PARTIAL_NOT_ALLOWED');
  });

  it('store credit cannot be applied beyond the balance', () => {
    const credit = draft({ tenders: [{ method: 'STORE_CREDIT', amount: '30.00' }, { method: 'CASH', amount: '70.00' }] });
    expect(validateCollection(credit, items, '29.99', true)).toBe('STORE_CREDIT_INSUFFICIENT');
    expect(validateCollection(credit, items, '30.00', true)).toBeNull();
  });
});

describe('autoAllocate', () => {
  const items = [
    { id: 'late', owed: '100.00', dueDate: '2026-12-20', date: '2026-11-20' },
    { id: 'old', owed: '60.00', dueDate: '2026-11-01', date: '2026-10-01' },
    { id: 'mid', owed: '50.00', dueDate: '2026-11-15', date: '2026-10-15' },
  ];

  it('pays the oldest due date first and leaves the rest unapplied', () => {
    expect(autoAllocate('80.00', items)).toEqual({ allocations: [{ itemId: 'old', amount: '60.00' }, { itemId: 'mid', amount: '20.00' }], unapplied: '0.00' });
    expect(autoAllocate('500.00', items).unapplied).toBe('290.00');
  });
});

describe('storeCreditBalance', () => {
  it('credits less applications and refunds, never below zero', () => {
    expect(storeCreditBalance({ credited: '100.00', applied: '30.00', refunded: '20.00' }).toString()).toBe('50.00');
    expect(storeCreditBalance({ credited: '10.00', applied: '30.00', refunded: '0.00' }).toString()).toBe('0.00');
  });
});

describe('statementLines', () => {
  const event = (over: Partial<StatementEvent>): StatementEvent => ({ kind: 'SALE', date: '2026-11-01', at: '2026-11-01T10:00:00Z', id: 'x', number: 'V-1', detail: null, receivable: '0.00', storeCredit: '0.00', ...over });
  const events = [
    event({ id: 's1', number: 'V-1', receivable: '100.00' }),
    event({ id: 'r1', kind: 'RETURN', number: 'DEV-1', date: '2026-11-05', receivable: '-20.00', storeCredit: '10.00' }),
    event({ id: 'c1', kind: 'COLLECTION', number: 'CB-1', date: '2026-11-10', receivable: '-50.00', storeCredit: '-5.00' }),
    event({ id: 'f1', kind: 'REFUND', number: 'DS-1', date: '2026-11-12', storeCredit: '-5.00' }),
  ];

  it('runs both balances in date order', () => {
    const statement = statementLines(events, { from: null, to: '2026-11-30' });
    expect(statement.lines.map((l) => [l.number, l.balance, l.storeCreditBalance])).toEqual([
      ['V-1', '100.00', '0.00'],
      ['DEV-1', '80.00', '10.00'],
      ['CB-1', '30.00', '5.00'],
      ['DS-1', '30.00', '0.00'],
    ]);
    expect(statement.closingBalance).toBe('30.00');
    expect(statement.totalCharges).toBe('100.00');
    expect(statement.totalPayments).toBe('70.00');
  });

  it('events before the range only build the opening balance; later ones are left out', () => {
    const statement = statementLines(events, { from: '2026-11-06', to: '2026-11-11' });
    expect(statement.openingBalance).toBe('80.00');
    expect(statement.openingStoreCredit).toBe('10.00');
    expect(statement.lines.map((l) => l.number)).toEqual(['CB-1']);
    expect(statement.closingBalance).toBe('30.00');
  });
});

describe('machines', () => {
  it('a collection and a store credit refund can only be cancelled once', () => {
    expect(collectionMachine.next('REGISTERED', 'cancel')).toBe('CANCELLED');
    expect(collectionMachine.can('CANCELLED', 'cancel')).toBe(false);
    expect(storeCreditRefundMachine.next('REFUNDED', 'cancel')).toBe('CANCELLED');
    expect(storeCreditRefundMachine.can('CANCELLED', 'cancel')).toBe(false);
  });
});

describe('conversion to store credit', () => {
  it('a cancelled sale converts everything that was collected', () => {
    expect(creditConversion({ amount: '100.00', allocated: '60.00', creditReduction: '0.00', cancelled: true }).toString()).toBe('60.00');
    expect(creditConversion({ amount: '100.00', allocated: '0.00', creditReduction: '0.00', cancelled: true }).toString()).toBe('0.00');
  });

  it('a return converts only what the collection and the reductions exceed of the credit', () => {
    // collected 100 of 100, then 40 returned: all of the reduction was already paid
    expect(creditConversion({ amount: '100.00', allocated: '100.00', creditReduction: '40.00', cancelled: false }).toString()).toBe('40.00');
    // collected 60 of 100, 30 returned: the 40 still owed covers the reduction, nothing converts
    expect(creditConversion({ amount: '100.00', allocated: '60.00', creditReduction: '30.00', cancelled: false }).toString()).toBe('0.00');
    // collected 60 of 100, 70 returned: 30 of what was paid is no longer owed
    expect(creditConversion({ amount: '100.00', allocated: '60.00', creditReduction: '70.00', cancelled: false }).toString()).toBe('30.00');
    expect(creditConversion({ amount: '100.00', allocated: '0.00', creditReduction: '100.00', cancelled: false }).toString()).toBe('0.00');
  });

  it('adds the credit payments of one sale before converting, and sums the sales of a customer', () => {
    const items = [
      item({ id: 'p1', saleId: 's1', amount: '100.00', allocated: '100.00', creditReduction: '0.00' }),
      item({ id: 'p2', saleId: 's1', amount: '100.00', allocated: '0.00', creditReduction: '150.00' }),
      item({ id: 'p3', saleId: 's2', status: 'CANCELLED', amount: '50.00', allocated: '20.00' }),
      item({ id: 'p4', saleId: 's3', amount: '10.00', allocated: '5.00' }),
      item({ id: 'o1', kind: 'OPENING', status: null, amount: '30.00', allocated: '30.00' }),
    ];
    const bySale = conversionsBySale(items);
    expect(Object.fromEntries([...bySale.entries()].map(([key, value]) => [key, value.toString()]))).toEqual({ s1: '50.00', s2: '20.00' });
    expect(convertedToStoreCredit(items).toString()).toBe('70.00');
  });
});
