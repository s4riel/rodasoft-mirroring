import { COMPANY_SETTING_DEFAULTS, settingOrDefault } from './company-settings';
import { DEFAULT_ROLES, PERMISSIONS } from './permissions';
import { accountingPeriodMachine, fiscalYearMachine, InvalidTransitionError, journalEntryMachine } from './state-machine';

describe('accounting state machines', () => {
  it('a period closes and reopens', () => {
    expect(accountingPeriodMachine.next('OPEN', 'close')).toBe('CLOSED');
    expect(accountingPeriodMachine.next('CLOSED', 'reopen')).toBe('OPEN');
    expect(() => accountingPeriodMachine.next('OPEN', 'reopen')).toThrow(InvalidTransitionError);
  });

  it('a fiscal year closes and reopens', () => {
    expect(fiscalYearMachine.next('OPEN', 'close')).toBe('CLOSED');
    expect(fiscalYearMachine.next('CLOSED', 'reopen')).toBe('OPEN');
    expect(() => fiscalYearMachine.next('CLOSED', 'close')).toThrow(InvalidTransitionError);
  });

  it('an entry is posted then reversed, or a draft is voided; a posted one is never voided', () => {
    expect(journalEntryMachine.next('DRAFT', 'post')).toBe('POSTED');
    expect(journalEntryMachine.next('DRAFT', 'void')).toBe('VOID');
    expect(journalEntryMachine.next('POSTED', 'reverse')).toBe('REVERSED');
    expect(() => journalEntryMachine.next('POSTED', 'void')).toThrow(InvalidTransitionError);
    expect(journalEntryMachine.events('REVERSED')).toEqual([]);
    expect(journalEntryMachine.events('VOID')).toEqual([]);
  });
});

describe('accounting permissions and settings', () => {
  it('the new keys exist and the accountant holds them', () => {
    for (const key of ['accounting.accounts.view', 'accounting.accounts.manage', 'accounting.settings.manage'] as const) {
      expect(PERMISSIONS[key]).toBeTruthy();
      expect(DEFAULT_ROLES['accountant']?.permissions).toContain(key);
      expect(DEFAULT_ROLES['management']?.permissions).toContain(key);
    }
    expect(DEFAULT_ROLES['cashier']?.permissions.some((p) => p.startsWith('accounting.'))).toBe(false);
  });

  it('has the defaults of the design notes', () => {
    expect(COMPANY_SETTING_DEFAULTS['accounting.fiscalYearEnd']).toBe('12-31');
    expect(COMPANY_SETTING_DEFAULTS['accounting.accountCodeMask']).toEqual([1, 1, 1, 2, 3]);
    expect(COMPANY_SETTING_DEFAULTS['accounting.posPostingMode']).toBe('PER_DOCUMENT');
    expect(COMPANY_SETTING_DEFAULTS['accounting.closeRequiresVatPeriod']).toBe(false);
    expect(COMPANY_SETTING_DEFAULTS['accounting.manualEntryApprovalThreshold']).toBeNull();
    expect(COMPANY_SETTING_DEFAULTS['accounting.inflationAdjustment']).toBe(false);
  });

  it('keeps a valid stored value and falls back on an invalid one', () => {
    expect(settingOrDefault('accounting.fiscalYearEnd', '03-31')).toBe('03-31');
    expect(settingOrDefault('accounting.fiscalYearEnd', '31-03')).toBe('12-31');
    expect(settingOrDefault('accounting.accountCodeMask', [1, 1, 1, 2, 3])).toEqual([1, 1, 1, 2, 3]);
    expect(settingOrDefault('accounting.accountCodeMask', [2, 2])).toEqual([2, 2]);
    expect(settingOrDefault('accounting.accountCodeMask', [0, 9])).toEqual([1, 1, 1, 2, 3]);
    expect(settingOrDefault('accounting.posPostingMode', 'DAILY_SUMMARY')).toBe('DAILY_SUMMARY');
    expect(settingOrDefault('accounting.posPostingMode', 'WEEKLY')).toBe('PER_DOCUMENT');
    expect(settingOrDefault('accounting.manualEntryApprovalThreshold', '5000.00')).toBe('5000.00');
  });
});
