/** Chart of accounts rules (HU-CON-01, 07): hierarchical codes, types, nature and the flags of an account. Pure, shared by the API and the ERP. */

export const ACCOUNT_TYPES = ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const ACCOUNT_NATURES = ['DEBIT', 'CREDIT'] as const;
export type AccountNature = (typeof ACCOUNT_NATURES)[number];

export const CASH_FLOW_CLASSES = ['OPERATING', 'INVESTING', 'FINANCING', 'CASH'] as const;
export type CashFlowClass = (typeof CASH_FLOW_CLASSES)[number];

export type AccountStatus = 'ACTIVE' | 'INACTIVE';

/** The blocks of the income statement an income or expense account can belong to (HU-CON-20). */
export const STATEMENT_SECTIONS = ['SALES', 'SALES_DEDUCTIONS', 'COST_OF_SALES', 'OPERATING_EXPENSE', 'OTHER_INCOME', 'FINANCIAL_EXPENSE', 'OTHER_EXPENSE', 'INCOME_TAX'] as const;
export type StatementSection = (typeof STATEMENT_SECTIONS)[number];
export const STATEMENT_SECTION_LABELS: Record<StatementSection, string> = {
  SALES: 'Ventas',
  SALES_DEDUCTIONS: 'Descuentos y devoluciones sobre ventas',
  COST_OF_SALES: 'Costo de ventas',
  OPERATING_EXPENSE: 'Gastos de operación',
  OTHER_INCOME: 'Otros ingresos',
  FINANCIAL_EXPENSE: 'Gastos financieros',
  OTHER_EXPENSE: 'Otros gastos',
  INCOME_TAX: 'Impuesto sobre las utilidades (IUE)',
};

/** Spanish display names (UI content). */
export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  ASSET: 'Activo',
  LIABILITY: 'Pasivo',
  EQUITY: 'Patrimonio',
  INCOME: 'Ingreso',
  EXPENSE: 'Gasto',
};
export const ACCOUNT_NATURE_LABELS: Record<AccountNature, string> = { DEBIT: 'Deudora', CREDIT: 'Acreedora' };
export const CASH_FLOW_CLASS_LABELS: Record<CashFlowClass, string> = {
  OPERATING: 'Operación',
  INVESTING: 'Inversión',
  FINANCING: 'Financiamiento',
  CASH: 'Efectivo y equivalentes',
};

/** The most levels a chart can have. */
export const ACCOUNT_MAX_LEVELS = 5;
/** Digits per level of the code, dot separated: `[1, 1, 1, 2, 3]` → `1.1.1.01.001`. */
export const DEFAULT_ACCOUNT_CODE_MASK: readonly number[] = [1, 1, 1, 2, 3];
export const ACCOUNT_NAME_MAX = 120;

/** The root digit fixes the type of the whole branch. */
const ROOT_TYPES: Record<string, AccountType> = { '1': 'ASSET', '2': 'LIABILITY', '3': 'EQUITY', '4': 'INCOME', '5': 'EXPENSE' };

export function accountTypeOfRoot(code: string): AccountType | null {
  return ROOT_TYPES[code.split('.')[0] ?? ''] ?? null;
}

/** Assets and expenses grow on the debit side, the rest on the credit side. A contra account overrides it. */
export function accountNature(type: AccountType): AccountNature {
  return type === 'ASSET' || type === 'EXPENSE' ? 'DEBIT' : 'CREDIT';
}

/** `1.1.1.01.001` → `['1', '1', '1', '01', '001']`, or `null` when it is not made of dot-separated digit groups. */
export function splitAccountCode(code: string): string[] | null {
  if (!/^\d+(\.\d+)*$/.test(code)) return null;
  return code.split('.');
}

export function accountLevel(code: string): number {
  return code.split('.').length;
}

/** The code of the parent (`1.1.1.01` → `1.1.1`), `null` for a root. */
export function parentCodeOf(code: string): string | null {
  const index = code.lastIndexOf('.');
  return index < 0 ? null : code.slice(0, index);
}

export function isDescendantCode(code: string, ancestor: string): boolean {
  return code.startsWith(`${ancestor}.`);
}

/** A mask is 1 to 5 levels of 1 to 6 digits each. */
export function isValidCodeMask(mask: unknown): mask is number[] {
  return (
    Array.isArray(mask) &&
    mask.length >= 1 &&
    mask.length <= ACCOUNT_MAX_LEVELS &&
    mask.every((digits) => typeof digits === 'number' && Number.isInteger(digits) && digits >= 1 && digits <= 6)
  );
}

/** The mask as a hint for the form: `[1, 1, 1, 2, 3]` → `9.9.9.99.999`. */
export function formatCodeMask(mask: readonly number[]): string {
  return mask.map((digits) => '9'.repeat(digits)).join('.');
}

export type AccountCodeError = 'ACCOUNT_CODE_INVALID' | 'ACCOUNT_LEVEL_EXCEEDED';

/**
 * Checks a code against the mask and its parent: made of digit groups, one group per level with the width of the mask, no more levels
 * than the mask has, and the code of the parent followed by a dot as prefix. A root (no parent) has exactly one group.
 */
export function validateAccountCode(code: string, parentCode: string | null, mask: readonly number[]): { ok: true; level: number } | { ok: false; error: AccountCodeError } {
  const parts = splitAccountCode(code);
  if (!parts) return { ok: false, error: 'ACCOUNT_CODE_INVALID' };
  if (parts.length > mask.length) return { ok: false, error: 'ACCOUNT_LEVEL_EXCEEDED' };
  if (parts.some((part, index) => part.length !== mask[index])) return { ok: false, error: 'ACCOUNT_CODE_INVALID' };
  if (parentCode === null) return parts.length === 1 ? { ok: true, level: 1 } : { ok: false, error: 'ACCOUNT_CODE_INVALID' };
  if (!isDescendantCode(code, parentCode) || parts.length !== accountLevel(parentCode) + 1) return { ok: false, error: 'ACCOUNT_CODE_INVALID' };
  return { ok: true, level: parts.length };
}

/**
 * The accounts whose code does not follow the mask (width of each group, number of levels, prefix of the parent). A parent that is not in the list
 * is treated as the root's absence, so an orphan counts as a violation. Use it before accepting a new mask and to warn about a chart that no longer fits it.
 */
export function accountsViolatingMask<T extends { id: string; code: string; parentId: string | null }>(accounts: readonly T[], mask: readonly number[]): T[] {
  const codeById = new Map(accounts.map((account) => [account.id, account.code]));
  return accounts.filter((account) => {
    const parentCode = account.parentId === null ? null : (codeById.get(account.parentId) ?? undefined);
    if (parentCode === undefined) return true;
    return !validateAccountCode(account.code, parentCode, mask).ok;
  });
}

/** Compares two account codes segment by segment (`1.2` before `1.10`). */
export function compareAccountCodes(a: string, b: string): number {
  const left = a.split('.');
  const right = b.split('.');
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    if (left[i] === undefined) return -1;
    if (right[i] === undefined) return 1;
    const diff = left[i].localeCompare(right[i], 'en', { numeric: true });
    if (diff !== 0) return diff;
  }
  return 0;
}
