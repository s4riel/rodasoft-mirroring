import { NUMBERING_PREFIX_RULE, NUMBERING_SERIES, printSeriesNumber } from './numbering-series';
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

  it('accepts short capital prefixes only', () => {
    for (const ok of ['V-', 'NV-HK-', 'OC', 'A1-']) expect(NUMBERING_PREFIX_RULE.test(ok)).toBe(true);
    for (const bad of ['', 'v-', '-V', 'TOO-LONG-PREFIX', 'V 1', 'Ñ-']) expect(NUMBERING_PREFIX_RULE.test(bad)).toBe(false);
  });
});
