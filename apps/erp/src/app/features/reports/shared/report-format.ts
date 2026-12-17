import type { ReportColumn, ReportColumnKind } from '@rodasoft/domain';
import type { DocTableCell, DocTableColumn } from '@rodasoft/ui';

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
};

export function formatKpi(unit: string, value: string): string {
  if (unit === 'BOB') return formatMoney(value);
  if (unit === 'percent') return `${formatNumber(value)} %`;
  if (unit === 'days') return `${formatNumber(value)} d`;
  return formatNumber(value);
}
