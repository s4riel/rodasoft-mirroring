import { isBalanced } from './accounting-entries';
import type { BuildResult, RoleResolver } from './accounting-postings';
import {
  BANK_DOCUMENT_SERIES,
  bankMovementEntry,
  checkStatementBalance,
  DEFAULT_STATEMENT_TEMPLATE,
  fingerprintLines,
  formatBankMovementNumber,
  isValidStatementTemplate,
  parseStatement,
  parseStatementAmount,
  parseStatementDate,
  suggestedItf,
  suggestStatementBalances,
  transferCounterAmount,
  validateBankMovement,
  type BankAccountRef,
  type StatementTemplate,
} from './banks';
import { bankMovementMachine, bankReconciliationMachine } from './state-machine';

const resolver = (missing: string[] = []): RoleResolver => (role) => (missing.includes(role) ? null : `acc:${role}`);
const bob: BankAccountRef = { id: 'bank-bob', currency: 'BOB', roles: ['bank:bank-bob', 'bank.bob'] };
const usd: BankAccountRef = { id: 'bank-usd', currency: 'USD', roles: ['bank:bank-usd', 'bank.usd'] };
const base = { number: 'MB-0001', exchangeRate: null, counter: null, registerId: null, gloss: null };

function built(result: BuildResult) {
  if (!result.ok) throw new Error(`not built: ${JSON.stringify(result)}`);
  expect(isBalanced(result.entry.lines)).toBe(true);
  return result.entry.lines;
}

describe('bank numbering', () => {
  it('prints MB-0001', () => {
    expect(BANK_DOCUMENT_SERIES.movement.prefix).toBe('MB-');
    expect(formatBankMovementNumber(12)).toBe('MB-0012');
  });
});

describe('bankMovementEntry', () => {
  it('a deposit debits the bank (tagged) and credits the cash of the register, falling back to cash.default', () => {
    const lines = built(bankMovementEntry({ ...base, type: 'DEPOSIT', amount: '500.00', account: bob, registerId: 'reg' }, resolver()));
    expect(lines.map((l) => [l.accountId, l.debit, l.credit, l.bankAccountId ?? null])).toEqual([
      ['acc:bank:bank-bob', '500.00', '0.00', 'bank-bob'],
      ['acc:cash.register:reg', '0.00', '500.00', null],
    ]);
    const general = built(bankMovementEntry({ ...base, type: 'DEPOSIT', amount: '500.00', account: bob }, resolver()));
    expect(general[1]?.accountId).toBe('acc:cash.default');
  });

  it('the bank role falls back to bank.bob when the account has no mapping of its own', () => {
    const lines = built(bankMovementEntry({ ...base, type: 'WITHDRAWAL', amount: '80.00', account: bob }, resolver(['bank:bank-bob'])));
    expect(lines[1]).toMatchObject({ accountId: 'acc:bank.bob', credit: '80.00', bankAccountId: 'bank-bob' });
  });

  it('a USD deposit is valued at the rate and keeps the foreign amount on the bank line', () => {
    const lines = built(bankMovementEntry({ ...base, type: 'DEPOSIT', amount: '100.00', exchangeRate: '6.9600', account: usd }, resolver()));
    expect(lines[0]).toMatchObject({ debit: '696.00', currency: 'USD', foreignAmount: '100.00', exchangeRate: '6.9600', bankAccountId: 'bank-usd' });
    expect(lines[1]).toMatchObject({ credit: '696.00' });
  });

  it('charge, ITF and interest use their own roles', () => {
    const charge = built(bankMovementEntry({ ...base, type: 'CHARGE', amount: '12.50', account: bob }, resolver()));
    expect(charge.map((l) => l.accountId)).toEqual(['acc:bank.charges', 'acc:bank:bank-bob']);
    const itf = built(bankMovementEntry({ ...base, type: 'ITF', amount: '3.00', account: bob }, resolver()));
    expect(itf[0]?.accountId).toBe('acc:itf.expense');
    const interest = built(bankMovementEntry({ ...base, type: 'INTEREST', amount: '4.00', account: bob }, resolver()));
    expect(interest.map((l) => [l.accountId, l.debit, l.credit])).toEqual([
      ['acc:bank:bank-bob', '4.00', '0.00'],
      ['acc:bank.interest', '0.00', '4.00'],
    ]);
  });

  it('a transfer between two Bs accounts moves the money with both lines tagged', () => {
    const other: BankAccountRef = { id: 'bank-2', currency: 'BOB', roles: ['bank:bank-2', 'bank.bob'] };
    const lines = built(bankMovementEntry({ ...base, type: 'TRANSFER', amount: '1000.00', account: bob, counter: { ...other, amount: '1000.00' } }, resolver()));
    expect(lines.map((l) => [l.accountId, l.debit, l.credit, l.bankAccountId])).toEqual([
      ['acc:bank:bank-2', '1000.00', '0.00', 'bank-2'],
      ['acc:bank:bank-bob', '0.00', '1000.00', 'bank-bob'],
    ]);
  });

  it('a transfer from Bs to USD books the rounding to the exchange difference', () => {
    // 700.00 Bs at 6.96 → 100.57 USD, which is worth 699.99 Bs
    const counter = transferCounterAmount('700.00', 'BOB', 'USD', '6.9600') as string;
    expect(counter).toBe('100.57');
    const lines = built(bankMovementEntry({ ...base, type: 'TRANSFER', amount: '700.00', exchangeRate: '6.9600', account: bob, counter: { ...usd, amount: counter } }, resolver()));
    expect(lines.find((l) => l.accountId === 'acc:fx.loss' || l.accountId === 'acc:fx.gain')).toBeDefined();
  });

  it('a USD movement without a rate cannot be valued', () => {
    expect(bankMovementEntry({ ...base, type: 'DEPOSIT', amount: '10.00', account: usd }, resolver())).toMatchObject({ ok: false, problem: 'PAYMENTS_MISMATCH' });
  });

  it('reports the roles that have no account', () => {
    expect(bankMovementEntry({ ...base, type: 'CHARGE', amount: '1.00', account: bob }, resolver(['bank.charges']))).toEqual({ ok: false, missingRoles: ['bank.charges'] });
  });
});

describe('transfers and ITF', () => {
  it('converts across currencies and keeps the same currency as is', () => {
    expect(transferCounterAmount('50.00', 'USD', 'BOB', '6.9600')).toBe('348.00');
    expect(transferCounterAmount('50.00', 'BOB', 'BOB', null)).toBe('50.00');
    expect(transferCounterAmount('50.00', 'USD', 'BOB', null)).toBeNull();
  });

  it('suggests the ITF over USD movements only', () => {
    expect(suggestedItf('1000.00', 'USD', '0.30')).toBe('3.00');
    expect(suggestedItf('1000.00', 'BOB', '0.30')).toBeNull();
    expect(suggestedItf('0.10', 'USD', '0.30')).toBeNull();
  });

  it('validates the shape of a movement', () => {
    const ok = { type: 'DEPOSIT' as const, amount: '10.00', bankAccountId: 'a', accountCurrency: 'BOB' as const };
    expect(validateBankMovement(ok)).toBeNull();
    expect(validateBankMovement({ ...ok, amount: '0.00' })).toBe('AMOUNT_INVALID');
    expect(validateBankMovement({ ...ok, type: 'TRANSFER' })).toBe('COUNTER_REQUIRED');
    expect(validateBankMovement({ ...ok, type: 'TRANSFER', counterBankAccountId: 'a' })).toBe('SAME_ACCOUNT');
    expect(validateBankMovement({ ...ok, counterBankAccountId: 'b' })).toBe('COUNTER_NOT_ALLOWED');
    expect(validateBankMovement({ ...ok, type: 'CHARGE', registerId: 'r' })).toBe('REGISTER_NOT_ALLOWED');
    expect(validateBankMovement({ ...ok, accountCurrency: 'USD' })).toBe('RATE_REQUIRED');
    expect(validateBankMovement({ ...ok, accountCurrency: 'USD', exchangeRate: '6.96' })).toBeNull();
  });
});

describe('statement parsing', () => {
  it('reads Bolivian and US number formats', () => {
    const text = (value: string) => String(parseStatementAmount(value));
    expect(text('1.234,56')).toBe('1234.56');
    expect(text('1,234.56')).toBe('1234.56');
    expect(text('12,5')).toBe('12.50');
    expect(text('-1.000,00')).toBe('-1000.00');
    expect(text('(45.00)')).toBe('-45.00');
    expect(text('45.00-')).toBe('-45.00');
    expect(text('Bs 1 200,00')).toBe('1200.00');
    expect(text('1,234')).toBe('1234.00');
    expect(parseStatementAmount('')).toBeNull();
    expect(parseStatementAmount('abc')).toBe('INVALID');
  });

  it('reads dates in the three formats and rejects impossible days', () => {
    expect(parseStatementDate('05/12/2026', 'DMY')).toBe('2026-12-05');
    expect(parseStatementDate('12/05/2026', 'MDY')).toBe('2026-12-05');
    expect(parseStatementDate('2026-12-05', 'DMY')).toBe('2026-12-05');
    expect(parseStatementDate('5-12-26', 'DMY')).toBe('2026-12-05');
    expect(parseStatementDate('2026/12/05', 'YMD')).toBe('2026-12-05');
    expect(parseStatementDate('31/02/2026', 'DMY')).toBeNull();
    expect(parseStatementDate('hello', 'DMY')).toBeNull();
  });

  const signed: StatementTemplate = { ...DEFAULT_STATEMENT_TEMPLATE, balanceColumn: 5 };
  it('maps a signed-amount file, skipping the header and blank rows, and reports bad rows', () => {
    const { lines, errors } = parseStatement(
      [
        ['Fecha', 'Detalle', 'Ref', 'Monto', 'Saldo'],
        ['01/12/2026', 'Depósito', '123', '500,00', '1.500,00'],
        ['', '', '', '', ''],
        ['02/12/2026', 'Comisión', '', '-12,50', '1.487,50'],
        ['99/12/2026', 'Mala fecha', '', '1,00', ''],
        ['03/12/2026', 'Mal monto', '', 'x', ''],
        ['03/12/2026', '', '', '5,00', ''],
      ],
      signed,
    );
    expect(lines.map((l) => [l.row, l.date, l.amount, l.reference, l.balance])).toEqual([
      [2, '2026-12-01', '500.00', '123', '1500.00'],
      [4, '2026-12-02', '-12.50', null, '1487.50'],
    ]);
    expect(errors).toEqual([
      { row: 5, code: 'DATE_INVALID' },
      { row: 6, code: 'AMOUNT_INVALID' },
      { row: 7, code: 'DESCRIPTION_REQUIRED' },
    ]);
  });

  it('maps a debit/credit file: credits come in, debits go out', () => {
    const template: StatementTemplate = { ...DEFAULT_STATEMENT_TEMPLATE, headerRows: 0, amountMode: 'DEBIT_CREDIT', amountColumn: null, debitColumn: 4, creditColumn: 5 };
    const { lines } = parseStatement(
      [
        ['01/12/2026', 'Retiro', '', '100,00', ''],
        ['02/12/2026', 'Abono', '', '', '250,00'],
      ],
      template,
    );
    expect(lines.map((l) => l.amount)).toEqual(['-100.00', '250.00']);
  });

  it('validates a template', () => {
    expect(isValidStatementTemplate(DEFAULT_STATEMENT_TEMPLATE)).toBe(true);
    expect(isValidStatementTemplate({ ...DEFAULT_STATEMENT_TEMPLATE, amountColumn: null })).toBe(false);
    expect(isValidStatementTemplate({ ...DEFAULT_STATEMENT_TEMPLATE, dateColumn: 0 })).toBe(false);
    expect(isValidStatementTemplate({ ...DEFAULT_STATEMENT_TEMPLATE, amountMode: 'DEBIT_CREDIT', debitColumn: 4, creditColumn: null })).toBe(false);
    expect(isValidStatementTemplate(null)).toBe(false);
  });
});

describe('fingerprints and balances', () => {
  const line = { date: '2026-12-01', amount: '10.00', reference: 'R1', description: 'Depósito  Ñandú' };

  it('numbers identical lines in file order and ignores case, accents and spacing', () => {
    const prints = fingerprintLines([line, { ...line, description: 'depósito ñandú' }, { ...line, amount: '11.00' }]);
    expect(prints[0]).not.toBe(prints[1]);
    expect(prints[0]?.endsWith('|1')).toBe(true);
    expect(prints[1]?.endsWith('|2')).toBe(true);
    expect(prints[2]?.endsWith('|1')).toBe(true);
    // the same file again gives the same fingerprints
    expect(fingerprintLines([line, { ...line, description: 'depósito ñandú' }, { ...line, amount: '11.00' }])).toEqual(prints);
  });

  it('checks opening + lines = closing', () => {
    expect(checkStatementBalance('100.00', [{ amount: '50.00' }, { amount: '-20.00' }], '130.00')).toEqual({ ok: true, expectedClosing: '130.00', difference: '0.00' });
    expect(checkStatementBalance('100.00', [{ amount: '50.00' }], '140.00')).toMatchObject({ ok: false, difference: '-10.00' });
  });

  it('suggests the balances from the balance column, also when the file is newest first', () => {
    const asc = [
      { date: '2026-12-01', amount: '500.00', balance: '1500.00' },
      { date: '2026-12-02', amount: '-12.50', balance: '1487.50' },
    ];
    expect(suggestStatementBalances(asc)).toEqual({ opening: '1000.00', closing: '1487.50' });
    expect(suggestStatementBalances([...asc].reverse())).toEqual({ opening: '1000.00', closing: '1487.50' });
    expect(suggestStatementBalances([{ date: '2026-12-01', amount: '1.00', balance: null }])).toBeNull();
  });
});

describe('machines', () => {
  it('a movement is registered then cancelled once', () => {
    expect(bankMovementMachine.can('REGISTERED', 'cancel')).toBe(true);
    expect(bankMovementMachine.can('CANCELLED', 'cancel')).toBe(false);
  });
  it('a reconciliation closes and reopens', () => {
    expect(bankReconciliationMachine.next('OPEN', 'close')).toBe('CLOSED');
    expect(bankReconciliationMachine.next('CLOSED', 'reopen')).toBe('OPEN');
    expect(bankReconciliationMachine.can('OPEN', 'reopen')).toBe(false);
  });
});
