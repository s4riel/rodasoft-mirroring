/**
 * Excel import and export of the chart of accounts (HU-CON-07): the columns of the template and the row-by-row validation, shared by the API and
 * the tests. A file replaces the whole chart, so every parent must be in the file itself.
 */
import {
  ACCOUNT_NATURES,
  ACCOUNT_NATURE_LABELS,
  ACCOUNT_NAME_MAX,
  ACCOUNT_TYPES,
  ACCOUNT_TYPE_LABELS,
  CASH_FLOW_CLASSES,
  CASH_FLOW_CLASS_LABELS,
  STATEMENT_SECTIONS,
  STATEMENT_SECTION_LABELS,
  accountNature,
  accountTypeOfRoot,
  parentCodeOf,
  validateAccountCode,
  type AccountNature,
  type AccountType,
  type CashFlowClass,
  type StatementSection,
} from './accounting-chart';

/** Spanish headers of the template and of the export, in column order (UI content). */
export const CHART_IMPORT_COLUMNS = ['Código', 'Nombre', 'Tipo', 'Naturaleza', 'Moneda', 'Exige tercero', 'Exige centro de costo', 'Flujo de efectivo', 'Estado', 'Sección del estado de resultados'] as const;
/** The labels of the "Estado" column. An empty cell means active. */
export const CHART_STATUS_LABELS = { ACTIVE: 'Activa', INACTIVE: 'Inactiva' } as const;
export const CHART_IMPORT_MAX_ROWS = 5000;

export type ChartImportErrorCode =
  | 'ACCOUNT_CODE_INVALID'
  | 'ACCOUNT_LEVEL_EXCEEDED'
  | 'ACCOUNT_CODE_DUPLICATED_IN_FILE'
  | 'ACCOUNT_PARENT_NOT_FOUND'
  | 'ACCOUNT_NAME_REQUIRED'
  | 'ACCOUNT_NAME_TOO_LONG'
  | 'ACCOUNT_TYPE_UNKNOWN'
  | 'ACCOUNT_TYPE_MISMATCH'
  | 'ACCOUNT_NATURE_INVALID'
  | 'ACCOUNT_CURRENCY_INVALID'
  | 'ACCOUNT_FLAG_INVALID'
  | 'ACCOUNT_CASH_FLOW_INVALID'
  | 'ACCOUNT_STATUS_INVALID'
  | 'ACCOUNT_STATEMENT_SECTION_INVALID'
  | 'ACCOUNT_PARENT_INACTIVE';

export interface ChartImportError {
  /** 1-based row of the file (the header is row 1). */
  row: number;
  field: 'code' | 'name' | 'type' | 'nature' | 'currency' | 'requiresParty' | 'requiresCostCenter' | 'cashFlowClass' | 'status' | 'statementSection';
  code: ChartImportErrorCode;
}

/** A row as read from the file: every cell is text. */
export interface ChartImportRawRow {
  row: number;
  cells: readonly string[];
}

export interface ChartImportAccount {
  row: number;
  code: string;
  name: string;
  level: number;
  parentCode: string | null;
  type: AccountType;
  nature: AccountNature;
  /** A leaf of the file. */
  postable: boolean;
  currency: 'BOB' | 'USD';
  requiresParty: boolean;
  requiresCostCenter: boolean;
  cashFlowClass: CashFlowClass | null;
  statementSection: StatementSection | null;
  status: 'ACTIVE' | 'INACTIVE';
}

const normalize = (text: string): string =>
  text
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

function lookup<T extends string>(text: string, values: readonly T[], labels: Record<T, string>): T | null {
  const wanted = normalize(text);
  return values.find((value) => normalize(value) === wanted || normalize(labels[value]) === wanted) ?? null;
}

/** "Sí", "si", "yes", "true", "1", "x" → true; "No", "false", "0", empty → false; anything else is `null` (invalid). */
export function parseFlag(text: string): boolean | null {
  const value = normalize(text);
  if (['', 'no', 'false', '0', 'n'].includes(value)) return false;
  if (['si', 'yes', 'true', '1', 'x', 's', 'y'].includes(value)) return true;
  return null;
}

/** The header row, when the first row of the file has one. */
export function isChartHeaderRow(cells: readonly string[]): boolean {
  const first = normalize(cells[0] ?? '');
  return first === 'codigo' || first === 'code';
}

export interface ChartImportValidation {
  accounts: ChartImportAccount[];
  errors: ChartImportError[];
}

/** Validates the rows against the code mask: every error is reported, a row with an error is left out of `accounts`. */
export function validateChartRows(rows: readonly ChartImportRawRow[], mask: readonly number[]): ChartImportValidation {
  const errors: ChartImportError[] = [];
  const firstRowOf = new Map<string, number>();
  const candidates: ChartImportAccount[] = [];

  for (const { row, cells } of rows) {
    const fail = (field: ChartImportError['field'], code: ChartImportErrorCode) => errors.push({ row, field, code });
    const before = errors.length;
    const code = (cells[0] ?? '').trim();
    const name = (cells[1] ?? '').trim();
    const parentCode = code.includes('.') ? parentCodeOf(code) : null;

    const checked = validateAccountCode(code, parentCode, mask);
    if (!checked.ok) fail('code', checked.error);
    else if (firstRowOf.has(code)) fail('code', 'ACCOUNT_CODE_DUPLICATED_IN_FILE');
    else firstRowOf.set(code, row);

    if (name === '') fail('name', 'ACCOUNT_NAME_REQUIRED');
    else if (name.length > ACCOUNT_NAME_MAX) fail('name', 'ACCOUNT_NAME_TOO_LONG');

    // the type is inherited from the root digit; a typed one must agree with it
    const rootType = checked.ok ? accountTypeOfRoot(code) : null;
    let type: AccountType | null = rootType;
    const typeText = (cells[2] ?? '').trim();
    if (typeText !== '') {
      const typed = lookup(typeText, ACCOUNT_TYPES, ACCOUNT_TYPE_LABELS);
      if (!typed) fail('type', 'ACCOUNT_TYPE_UNKNOWN');
      else if (rootType && typed !== rootType) fail('type', 'ACCOUNT_TYPE_MISMATCH');
      else type = typed;
    } else if (checked.ok && !rootType) fail('type', 'ACCOUNT_TYPE_UNKNOWN');

    let nature: AccountNature | null = type ? accountNature(type) : null;
    const natureText = (cells[3] ?? '').trim();
    if (natureText !== '') {
      const typed = lookup(natureText, ACCOUNT_NATURES, ACCOUNT_NATURE_LABELS);
      if (!typed) fail('nature', 'ACCOUNT_NATURE_INVALID');
      else nature = typed;
    }

    const currencyText = (cells[4] ?? '').trim().toUpperCase();
    const currencyAliases: Record<string, 'BOB' | 'USD'> = { '': 'BOB', BOB: 'BOB', BS: 'BOB', USD: 'USD', $US: 'USD' };
    const currency = currencyAliases[currencyText];
    if (!currency) fail('currency', 'ACCOUNT_CURRENCY_INVALID');

    const requiresParty = parseFlag(cells[5] ?? '');
    if (requiresParty === null) fail('requiresParty', 'ACCOUNT_FLAG_INVALID');
    const requiresCostCenter = parseFlag(cells[6] ?? '');
    if (requiresCostCenter === null) fail('requiresCostCenter', 'ACCOUNT_FLAG_INVALID');

    let cashFlowClass: CashFlowClass | null = null;
    const cashFlowText = (cells[7] ?? '').trim();
    if (cashFlowText !== '') {
      cashFlowClass = lookup(cashFlowText, CASH_FLOW_CLASSES, CASH_FLOW_CLASS_LABELS);
      if (!cashFlowClass) fail('cashFlowClass', 'ACCOUNT_CASH_FLOW_INVALID');
    }

    let status: 'ACTIVE' | 'INACTIVE' | null = 'ACTIVE';
    const statusText = normalize(cells[8] ?? '');
    if (statusText !== '') {
      const typed = (['ACTIVE', 'INACTIVE'] as const).find((value) => normalize(value) === statusText || normalize(CHART_STATUS_LABELS[value]) === statusText);
      status = typed ?? null;
      if (!typed) fail('status', 'ACCOUNT_STATUS_INVALID');
    }

    let statementSection: StatementSection | null = null;
    const sectionText = (cells[9] ?? '').trim();
    if (sectionText !== '') {
      statementSection = lookup(sectionText, STATEMENT_SECTIONS, STATEMENT_SECTION_LABELS);
      if (!statementSection) fail('statementSection', 'ACCOUNT_STATEMENT_SECTION_INVALID');
    }

    if (errors.length === before && checked.ok && type && nature && currency && requiresParty !== null && requiresCostCenter !== null && status) {
      candidates.push({ row, code, name, level: checked.level, parentCode, type, nature, postable: true, currency, requiresParty, requiresCostCenter, cashFlowClass, statementSection, status });
    }
  }

  // every parent must be a row of the file that is itself valid
  const codes = new Set(candidates.map((account) => account.code));
  const valid: ChartImportAccount[] = [];
  for (const account of candidates) {
    if (account.parentCode !== null && !codes.has(account.parentCode)) {
      errors.push({ row: account.row, field: 'code', code: 'ACCOUNT_PARENT_NOT_FOUND' });
    } else {
      valid.push(account);
    }
  }
  // a row whose parent was dropped for a missing parent is dropped as well, so no orphan reaches the database
  let changed = true;
  while (changed) {
    changed = false;
    const kept = new Set(valid.map((account) => account.code));
    for (let i = valid.length - 1; i >= 0; i--) {
      const parent = valid[i]?.parentCode;
      if (parent && !kept.has(parent)) {
        errors.push({ row: (valid[i] as ChartImportAccount).row, field: 'code', code: 'ACCOUNT_PARENT_NOT_FOUND' });
        valid.splice(i, 1);
        changed = true;
      }
    }
  }

  // an active account cannot hang from an inactive one (the same rule as activating or creating one by hand)
  const statusOf = new Map(valid.map((account) => [account.code, account.status]));
  const consistent = valid.filter((account) => {
    if (account.status === 'ACTIVE' && account.parentCode !== null && statusOf.get(account.parentCode) === 'INACTIVE') {
      errors.push({ row: account.row, field: 'status', code: 'ACCOUNT_PARENT_INACTIVE' });
      return false;
    }
    return true;
  });
  valid.splice(0, valid.length, ...consistent);

  const parents = new Set(valid.map((account) => account.parentCode).filter((code): code is string => code !== null));
  const accounts = valid.map((account) => ({ ...account, postable: !parents.has(account.code) }));
  errors.sort((a, b) => a.row - b.row);
  return { accounts, errors };
}
