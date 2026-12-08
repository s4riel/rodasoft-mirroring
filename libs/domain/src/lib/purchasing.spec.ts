import { formatCurrencyTotals, sumByCurrency } from './money';
import {
  formatPurchasingNumber,
  isEmailValid,
  orderTotalInBob,
  purchaseOrderTimeline,
  purchaseOrderTotals,
  purchaseStockFlag,
  requiresApproval,
  sendNeedsEmail,
  supplierCurrencyFor,
  supplierStoredNit,
  supplierTermLabel,
  validateOrderDecision,
  validateSupplierInput,
  type PurchaseOrderTimelineInput,
} from './purchasing';
import { InvalidTransitionError, purchaseOrderMachine } from './state-machine';

describe('purchasing numbering', () => {
  it('prints suppliers with three digits and orders with four', () => {
    expect(formatPurchasingNumber('supplier', 1)).toBe('PR-001');
    expect(formatPurchasingNumber('purchaseOrder', 34)).toBe('OC-0034');
    expect(formatPurchasingNumber('purchaseOrder', 12345)).toBe('OC-12345');
  });
});

describe('supplierTermLabel', () => {
  it('names cash, days and the advance of a foreign supplier', () => {
    expect(supplierTermLabel({ days: 0, advancePercent: null })).toBe('Contado');
    expect(supplierTermLabel({ days: 1, advancePercent: null })).toBe('1 día');
    expect(supplierTermLabel({ days: 30, advancePercent: '0.00' })).toBe('30 días');
    expect(supplierTermLabel({ days: 0, advancePercent: '50.00' })).toBe('50 % anticipo');
    expect(supplierTermLabel({ days: 0, advancePercent: '12.50' })).toBe('12.5 % anticipo');
    expect(supplierTermLabel({ days: 45, advancePercent: '30' })).toBe('30 % anticipo, saldo a 45 días');
  });
});

describe('supplier rules', () => {
  it('pays a domestic supplier in Bs and a foreign one in USD', () => {
    expect(supplierCurrencyFor('DOMESTIC')).toBe('BOB');
    expect(supplierCurrencyFor('FOREIGN')).toBe('USD');
  });

  it('requires a NIT of a valid format for a domestic supplier', () => {
    expect(validateSupplierInput({ name: 'Rodamientos SA', origin: 'DOMESTIC', nit: '1023456789', paymentTermDays: 30 })).toEqual([]);
    expect(validateSupplierInput({ name: 'Rodamientos SA', origin: 'DOMESTIC', paymentTermDays: 30 })).toEqual([{ field: 'nit', error: 'REQUIRED' }]);
    expect(validateSupplierInput({ name: 'Rodamientos SA', origin: 'DOMESTIC', nit: '12', paymentTermDays: 30 })).toEqual([{ field: 'nit', error: 'FORMAT' }]);
  });

  it('requires the country of a foreign supplier and never a NIT', () => {
    expect(validateSupplierInput({ name: 'SKF AB', origin: 'FOREIGN', paymentTermDays: 0, advancePercent: '50' })).toEqual([{ field: 'countryId', error: 'REQUIRED' }]);
    expect(validateSupplierInput({ name: 'SKF AB', origin: 'FOREIGN', countryId: 'c1', nit: 'ignored', paymentTermDays: 0, advancePercent: '50' })).toEqual([]);
  });

  it('checks the name, the term and the advance', () => {
    const errors = validateSupplierInput({ name: '  ', origin: 'DOMESTIC', nit: '1023456789', paymentTermDays: -1, advancePercent: '10' });
    expect(errors).toEqual([
      { field: 'name', error: 'REQUIRED' },
      { field: 'paymentTermDays', error: 'INVALID' },
      { field: 'advancePercent', error: 'NOT_FOREIGN' },
    ]);
    expect(validateSupplierInput({ name: 'X', origin: 'FOREIGN', countryId: 'c', paymentTermDays: 366 })).toEqual([{ field: 'paymentTermDays', error: 'INVALID' }]);
    expect(validateSupplierInput({ name: 'X', origin: 'FOREIGN', countryId: 'c', paymentTermDays: 0, advancePercent: '101' })).toEqual([{ field: 'advancePercent', error: 'INVALID' }]);
    expect(validateSupplierInput({ name: 'X'.repeat(121), origin: 'FOREIGN', countryId: 'c', paymentTermDays: 0 })).toEqual([{ field: 'name', error: 'TOO_LONG' }]);
  });

  it('stores the NIT normalized for a domestic supplier and none for a foreign one', () => {
    expect(supplierStoredNit('DOMESTIC', ' 102.345-6789 ')).toBe('1023456789');
    expect(supplierStoredNit('DOMESTIC', null)).toBeNull();
    expect(supplierStoredNit('FOREIGN', '1023456789')).toBeNull();
  });
});

describe('purchaseOrderTotals', () => {
  it('multiplies each line and adds the subtotals, rounding to cents per line', () => {
    const totals = purchaseOrderTotals([
      { quantity: 10, unitCost: '12.5000' },
      { quantity: 3, unitCost: '0.3333' },
      { quantity: 1, unitCost: '1280' },
    ]);
    expect(totals.subtotals).toEqual(['125.00', '1.00', '1280.00']);
    expect(totals.total).toBe('1406.00');
  });

  it('is zero without lines', () => {
    expect(purchaseOrderTotals([])).toEqual({ subtotals: [], total: '0.00' });
  });

  it('never uses floating point', () => {
    expect(purchaseOrderTotals([{ quantity: 3, unitCost: '0.1000' }]).total).toBe('0.30');
  });
});

describe('approval threshold', () => {
  it('converts a USD total with the rate of the order', () => {
    expect(orderTotalInBob('100.00', '6.9600')).toBe('696.00');
    expect(orderTotalInBob('250.50', '1.0000')).toBe('250.50');
  });

  it('asks for approval unless the order is below a set threshold', () => {
    expect(requiresApproval('10.00', null)).toBe(true);
    expect(requiresApproval('999.99', '1000.00')).toBe(false);
    expect(requiresApproval('1000.00', '1000.00')).toBe(true);
    expect(requiresApproval('5000.00', '1000.00')).toBe(true);
  });
});

describe('purchaseStockFlag', () => {
  it('flags a line at or under the minimum of the warehouse', () => {
    expect(purchaseStockFlag(5, 10)).toBe('BELOW_MINIMUM');
    expect(purchaseStockFlag(10, 10)).toBe('BELOW_MINIMUM');
    expect(purchaseStockFlag(11, 10)).toBe('NORMAL');
    expect(purchaseStockFlag(0, null)).toBe('NORMAL');
  });
});

describe('purchaseOrderTimeline', () => {
  const base: PurchaseOrderTimelineInput = {
    status: 'DRAFT',
    createdDay: '2026-11-10',
    submittedDay: null,
    approvedDay: null,
    sentDay: null,
    receivedDay: null,
  };
  const states = (input: PurchaseOrderTimelineInput) => purchaseOrderTimeline(input).map((step) => step.state);

  it('starts at the draft', () => {
    expect(states(base)).toEqual(['current', 'pending', 'pending', 'pending', 'pending']);
    expect(purchaseOrderTimeline(base).map((step) => step.date)).toEqual(['2026-11-10', null, null, null, null]);
  });

  it('follows the order with the dates of each step', () => {
    const timeline = purchaseOrderTimeline({ ...base, status: 'APPROVED', submittedDay: '2026-11-11', approvedDay: '2026-11-12' });
    expect(timeline.map((step) => [step.key, step.state, step.date])).toEqual([
      ['DRAFT', 'done', '2026-11-10'],
      ['PENDING_APPROVAL', 'done', '2026-11-11'],
      ['APPROVED', 'current', '2026-11-12'],
      ['SENT', 'pending', null],
      ['RECEIVED', 'pending', null],
    ]);
  });

  it('marks pending approval as the current step', () => {
    expect(states({ ...base, status: 'PENDING_APPROVAL', submittedDay: '2026-11-11' })).toEqual(['done', 'current', 'pending', 'pending', 'pending']);
  });

  it('is complete once received or invoiced', () => {
    const input = { ...base, submittedDay: '2026-11-11', approvedDay: '2026-11-12', sentDay: '2026-11-13', receivedDay: '2026-11-20' };
    expect(states({ ...input, status: 'RECEIVED' })).toEqual(['done', 'done', 'done', 'done', 'done']);
    expect(states({ ...input, status: 'INVOICED' })).toEqual(['done', 'done', 'done', 'done', 'done']);
    expect(states({ ...input, status: 'PARTIALLY_RECEIVED' })).toEqual(['done', 'done', 'done', 'done', 'current']);
  });

  it('shows a rejected order as a warning at "Por aprobar"', () => {
    expect(states({ ...base, status: 'REJECTED', submittedDay: '2026-11-11' })).toEqual(['done', 'warning', 'pending', 'pending', 'pending']);
  });

  it('shows a cancelled order as a warning at the step it was cancelled from', () => {
    expect(states({ ...base, status: 'CANCELLED' })).toEqual(['warning', 'pending', 'pending', 'pending', 'pending']);
    expect(states({ ...base, status: 'CANCELLED', submittedDay: '2026-11-11', approvedDay: '2026-11-12' })).toEqual(['done', 'done', 'warning', 'pending', 'pending']);
  });
});

describe('purchaseOrderMachine', () => {
  it('goes from draft to approval and, once approved, to the supplier', () => {
    expect(purchaseOrderMachine.next('DRAFT', 'submit')).toBe('PENDING_APPROVAL');
    expect(purchaseOrderMachine.next('PENDING_APPROVAL', 'approve')).toBe('APPROVED');
    expect(purchaseOrderMachine.next('APPROVED', 'send')).toBe('SENT');
    expect(purchaseOrderMachine.next('SENT', 'receivePartial')).toBe('PARTIALLY_RECEIVED');
    expect(purchaseOrderMachine.next('PARTIALLY_RECEIVED', 'receiveAll')).toBe('RECEIVED');
    expect(purchaseOrderMachine.next('RECEIVED', 'invoice')).toBe('INVOICED');
  });

  it('lets Management send an order back or reject it', () => {
    expect(purchaseOrderMachine.next('PENDING_APPROVAL', 'query')).toBe('DRAFT');
    expect(purchaseOrderMachine.next('PENDING_APPROVAL', 'reject')).toBe('REJECTED');
  });

  it('goes through the import for a foreign supplier', () => {
    expect(purchaseOrderMachine.next('SENT', 'startImport')).toBe('IN_IMPORT');
    expect(purchaseOrderMachine.next('IN_IMPORT', 'closeImport')).toBe('RECEIVED');
  });

  it('cancels only a draft or an approved order', () => {
    expect(purchaseOrderMachine.can('DRAFT', 'cancel')).toBe(true);
    expect(purchaseOrderMachine.can('APPROVED', 'cancel')).toBe(true);
    for (const status of ['PENDING_APPROVAL', 'SENT', 'PARTIALLY_RECEIVED', 'RECEIVED', 'INVOICED', 'IN_IMPORT', 'REJECTED', 'CANCELLED'] as const) {
      expect(purchaseOrderMachine.can(status, 'cancel')).toBe(false);
    }
  });

  it('refuses a transition that does not exist', () => {
    expect(() => purchaseOrderMachine.next('APPROVED', 'submit')).toThrow(InvalidTransitionError);
    expect(() => purchaseOrderMachine.next('CANCELLED', 'submit')).toThrow(InvalidTransitionError);
    expect(purchaseOrderMachine.events('INVOICED')).toEqual([]);
  });
});

describe('currency totals', () => {
  it('adds each currency apart and never converts', () => {
    expect(
      sumByCurrency([
        { currency: 'BOB', amount: '2500.00' },
        { currency: 'USD', amount: '3100.00' },
        { currency: 'BOB', amount: '3500.50' },
      ]),
    ).toEqual({ BOB: '6000.50', USD: '3100.00' });
    expect(sumByCurrency([])).toEqual({ BOB: '0.00', USD: '0.00' });
  });

  it('prints the currencies that have an amount', () => {
    expect(formatCurrencyTotals({ BOB: '6000.00', USD: '3100.00' })).toBe('Bs 6.000,00 · USD 3.100,00');
    expect(formatCurrencyTotals({ BOB: '0.00', USD: '3100.00' })).toBe('USD 3.100,00');
    expect(formatCurrencyTotals({ BOB: '0.00', USD: '0.00' })).toBe('Bs 0,00');
  });
});

describe('validateOrderDecision (HU-COM-11)', () => {
  it('approves with or without a comment', () => {
    expect(validateOrderDecision({ decision: 'APPROVE' })).toEqual([]);
    expect(validateOrderDecision({ decision: 'APPROVE', comment: 'Va' })).toEqual([]);
  });

  it('needs a comment to query or reject', () => {
    for (const decision of ['QUERY', 'REJECT']) {
      expect(validateOrderDecision({ decision })).toEqual([{ field: 'comment', error: 'REQUIRED' }]);
      expect(validateOrderDecision({ decision, comment: '   ' })).toEqual([{ field: 'comment', error: 'REQUIRED' }]);
      expect(validateOrderDecision({ decision, comment: 'Falta el flete' })).toEqual([]);
    }
  });

  it('refuses an unknown decision and a comment that is too long', () => {
    expect(validateOrderDecision({ decision: 'MAYBE' })).toEqual([{ field: 'decision', error: 'INVALID' }]);
    expect(validateOrderDecision({ decision: 'REJECT', comment: 'x'.repeat(501) })).toEqual([{ field: 'comment', error: 'TOO_LONG' }]);
  });
});

describe('sending an order (HU-COM-12)', () => {
  it('needs an e-mail by e-mail and by both, not by print', () => {
    expect(sendNeedsEmail('EMAIL')).toBe(true);
    expect(sendNeedsEmail('BOTH')).toBe(true);
    expect(sendNeedsEmail('PRINT')).toBe(false);
  });

  it('checks the shape of an e-mail', () => {
    expect(isEmailValid('ventas@proveedor.com')).toBe(true);
    expect(isEmailValid('ventas@proveedor')).toBe(false);
    expect(isEmailValid('ventas proveedor@x.com')).toBe(false);
    expect(isEmailValid(`${'a'.repeat(250)}@x.com`)).toBe(false);
  });
});
