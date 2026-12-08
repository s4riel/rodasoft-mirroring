import { COMPANY_SETTING_DEFAULTS, type CompanySettingKey } from './company-settings';
import { checkSettingInput, COMPANY_SETTING_META, SETTING_SECTIONS, settingSection } from './company-settings-meta';
import { ALL_PERMISSIONS, DEFAULT_ROLES, PERMISSION_MODULE_LABELS } from './permissions';

const KEYS = Object.keys(COMPANY_SETTING_DEFAULTS) as CompanySettingKey[];

describe('company setting metadata', () => {
  it('describes every setting, in Spanish, and no more', () => {
    expect(Object.keys(COMPANY_SETTING_META).sort()).toEqual([...KEYS].sort());
    for (const key of KEYS) {
      expect(COMPANY_SETTING_META[key].label.length).toBeGreaterThan(3);
      expect(COMPANY_SETTING_META[key].help.length).toBeGreaterThan(3);
    }
  });

  it('puts every setting in a known section', () => {
    const prefixes = SETTING_SECTIONS.map((s) => s.prefix);
    for (const key of KEYS) expect(prefixes).toContain(settingSection(key));
  });

  it('gives every select and multi control its options, and every default is one of them', () => {
    for (const key of KEYS) {
      const meta = COMPANY_SETTING_META[key];
      if (meta.control !== 'select' && meta.control !== 'multi') continue;
      const values = meta.options?.map((o) => o.value) ?? [];
      expect(values.length).toBeGreaterThan(0);
      const defaults = COMPANY_SETTING_DEFAULTS[key] as unknown;
      for (const d of Array.isArray(defaults) ? defaults : [defaults]) expect(values).toContain(d);
    }
  });

  it('names the screen that owns a read-only setting', () => {
    for (const key of KEYS) {
      const meta = COMPANY_SETTING_META[key];
      if (meta.control === 'readonly') expect(meta.managedIn?.route).toMatch(/^\//);
    }
  });
});

describe('checkSettingInput', () => {
  it('accepts a valid value of each control type', () => {
    expect(checkSettingInput('inventory.allowNegativeStock', true)).toEqual({ value: true });
    expect(checkSettingInput('sales.quoteValidityDays', 10)).toEqual({ value: 10 });
    expect(checkSettingInput('sales.cashDifferenceTolerance', '5.00')).toEqual({ value: '5.00' });
    expect(checkSettingInput('sales.receiptFormat', 'LETTER')).toEqual({ value: 'LETTER' });
    expect(checkSettingInput('crm.reminderChannels', ['IN_APP', 'EMAIL'])).toEqual({ value: ['IN_APP', 'EMAIL'] });
    expect(checkSettingInput('sales.creditTermDays', [30, 5, 5])).toEqual({ value: [5, 30] });
  });

  it('refuses a value of the wrong shape instead of falling back to the default', () => {
    expect(checkSettingInput('inventory.allowNegativeStock', 'yes')).toEqual({ error: 'SETTING_INVALID' });
    expect(checkSettingInput('sales.quoteValidityDays', 0)).toEqual({ error: 'SETTING_INVALID' });
    expect(checkSettingInput('sales.quoteValidityDays', 2.5)).toEqual({ error: 'SETTING_INVALID' });
    expect(checkSettingInput('sales.cashDifferenceTolerance', 5)).toEqual({ error: 'SETTING_INVALID' });
    expect(checkSettingInput('sales.cashDifferenceTolerance', '-1')).toEqual({ error: 'SETTING_INVALID' });
    expect(checkSettingInput('sales.receiptFormat', 'A4')).toEqual({ error: 'SETTING_INVALID' });
    expect(checkSettingInput('crm.reminderChannels', [])).toEqual({ error: 'SETTING_INVALID' });
  });

  it('takes null only for a setting that means "no limit"', () => {
    expect(checkSettingInput('sales.returnWindowDays', null)).toEqual({ value: null });
    expect(checkSettingInput('sales.returnApprovalLimit', null)).toEqual({ value: null });
    expect(checkSettingInput('sales.quoteValidityDays', null)).toEqual({ error: 'SETTING_INVALID' });
  });

  it('refuses the values the system does not support yet', () => {
    expect(checkSettingInput('invoicing.siatGateway', 'SOAP')).toEqual({ error: 'SETTING_NOT_SUPPORTED' });
    expect(checkSettingInput('inventory.import.createMissingBrands', true)).toEqual({ error: 'SETTING_NOT_SUPPORTED' });
    expect(checkSettingInput('accounting.posPostingMode', 'DAILY_SUMMARY')).toEqual({ error: 'SETTING_NOT_SUPPORTED' });
  });

  it('refuses the settings that other screens own', () => {
    expect(checkSettingInput('accounting.accountCodeMask', [1, 1])).toEqual({ error: 'SETTING_READONLY' });
    expect(checkSettingInput('accounting.startDate', '2026-01-01')).toEqual({ error: 'SETTING_READONLY' });
  });
});

describe('permission catalog for Settings', () => {
  it('labels every module of the catalog', () => {
    for (const key of ALL_PERMISSIONS) expect(PERMISSION_MODULE_LABELS[key.split('.')[0] as string]).toBeTruthy();
  });

  it('gives the new Settings permissions to the administrator, and the roles screen only to the administrator', () => {
    expect(DEFAULT_ROLES['admin']?.permissions).toEqual(expect.arrayContaining(['settings.taxes.manage', 'settings.numbering.manage', 'settings.integrations.manage']));
    expect(DEFAULT_ROLES['management']?.permissions).toContain('settings.integrations.manage');
    expect(DEFAULT_ROLES['management']?.permissions).not.toContain('settings.roles.manage');
  });
});
