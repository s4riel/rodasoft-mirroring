import { Decimal, type AgingBucket, type CollectionStatusValue, type CollectionTenderMethod, type StatementEventKind, type StoreCreditRefundMethod } from '@rodasoft/domain';
import type { SelectOption, Status } from '@rodasoft/ui';
import { formatAmount } from '@rodasoft/ui';

/** `1234.5` as `1.234,50`. */
export const money = (amount: string | null | undefined): string => (amount ? formatAmount(amount) : '');

export const TENDER_LABELS: Record<CollectionTenderMethod, string> = {
  CASH: 'Efectivo',
  TRANSFER: 'Transferencia',
  DEPOSIT: 'Depósito',
  CHEQUE: 'Cheque',
  QR: 'QR',
  STORE_CREDIT: 'Saldo a favor',
};

export const TENDER_OPTIONS: SelectOption<CollectionTenderMethod>[] = (Object.keys(TENDER_LABELS) as CollectionTenderMethod[]).map((value) => ({ value, label: TENDER_LABELS[value] }));

export const REFUND_OPTIONS: SelectOption<StoreCreditRefundMethod>[] = [
  { value: 'CASH', label: TENDER_LABELS.CASH },
  { value: 'TRANSFER', label: TENDER_LABELS.TRANSFER },
  { value: 'QR', label: TENDER_LABELS.QR },
];

export const AGING_LABELS: Record<AgingBucket, string> = {
  CURRENT: 'Al día',
  DAYS_1_30: '1 a 30 días',
  DAYS_31_60: '31 a 60 días',
  DAYS_61_90: '61 a 90 días',
  OVER_90: 'Más de 90 días',
};

export const STATEMENT_KIND_LABELS: Record<StatementEventKind, string> = {
  OPENING: 'Saldo inicial',
  SALE: 'Venta a crédito',
  RETURN: 'Devolución',
  COLLECTION: 'Cobro',
  CONVERSION: 'Pasa a saldo a favor',
  REFUND: 'Devolución de saldo',
};

export function collectionPill(status: CollectionStatusValue): { label: string; status: Status } {
  return status === 'REGISTERED' ? { label: 'Registrado', status: 'success' } : { label: 'Anulado', status: 'danger' };
}

/** Whether a decimal string is an amount above zero. */
export const isPositive = (amount: string | null | undefined): boolean => !!amount && Decimal.of(amount).cmp(Decimal.zero()) > 0;
