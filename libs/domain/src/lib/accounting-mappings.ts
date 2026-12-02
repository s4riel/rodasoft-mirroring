/** The posting roles of the accounting setup (HU-CON-09): what each automatic entry needs to know which account to use. */

export const ACCOUNT_MAPPING_GROUPS = ['SALES', 'TAXES', 'CASH_AND_BANKS', 'INVENTORY_AND_PURCHASES', 'RESULTS'] as const;
export type AccountMappingGroup = (typeof ACCOUNT_MAPPING_GROUPS)[number];

export const ACCOUNT_MAPPING_GROUP_LABELS: Record<AccountMappingGroup, string> = {
  SALES: 'Ventas',
  TAXES: 'Impuestos',
  CASH_AND_BANKS: 'Caja y bancos',
  INVENTORY_AND_PURCHASES: 'Inventario y compras',
  RESULTS: 'Resultados',
};

export interface AccountMappingRole {
  role: string;
  group: AccountMappingGroup;
  /** Spanish label (UI content). */
  label: string;
}

/** Static roles. A role is `<area>.<name>`; the dynamic ones (`cash.register:<id>`, `bank:<id>`) are listed per record. */
export const ACCOUNT_MAPPING_ROLES: readonly AccountMappingRole[] = [
  { role: 'sales.revenue', group: 'SALES', label: 'Ventas de mercaderías' },
  { role: 'sales.services', group: 'SALES', label: 'Ventas de servicios' },
  { role: 'sales.discounts', group: 'SALES', label: 'Descuentos sobre ventas' },
  { role: 'sales.returns', group: 'SALES', label: 'Devoluciones sobre ventas' },
  { role: 'ar.customers', group: 'SALES', label: 'Cuentas por cobrar clientes' },
  { role: 'customer.advances', group: 'SALES', label: 'Anticipos de clientes' },
  { role: 'customer.store-credit', group: 'SALES', label: 'Saldo a favor de clientes' },
  { role: 'vat.debit', group: 'TAXES', label: 'Débito fiscal IVA' },
  { role: 'vat.credit', group: 'TAXES', label: 'Crédito fiscal IVA' },
  { role: 'it.expense', group: 'TAXES', label: 'Gasto IT' },
  { role: 'it.payable', group: 'TAXES', label: 'IT por pagar' },
  { role: 'iue.expense', group: 'TAXES', label: 'Gasto IUE' },
  { role: 'iue.payable', group: 'TAXES', label: 'IUE por pagar' },
  { role: 'iue.receivable', group: 'TAXES', label: 'IUE por compensar' },
  { role: 'withholdings.payable', group: 'TAXES', label: 'Retenciones por pagar' },
  { role: 'cash.default', group: 'CASH_AND_BANKS', label: 'Caja por defecto' },
  { role: 'bank.bob', group: 'CASH_AND_BANKS', label: 'Bancos moneda nacional' },
  { role: 'bank.usd', group: 'CASH_AND_BANKS', label: 'Bancos moneda extranjera' },
  { role: 'bank.charges', group: 'CASH_AND_BANKS', label: 'Comisiones bancarias' },
  { role: 'itf.expense', group: 'CASH_AND_BANKS', label: 'ITF' },
  { role: 'cash.shortage', group: 'CASH_AND_BANKS', label: 'Faltante de caja' },
  { role: 'cash.surplus', group: 'CASH_AND_BANKS', label: 'Sobrante de caja' },
  { role: 'inventory', group: 'INVENTORY_AND_PURCHASES', label: 'Inventario de mercaderías' },
  { role: 'cogs', group: 'INVENTORY_AND_PURCHASES', label: 'Costo de ventas' },
  { role: 'grni', group: 'INVENTORY_AND_PURCHASES', label: 'Mercadería recibida no facturada' },
  { role: 'imports.in-transit', group: 'INVENTORY_AND_PURCHASES', label: 'Importaciones en tránsito' },
  { role: 'ap.suppliers', group: 'INVENTORY_AND_PURCHASES', label: 'Proveedores' },
  { role: 'suppliers.advances', group: 'INVENTORY_AND_PURCHASES', label: 'Anticipos a proveedores' },
  { role: 'expenses.default', group: 'RESULTS', label: 'Gastos varios' },
  { role: 'depreciation.expense', group: 'RESULTS', label: 'Depreciación' },
  { role: 'fx.gain', group: 'RESULTS', label: 'Diferencia de cambio (ganancia)' },
  { role: 'fx.loss', group: 'RESULTS', label: 'Diferencia de cambio (pérdida)' },
  { role: 'results.accumulated', group: 'RESULTS', label: 'Resultados acumulados' },
  { role: 'results.year', group: 'RESULTS', label: 'Resultados de la gestión' },
];

export const CASH_REGISTER_ROLE_PREFIX = 'cash.register:';
export const PAYMENT_ACCOUNT_ROLE_PREFIX = 'bank:';

export const cashRegisterRole = (registerId: string): string => `${CASH_REGISTER_ROLE_PREFIX}${registerId}`;
export const paymentAccountRole = (paymentAccountId: string): string => `${PAYMENT_ACCOUNT_ROLE_PREFIX}${paymentAccountId}`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isStaticMappingRole(role: string): boolean {
  return ACCOUNT_MAPPING_ROLES.some((entry) => entry.role === role);
}

/** A static role, or a per-record role with a well-formed id. */
export function isKnownMappingRole(role: string): boolean {
  if (isStaticMappingRole(role)) return true;
  if (role.startsWith(CASH_REGISTER_ROLE_PREFIX)) return UUID.test(role.slice(CASH_REGISTER_ROLE_PREFIX.length));
  if (role.startsWith(PAYMENT_ACCOUNT_ROLE_PREFIX)) return UUID.test(role.slice(PAYMENT_ACCOUNT_ROLE_PREFIX.length));
  return false;
}
