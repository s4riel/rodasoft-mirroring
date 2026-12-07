import { formatAmount } from '@rodasoft/ui';

/** `-1234.5` as `-1.234,50`: the balances of the books can be negative, which the money formatter of the grid does not take. */
export function signedMoney(amount: string | null | undefined): string {
  if (!amount) return '';
  return amount.startsWith('-') ? `-${formatAmount(amount.slice(1))}` : formatAmount(amount);
}

/** An amount, or nothing when it is zero (a ledger row has a debit or a credit, not both). */
export function moneyOrBlank(amount: string | null | undefined): string {
  return !amount || /^-?0+(\.0+)?$/.test(amount) ? '' : signedMoney(amount);
}

/** `2026-03` as `Marzo` (the month alone: the fiscal year is chosen next to it). */
export function monthName(period: string): string {
  const names = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  return names[Number(period.slice(5, 7)) - 1] ?? period;
}
