import { isChartHeaderRow, parseFlag, validateChartRows, type ChartImportRawRow } from './accounting-import';

const MASK = [1, 1, 1, 2, 3];
const rows = (...lines: string[][]): ChartImportRawRow[] => lines.map((cells, index) => ({ row: index + 2, cells }));

describe('chart import status column', () => {
  const STATUS = (value: string) => ['', '', '', '', '', '', '', '', value];
  it('reads Activa and Inactiva, treats an empty cell as active and refuses anything else', () => {
    const { accounts, errors } = validateChartRows(
      rows(['1', 'ACTIVO', ...STATUS('Inactiva').slice(2)], ['1.1', 'Corriente', ...STATUS('inactiva').slice(2)], ['2', 'PASIVO'], ['3', 'PATRIMONIO', ...STATUS('Activa').slice(2)], ['4', 'INGRESOS', ...STATUS('Tal vez').slice(2)]),
      MASK,
    );
    expect(errors).toEqual([{ row: 6, field: 'status', code: 'ACCOUNT_STATUS_INVALID' }]);
    expect(accounts.map((a) => [a.code, a.status])).toEqual([['1', 'INACTIVE'], ['1.1', 'INACTIVE'], ['2', 'ACTIVE'], ['3', 'ACTIVE']]);
  });

  it('refuses an active account under an inactive parent', () => {
    const { accounts, errors } = validateChartRows(rows(['1', 'ACTIVO', ...STATUS('Inactiva').slice(2)], ['1.1', 'Corriente']), MASK);
    expect(errors).toEqual([{ row: 3, field: 'status', code: 'ACCOUNT_PARENT_INACTIVE' }]);
    expect(accounts.map((a) => a.code)).toEqual(['1']);
  });
});

describe('chart import validation', () => {
  it('accepts a hierarchy and computes the postable leaves', () => {
    const { accounts, errors } = validateChartRows(rows(['1', 'ACTIVO'], ['1.1', 'Corriente'], ['1.1.1', 'Disponible'], ['1.1.1.01', 'Caja', '', '', '', 'No', 'Sí', 'Efectivo y equivalentes']), MASK);
    expect(errors).toEqual([]);
    expect(accounts.map((a) => [a.code, a.postable])).toEqual([['1', false], ['1.1', false], ['1.1.1', false], ['1.1.1.01', true]]);
    expect(accounts[3]).toMatchObject({ type: 'ASSET', nature: 'DEBIT', currency: 'BOB', requiresCostCenter: true, cashFlowClass: 'CASH' });
  });

  it('accepts parents after their children', () => {
    expect(validateChartRows(rows(['1.1', 'Corriente'], ['1', 'ACTIVO']), MASK).errors).toEqual([]);
  });

  it('reports a duplicated code, an unknown type and a bad nature', () => {
    const { errors } = validateChartRows(rows(['1', 'ACTIVO'], ['1', 'Otra'], ['2', 'PASIVO', 'Cosa'], ['3', 'PATRIMONIO', '', 'Neutra']), MASK);
    expect(errors).toEqual([
      { row: 3, field: 'code', code: 'ACCOUNT_CODE_DUPLICATED_IN_FILE' },
      { row: 4, field: 'type', code: 'ACCOUNT_TYPE_UNKNOWN' },
      { row: 5, field: 'nature', code: 'ACCOUNT_NATURE_INVALID' },
    ]);
  });

  it('reports a type that contradicts the root, and more levels than the mask', () => {
    const { errors } = validateChartRows(
      rows(['1', 'ACTIVO'], ['2', 'PASIVO', 'Activo'], ['1.1', 'X'], ['1.1.1', 'X'], ['1.1.1.01', 'X'], ['1.1.1.01.001', 'X'], ['1.1.1.01.001.001', 'X']),
      MASK,
    );
    expect(errors).toEqual([
      { row: 3, field: 'type', code: 'ACCOUNT_TYPE_MISMATCH' },
      { row: 8, field: 'code', code: 'ACCOUNT_LEVEL_EXCEEDED' },
    ]);
  });

  it('reports a missing parent and drops its descendants', () => {
    const { accounts, errors } = validateChartRows(rows(['1', 'ACTIVO'], ['1.1.1', 'Sin padre'], ['1.1.1.01', 'Hijo']), MASK);
    expect(accounts.map((a) => a.code)).toEqual(['1']);
    expect(errors).toEqual([
      { row: 3, field: 'code', code: 'ACCOUNT_PARENT_NOT_FOUND' },
      { row: 4, field: 'code', code: 'ACCOUNT_PARENT_NOT_FOUND' },
    ]);
  });

  it('requires a name, a valid currency and flags', () => {
    const { errors } = validateChartRows(rows(['1', ''], ['2', 'PASIVO', '', '', 'EUR', 'quizá']), MASK);
    expect(errors.map((e) => e.code)).toEqual(['ACCOUNT_NAME_REQUIRED', 'ACCOUNT_CURRENCY_INVALID', 'ACCOUNT_FLAG_INVALID']);
  });

  it('reads flags and headers', () => {
    expect(parseFlag('Sí')).toBe(true);
    expect(parseFlag('')).toBe(false);
    expect(parseFlag('tal vez')).toBeNull();
    expect(isChartHeaderRow(['Código', 'Nombre'])).toBe(true);
    expect(isChartHeaderRow(['1', 'ACTIVO'])).toBe(false);
  });
});
