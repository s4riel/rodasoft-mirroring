import { describeCustomerImportIssue, emptyCustomerImportRow, summarizeCustomerImport, validateCustomerImportRows } from './customer-import';

const lookups = {
  sectors: new Map([['mineria', 'sector-1']]),
  sellers: new Map([['ana@rodalaser.test', 'user-1']]),
  existingNits: new Set(['1023456017']),
};

const row = (rowNumber: number, values: Partial<ReturnType<typeof emptyCustomerImportRow>>) => ({ ...emptyCustomerImportRow(rowNumber), ...values });

describe('validateCustomerImportRows', () => {
  it('accepts a complete row and resolves sector and seller', () => {
    const [result] = validateCustomerImportRows([row(2, { name: 'Minera Andina', nit: '1.023.456-018', sector: 'Minería', seller: 'Ana@rodalaser.test' })], lookups);
    expect(result?.status).toBe('valid');
    expect(result?.data).toMatchObject({ name: 'Minera Andina', nit: '1023456018', sectorId: 'sector-1', assignedUserId: 'user-1' });
  });

  it('flags required fields, bad NIT, unknown sector and seller, bad e-mail', () => {
    const [empty, badNit, unknown, badMail] = validateCustomerImportRows(
      [
        row(2, {}),
        row(3, { name: 'X', nit: '12' }),
        row(4, { name: 'Y', nit: '2023456018', sector: 'Nada', seller: 'x@y.z' }),
        row(5, { name: 'Z', nit: '3023456018', email: 'nope' }),
      ],
      lookups,
    );
    expect(empty?.errors).toEqual(['NAME_REQUIRED', 'NIT_REQUIRED']);
    expect(badNit?.errors).toEqual(['NIT_INVALID']);
    expect(unknown?.errors).toEqual(['SECTOR_NOT_FOUND', 'SELLER_NOT_FOUND']);
    expect(badMail?.errors).toEqual(['EMAIL_INVALID']);
  });

  it('flags a NIT that repeats in the file or exists in the company', () => {
    const results = validateCustomerImportRows(
      [row(2, { name: 'A', nit: '4023456018' }), row(3, { name: 'B', nit: '4023456018' }), row(4, { name: 'C', nit: '1023456017' })],
      lookups,
    );
    expect(results.map((r) => r.errors)).toEqual([[], ['DUPLICATE_IN_FILE'], ['CUSTOMER_EXISTS']]);
    expect(summarizeCustomerImport(results)).toEqual({ total: 3, valid: 1, withErrors: 2 });
  });

  it('describes every issue in Spanish', () => {
    expect(describeCustomerImportIssue('NIT_INVALID')).toBe('El NIT no es válido');
  });
});
