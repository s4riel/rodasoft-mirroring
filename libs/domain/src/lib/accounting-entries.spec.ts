import {
  entryTotals,
  entryTypeOf,
  formatEntryNumber,
  isBalanced,
  reverseLines,
  validateDraftEntry,
  validateReversalReason,
  type AccountFacts,
  type EntryLineDraft,
} from './accounting-entries';
import { settingOrDefault, validateSettingValue } from './company-settings';
import { businessTransactionsTax } from './invoicing';
import { isKnownMappingRole } from './accounting-mappings';

const account = (extra: Partial<AccountFacts> = {}): AccountFacts => ({ isPostable: true, active: true, requiresParty: false, requiresCostCenter: false, currency: 'BOB', ...extra });
const accounts = new Map<string, AccountFacts>([
  ['cash', account()],
  ['sales', account()],
  ['parent', account({ isPostable: false })],
  ['old', account({ active: false })],
  ['ar', account({ requiresParty: true })],
  ['expense', account({ requiresCostCenter: true })],
  ['usd', account({ currency: 'USD' })],
]);
const line = (accountId: string, debit: string, credit: string, extra: Partial<EntryLineDraft> = {}): EntryLineDraft => ({ accountId, debit, credit, ...extra });
const codes = (lines: EntryLineDraft[]) => validateDraftEntry(lines, accounts).map((error) => `${error.line}:${error.code}`);

describe('formatEntryNumber', () => {
  it('prefixes by type and pads to four digits', () => {
    expect(formatEntryNumber('INCOME', 2026, 1)).toBe('I-2026-0001');
    expect(formatEntryNumber('EXPENSE', 2026, 12)).toBe('E-2026-0012');
    expect(formatEntryNumber('TRANSFER', 2027, 12345)).toBe('T-2027-12345');
    expect(formatEntryNumber('OPENING', 2026, 1)).toBe('A-2026-0001');
  });
});

describe('validateDraftEntry', () => {
  it('accepts a plain balanced pair of lines', () => {
    expect(codes([line('cash', '10.00', '0.00'), line('sales', '0.00', '10.00')])).toEqual([]);
  });

  it('refuses a line with both sides, with neither, or with a bad amount', () => {
    expect(codes([line('cash', '10.00', '5.00')])).toEqual(['1:LINE_AMOUNT_INVALID']);
    expect(codes([line('cash', '0', '0')])).toEqual(['1:LINE_AMOUNT_INVALID']);
    expect(codes([line('cash', '-1.00', '0')])).toEqual(['1:LINE_AMOUNT_INVALID']);
    expect(codes([line('cash', '1.005', '0')])).toEqual(['1:LINE_AMOUNT_INVALID']);
  });

  it('refuses unknown, parent and inactive accounts', () => {
    expect(codes([line('nope', '1.00', '0')])).toEqual(['1:ACCOUNT_NOT_FOUND']);
    expect(codes([line('parent', '1.00', '0')])).toEqual(['1:ACCOUNT_NOT_POSTABLE']);
    expect(codes([line('old', '1.00', '0')])).toEqual(['1:ACCOUNT_INACTIVE']);
  });

  it('asks for the party and the cost center only when the account requires them', () => {
    expect(codes([line('ar', '1.00', '0'), line('expense', '1.00', '0')])).toEqual(['1:PARTY_REQUIRED', '2:COST_CENTER_REQUIRED']);
    expect(codes([line('ar', '1.00', '0', { partyType: 'CUSTOMER', partyId: 'c1' }), line('expense', '1.00', '0', { costCenterId: 'cc' })])).toEqual([]);
  });

  it('needs the USD amount and its rate on a USD account, and they must match the Bs amount', () => {
    expect(codes([line('usd', '69.60', '0')])).toEqual(['1:EXCHANGE_RATE_REQUIRED']);
    expect(codes([line('usd', '69.60', '0', { foreignAmount: '10.00', exchangeRate: '6.9600' })])).toEqual([]);
    expect(codes([line('usd', '70.00', '0', { foreignAmount: '10.00', exchangeRate: '6.9600' })])).toEqual(['1:FOREIGN_AMOUNT_MISMATCH']);
    expect(codes([line('cash', '69.60', '0', { currency: 'USD' })])).toEqual(['1:EXCHANGE_RATE_REQUIRED']);
  });
});

describe('totals and balance', () => {
  it('sums both sides and reports the difference', () => {
    expect(entryTotals([line('a', '10.10', '0.00'), line('b', '0.00', '4.05')])).toEqual({ debit: '10.10', credit: '4.05', difference: '6.05' });
  });

  it('balances only with equal, non-zero sides', () => {
    expect(isBalanced([line('a', '0.10', '0.00'), line('b', '0.00', '0.10')])).toBe(true);
    expect(isBalanced([line('a', '0.10', '0.00'), line('b', '0.00', '0.20')])).toBe(false);
    expect(isBalanced([])).toBe(false);
  });
});

describe('reverseLines', () => {
  it('swaps the sides and keeps the rest', () => {
    const [mirror] = reverseLines([line('a', '5.00', '0.00', { partyType: 'SUPPLIER', partyId: 's' })]);
    expect(mirror).toMatchObject({ debit: '0.00', credit: '5.00', partyId: 's' });
  });
});

describe('entryTypeOf', () => {
  const cash = new Set(['cash']);
  it('is Ingreso when cash is debited, Egreso when credited, Traspaso otherwise', () => {
    expect(entryTypeOf([line('cash', '5.00', '0.00'), line('sales', '0.00', '5.00')], cash)).toBe('INCOME');
    expect(entryTypeOf([line('cash', '0.00', '5.00'), line('expense', '5.00', '0.00')], cash)).toBe('EXPENSE');
    expect(entryTypeOf([line('ar', '5.00', '0.00'), line('sales', '0.00', '5.00')], cash)).toBe('TRANSFER');
    expect(entryTypeOf([line('cash', '5.00', '0.00'), line('cash', '0.00', '5.00')], cash)).toBe('TRANSFER');
  });
});

describe('validateReversalReason', () => {
  it('needs 10 to 500 characters once trimmed', () => {
    expect(validateReversalReason('corta')).toBe('REVERSAL_REASON_REQUIRED');
    expect(validateReversalReason('   ')).toBe('REVERSAL_REASON_REQUIRED');
    expect(validateReversalReason(null)).toBe('REVERSAL_REASON_REQUIRED');
    expect(validateReversalReason('Error de imputación')).toBeNull();
    expect(validateReversalReason('x'.repeat(501))).toBe('REVERSAL_REASON_REQUIRED');
  });
});

describe('businessTransactionsTax', () => {
  it('is 3 % of the total, half up to cents', () => {
    expect(businessTransactionsTax('100.00').toString()).toBe('3.00');
    expect(businessTransactionsTax('10.50').toString()).toBe('0.32');
    expect(businessTransactionsTax('0.15').toString()).toBe('0.00');
    expect(businessTransactionsTax('1234.57', '3').toString()).toBe('37.04');
    expect(businessTransactionsTax('100.00', '2.5').toString()).toBe('2.50');
  });
});

describe('accounting settings added with the vouchers', () => {
  it('defaults the start date to null and the IT rate to 3', () => {
    expect(settingOrDefault('accounting.startDate', undefined)).toBeNull();
    expect(settingOrDefault('accounting.startDate', '2026-01-01')).toBe('2026-01-01');
    expect(settingOrDefault('accounting.startDate', 'soon')).toBeNull();
    expect(settingOrDefault('accounting.itRate', undefined)).toBe('3');
  });

  it('refuses the daily summary mode for now', () => {
    expect(validateSettingValue('accounting.posPostingMode', 'DAILY_SUMMARY')).toBe('POSTING_MODE_NOT_SUPPORTED');
    expect(validateSettingValue('accounting.posPostingMode', 'PER_DOCUMENT')).toBeNull();
    expect(validateSettingValue('accounting.posPostingMode', 'WHENEVER')).toBe('SETTING_INVALID');
  });
});

describe('new mapping roles', () => {
  it('knows the receipt roles, income.other and the cash-expense concepts', () => {
    for (const role of ['sales.receipts.qr', 'sales.receipts.card', 'sales.receipts.transfer', 'income.other', 'cash.expense:FREIGHT']) expect(isKnownMappingRole(role)).toBe(true);
    expect(isKnownMappingRole('cash.expense:NOPE')).toBe(false);
  });
});
