import { TAX_FORM_LABELS, TAX_RETURN_STATUS_LABELS, type TaxDueState, type TaxForm, type TaxReturnBlocker, type TaxReturnStatus, type TaxReturnWarning } from '@rodasoft/domain';
import { formatAmount, type SelectOption, type Status } from '@rodasoft/ui';

/** `1234.5` as `1.234,50`; empty for no value. */
export const money = (amount: string | null | undefined): string => (amount ? formatAmount(amount) : '');

/** An amount in bolivianos: `Bs 1.234,50`. */
export const bs = (amount: string | null | undefined): string => (amount ? `Bs ${formatAmount(amount)}` : '');

const DUE_PILLS: Record<TaxDueState, { label: string; status: Status }> = {
  PAID: { label: 'Pagado', status: 'success' },
  FILED: { label: 'Presentado', status: 'info' },
  OVERDUE: { label: 'Vencido', status: 'danger' },
  DUE_SOON: { label: 'Por vencer', status: 'warning' },
  PENDING: { label: 'Pendiente', status: 'idle' },
};

export const duePill = (state: TaxDueState): { label: string; status: Status } => DUE_PILLS[state];

const STATUS_PILLS: Record<TaxReturnStatus, Status> = { DRAFT: 'idle', FILED: 'info', PAID: 'success' };

export const returnPill = (status: TaxReturnStatus): { label: string; status: Status } => ({ label: TAX_RETURN_STATUS_LABELS[status], status: STATUS_PILLS[status] });

/** The period of a return as text: `Octubre 2026`, or `Gestión 2026` for the yearly IUE. */
export const periodText = (form: TaxForm, period: string): string => {
  if (form === 'F500') return `Gestión ${period}`;
  const [year, month] = period.split('-');
  const names = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const name = names[Number(month) - 1] ?? month;
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${year}`;
};

/** "Vence en 3 días", "Venció hace 2 días"… for the calendar. */
export function dueText(days: number): string {
  if (days === 0) return 'Vence hoy';
  if (days === 1) return 'Vence mañana';
  if (days > 1) return `Vence en ${days} días`;
  if (days === -1) return 'Venció ayer';
  return `Venció hace ${-days} días`;
}

export const FORM_OPTIONS: SelectOption<string>[] = [{ value: '', label: 'Todos los formularios' }, ...(Object.entries(TAX_FORM_LABELS) as [TaxForm, string][]).map(([value, label]) => ({ value, label }))];

export const BLOCKER_TEXT: Record<TaxReturnBlocker, string> = {
  VAT_PERIOD_NOT_CLOSED: 'Cierra el período del IVA del mes antes de presentar esta declaración.',
  PREVIOUS_RETURN_NOT_FILED: 'Presenta primero el F-200 del mes anterior: su saldo a favor se arrastra a este mes.',
  IUE_PROVISION_REQUIRED: 'Genera primero la provisión del IUE de la gestión.',
  NOTHING_TO_PAY: 'La declaración no tiene nada que pagar.',
};

export const WARNING_TEXT: Record<TaxReturnWarning, string> = {
  IT_BOOKS_DIFFERENCE: 'El IT acumulado en los libros difiere del calculado sobre las ventas del mes.',
  FISCAL_YEAR_OPEN_MONTHS: 'La gestión aún tiene meses abiertos: el resultado puede cambiar.',
  IUE_BALANCE_EXPIRED: 'Queda un crédito de IUE sin compensar y ya venció el siguiente F-500.',
};

/** Labels of the figures of each form, in the order they are shown. */
export const FIGURE_LABELS: Record<string, string> = {
  fiscalDebit: 'Débito fiscal (ventas)',
  vatCredit: 'Crédito fiscal (compras)',
  carriedIn: 'Saldo a favor del mes anterior',
  creditAvailable: 'Crédito disponible',
  creditUsed: 'Crédito aplicado',
  toPay: 'IVA a pagar',
  carryForward: 'Saldo a favor que pasa al mes siguiente',
  grossIncome: 'Ingresos del mes',
  itRatePercent: 'Alícuota del IT (%)',
  itDue: 'IT del mes',
  iueAvailable: 'Crédito de IUE disponible',
  iueCompensated: 'IUE compensado',
  accruedInBooks: 'IT acumulado en los libros',
  booksDifference: 'Diferencia con los libros',
  resultBeforeTax: 'Resultado antes de impuestos',
  adjustmentsTotal: 'Ajustes',
  taxableResult: 'Utilidad imponible',
  ratePercent: 'Alícuota del IUE (%)',
  iue: 'IUE de la gestión',
  provision: 'Provisión generada',
  total: 'Total',
  base: 'Base',
  vouchers: 'Comprobantes',
  amount: 'Monto',
};

/** The route of an entry of the journal. */
export const entryLink = (entry: { id: string }): string[] => ['/accounting/entries', entry.id];
