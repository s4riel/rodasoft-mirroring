import { webPaymentMachine } from './state-machine';
import { canUploadProof, mergeCartLines, missingPaymentData, webOrderTotals, webPaymentHoldsStock, WEB_PAYMENT_STATUSES } from './web-orders';

describe('web orders (S5a)', () => {
  it('adds up repeated cart lines keeping their order', () => {
    expect(mergeCartLines([{ productId: 'a', quantity: 1 }, { productId: 'b', quantity: 2 }, { productId: 'a', quantity: 3 }])).toEqual([
      { productId: 'a', quantity: 4 },
      { productId: 'b', quantity: 2 },
    ]);
  });

  it('rounds the goods and adds the shipping on top', () => {
    const totals = webOrderTotals([{ unitPrice: '10.03', quantity: 3 }], '15.00', 'HALF_BOLIVIANO');
    expect([totals.subtotal, totals.total, totals.roundingAmount, totals.payable].map((v) => v.toString())).toEqual([
      '30.09',
      '30.00',
      '-0.09',
      '45.00',
    ]);
    expect(webOrderTotals([{ unitPrice: '10.00', quantity: 1 }], null, 'HALF_BOLIVIANO').payable.toString()).toBe('10.00');
  });

  it('takes a receipt exactly while the machine accepts one', () => {
    for (const status of WEB_PAYMENT_STATUSES) expect(canUploadProof(status)).toBe(webPaymentMachine.can(status, 'submit'));
  });

  it('holds stock only for orders that are not rejected, expired or cancelled', () => {
    expect(WEB_PAYMENT_STATUSES.filter(webPaymentHoldsStock).sort()).toEqual(['AWAITING_PROOF', 'CONFIRMED', 'IN_REVIEW']);
  });

  it('never expires or confirms what is not waiting for it', () => {
    expect(webPaymentMachine.can('IN_REVIEW', 'expire')).toBe(false);
    expect(webPaymentMachine.can('AWAITING_PROOF', 'confirm')).toBe(false);
    expect(webPaymentMachine.can('EXPIRED', 'submit')).toBe(false);
  });

  it('asks for the data each payment method needs', () => {
    const empty = { bankName: null, accountHolder: ' ', accountNumber: '1', hasQr: false };
    expect(missingPaymentData('TRANSFER', empty)).toEqual(['bankName', 'accountHolder']);
    expect(missingPaymentData('QR', empty)).toEqual(['qr']);
    expect(missingPaymentData('QR', { ...empty, hasQr: true })).toEqual([]);
  });
});
