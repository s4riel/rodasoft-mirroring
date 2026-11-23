import { COMPANY_SETTING_DEFAULTS, settingOrDefault } from './company-settings';
import { kardexDocumentLink, kardexDocumentRoute } from './kardex';
import { DEFAULT_ROLES } from './permissions';
import { formatPurchasingNumber } from './purchasing';
import {
  GOODS_RECEIPT_REF_TYPE,
  isOrderReceivable,
  receiptDifferences,
  receiptLineValue,
  receiptStatusFor,
  unitCostInBob,
  validateReceipt,
  weightedAverageCost,
} from './purchasing-receipts';
import { goodsReceiptMachine, InvalidTransitionError } from './state-machine';

describe('receiptDifferences (HU-COM-03, 14)', () => {
  it('is received minus pending per line, and "everything matches" when no line differs', () => {
    const result = receiptDifferences([
      { pending: 12, received: 12 },
      { pending: 6, received: 6 },
    ]);
    expect(result.lines.map((line) => line.difference)).toEqual([0, 0]);
    expect(result).toMatchObject({ shortfallPieces: 0, excessPieces: 0, matches: true });
  });

  it('counts the pieces that did not arrive (CO-11: 12 / 6 / 4 ordered, 12 / 5 / 3 received → 2 pieces)', () => {
    const result = receiptDifferences([
      { pending: 12, received: 12 },
      { pending: 6, received: 5 },
      { pending: 4, received: 3 },
    ]);
    expect(result.lines.map((line) => line.difference)).toEqual([0, -1, -1]);
    expect(result).toMatchObject({ shortfallPieces: 2, excessPieces: 0, matches: false });
  });

  it('reports the excess apart while it is typed, and never matches an empty receipt', () => {
    expect(receiptDifferences([{ pending: 2, received: 5 }])).toMatchObject({ shortfallPieces: 0, excessPieces: 3, matches: false });
    expect(receiptDifferences([])).toMatchObject({ shortfallPieces: 0, excessPieces: 0, matches: false });
  });
});

describe('validateReceipt', () => {
  it('refuses a receipt where nothing arrived', () => {
    expect(validateReceipt([{ pending: 3, received: 0 }], true)).toBe('EMPTY');
    expect(validateReceipt([], true)).toBe('EMPTY');
  });

  it('refuses a line that received more than was pending', () => {
    expect(validateReceipt([{ pending: 3, received: 4 }], true)).toBe('EXCESS');
    expect(validateReceipt([{ pending: 3, received: 3 }, { pending: 1, received: 2 }], false)).toBe('EXCESS');
  });

  it('refuses a shortfall only when the company does not allow partial receipts', () => {
    const lines = [{ pending: 3, received: 3 }, { pending: 4, received: 1 }];
    expect(validateReceipt(lines, true)).toBeNull();
    expect(validateReceipt(lines, false)).toBe('PARTIAL_NOT_ALLOWED');
    expect(validateReceipt([{ pending: 3, received: 3 }], false)).toBeNull();
  });

  it('gives the status of the stored receipt', () => {
    expect(receiptStatusFor([{ pending: 3, received: 3 }])).toBe('CONFIRMED');
    expect(receiptStatusFor([{ pending: 3, received: 3 }, { pending: 4, received: 1 }])).toBe('PARTIAL');
  });
});

describe('weightedAverageCost (HU-COM-03, 17)', () => {
  it('is (stock × current + in × unit) / (stock + in), scale 4', () => {
    // 10 × 100 + 10 × 120 = 2200 / 20
    expect(weightedAverageCost(10, '100.0000', 10, '120.0000')).toBe('110.0000');
    // 7 × 12.5 + 3 × 13.3333 = 87.5 + 39.9999 = 127.4999 / 10
    expect(weightedAverageCost(7, '12.5000', 3, '13.3333')).toBe('12.7500');
    // 3 × 10 + 4 × 11 = 74 / 7 = 10.5714285…
    expect(weightedAverageCost(3, '10.0000', 4, '11.0000')).toBe('10.5714');
  });

  it('takes the cost of what came in when there is no stock or no cost yet', () => {
    expect(weightedAverageCost(0, '100.0000', 5, '90.0000')).toBe('90.0000');
    expect(weightedAverageCost(-3, '100.0000', 5, '90.0000')).toBe('90.0000');
    expect(weightedAverageCost(8, null, 5, '90.0000')).toBe('90.0000');
  });

  it('needs a positive quantity', () => {
    expect(() => weightedAverageCost(5, '10.0000', 0, '10.0000')).toThrow();
  });
});

describe('cost and value of a line', () => {
  it('converts the unit cost of the order to Bs with its rate', () => {
    expect(unitCostInBob('250.0000', '6.9600')).toBe('1740.0000');
    expect(unitCostInBob('12.5000', '1.0000')).toBe('12.5000');
    expect(unitCostInBob('0.3333', '6.9600')).toBe('2.3198');
  });

  it('values the pieces in the currency of the order, to cents', () => {
    expect(receiptLineValue(10, '12.5000')).toBe('125.00');
    expect(receiptLineValue(3, '0.3333')).toBe('1.00');
  });
});

describe('goodsReceiptMachine', () => {
  it('goes from the draft to confirmed or partial', () => {
    expect(goodsReceiptMachine.next('DRAFT', 'confirm')).toBe('CONFIRMED');
    expect(goodsReceiptMachine.next('DRAFT', 'confirmPartial')).toBe('PARTIAL');
  });

  it('is final once stored', () => {
    expect(() => goodsReceiptMachine.next('CONFIRMED', 'confirm')).toThrow(InvalidTransitionError);
    expect(() => goodsReceiptMachine.next('PARTIAL', 'confirm')).toThrow(InvalidTransitionError);
    expect(goodsReceiptMachine.events('PARTIAL')).toEqual([]);
  });
});

describe('receivable orders', () => {
  it('are the sent, partially received and in-import ones', () => {
    for (const status of ['SENT', 'PARTIALLY_RECEIVED', 'IN_IMPORT'] as const) expect(isOrderReceivable(status)).toBe(true);
    for (const status of ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'RECEIVED', 'INVOICED', 'REJECTED', 'CANCELLED'] as const) {
      expect(isOrderReceivable(status)).toBe(false);
    }
  });
});

describe('kardex link of a receipt (HU-COM-03)', () => {
  it('maps GOODS_RECEIPT to the receipt screen', () => {
    const link = kardexDocumentLink(GOODS_RECEIPT_REF_TYPE, null, 'r1');
    expect(link).toEqual({ kind: 'GOODS_RECEIPT', id: 'r1' });
    expect(kardexDocumentRoute(link!)).toBe('/purchasing/receipts/r1');
    expect(kardexDocumentLink(GOODS_RECEIPT_REF_TYPE, null, null)).toBeNull();
  });
});

describe('numbering and settings of the receipts', () => {
  it('prints RC-0012, IMP-007 and PG-0009', () => {
    expect(formatPurchasingNumber('goodsReceipt', 12)).toBe('RC-0012');
    expect(formatPurchasingNumber('importFile', 7)).toBe('IMP-007');
    expect(formatPurchasingNumber('supplierPayment', 9)).toBe('PG-0009');
  });

  it('defaults to the cost updated on a domestic receipt (there is no setting for partial receipts: they do not exist)', () => {
    expect(COMPANY_SETTING_DEFAULTS['purchasing.updateCostOnReceipt']).toBe(true);
    expect(settingOrDefault('purchasing.updateCostOnReceipt', false)).toBe(false);
    expect(settingOrDefault('purchasing.updateCostOnReceipt', 'no')).toBe(true);
  });

  it('defaults the apportionment, the partial payments and the due-soon window (decisions #55, #59, #60)', () => {
    expect(COMPANY_SETTING_DEFAULTS['purchasing.apportionmentBasis']).toBe('FOB_VALUE');
    expect(COMPANY_SETTING_DEFAULTS['purchasing.apportionmentScope']).toBe('ALL_PRODUCTS');
    expect(COMPANY_SETTING_DEFAULTS['purchasing.allowPartialPayments']).toBe(true);
    expect(COMPANY_SETTING_DEFAULTS['purchasing.dueSoonDays']).toBe(7);
    expect(settingOrDefault('purchasing.apportionmentBasis', 'WEIGHT')).toBe('WEIGHT');
    expect(settingOrDefault('purchasing.apportionmentBasis', 'COLOR')).toBe('FOB_VALUE');
    expect(settingOrDefault('purchasing.dueSoonDays', 10)).toBe(10);
    expect(settingOrDefault('purchasing.dueSoonDays', 0)).toBe(7);
  });
});

describe('purchasing view permissions', () => {
  it('give Warehouse the receipts and the imports, and Accounting the invoices, payables and the import costs', () => {
    expect(DEFAULT_ROLES['warehouse'].permissions).toEqual(expect.arrayContaining(['purchasing.receipts.view', 'purchasing.receipts.record', 'purchasing.imports.view']));
    expect(DEFAULT_ROLES['warehouse'].permissions).not.toContain('purchasing.invoices.view');
    expect(DEFAULT_ROLES['warehouse'].permissions).not.toContain('purchasing.imports.manage');
    expect(DEFAULT_ROLES['accountant'].permissions).toEqual(
      expect.arrayContaining(['purchasing.receipts.view', 'purchasing.imports.view', 'purchasing.imports.manage', 'purchasing.invoices.view', 'purchasing.invoices.record', 'purchasing.payables.view', 'purchasing.payments.manage']),
    );
    expect(DEFAULT_ROLES['accountant'].permissions).not.toContain('purchasing.receipts.record');
    expect(DEFAULT_ROLES['cashier'].permissions.filter((p) => p.startsWith('purchasing.'))).toEqual([]);
    expect(DEFAULT_ROLES['management'].permissions).toEqual(expect.arrayContaining(['purchasing.payables.view', 'purchasing.invoices.view', 'purchasing.imports.view', 'purchasing.receipts.view']));
  });
});
