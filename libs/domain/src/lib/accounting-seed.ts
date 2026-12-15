/**
 * The standard Bolivian commercial chart of accounts every company starts with (HU-CON-07) and the account each posting role points to by default
 * (HU-CON-09). Pure data, proposed for the accountant to confirm: an import replaces it while the company has no posted entry.
 * Names are display content in Spanish; codes follow the mask `[1, 1, 1, 2, 3]`.
 */
import { type AccountNature, type AccountType, type CashFlowClass, type StatementSection, accountNature, accountTypeOfRoot, parentCodeOf } from './accounting-chart';

export interface SeedAccount {
  code: string;
  name: string;
  type: AccountType;
  nature: AccountNature;
  /** A leaf; computed from the tree, never typed. */
  postable: boolean;
  requiresParty: boolean;
  requiresCostCenter: boolean;
  cashFlowClass: CashFlowClass | null;
  /** The income statement block of a level-2 group of income and expenses; its descendants inherit it. */
  statementSection: StatementSection | null;
  currency: 'BOB' | 'USD';
}

interface Flags {
  /** Contra account: its nature is the opposite of its type's. */
  contra?: true;
  party?: true;
  cashFlow?: CashFlowClass;
  currency?: 'USD';
}

/** The income statement block of the level-2 groups of income and expenses (HU-CON-20). */
const STATEMENT_SECTIONS_BY_GROUP: Readonly<Record<string, StatementSection>> = {
  '4.1': 'SALES',
  '4.2': 'SALES_DEDUCTIONS',
  '4.3': 'OTHER_INCOME',
  '5.1': 'COST_OF_SALES',
  '5.2': 'OPERATING_EXPENSE',
  '5.3': 'OPERATING_EXPENSE',
  '5.4': 'FINANCIAL_EXPENSE',
  '5.5': 'INCOME_TAX',
};

/** `[code, name, flags?]`, parents before children. */
type Entry = readonly [string, string, Flags?];

const ENTRIES: readonly Entry[] = [
  ['1', 'ACTIVO'],
  ['1.1', 'Activo corriente'],
  ['1.1.1', 'Disponible'],
  ['1.1.1.01', 'Caja', { cashFlow: 'CASH' }],
  ['1.1.1.02', 'Caja chica', { cashFlow: 'CASH' }],
  ['1.1.1.03', 'Bancos moneda nacional', { cashFlow: 'CASH' }],
  ['1.1.1.04', 'Bancos moneda extranjera', { cashFlow: 'CASH', currency: 'USD' }],
  ['1.1.2', 'Exigible'],
  ['1.1.2.01', 'Cuentas por cobrar clientes', { party: true, cashFlow: 'OPERATING' }],
  ['1.1.2.02', 'Anticipos a proveedores', { party: true, cashFlow: 'OPERATING' }],
  ['1.1.2.03', 'Crédito fiscal IVA', { cashFlow: 'OPERATING' }],
  ['1.1.2.04', 'IUE por compensar', { cashFlow: 'OPERATING' }],
  ['1.1.2.05', 'Otras cuentas por cobrar', { party: true, cashFlow: 'OPERATING' }],
  ['1.1.2.06', 'Cuentas por cobrar al personal', { party: true, cashFlow: 'OPERATING' }],
  ['1.1.3', 'Realizable'],
  ['1.1.3.01', 'Inventario de mercaderías', { cashFlow: 'OPERATING' }],
  ['1.1.3.02', 'Importaciones en tránsito', { cashFlow: 'OPERATING' }],
  ['1.1.4', 'Gastos pagados por anticipado'],
  ['1.1.4.01', 'Seguros pagados por anticipado', { cashFlow: 'OPERATING' }],
  ['1.1.4.02', 'Alquileres pagados por anticipado', { cashFlow: 'OPERATING' }],
  ['1.1.4.03', 'Otros gastos pagados por anticipado', { cashFlow: 'OPERATING' }],
  ['1.2', 'Activo no corriente'],
  ['1.2.1', 'Activo fijo'],
  ['1.2.1.01', 'Terrenos', { cashFlow: 'INVESTING' }],
  ['1.2.1.02', 'Edificaciones', { cashFlow: 'INVESTING' }],
  ['1.2.1.03', 'Muebles y enseres', { cashFlow: 'INVESTING' }],
  ['1.2.1.04', 'Equipos de computación', { cashFlow: 'INVESTING' }],
  ['1.2.1.05', 'Vehículos', { cashFlow: 'INVESTING' }],
  ['1.2.1.06', 'Maquinaria', { cashFlow: 'INVESTING' }],
  ['1.2.1.07', 'Herramientas', { cashFlow: 'INVESTING' }],
  ['1.2.2', 'Depreciación acumulada'],
  ['1.2.2.02', 'Depreciación acumulada de edificaciones', { contra: true }],
  ['1.2.2.03', 'Depreciación acumulada de muebles y enseres', { contra: true }],
  ['1.2.2.04', 'Depreciación acumulada de equipos de computación', { contra: true }],
  ['1.2.2.05', 'Depreciación acumulada de vehículos', { contra: true }],
  ['1.2.2.06', 'Depreciación acumulada de maquinaria', { contra: true }],
  ['1.2.2.07', 'Depreciación acumulada de herramientas', { contra: true }],
  ['1.2.3', 'Intangibles'],
  ['1.2.3.01', 'Software y licencias', { cashFlow: 'INVESTING' }],
  ['1.2.3.02', 'Amortización acumulada de intangibles', { contra: true }],
  ['2', 'PASIVO'],
  ['2.1', 'Pasivo corriente'],
  ['2.1.1', 'Proveedores'],
  ['2.1.1.01', 'Proveedores nacionales', { party: true, cashFlow: 'OPERATING' }],
  ['2.1.1.02', 'Proveedores del exterior', { party: true, cashFlow: 'OPERATING' }],
  ['2.1.2', 'Obligaciones fiscales'],
  ['2.1.2.01', 'Débito fiscal IVA', { cashFlow: 'OPERATING' }],
  ['2.1.2.02', 'IT por pagar', { cashFlow: 'OPERATING' }],
  ['2.1.2.03', 'IUE por pagar', { cashFlow: 'OPERATING' }],
  ['2.1.2.04', 'Retenciones por pagar', { cashFlow: 'OPERATING' }],
  ['2.1.2.05', 'RC-IVA por pagar', { cashFlow: 'OPERATING' }],
  ['2.1.2.06', 'IVA por pagar', { cashFlow: 'OPERATING' }],
  ['2.1.3', 'Obligaciones sociales'],
  ['2.1.3.01', 'Sueldos por pagar', { party: true, cashFlow: 'OPERATING' }],
  ['2.1.3.02', 'Aportes a la Gestora por pagar', { cashFlow: 'OPERATING' }],
  ['2.1.3.03', 'Caja Nacional de Salud por pagar', { cashFlow: 'OPERATING' }],
  ['2.1.3.04', 'Provivienda por pagar', { cashFlow: 'OPERATING' }],
  ['2.1.3.05', 'Aguinaldo por pagar', { cashFlow: 'OPERATING' }],
  ['2.1.4', 'Anticipos y saldos a favor de clientes'],
  ['2.1.4.01', 'Anticipos de clientes', { party: true, cashFlow: 'OPERATING' }],
  ['2.1.4.02', 'Saldo a favor de clientes', { party: true, cashFlow: 'OPERATING' }],
  ['2.1.5', 'Mercadería recibida no facturada'],
  ['2.1.5.01', 'Mercadería recibida no facturada', { cashFlow: 'OPERATING' }],
  ['2.1.6', 'Préstamos bancarios a corto plazo'],
  ['2.1.6.01', 'Préstamos bancarios a corto plazo', { cashFlow: 'FINANCING' }],
  ['2.2', 'Pasivo no corriente'],
  ['2.2.1', 'Previsiones'],
  ['2.2.1.01', 'Previsión para indemnizaciones', { cashFlow: 'OPERATING' }],
  ['2.2.2', 'Préstamos bancarios a largo plazo'],
  ['2.2.2.01', 'Préstamos bancarios a largo plazo', { cashFlow: 'FINANCING' }],
  ['3', 'PATRIMONIO'],
  ['3.1', 'Capital y reservas'],
  ['3.1.1', 'Capital'],
  ['3.1.1.01', 'Capital social', { cashFlow: 'FINANCING' }],
  ['3.1.2', 'Reservas y ajustes'],
  ['3.1.2.01', 'Reserva legal'],
  ['3.1.2.02', 'Ajuste de capital'],
  ['3.1.2.03', 'Ajuste de reservas patrimoniales'],
  ['3.2', 'Resultados'],
  ['3.2.1', 'Resultados acumulados'],
  ['3.2.1.01', 'Resultados acumulados'],
  ['3.2.2', 'Resultados de la gestión'],
  ['3.2.2.01', 'Resultados de la gestión'],
  ['4', 'INGRESOS'],
  ['4.1', 'Ventas'],
  ['4.1.1', 'Ventas de mercaderías'],
  ['4.1.1.01', 'Ventas de mercaderías', { cashFlow: 'OPERATING' }],
  ['4.1.2', 'Ventas de servicios'],
  ['4.1.2.01', 'Ventas de servicios', { cashFlow: 'OPERATING' }],
  ['4.2', 'Descuentos y devoluciones sobre ventas'],
  ['4.2.1', 'Descuentos y devoluciones'],
  ['4.2.1.01', 'Descuentos sobre ventas', { contra: true, cashFlow: 'OPERATING' }],
  ['4.2.1.02', 'Devoluciones sobre ventas', { contra: true, cashFlow: 'OPERATING' }],
  ['4.3', 'Otros ingresos'],
  ['4.3.1', 'Otros ingresos operativos'],
  ['4.3.1.01', 'Sobrante de caja', { cashFlow: 'OPERATING' }],
  ['4.3.1.02', 'Otros ingresos', { cashFlow: 'OPERATING' }],
  ['4.3.1.03', 'Ganancia en venta de activos fijos', { cashFlow: 'INVESTING' }],
  ['4.3.2', 'Ingresos financieros'],
  ['4.3.2.01', 'Intereses ganados', { cashFlow: 'OPERATING' }],
  ['4.3.2.02', 'Diferencia de cambio (ganancia)', { cashFlow: 'OPERATING' }],
  ['4.3.3', 'Ajustes por inflación'],
  ['4.3.3.01', 'Ajuste por inflación y tenencia de bienes (AITB)'],
  ['5', 'COSTOS Y GASTOS'],
  ['5.1', 'Costo de ventas'],
  ['5.1.1', 'Costo de mercaderías vendidas'],
  ['5.1.1.01', 'Costo de mercaderías vendidas', { cashFlow: 'OPERATING' }],
  ['5.2', 'Gastos de administración'],
  ['5.2.1', 'Gastos de personal'],
  ['5.2.1.01', 'Sueldos y salarios', { cashFlow: 'OPERATING' }],
  ['5.2.1.02', 'Cargas sociales', { cashFlow: 'OPERATING' }],
  ['5.2.1.03', 'Aguinaldos', { cashFlow: 'OPERATING' }],
  ['5.2.1.04', 'Indemnizaciones', { cashFlow: 'OPERATING' }],
  ['5.2.2', 'Gastos generales'],
  ['5.2.2.01', 'Alquileres', { cashFlow: 'OPERATING' }],
  ['5.2.2.02', 'Servicios básicos', { cashFlow: 'OPERATING' }],
  ['5.2.2.03', 'Material de oficina', { cashFlow: 'OPERATING' }],
  ['5.2.2.04', 'Honorarios profesionales', { cashFlow: 'OPERATING' }],
  ['5.2.2.05', 'Seguros', { cashFlow: 'OPERATING' }],
  ['5.2.2.06', 'Gastos varios', { cashFlow: 'OPERATING' }],
  ['5.2.2.07', 'Pérdida en baja de activos fijos', { cashFlow: 'INVESTING' }],
  ['5.2.3', 'Depreciaciones y amortizaciones'],
  ['5.2.3.01', 'Depreciación de activos fijos'],
  ['5.2.3.02', 'Amortización de intangibles'],
  ['5.2.4', 'Impuestos'],
  ['5.2.4.01', 'Impuesto a las transacciones (IT)', { cashFlow: 'OPERATING' }],
  ['5.2.4.02', 'Otros impuestos y patentes', { cashFlow: 'OPERATING' }],
  ['5.2.4.03', 'Impuestos asumidos por retenciones', { cashFlow: 'OPERATING' }],
  ['5.3', 'Gastos de comercialización'],
  ['5.3.1', 'Gastos de comercialización'],
  ['5.3.1.01', 'Publicidad y promoción', { cashFlow: 'OPERATING' }],
  ['5.3.1.02', 'Fletes y transporte', { cashFlow: 'OPERATING' }],
  ['5.3.1.03', 'Comisiones de venta', { cashFlow: 'OPERATING' }],
  ['5.4', 'Gastos financieros'],
  ['5.4.1', 'Gastos financieros'],
  ['5.4.1.01', 'Comisiones bancarias', { cashFlow: 'OPERATING' }],
  ['5.4.1.02', 'Impuesto a las transacciones financieras (ITF)', { cashFlow: 'OPERATING' }],
  ['5.4.1.03', 'Intereses', { cashFlow: 'FINANCING' }],
  ['5.4.1.04', 'Diferencia de cambio (pérdida)', { cashFlow: 'OPERATING' }],
  ['5.4.1.05', 'Faltante de caja', { cashFlow: 'OPERATING' }],
  ['5.5', 'Impuesto sobre las utilidades'],
  ['5.5.1', 'IUE'],
  ['5.5.1.01', 'Impuesto sobre las utilidades de las empresas (IUE)', { cashFlow: 'OPERATING' }],
];

function build(): SeedAccount[] {
  const parents = new Set(ENTRIES.map(([code]) => parentCodeOf(code)).filter((code): code is string => code !== null));
  return ENTRIES.map(([code, name, flags = {}]) => {
    const type = accountTypeOfRoot(code) as AccountType;
    const natural = accountNature(type);
    return {
      code,
      name,
      type,
      nature: flags.contra ? (natural === 'DEBIT' ? 'CREDIT' : 'DEBIT') : natural,
      postable: !parents.has(code),
      requiresParty: flags.party === true,
      requiresCostCenter: false,
      cashFlowClass: flags.cashFlow ?? null,
      statementSection: STATEMENT_SECTIONS_BY_GROUP[code] ?? null,
      currency: flags.currency ?? 'BOB',
    };
  });
}

export const BOLIVIAN_CHART_OF_ACCOUNTS: readonly SeedAccount[] = build();

/** The account each static posting role points to until the accountant changes it (role → code). Cash registers and banks are mapped per record. */
export const DEFAULT_ACCOUNT_MAPPINGS: Readonly<Record<string, string>> = {
  'sales.revenue': '4.1.1.01',
  'sales.services': '4.1.2.01',
  'sales.discounts': '4.2.1.01',
  'sales.returns': '4.2.1.02',
  'sales.receipts.qr': '1.1.1.03',
  'sales.receipts.card': '1.1.1.03',
  'sales.receipts.transfer': '1.1.1.03',
  'income.other': '4.3.1.02',
  'vat.debit': '2.1.2.01',
  'vat.credit': '1.1.2.03',
  'it.expense': '5.2.4.01',
  'it.payable': '2.1.2.02',
  'iue.expense': '5.5.1.01',
  'iue.payable': '2.1.2.03',
  'iue.receivable': '1.1.2.04',
  'withholdings.payable': '2.1.2.04',
  'vat.payable': '2.1.2.06',
  'withholdings.assumed': '5.2.4.03',
  'iue.compensation': '5.5.1.01',
  'cash.default': '1.1.1.01',
  'bank.bob': '1.1.1.03',
  'bank.usd': '1.1.1.04',
  'bank.charges': '5.4.1.01',
  'itf.expense': '5.4.1.02',
  'bank.interest': '4.3.2.01',
  'cash.shortage': '5.4.1.05',
  'cash.surplus': '4.3.1.01',
  'ar.customers': '1.1.2.01',
  'ap.suppliers': '2.1.1.01',
  'suppliers.advances': '1.1.2.02',
  'customer.advances': '2.1.4.01',
  'customer.store-credit': '2.1.4.02',
  inventory: '1.1.3.01',
  cogs: '5.1.1.01',
  grni: '2.1.5.01',
  'imports.in-transit': '1.1.3.02',
  'expenses.default': '5.2.2.06',
  'depreciation.expense': '5.2.3.01',
  'assets.disposal-gain': '4.3.1.03',
  'assets.disposal-loss': '5.2.2.07',
  'fx.gain': '4.3.2.02',
  'fx.loss': '5.4.1.04',
  'results.accumulated': '3.2.1.01',
  'results.year': '3.2.2.01',
  'inflation.aitb': '4.3.3.01',
};
