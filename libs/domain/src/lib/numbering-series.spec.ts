import { BRANCH_SHORT_CODE_RULE, deriveShortCode, NUMBERING_PREFIX_RULE, NUMBERING_SERIES, printSeriesNumber } from './numbering-series';
import { formatSalesDocumentNumber } from './sales-numbering';

describe('numbering series catalog', () => {
  it('has a unique counter key per series', () => {
    const keys = NUMBERING_SERIES.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('prints the default number the same way the documents do', () => {
    const sale = NUMBERING_SERIES.find((s) => s.key === 'SALE');
    expect(printSeriesNumber(sale?.prefix ?? '', sale?.digits ?? 0, 231)).toBe(formatSalesDocumentNumber('sale', 231));
  });

  it('pads to the chosen digits and never cuts a longer number', () => {
    expect(printSeriesNumber('NV-HK-', 6, 123)).toBe('NV-HK-000123');
    expect(printSeriesNumber('V-', 3, 12345)).toBe('V-12345');
  });

  it('prints the short code of the branch between the prefix and the number', () => {
    expect(printSeriesNumber('NV-', 6, 123, 'HK')).toBe('NV-HK-000123');
    expect(printSeriesNumber('OC-', 4, 7, null)).toBe('OC-0007');
  });

  it('marks the series that belong to a branch and the ones of the whole company', () => {
    const perBranch = NUMBERING_SERIES.filter((s) => s.perBranch).map((s) => s.key);
    expect(perBranch).toEqual(['SALE', 'ORDER', 'DISPATCH', 'RETURN', 'CASH_SHIFT', 'PURCHASE_ORDER', 'GOODS_RECEIPT', 'IMPORT_FILE']);
    expect(NUMBERING_SERIES.filter((s) => !s.perBranch).map((s) => s.key)).toEqual(['QUOTE', 'SUPPLIER', 'SUPPLIER_PAYMENT', 'OPPORTUNITY', 'SEGMENT', 'COLLECTION', 'STORE_CREDIT_REFUND', 'BANK_MOVEMENT', 'FIXED_ASSET', 'WITHHOLDING']);
  });

  it('accepts short capital prefixes only', () => {
    for (const ok of ['V-', 'NV-HK-', 'OC', 'A1-']) expect(NUMBERING_PREFIX_RULE.test(ok)).toBe(true);
    for (const bad of ['', 'v-', '-V', 'TOO-LONG-PREFIX', 'V 1', 'Ñ-']) expect(NUMBERING_PREFIX_RULE.test(bad)).toBe(false);
  });

  it('makes a branch short code from its name and keeps it unique', () => {
    const none = new Set<string>();
    expect(deriveShortCode('Huayna Kapac', 0, none)).toBe('HK');
    expect(deriveShortCode('Sacaba', 1, none)).toBe('SAC');
    expect(deriveShortCode('Panamericana', 2, none)).toBe('PAN');
    expect(deriveShortCode('Cañada Estrada Larga Norte', 3, none)).toBe('CELN');
    expect(deriveShortCode('  ', 4, none)).toBe('B4');
    expect(deriveShortCode('Villa Tunari', 5, new Set(['VT']))).toBe('VT5');
    expect(deriveShortCode('Villa Tunari', 5, new Set(['VT', 'VT5']))).toBe('V1');
    for (const name of ['Huayna Kapac', 'Sacaba', 'Cañada Estrada Larga Norte', 'Ñ']) expect(BRANCH_SHORT_CODE_RULE.test(deriveShortCode(name, 1, none))).toBe(true);
  });
});
