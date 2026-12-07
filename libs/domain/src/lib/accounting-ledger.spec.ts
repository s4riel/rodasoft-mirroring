import { balanceOf, fiscalYearStartOf, isTrialBalanced, openingFrom, rollupTrialBalance, runningBalance, type TrialBalanceAccount } from './accounting-ledger';

describe('balanceOf', () => {
  it('is debit − credit for a debit-nature account and credit − debit for a credit-nature one', () => {
    expect(balanceOf('DEBIT', '100.00', '30.00').toString()).toBe('70.00');
    expect(balanceOf('CREDIT', '100.00', '30.00').toString()).toBe('-70.00');
    expect(balanceOf('CREDIT', '30.00', '100.00').toString()).toBe('70.00');
  });
});

describe('runningBalance', () => {
  it('accumulates from the opening balance, signed by nature', () => {
    const rows = runningBalance('50.00', [{ debit: '100.00', credit: '0.00' }, { debit: '0.00', credit: '30.00' }, { debit: '0.00', credit: '200.00' }], 'DEBIT');
    expect(rows.map((row) => row.balance)).toEqual(['150.00', '120.00', '-80.00']);
    const credit = runningBalance('0.00', [{ debit: '0.00', credit: '40.00' }, { debit: '10.00', credit: '0.00' }], 'CREDIT');
    expect(credit.map((row) => row.balance)).toEqual(['40.00', '30.00']);
  });
});

describe('openingFrom', () => {
  it('accumulates balance-sheet accounts from the beginning', () => {
    for (const type of ['ASSET', 'LIABILITY', 'EQUITY'] as const) expect(openingFrom(type, '2026-03-01', '2026-01-01')).toBeNull();
  });
  it('restarts income and expense accounts with the fiscal year', () => {
    expect(openingFrom('INCOME', '2026-03-01', '2026-01-01')).toBe('2026-01-01');
    expect(openingFrom('EXPENSE', '2026-03-01', '2026-01-01')).toBe('2026-01-01');
    expect(openingFrom('EXPENSE', '2026-03-01', null)).toBe('2026-01-01');
  });
  it('finds the fiscal year of a day', () => {
    expect(fiscalYearStartOf('2026-05-01', ['2025-01-01', '2026-01-01', '2027-01-01'])).toBe('2026-01-01');
    expect(fiscalYearStartOf('2024-05-01', ['2025-01-01'])).toBeNull();
  });
});

describe('rollupTrialBalance', () => {
  const acc = (id: string, code: string, parentId: string | null, isPostable: boolean, nature: 'DEBIT' | 'CREDIT' = 'DEBIT'): TrialBalanceAccount => ({
    id,
    code,
    name: `Cuenta ${code}`,
    level: code.split('.').length,
    parentId,
    type: nature === 'DEBIT' ? 'ASSET' : 'LIABILITY',
    nature,
    isPostable,
  });
  const accounts = [acc('1', '1', null, false), acc('11', '1.1', '1', false), acc('111', '1.1.1', '11', true), acc('112', '1.1.2', '11', true), acc('2', '2', null, false, 'CREDIT'), acc('21', '2.1', '2', true, 'CREDIT')];
  const sums = new Map([
    ['111', { debit: '300.00', credit: '50.00' }],
    ['112', { debit: '0.00', credit: '100.00' }],
    ['21', { debit: '50.00', credit: '200.00' }],
  ]);

  it('rolls the leaves up to their parents', () => {
    const { rows } = rollupTrialBalance(accounts, sums, 5);
    const byCode = Object.fromEntries(rows.map((row) => [row.code, row]));
    expect(byCode['1.1']).toMatchObject({ debit: '300.00', credit: '150.00', debtor: '150.00', creditor: '0.00' });
    expect(byCode['1']).toMatchObject({ debit: '300.00', credit: '150.00' });
    expect(byCode['1.1.2']).toMatchObject({ debtor: '0.00', creditor: '100.00' });
    expect(byCode['2']).toMatchObject({ debit: '50.00', credit: '200.00', creditor: '150.00' });
  });

  it('totals only the end of each branch, so nothing is counted twice, at every level', () => {
    // the sums never change with the level; the balances net more or less as the branches are cut
    const expected: Record<number, { debtor: string; creditor: string }> = { 1: { debtor: '150.00', creditor: '150.00' }, 2: { debtor: '150.00', creditor: '150.00' }, 3: { debtor: '250.00', creditor: '250.00' }, 5: { debtor: '250.00', creditor: '250.00' } };
    for (const level of [1, 2, 3, 5]) {
      const { totals } = rollupTrialBalance(accounts, sums, level);
      expect(totals).toEqual({ debit: '350.00', credit: '350.00', ...expected[level] });
    }
  });

  it('cuts the tree at the level', () => {
    expect(rollupTrialBalance(accounts, sums, 1).rows.map((row) => row.code)).toEqual(['1', '2']);
    expect(rollupTrialBalance(accounts, sums, 2).rows.map((row) => row.code)).toEqual(['1', '1.1', '2', '2.1']);
  });

  it('marks the accounts without movement', () => {
    const { rows } = rollupTrialBalance(accounts, new Map(), 5);
    expect(rows.every((row) => !row.hasMovement)).toBe(true);
  });
});

describe('isTrialBalanced', () => {
  it('needs both the sums and the balances to agree', () => {
    expect(isTrialBalanced({ debit: '10.00', credit: '10.00', debtor: '4.00', creditor: '4.00' })).toBe(true);
    expect(isTrialBalanced({ debit: '10.00', credit: '9.99', debtor: '4.00', creditor: '4.00' })).toBe(false);
    expect(isTrialBalanced({ debit: '10.00', credit: '10.00', debtor: '4.00', creditor: '3.00' })).toBe(false);
  });
});
