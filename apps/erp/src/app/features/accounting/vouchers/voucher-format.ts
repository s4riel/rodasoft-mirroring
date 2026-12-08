import {
  ENTRY_ORIGIN_LABELS,
  ENTRY_STATUS_LABELS,
  ENTRY_TYPE_LABELS,
  ENTRY_TYPES,
  ENTRY_STATUSES,
  ENTRY_ORIGINS,
  MANUAL_ENTRY_TYPES,
  type EntryOrigin,
  type EntryStatus,
  type EntryType,
  type PendingPostingItem,
} from '@rodasoft/domain';
import type { SelectOption, Status } from '@rodasoft/ui';
import { formatAmount } from '@rodasoft/ui';

/** `1234.5` as `1.234,50` (the way every amount of the books is shown). */
export const money = (amount: string | null | undefined): string => (amount ? formatAmount(amount) : '');

export const typeLabel = (type: EntryType): string => ENTRY_TYPE_LABELS[type];

export const TYPE_OPTIONS: SelectOption<EntryType>[] = ENTRY_TYPES.map((value) => ({ value, label: ENTRY_TYPE_LABELS[value] }));
export const MANUAL_TYPE_OPTIONS: SelectOption<EntryType>[] = MANUAL_ENTRY_TYPES.map((value) => ({ value, label: ENTRY_TYPE_LABELS[value] }));
export const STATUS_OPTIONS: SelectOption<EntryStatus>[] = ENTRY_STATUSES.map((value) => ({ value, label: ENTRY_STATUS_LABELS[value] }));
export const ORIGIN_OPTIONS: SelectOption<EntryOrigin>[] = ENTRY_ORIGINS.map((value) => ({ value, label: ENTRY_ORIGIN_LABELS[value] }));

/** The pill of an entry status. */
export function statusPill(status: EntryStatus): { label: string; status: Status } {
  const tone: Record<EntryStatus, Status> = { DRAFT: 'warning', POSTED: 'success', REVERSED: 'idle', VOID: 'danger' };
  return { label: ENTRY_STATUS_LABELS[status], status: tone[status] };
}

/** Why an automatic entry is waiting, in words an accountant acts on. `detail` is the role, account or month the reason talks about. */
export function pendingReasonText(code: string, detail: string | null): string {
  const about = detail ? ` (${detail})` : '';
  switch (code) {
    case 'MAPPING_MISSING':
      return `Falta asignar una cuenta en la configuración${about}. Asígnala en Configuración › Cuentas de asientos automáticos y reintenta.`;
    case 'ACCOUNT_INACTIVE':
      return `Una de las cuentas está inactiva o es de agrupación${about}. Actívala o cambia la cuenta de la configuración y reintenta.`;
    case 'PARTY_REQUIRED':
      return `Una de las cuentas exige cliente o proveedor${about} y el documento no lo trae.`;
    case 'COST_CENTER_REQUIRED':
      return `Una de las cuentas exige centro de costo${about} y el documento no tiene sucursal con centro de costo.`;
    case 'FISCAL_YEAR_NOT_FOUND':
      return `No existe la gestión de este mes${about}. Créala en Gestiones y reintenta.`;
    case 'ACCOUNTING_PERIOD_CLOSED':
      return `El período${detail ? ` ${detail}` : ''} está cerrado. Reábrelo para contabilizar este documento.`;
    case 'UNIT_COST_MISSING':
      return 'Algún producto vendido no tiene costo. Registra su costo y reintenta.';
    case 'SOURCE_NOT_FOUND':
      return 'No se encontró el documento de origen.';
    case 'ORIGINAL_ENTRY_MISSING':
      return 'La anulación espera al asiento de la venta, que todavía no se genera.';
    case 'PAYMENTS_MISMATCH':
      return 'Los pagos de la venta no suman su total.';
    case 'REFUND_MISMATCH':
      return 'El reembolso no coincide con el total de la devolución.';
    case 'OPENING_NOT_POSTED':
      return 'Todavía no se contabilizó el asiento de apertura. Al contabilizarlo, este documento se reintenta solo.';
    default:
      return 'No se pudo generar el asiento.';
  }
}

/** The Spanish name of the document the pending item came from. */
export const pendingTitle = (item: Pick<PendingPostingItem, 'source'>, label: string): string => `${label}${item.source.number ? ` ${item.source.number}` : ''}`;

/** `1.2 MB`, `340 KB` for an attachment. */
export function fileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
