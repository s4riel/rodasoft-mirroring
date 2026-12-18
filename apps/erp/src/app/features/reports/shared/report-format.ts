import { Decimal, type ReportColumn, type ReportColumnKind, type ReportKpi } from '@rodasoft/domain';
import type { DocTableCell, DocTableColumn, IconName, KpiAccent, KpiTrend } from '@rodasoft/ui';

const grouped = (value: string, decimals: number): string => {
  const negative = value.startsWith('-');
  const [whole = '0', fraction = ''] = value.replace('-', '').split('.');
  const digits = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const tail = decimals > 0 ? `,${fraction.padEnd(decimals, '0').slice(0, decimals)}` : '';
  return `${negative ? '-' : ''}${digits}${tail}`;
};

/** `1234.5` → `Bs 1.234,50`. */
export const formatMoney = (value: string | number): string => `Bs ${grouped(String(value), 2)}`;

/** Spanish number format (dot for thousands, comma for decimals), keeping the decimals the API sent. */
export const formatNumber = (value: string | number): string => {
  const text = String(value);
  return grouped(text, text.includes('.') ? (text.split('.')[1] ?? '').length : 0);
};

const dateTime = (value: string): string => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date);
};

const dayOnly = (value: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split('-').reverse().join('/') : dateTime(value));

/** One cell of a report table as the screen shows it. */
export function formatCell(kind: ReportColumnKind, value: string | number | null | undefined): DocTableCell {
  if (value === null || value === undefined || value === '') return '—';
  switch (kind) {
    case 'money':
      return formatMoney(value);
    case 'number':
      return formatNumber(value);
    case 'percent':
      return `${formatNumber(value)} %`;
    case 'date':
      return dayOnly(String(value));
    default:
      return String(value);
  }
}

/** The columns of the API as columns of `rs-doc-table`: numbers and money sit on the right. */
export const tableColumns = (columns: readonly ReportColumn[]): DocTableColumn[] =>
  columns.map((column, index) => ({
    key: column.key,
    label: column.label,
    type: column.kind === 'money' || column.kind === 'number' || column.kind === 'percent' ? 'number' : 'text',
    primary: index === 0,
  }));

export const tableRows = (columns: readonly ReportColumn[], rows: readonly ({ id: string } & Record<string, string | number | null>)[]) =>
  rows.map((row) => ({ id: row.id, cells: Object.fromEntries(columns.map((column) => [column.key, formatCell(column.kind, row[column.key])])) }));

export const tableTotals = (columns: readonly ReportColumn[], totals: Record<string, string | number | null | undefined> | undefined): Record<string, DocTableCell> | null => {
  if (!totals) return null;
  const cells: Record<string, DocTableCell> = Object.fromEntries(columns.filter((c) => totals[c.key] !== undefined).map((c) => [c.key, formatCell(c.kind, totals[c.key])]));
  const first = columns[0];
  if (first && cells[first.key] === undefined) cells[first.key] = 'Total';
  return cells;
};

/** Spanish names of the KPIs the report endpoints send by key. */
export const KPI_LABELS: Record<string, string> = {
  'net-sales': 'Venta neta',
  'sales-count': 'Ventas',
  'average-ticket': 'Ticket promedio',
  'gross-margin': 'Margen bruto',
  delta: 'Variación',
  'delta-pct': 'Variación %',
  cash: 'Efectivo',
  digital: 'Digital',
  credit: 'Crédito',
  'stock-value': 'Stock valorizado',
  units: 'Unidades',
  items: 'Productos',
  'below-minimum': 'Bajo el mínimo',
  turnover: 'Rotación',
  'days-of-inventory': 'Días de inventario',
  'cost-of-sales': 'Costo de ventas',
  'out-of-stock': 'Sin stock',
  'unissued-rejected': 'Rechazadas por el SIAT',
  'unissued-pending': 'Pendientes de envío',
  'cancelled-count': 'Facturas anuladas',
  'cancelled-amount': 'Monto anulado',
  'unissued-count': 'No emitidas',
  'audit-events': 'Eventos',
  'immobilized-value': 'Valor inmovilizado',
  'total-purchased': 'Total comprado',
  'purchase-invoices': 'Facturas de compra',
  suppliers: 'Proveedores',
  'pending-items': 'Unidades por recibir',
  'open-orders': 'Órdenes abiertas',
  'pending-value': 'Valor por recibir',
  'receivables-total': 'Por cobrar',
  'receivables-overdue': 'Vencido por cobrar',
  debtors: 'Clientes con deuda',
  'payables-total': 'Por pagar',
  'payables-over-60': 'Por pagar a más de 60 días',
  creditors: 'Proveedores con deuda',
  'cash-inflows': 'Entradas',
  'cash-outflows': 'Salidas',
  'cash-net': 'Flujo neto',
  'gross-profit': 'Utilidad bruta',
  'gross-margin-pct': 'Margen bruto',
};

export function formatKpi(unit: string, value: string): string {
  if (unit === 'BOB') return formatMoney(value);
  if (unit === 'percent') return `${formatNumber(value)} %`;
  if (unit === 'days') return `${formatNumber(value)} d`;
  return formatNumber(value);
}

/** How a KPI card looks: its icon, and whether a figure above zero is a warning (painted red) instead of a plain count. */
interface KpiLook {
  icon: IconName;
  /** A count of problems: above zero it is a warning. */
  alert?: boolean;
  /** Going down is the good direction (costs, amounts cancelled). */
  lowerIsBetter?: boolean;
}

const KPI_LOOKS: Record<string, KpiLook> = {
  'net-sales': { icon: 'currency' },
  'sales-count': { icon: 'cart' },
  'average-ticket': { icon: 'tag' },
  'gross-margin': { icon: 'percent' },
  delta: { icon: 'arrow-diagonal' },
  'delta-pct': { icon: 'percent' },
  cash: { icon: 'wallet' },
  digital: { icon: 'qr' },
  credit: { icon: 'card' },
  'stock-value': { icon: 'warehouse' },
  units: { icon: 'package' },
  items: { icon: 'inventory' },
  'below-minimum': { icon: 'alert', alert: true },
  turnover: { icon: 'transfer' },
  'days-of-inventory': { icon: 'calendar' },
  'cost-of-sales': { icon: 'invoice', lowerIsBetter: true },
  'out-of-stock': { icon: 'alert', alert: true },
  'unissued-rejected': { icon: 'alert', alert: true },
  'unissued-pending': { icon: 'seal', alert: true },
  'cancelled-count': { icon: 'invoice', lowerIsBetter: true },
  'cancelled-amount': { icon: 'currency', lowerIsBetter: true },
  'unissued-count': { icon: 'alert', alert: true },
  'audit-events': { icon: 'eye' },
  'immobilized-value': { icon: 'warehouse', lowerIsBetter: true },
  'total-purchased': { icon: 'purchases' },
  'purchase-invoices': { icon: 'invoice' },
  suppliers: { icon: 'industry' },
  'pending-items': { icon: 'package' },
  'open-orders': { icon: 'truck' },
  'pending-value': { icon: 'currency' },
  'receivables-total': { icon: 'wallet' },
  'receivables-overdue': { icon: 'alert', alert: true },
  debtors: { icon: 'user' },
  'payables-total': { icon: 'card', lowerIsBetter: true },
  'payables-over-60': { icon: 'alert', alert: true },
  creditors: { icon: 'industry' },
  'cash-inflows': { icon: 'arrow-diagonal' },
  'cash-outflows': { icon: 'export', lowerIsBetter: true },
  'cash-net': { icon: 'currency' },
  'gross-profit': { icon: 'currency' },
  'gross-margin-pct': { icon: 'percent' },
};

/** Series colors of the cards in a row, in order: blue, aqua, orange, magenta, then yellow and green. */
const ACCENT_ORDER: readonly KpiAccent[] = [1, 3, 2, 5, 4, 6];

/** A KPI of a report, ready for `rs-kpi-card`. */
export interface KpiView {
  key: string;
  label: string;
  value: string;
  icon: IconName;
  accent: KpiAccent;
  delta: string;
  trend: KpiTrend;
}

/** "+12,4 %" from the figure and its previous value, with the direction that is good for this KPI; empty without a base to compare. */
export function kpiDelta(value: string, previous: string | undefined, lowerIsBetter = false): { delta: string; trend: KpiTrend } {
  if (previous === undefined) return { delta: '', trend: 'neutral' };
  const base = Decimal.of(previous, 6);
  if (base.isZero()) return { delta: '', trend: 'neutral' };
  const change = Decimal.of(value, 6).sub(base);
  const absBase = base.isNegative() ? base.neg() : base;
  const pct = change.mul(100, 6).div(absBase, 1);
  if (pct.isZero()) return { delta: '0,0 %', trend: 'neutral' };
  const up = !pct.isNegative();
  return { delta: `${up ? '+' : ''}${formatNumber(pct.toString())} %`, trend: up !== lowerIsBetter ? 'positive' : 'negative' };
}

/** The card of a KPI at its place in the row. */
export function kpiView(kpi: ReportKpi, index: number): KpiView {
  const look = KPI_LOOKS[kpi.key] ?? { icon: 'reports' };
  const warning = look.alert && !Decimal.of(kpi.value, 6).isZero();
  const { delta, trend } = kpiDelta(kpi.value, kpi.previous, look.lowerIsBetter);
  return {
    key: kpi.key,
    label: KPI_LABELS[kpi.key] ?? kpi.key,
    value: formatKpi(kpi.unit, kpi.value),
    icon: look.icon,
    accent: warning ? 'danger' : look.alert ? 'success' : (ACCENT_ORDER[index % ACCENT_ORDER.length] ?? 1),
    delta,
    trend,
  };
}
