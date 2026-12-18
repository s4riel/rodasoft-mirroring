import type { Permission } from '@rodasoft/domain';
import type { SelectOption } from '@rodasoft/ui';

/** A filter of one report besides range and branch: sent as a query parameter of the same name. */
export interface ReportFilterDef {
  key: string;
  label: string;
  options: readonly SelectOption<string>[];
  /** Initial value; `''` = "Todos" (not sent). */
  initial: string;
  /** Allows going back to "Todos". */
  clearable?: boolean;
}

/** What the generic table page needs to draw one report; it travels in the route `data`. */
export interface ReportDef {
  /** `<area>/<report>` under `/reports`, the API path. */
  path: string;
  /** Tab label of the area's sub-navigation. */
  label: string;
  /** Heading of the report. */
  title: string;
  /** One line under the heading saying what the figures are. */
  description?: string;
  filters?: readonly ReportFilterDef[];
  /** The report compares with the previous period when asked. */
  compare?: boolean;
  /** A bar chart of the rows (`label` column → `value` column), or of the points of a series of the result when `series` is set. */
  chart?: { label: string; value: string; previous?: string; subject: string; series?: string };
  /** A line chart of one series of the result (the net cash flow per period). */
  line?: { series: string; subject: string };
  emptyTitle: string;
  /** Print route of the report (daily report). */
  printRoute?: string;
  /** The report covers one business day: it opens on today. */
  singleDay?: boolean;
  /** A picture of today (balances, open orders): the range does not filter it, so the picker is not shown. */
  snapshot?: boolean;
  /** The tab shows only to whoever also holds this permission (gross profit needs `inventory.costs.view`). */
  requires?: Permission;
}

const option = (value: string, label: string): SelectOption<string> => ({ value, label });

export const SALES_GROUP_OPTIONS = [option('branch', 'Sucursal'), option('seller', 'Vendedor'), option('product', 'Producto'), option('brand', 'Marca'), option('sector', 'Rubro'), option('customer', 'Cliente')];
const ORIGIN: ReportFilterDef = { key: 'origin', label: 'Origen', options: [option('POS', 'Punto de venta'), option('ORDER', 'Pedidos')], initial: '', clearable: true };

export const INVENTORY_GROUP_OPTIONS = [option('warehouse', 'Almacén'), option('product', 'Producto'), option('category', 'Categoría'), option('brand', 'Marca')];

export const SALES_REPORTS: readonly ReportDef[] = [
  {
    path: 'sales/summary',
    label: 'Resumen',
    title: 'Ventas netas',
    description: 'Ventas menos devoluciones y anulaciones, agrupadas como elijas.',
    compare: true,
    filters: [{ key: 'groupBy', label: 'Agrupar por', options: SALES_GROUP_OPTIONS, initial: 'branch' }, ORIGIN],
    chart: { label: 'name', value: 'net', previous: 'previous', subject: 'Ventas netas' },
    emptyTitle: 'No hay ventas en este rango',
  },
  { path: 'sales/payment-methods', label: 'Medios de pago', title: 'Ventas por medio de pago', description: 'Cuánto entró en efectivo, por medios digitales y a crédito.', filters: [ORIGIN], emptyTitle: 'No hay cobros en este rango' },
  { path: 'sales/branch-month', label: 'Sucursal vs. mes anterior', title: 'Sucursales contra el mes anterior', description: 'La venta de cada sucursal frente a los mismos días del mes anterior.', filters: [ORIGIN], chart: { label: 'branch', value: 'current', previous: 'previous', subject: 'Ventas por sucursal' }, emptyTitle: 'No hay ventas en este rango' },
  { path: 'sales/daily', label: 'Reporte diario', title: 'Reporte diario de ventas', description: 'Las ventas de un día con su medio de pago, listas para imprimir al cierre de caja.', filters: [ORIGIN], emptyTitle: 'No hay ventas en este día', printRoute: '/reports/sales/daily/print', singleDay: true },
];

export const INVENTORY_REPORTS: readonly ReportDef[] = [
  { path: 'inventory/valuation', label: 'Stock valorizado', title: 'Stock valorizado', description: 'El stock disponible a costo promedio, por almacén, categoría, marca o producto.', chart: { label: 'name', value: 'value', subject: 'Dónde está el valor del stock' }, filters: [{ key: 'groupBy', label: 'Agrupar por', options: INVENTORY_GROUP_OPTIONS, initial: 'warehouse' }], emptyTitle: 'No hay stock para mostrar' },
  { path: 'inventory/turnover', label: 'Rotación', title: 'Rotación de inventario', description: 'Cuántas veces se vendió el stock promedio en el rango, y cuántos días de inventario quedan.', emptyTitle: 'No hay movimientos en este rango' },
  { path: 'inventory/no-movement', label: 'Sin movimiento', title: 'Productos sin movimiento', description: 'Productos con stock que no se vendieron ni movieron en los días que elijas.', filters: [{ key: 'days', label: 'Días sin movimiento', options: [option('30', '30 días'), option('60', '60 días'), option('90', '90 días'), option('180', '180 días')], initial: '90' }], emptyTitle: 'Todos los productos tuvieron movimiento' },
  { path: 'inventory/stockouts', label: 'Quiebres', title: 'Quiebres de stock', description: 'Productos sin stock o bajo el mínimo, con lo que ya está pedido a proveedores.', emptyTitle: 'No hay productos en quiebre' },
];

export const FISCAL_REPORTS: readonly ReportDef[] = [
  { path: 'fiscal/cancelled', label: 'Facturas anuladas', title: 'Facturas anuladas', description: 'Facturas anuladas en el rango, con su motivo y quién las anuló.', emptyTitle: 'No hay facturas anuladas en este rango' },
  { path: 'fiscal/unissued', label: 'No emitidas en SIAT', title: 'Facturas no emitidas en SIAT', description: 'Facturas rechazadas por el SIAT o que todavía esperan su envío.', emptyTitle: 'Todas las facturas fueron aceptadas por el SIAT' },
];

export const AGING_SIDE_OPTIONS = [option('receivables', 'Por cobrar (clientes)'), option('payables', 'Por pagar (proveedores)')];
export const CASH_FLOW_GRANULARITY_OPTIONS = [option('month', 'Mes'), option('week', 'Semana')];
export const GROSS_PROFIT_GROUP_OPTIONS = [option('month', 'Mes'), option('branch', 'Sucursal'), option('category', 'Categoría')];

export const PURCHASING_REPORTS: readonly ReportDef[] = [
  {
    path: 'purchasing/by-supplier',
    label: 'Por proveedor',
    title: 'Compras por proveedor',
    description: 'Facturas de compra registradas en el rango, en bolivianos (las de dólares con su tipo de cambio).',
    compare: true,
    chart: { label: 'name', value: 'total', previous: 'previous', subject: 'Compras por proveedor' },
    emptyTitle: 'No hay compras en este rango',
  },
  {
    path: 'purchasing/to-receive',
    label: 'Por recibir',
    title: 'Mercadería por recibir',
    description: 'Lo pedido menos lo recibido de las órdenes de compra abiertas, con su fecha de llegada esperada.',
    snapshot: true,
    emptyTitle: 'No hay mercadería pendiente de recibir',
  },
];

export const FINANCE_REPORTS: readonly ReportDef[] = [
  {
    path: 'finance/aging',
    label: 'Antigüedad CxC / CxP',
    title: 'Antigüedad de saldos',
    description: 'Lo que deben los clientes o lo que se debe a los proveedores, según los días de atraso o de antigüedad.',
    filters: [{ key: 'side', label: 'Cuentas', options: AGING_SIDE_OPTIONS, initial: 'receivables' }],
    chart: { label: 'x', value: 'y', series: 'aging', subject: 'Saldos por antigüedad' },
    snapshot: true,
    emptyTitle: 'No hay saldos pendientes',
  },
  {
    path: 'finance/cash-flow',
    label: 'Flujo de caja',
    title: 'Flujo de caja',
    description: 'Lo que entró y salió por ventas, cobranzas, pagos a proveedores, gastos de caja y banco, sin contar nada dos veces.',
    filters: [{ key: 'granularity', label: 'Agrupar por', options: CASH_FLOW_GRANULARITY_OPTIONS, initial: 'month' }],
    line: { series: 'net', subject: 'Flujo neto por período' },
    emptyTitle: 'No hubo movimientos de dinero en este rango',
  },
  {
    path: 'finance/gross-profit',
    label: 'Utilidad bruta',
    title: 'Utilidad bruta',
    description: 'Venta neta menos costo de ventas, con su margen, por mes, sucursal o categoría.',
    filters: [{ key: 'groupBy', label: 'Agrupar por', options: GROSS_PROFIT_GROUP_OPTIONS, initial: 'month' }],
    chart: { label: 'name', value: 'profit', subject: 'Utilidad bruta' },
    requires: 'inventory.costs.view',
    emptyTitle: 'No hay ventas en este rango',
  },
];
