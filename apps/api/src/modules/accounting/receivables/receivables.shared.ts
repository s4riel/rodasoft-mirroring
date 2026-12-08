import { formatEntryNumber, type ReceivableAccountOption } from '@rodasoft/domain';
import type { TenantTransaction } from '../../../common/prisma/prisma.service';
import { lockShiftForUpdate, type LockedShift } from '../../sales/cash/cash-ledger';
import { accountingErrors } from '../accounting.errors';

export const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

/** `A-2026-0001`: the number of the opening entry a receivable line belongs to. */
export const openingNumber = (entry: { number: number | null; fiscalYear: { year: number } | null }): string =>
  entry.number !== null && entry.fiscalYear ? formatEntryNumber('OPENING', entry.fiscalYear.year, entry.number) : 'Apertura';

export const accountOption = (account: { id: string; name: string; bankName: string }): ReceivableAccountOption => ({ id: account.id, name: account.name, bankName: account.bankName });

/**
 * The open cash shift of the person collecting, locked `FOR UPDATE` (first in the lock order of the cash code). Cash a collector takes goes into it; without
 * one the cash goes to "Caja general". Null when the person has no open shift.
 */
export async function lockMyOpenShift(tx: TenantTransaction, userId: string, companyId: string): Promise<LockedShift | null> {
  const mine = await tx.cashShift.findFirst({ where: { openedById: userId, status: 'OPEN' }, select: { id: true } });
  if (!mine) return null;
  const locked = await lockShiftForUpdate(tx, mine.id, companyId);
  // the shift may have been closed between the read and the lock
  return locked && locked.status === 'OPEN' ? locked : null;
}

/** A bank method needs an account in Bs that is still active; returns it. */
export async function requireBankAccount(tx: TenantTransaction, paymentAccountId: string | undefined): Promise<{ id: string; name: string; bankName: string }> {
  if (!paymentAccountId) throw accountingErrors.paymentAccountRequired();
  const account = await tx.paymentAccount.findFirst({ where: { id: paymentAccountId }, select: { id: true, name: true, bankName: true, status: true, currency: true } });
  if (!account) throw accountingErrors.paymentAccountNotFound();
  if (account.status !== 'ACTIVE') throw accountingErrors.paymentAccountInactive();
  if (account.currency !== 'BOB') throw accountingErrors.paymentAccountCurrency();
  return account;
}

/** A free-text reason for cancelling: 10 to 500 characters once trimmed. */
export function checkReason(reason: string, min: number, max: number): string {
  const text = reason.trim();
  if (text.length < min || text.length > max) throw accountingErrors.cancelReasonRequired();
  return text;
}
