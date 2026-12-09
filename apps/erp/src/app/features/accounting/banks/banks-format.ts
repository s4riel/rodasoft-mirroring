import { BANK_MOVEMENT_TYPE_LABELS, BANK_MOVEMENT_TYPES, POS_BANK_METHOD_LABELS, POS_BANK_METHODS, type BankCurrency, type BankMovementMachineStatus, type BankMovementType, type PosBankMethod } from '@rodasoft/domain';
import type { SelectOption, Status } from '@rodasoft/ui';
import { formatAmount } from '@rodasoft/ui';

/** `1234.5` as `1.234,50`; empty for no value. */
export const money = (amount: string | null | undefined): string => (amount ? formatAmount(amount) : '');

/** An amount with its currency: `Bs 1.234,50` / `USD 100,00`. */
export const moneyIn = (amount: string | null | undefined, currency: BankCurrency): string => (amount ? `${currency === 'USD' ? 'USD' : 'Bs'} ${formatAmount(amount)}` : '');

export const CURRENCY_OPTIONS: SelectOption<BankCurrency>[] = [
  { value: 'BOB', label: 'Bolivianos (Bs)' },
  { value: 'USD', label: 'Dólares (USD)' },
];

export const POS_METHOD_OPTIONS: SelectOption<PosBankMethod>[] = POS_BANK_METHODS.map((value) => ({ value, label: POS_BANK_METHOD_LABELS[value] }));

export const MOVEMENT_TYPE_OPTIONS: SelectOption<BankMovementType>[] = BANK_MOVEMENT_TYPES.map((value) => ({ value, label: BANK_MOVEMENT_TYPE_LABELS[value] }));

export const movementLabel = (type: BankMovementType): string => BANK_MOVEMENT_TYPE_LABELS[type];

export function movementPill(status: BankMovementMachineStatus): { label: string; status: Status } {
  return status === 'REGISTERED' ? { label: 'Registrado', status: 'success' } : { label: 'Anulado', status: 'danger' };
}
