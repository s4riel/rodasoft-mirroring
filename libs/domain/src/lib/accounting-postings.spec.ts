import { entryTotals, isBalanced } from './accounting-entries';
import {
  cashMovementEntry,
  cashShiftDifferenceEntry,
  cancellationWithStoreCredit,
  collectionEntry,
  costOfMovements,
  goodsReceiptEntry,
  importFileEntry,
  purchaseInvoiceEntry,
  saleEntry,
  saleReturnEntry,
  storeCreditRefundEntry,
  supplierPaymentEntry,
  type BuildResult,
  type RoleResolver,
} from './accounting-postings';

const REGISTER = '11111111-1111-4111-8111-111111111111';
/** Every role resolves to an account named after it, unless it is listed as missing. */
const resolver = (missing: string[] = []): RoleResolver => (role) => (missing.includes(role) ? null : `acc:${role}`);

function lines(result: BuildResult) {
  if (!result.ok) throw new Error(`not built: ${JSON.stringify(result)}`);
  expect(isBalanced(result.entry.lines)).toBe(true);
  return result.entry.lines.map((entry) => `${entry.accountId.slice(4)} D${entry.debit} C${entry.credit}`);
}

describe('saleEntry', () => {
  const base = { number: 'V-0001', itRate: '3', customerId: 'cust', origin: 'POS' as const, registerId: REGISTER, costCenterId: 'cc', costOfSales: '0.00' };

  it('books a cash sale: cash, revenue without VAT, VAT debit and the IT pair', () => {
    const result = saleEntry({ ...base, total: '113.00', payments: [{ method: 'CASH', amount: '113.00' }] }, resolver());
    expect(lines(result)).toEqual([`cash.register:${REGISTER} D113.00 C0.00`, 'sales.revenue D0.00 C98.31', 'vat.debit D0.00 C14.69', 'it.expense D3.39 C0.00', 'it.payable D0.00 C3.39']);
  });

  it('splits a mixed payment by method, and credit goes to receivables with the customer', () => {
    const result = saleEntry(
      {
        ...base,
        total: '1000.00',
        payments: [
          { method: 'CASH', amount: '300.00' },
          { method: 'QR', amount: '200.00' },
          { method: 'CARD', amount: '100.00' },
          { method: 'TRANSFER', amount: '150.00' },
          { method: 'CREDIT', amount: '250.00' },
        ],
      },
      resolver(),
    );
    const built = lines(result);
    expect(built.slice(0, 5)).toEqual([`cash.register:${REGISTER} D300.00 C0.00`, 'sales.receipts.qr D200.00 C0.00', 'sales.receipts.card D100.00 C0.00', 'sales.receipts.transfer D150.00 C0.00', 'ar.customers D250.00 C0.00']);
    if (result.ok) expect(result.entry.lines.find((entry) => entry.accountId === 'acc:ar.customers')).toMatchObject({ partyType: 'CUSTOMER', partyId: 'cust' });
  });

  it('adds the cost of sales when there is one, with the cost center on the result lines only', () => {
    const result = saleEntry({ ...base, total: '113.00', costOfSales: '60.25', payments: [{ method: 'CASH', amount: '113.00' }] }, resolver());
    expect(lines(result)).toContain('cogs D60.25 C0.00');
    expect(lines(result)).toContain('inventory D0.00 C60.25');
    if (result.ok) {
      expect(result.entry.lines.find((entry) => entry.accountId === 'acc:cogs')?.costCenterId).toBe('cc');
      expect(result.entry.lines.find((entry) => entry.accountId === 'acc:vat.debit')?.costCenterId).toBeUndefined();
    }
  });

  it('books an order dispatch to receivables whatever the payments say', () => {
    const result = saleEntry({ ...base, origin: 'ORDER', registerId: null, total: '226.00', payments: [] }, resolver());
    expect(lines(result)[0]).toBe('ar.customers D226.00 C0.00');
  });

  it('falls back to the default cash account when the register has no account', () => {
    const result = saleEntry({ ...base, total: '10.00', payments: [{ method: 'CASH', amount: '10.00' }] }, resolver([`cash.register:${REGISTER}`]));
    expect(lines(result)[0]).toBe('cash.default D10.00 C0.00');
  });

  it('keeps the cents of odd totals balanced (rounded VAT and IT)', () => {
    for (const total of ['0.01', '0.99', '10.50', '33.33', '1234.57', '99999.99']) {
      const result = saleEntry({ ...base, total, payments: [{ method: 'CASH', amount: total }] }, resolver());
      expect(result.ok || (!result.ok && result.problem === 'NOTHING_TO_POST')).toBe(true);
      if (result.ok) expect(isBalanced(result.entry.lines)).toBe(true);
    }
  });

  it('reports the roles that have no account instead of building', () => {
    const result = saleEntry({ ...base, total: '113.00', payments: [{ method: 'QR', amount: '113.00' }] }, resolver(['sales.receipts.qr', 'vat.debit']));
    expect(result).toEqual({ ok: false, missingRoles: ['sales.receipts.qr', 'vat.debit'] });
  });

  it('refuses payments that do not add up to the total', () => {
    const result = saleEntry({ ...base, total: '113.00', payments: [{ method: 'CASH', amount: '100.00' }] }, resolver());
    expect(result).toMatchObject({ ok: false, problem: 'PAYMENTS_MISMATCH' });
  });
});

describe('saleReturnEntry', () => {
  const base = { number: 'D-0001', saleNumber: 'V-0001', itRate: '3', customerId: 'cust', registerId: REGISTER, costCenterId: 'cc', returnedCost: '0.00' };

  it('refunds in cash: returns and VAT debit against the register, IT reversed, inventory back', () => {
    const result = saleReturnEntry({ ...base, total: '113.00', refundMethod: 'CASH', paidOut: '113.00', creditReduction: '0.00', returnedCost: '40.00' }, resolver());
    expect(lines(result)).toEqual([
      'sales.returns D98.31 C0.00',
      'vat.debit D14.69 C0.00',
      `cash.register:${REGISTER} D0.00 C113.00`,
      'inventory D40.00 C0.00',
      'cogs D0.00 C40.00',
      'it.payable D3.39 C0.00',
      'it.expense D0.00 C3.39',
    ]);
  });

  it('refunds by transfer, as store credit and against receivables', () => {
    expect(lines(saleReturnEntry({ ...base, total: '50.00', refundMethod: 'TRANSFER', paidOut: '50.00', creditReduction: '0.00' }, resolver()))).toContain('sales.receipts.transfer D0.00 C50.00');
    const store = saleReturnEntry({ ...base, total: '50.00', refundMethod: 'STORE_CREDIT', paidOut: '50.00', creditReduction: '0.00' }, resolver());
    expect(lines(store)).toContain('customer.store-credit D0.00 C50.00');
    if (store.ok) expect(store.entry.lines.find((entry) => entry.accountId === 'acc:customer.store-credit')).toMatchObject({ partyType: 'CUSTOMER', partyId: 'cust' });
    const mixed = saleReturnEntry({ ...base, total: '100.00', refundMethod: 'CASH', paidOut: '60.00', creditReduction: '40.00' }, resolver());
    expect(lines(mixed)).toEqual(expect.arrayContaining([`cash.register:${REGISTER} D0.00 C60.00`, 'ar.customers D0.00 C40.00']));
  });

  it('uses the VAT the credit note adjusted when given', () => {
    const result = saleReturnEntry({ ...base, total: '113.00', vatAdjusted: '14.69', refundMethod: 'CASH', paidOut: '113.00', creditReduction: '0.00' }, resolver());
    expect(lines(result)).toContain('vat.debit D14.69 C0.00');
  });

  it('refuses a refund that does not add up to the total', () => {
    expect(saleReturnEntry({ ...base, total: '100.00', refundMethod: 'CASH', paidOut: '60.00', creditReduction: '10.00' }, resolver())).toMatchObject({ ok: false, problem: 'REFUND_MISMATCH' });
  });
});

describe('cash entries', () => {
  it('books a shortage against the register and a surplus the other way', () => {
    expect(lines(cashShiftDifferenceEntry({ number: 'T-1', difference: '-5.50', registerId: REGISTER, costCenterId: null }, resolver()))).toEqual(['cash.shortage D5.50 C0.00', `cash.register:${REGISTER} D0.00 C5.50`]);
    expect(lines(cashShiftDifferenceEntry({ number: 'T-1', difference: '2.00', registerId: REGISTER, costCenterId: null }, resolver()))).toEqual([`cash.register:${REGISTER} D2.00 C0.00`, 'cash.surplus D0.00 C2.00']);
  });

  it('posts nothing for a zero difference', () => {
    expect(cashShiftDifferenceEntry({ number: 'T-1', difference: '0.00', registerId: REGISTER, costCenterId: null }, resolver())).toMatchObject({ ok: false, problem: 'NOTHING_TO_POST' });
  });

  it('books an expense to its concept account, falling back to the default expense', () => {
    const facts = { type: 'EXPENSE' as const, amount: '30.00', concept: 'FREIGHT', detail: 'Flete', shiftNumber: 'T-1', registerId: REGISTER, costCenterId: null };
    expect(lines(cashMovementEntry(facts, resolver()))[0]).toBe('cash.expense:FREIGHT D30.00 C0.00');
    expect(lines(cashMovementEntry(facts, resolver(['cash.expense:FREIGHT'])))[0]).toBe('expenses.default D30.00 C0.00');
  });

  it('books an income to other income', () => {
    const result = cashMovementEntry({ type: 'INCOME', amount: '10.00', concept: 'OTHER', detail: null, shiftNumber: 'T-1', registerId: REGISTER, costCenterId: null }, resolver());
    expect(lines(result)).toEqual([`cash.register:${REGISTER} D10.00 C0.00`, 'income.other D0.00 C10.00']);
  });
});

describe('purchasing entries', () => {
  it('moves a received order into inventory, converting USD at the order rate', () => {
    expect(lines(goodsReceiptEntry({ number: 'R-1', total: '100.00', currency: 'BOB', exchangeRate: '1.0000' }, resolver()))).toEqual(['inventory D100.00 C0.00', 'grni D0.00 C100.00']);
    expect(lines(goodsReceiptEntry({ number: 'R-1', total: '100.00', currency: 'USD', exchangeRate: '6.9600' }, resolver()))).toEqual(['inventory D696.00 C0.00', 'grni D0.00 C696.00']);
  });

  it('books a purchase invoice with receipt, with VAT credit, and the supplier as party', () => {
    const result = purchaseInvoiceEntry({ invoiceNumber: 'F-9', supplierId: 'sup', totalBob: '113.00', vatCreditBob: '14.69', destination: 'GRNI' }, resolver());
    expect(lines(result)).toEqual(['grni D98.31 C0.00', 'vat.credit D14.69 C0.00', 'ap.suppliers D0.00 C113.00']);
    if (result.ok) expect(result.entry.lines[2]).toMatchObject({ partyType: 'SUPPLIER', partyId: 'sup' });
  });

  it('has no VAT credit line for an observed invoice, and routes to expense or imports in transit', () => {
    expect(lines(purchaseInvoiceEntry({ invoiceNumber: 'F-9', supplierId: 'sup', totalBob: '113.00', vatCreditBob: '0.00', destination: 'EXPENSE' }, resolver()))).toEqual(['expenses.default D113.00 C0.00', 'ap.suppliers D0.00 C113.00']);
    expect(lines(purchaseInvoiceEntry({ invoiceNumber: 'F-9', supplierId: 'sup', totalBob: '696.00', vatCreditBob: '0.00', destination: 'IN_TRANSIT' }, resolver()))[0]).toBe('imports.in-transit D696.00 C0.00');
  });

  it('pays a Bs invoice with no exchange difference', () => {
    const result = supplierPaymentEntry({ number: 'P-1', supplierId: 'sup', currency: 'BOB', paymentRate: '1.0000', bankRoles: ['bank:acc1', 'bank.bob'], allocations: [{ amount: '100.00', invoiceRate: '1.0000' }] }, resolver());
    expect(lines(result)).toEqual(['ap.suppliers D100.00 C0.00', 'bank:acc1 D0.00 C100.00']);
  });

  it('books an exchange gain when the dollar fell and a loss when it rose', () => {
    const base = { number: 'P-1', supplierId: 'sup', currency: 'USD' as const, bankRoles: ['bank:acc1', 'bank.usd'] };
    const gain = supplierPaymentEntry({ ...base, paymentRate: '6.9000', allocations: [{ amount: '100.00', invoiceRate: '6.9600' }] }, resolver());
    expect(lines(gain)).toEqual(['ap.suppliers D696.00 C0.00', 'bank:acc1 D0.00 C690.00', 'fx.gain D0.00 C6.00']);
    if (gain.ok) expect(gain.entry.lines[1]).toMatchObject({ currency: 'USD', foreignAmount: '100.00', exchangeRate: '6.9000' });
    const loss = supplierPaymentEntry({ ...base, paymentRate: '7.0000', allocations: [{ amount: '60.00', invoiceRate: '6.9600' }, { amount: '40.00', invoiceRate: '6.9000' }] }, resolver());
    expect(lines(loss)).toEqual(['ap.suppliers D693.60 C0.00', 'bank:acc1 D0.00 C700.00', 'fx.loss D6.40 C0.00']);
  });

  it('falls back to the default bank account of the currency', () => {
    const result = supplierPaymentEntry({ number: 'P-1', supplierId: 'sup', currency: 'BOB', paymentRate: '1.0000', bankRoles: ['bank:acc1', 'bank.bob'], allocations: [{ amount: '5.00', invoiceRate: '1.0000' }] }, resolver(['bank:acc1']));
    expect(lines(result)[1]).toBe('bank.bob D0.00 C5.00');
  });

  it('moves the import file from in transit to inventory (FOB plus expenses)', () => {
    expect(lines(importFileEntry({ number: 'I-1', fobBob: '6960.00', expensesBob: '1040.50' }, resolver()))).toEqual(['inventory D8000.50 C0.00', 'imports.in-transit D0.00 C8000.50']);
  });
});

describe('costOfMovements', () => {
  it('multiplies pieces by unit cost and rounds once', () => {
    expect(costOfMovements([{ quantity: -3, unitCost: '10.3333' }, { quantity: -2, unitCost: '1.0050' }]).toString()).toBe('33.01');
    expect(costOfMovements([]).toString()).toBe('0.00');
  });
});

describe('entry totals of a built entry', () => {
  it('match to the cent', () => {
    const result = saleEntry({ number: 'V', total: '777.77', itRate: '3', customerId: null, origin: 'POS', registerId: null, costCenterId: null, costOfSales: '12.34', payments: [{ method: 'QR', amount: '777.77' }] }, resolver());
    if (!result.ok) throw new Error('not built');
    const totals = entryTotals(result.entry.lines);
    expect(totals.difference).toBe('0.00');
  });
});

describe('collectionEntry', () => {
  const base = { number: 'CB-0001', customerId: 'cust', registerId: REGISTER };

  it('cash from a shift and bank money come in, the receivable goes down by the sum', () => {
    const result = collectionEntry(
      {
        ...base,
        applied: '150.00',
        tenders: [
          { method: 'CASH', amount: '100.00', bankRoles: [] },
          { method: 'QR', amount: '50.00', bankRoles: ['bank:acc1', 'bank.bob'] },
        ],
      },
      resolver(),
    );
    expect(lines(result)).toEqual([`cash.register:${REGISTER} D100.00 C0.00`, 'bank:acc1 D50.00 C0.00', 'ar.customers D0.00 C150.00']);
  });

  it('cash without a shift goes to the general cash and store credit debits the liability', () => {
    const result = collectionEntry(
      { ...base, registerId: null, applied: '80.00', tenders: [{ method: 'CASH', amount: '50.00', bankRoles: [] }, { method: 'STORE_CREDIT', amount: '30.00', bankRoles: [] }] },
      resolver(),
    );
    expect(lines(result)).toEqual(['cash.default D50.00 C0.00', 'customer.store-credit D30.00 C0.00', 'ar.customers D0.00 C80.00']);
    if (result.ok) expect(result.entry.lines.filter((l) => l.partyId === 'cust')).toHaveLength(2);
  });

  it('falls back to the default bank account and reports a role with no account', () => {
    const result = collectionEntry({ ...base, applied: '10.00', tenders: [{ method: 'TRANSFER', amount: '10.00', bankRoles: ['bank:acc1', 'bank.bob'] }] }, resolver(['bank:acc1']));
    expect(lines(result)).toEqual(['bank.bob D10.00 C0.00', 'ar.customers D0.00 C10.00']);
    const missing = collectionEntry({ ...base, applied: '10.00', tenders: [{ method: 'CASH', amount: '10.00', bankRoles: [] }] }, resolver(['ar.customers']));
    expect(missing).toMatchObject({ ok: false, missingRoles: ['ar.customers'] });
  });

  it('refuses tenders that do not match what the collection applies', () => {
    expect(collectionEntry({ ...base, applied: '99.00', tenders: [{ method: 'CASH', amount: '100.00', bankRoles: [] }] }, resolver())).toMatchObject({ ok: false, problem: 'PAYMENTS_MISMATCH' });
  });
});

describe('storeCreditRefundEntry', () => {
  it('debits the liability against cash or the bank', () => {
    expect(lines(storeCreditRefundEntry({ number: 'DS-0001', customerId: 'c', amount: '40.00', method: 'CASH', registerId: REGISTER, bankRoles: [] }, resolver()))).toEqual([
      'customer.store-credit D40.00 C0.00',
      `cash.register:${REGISTER} D0.00 C40.00`,
    ]);
    expect(lines(storeCreditRefundEntry({ number: 'DS-0002', customerId: 'c', amount: '40.00', method: 'TRANSFER', registerId: null, bankRoles: ['bank:a', 'bank.bob'] }, resolver()))).toEqual([
      'customer.store-credit D40.00 C0.00',
      'bank:a D0.00 C40.00',
    ]);
  });
});

describe('conversion to store credit', () => {
  const base = { number: 'D-0001', saleNumber: 'V-0001', itRate: '3', customerId: 'cust', registerId: REGISTER, costCenterId: 'cc', returnedCost: '0.00' };

  it('a return of a collected credit: the converted part credits store credit and only the rest lowers the receivable', () => {
    // 100 returned: 60 paid out, 40 reduces the credit, 25 of that was already collected
    const result = saleReturnEntry({ ...base, total: '100.00', refundMethod: 'CASH', paidOut: '60.00', creditReduction: '40.00', creditConverted: '25.00' }, resolver());
    expect(lines(result)).toEqual(expect.arrayContaining(['ar.customers D0.00 C15.00', 'customer.store-credit D0.00 C25.00']));
    if (result.ok) expect(result.entry.lines.find((entry) => entry.accountId === 'acc:customer.store-credit')).toMatchObject({ partyType: 'CUSTOMER', partyId: 'cust' });
  });

  it('a return whose whole credit reduction was collected leaves the receivable untouched', () => {
    const result = saleReturnEntry({ ...base, total: '40.00', refundMethod: 'CASH', paidOut: '0.00', creditReduction: '40.00', creditConverted: '40.00' }, resolver());
    const text = lines(result);
    expect(text).toContain('customer.store-credit D0.00 C40.00');
    expect(text.some((line) => line.startsWith('ar.customers'))).toBe(false);
  });

  describe('cancellationWithStoreCredit', () => {
    const line = (accountId: string, debit: string, credit: string, partyId: string | null = null) =>
      ({ accountId, debit, credit, currency: 'BOB', partyType: partyId ? 'CUSTOMER' : null, partyId, gloss: null }) as never;
    // the mirror of a sale of 100 on credit: receivable credited, revenue debited
    const mirrored = [line('acc:sales.revenue', '100.00', '0.00'), line('acc:ar.customers', '0.00', '100.00', 'cust')];

    it('moves the collected part of the receivable credit to store credit and keeps the rest', () => {
      const result = cancellationWithStoreCredit('Anulación', mirrored, '60.00', 'cust', resolver());
      expect(lines(result)).toEqual(['sales.revenue D100.00 C0.00', 'ar.customers D0.00 C40.00', 'customer.store-credit D0.00 C60.00']);
    });

    it('a fully collected sale leaves no receivable line at all', () => {
      const result = cancellationWithStoreCredit('Anulación', mirrored, '100.00', 'cust', resolver());
      expect(lines(result)).toEqual(['sales.revenue D100.00 C0.00', 'customer.store-credit D0.00 C100.00']);
    });

    it('nothing collected returns the mirror as it is', () => {
      const result = cancellationWithStoreCredit('Anulación', mirrored, '0.00', 'cust', resolver());
      expect(lines(result)).toEqual(['sales.revenue D100.00 C0.00', 'ar.customers D0.00 C100.00']);
    });

    it('refuses a conversion without a customer, a missing account and a conversion above the receivable', () => {
      expect(cancellationWithStoreCredit('Anulación', mirrored, '10.00', null, resolver())).toMatchObject({ ok: false, problem: 'REFUND_MISMATCH' });
      expect(cancellationWithStoreCredit('Anulación', mirrored, '10.00', 'cust', resolver(['customer.store-credit']))).toMatchObject({ ok: false, missingRoles: ['customer.store-credit'] });
      expect(cancellationWithStoreCredit('Anulación', mirrored, '150.00', 'cust', resolver())).toMatchObject({ ok: false, problem: 'REFUND_MISMATCH' });
    });
  });
});
