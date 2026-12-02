import {
  accountLevel,
  accountsViolatingMask,
  accountNature,
  accountTypeOfRoot,
  compareAccountCodes,
  DEFAULT_ACCOUNT_CODE_MASK,
  formatCodeMask,
  isDescendantCode,
  isValidCodeMask,
  parentCodeOf,
  validateAccountCode,
} from './accounting-chart';

const MASK = DEFAULT_ACCOUNT_CODE_MASK;

describe('account codes', () => {
  it('accepts a code that follows the mask and its parent', () => {
    expect(validateAccountCode('1', null, MASK)).toEqual({ ok: true, level: 1 });
    expect(validateAccountCode('1.1.1.01', '1.1.1', MASK)).toEqual({ ok: true, level: 4 });
    expect(validateAccountCode('1.1.1.01.001', '1.1.1.01', MASK)).toEqual({ ok: true, level: 5 });
  });

  it('refuses a segment with the wrong width, letters or a root with levels', () => {
    for (const [code, parent] of [
      ['1.1.1.1', '1.1.1'],
      ['1.1.1.001', '1.1.1'],
      ['1.A', '1'],
      ['', null],
      ['1.1', null],
      ['12', null],
    ] as const) {
      expect(validateAccountCode(code, parent, MASK)).toEqual({ ok: false, error: 'ACCOUNT_CODE_INVALID' });
    }
  });

  it('refuses a code that does not start with the code of its parent, or skips a level', () => {
    expect(validateAccountCode('2.1', '1', MASK)).toEqual({ ok: false, error: 'ACCOUNT_CODE_INVALID' });
    expect(validateAccountCode('1.1.1', '1', MASK)).toEqual({ ok: false, error: 'ACCOUNT_CODE_INVALID' });
  });

  it('refuses more levels than the mask has', () => {
    expect(validateAccountCode('1.1.1.01.001.001', '1.1.1.01.001', MASK)).toEqual({ ok: false, error: 'ACCOUNT_LEVEL_EXCEEDED' });
    expect(validateAccountCode('1.1.1', '1.1', [1, 1])).toEqual({ ok: false, error: 'ACCOUNT_LEVEL_EXCEEDED' });
  });

  it('knows the level, the parent and the descendants of a code', () => {
    expect(accountLevel('1.1.1.01')).toBe(4);
    expect(parentCodeOf('1.1.1.01')).toBe('1.1.1');
    expect(parentCodeOf('1')).toBeNull();
    expect(isDescendantCode('1.1.2', '1.1')).toBe(true);
    expect(isDescendantCode('1.10', '1.1')).toBe(false);
  });

  it('sorts segment by segment', () => {
    expect(['1.10', '1.2', '1'].sort(compareAccountCodes)).toEqual(['1', '1.2', '1.10']);
  });

  it('validates and formats the mask', () => {
    expect(isValidCodeMask([1, 1, 1, 2, 3])).toBe(true);
    expect(isValidCodeMask([])).toBe(false);
    expect(isValidCodeMask([1, 1, 1, 1, 1, 1])).toBe(false);
    expect(isValidCodeMask([0, 1])).toBe(false);
    expect(formatCodeMask(MASK)).toBe('9.9.9.99.999');
  });
});

describe('type and nature', () => {
  it('takes the type from the root digit', () => {
    expect(['1', '2', '3', '4', '5', '6'].map((root) => accountTypeOfRoot(`${root}.1`))).toEqual(['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE', null]);
  });

  it('derives the nature from the type', () => {
    expect(accountNature('ASSET')).toBe('DEBIT');
    expect(accountNature('EXPENSE')).toBe('DEBIT');
    expect(accountNature('LIABILITY')).toBe('CREDIT');
    expect(accountNature('EQUITY')).toBe('CREDIT');
    expect(accountNature('INCOME')).toBe('CREDIT');
  });
});

describe('accountsViolatingMask', () => {
  const chart = [
    { id: 'a', code: '1', parentId: null },
    { id: 'b', code: '1.1', parentId: 'a' },
    { id: 'c', code: '1.1.1', parentId: 'b' },
    { id: 'd', code: '1.1.1.01', parentId: 'c' },
  ];

  it('is empty when every code follows the mask', () => {
    expect(accountsViolatingMask(chart, MASK)).toEqual([]);
  });

  it('lists the accounts whose group width or depth no longer fits a new mask', () => {
    expect(accountsViolatingMask(chart, [1, 1, 1, 3, 3]).map((a) => a.code)).toEqual(['1.1.1.01']);
    expect(accountsViolatingMask(chart, [1, 1, 1]).map((a) => a.code)).toEqual(['1.1.1.01']);
    expect(accountsViolatingMask(chart, [2, 1, 1, 2, 3]).map((a) => a.code)).toEqual(['1', '1.1', '1.1.1', '1.1.1.01']);
  });

  it('counts an account whose parent is missing', () => {
    expect(accountsViolatingMask([{ id: 'x', code: '1.1', parentId: 'gone' }], MASK)).toHaveLength(1);
  });
});
