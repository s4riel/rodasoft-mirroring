import { DEFAULT_ACCOUNT_CODE_MASK, accountTypeOfRoot, parentCodeOf, validateAccountCode } from './accounting-chart';
import { ACCOUNT_MAPPING_ROLES, cashRegisterRole, isKnownMappingRole, paymentAccountRole } from './accounting-mappings';
import { BOLIVIAN_CHART_OF_ACCOUNTS, DEFAULT_ACCOUNT_MAPPINGS } from './accounting-seed';

const byCode = new Map(BOLIVIAN_CHART_OF_ACCOUNTS.map((account) => [account.code, account]));

describe('seeded Bolivian chart', () => {
  it('has unique codes and every parent before its children', () => {
    expect(byCode.size).toBe(BOLIVIAN_CHART_OF_ACCOUNTS.length);
    const seen = new Set<string>();
    for (const account of BOLIVIAN_CHART_OF_ACCOUNTS) {
      const parent = parentCodeOf(account.code);
      if (parent) expect(seen.has(parent)).toBe(true);
      seen.add(account.code);
    }
  });

  it('follows the default mask and the type of its root', () => {
    for (const account of BOLIVIAN_CHART_OF_ACCOUNTS) {
      expect(validateAccountCode(account.code, parentCodeOf(account.code), DEFAULT_ACCOUNT_CODE_MASK).ok).toBe(true);
      expect(account.type).toBe(accountTypeOfRoot(account.code));
    }
  });

  it('has the five roots and a full chart', () => {
    expect(BOLIVIAN_CHART_OF_ACCOUNTS.length).toBeGreaterThanOrEqual(120);
    expect(BOLIVIAN_CHART_OF_ACCOUNTS.filter((account) => !account.code.includes('.')).map((account) => account.code)).toEqual(['1', '2', '3', '4', '5']);
  });

  it('is postable only at the leaves', () => {
    const parents = new Set(BOLIVIAN_CHART_OF_ACCOUNTS.map((account) => parentCodeOf(account.code)));
    for (const account of BOLIVIAN_CHART_OF_ACCOUNTS) expect(account.postable).toBe(!parents.has(account.code));
  });

  it('marks the contra accounts with the opposite nature', () => {
    expect(byCode.get('1.2.2.04')?.nature).toBe('CREDIT');
    expect(byCode.get('4.2.1.02')?.nature).toBe('DEBIT');
    expect(byCode.get('1.1.1.01')?.nature).toBe('DEBIT');
  });

  it('points every default mapping to a postable account of a known role, and every static role has one', () => {
    for (const [role, code] of Object.entries(DEFAULT_ACCOUNT_MAPPINGS)) {
      expect(isKnownMappingRole(role)).toBe(true);
      expect(byCode.get(code)?.postable).toBe(true);
    }
    for (const { role } of ACCOUNT_MAPPING_ROLES) expect(DEFAULT_ACCOUNT_MAPPINGS[role]).toBeDefined();
  });
});

describe('mapping roles', () => {
  it('knows static roles and per-record roles with an id', () => {
    const id = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
    expect(isKnownMappingRole('sales.revenue')).toBe(true);
    expect(isKnownMappingRole(cashRegisterRole(id))).toBe(true);
    expect(isKnownMappingRole(paymentAccountRole(id))).toBe(true);
    expect(isKnownMappingRole('cash.register:nope')).toBe(false);
    expect(isKnownMappingRole('made.up')).toBe(false);
  });
});
