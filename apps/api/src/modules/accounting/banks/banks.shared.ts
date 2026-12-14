import type { BankCurrency } from '@rodasoft/domain';
import type { TenantTransaction } from '../../../common/prisma/prisma.service';
import { accountingErrors } from '../accounting.errors';

export const WRITE_OPTIONS = { timeout: 30_000, maxWait: 15_000 } as const;

export const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

export interface LockedBankAccount {
  id: string;
  name: string;
  currency: BankCurrency;
  status: 'ACTIVE' | 'INACTIVE';
}

/** An active bank account of the company; `FOR UPDATE` when `lock` is set. */
export async function requireBankAccount(tx: TenantTransaction, id: string, options: { lock?: boolean; allowInactive?: boolean } = {}): Promise<LockedBankAccount> {
  if (options.lock) await tx.$queryRaw`SELECT id FROM payment_accounts WHERE id = ${id}::uuid FOR UPDATE`;
  const account = await tx.paymentAccount.findFirst({ where: { id }, select: { id: true, name: true, currency: true, status: true } });
  if (!account) throw accountingErrors.bankAccountNotFound();
  if (account.status !== 'ACTIVE' && !options.allowInactive) throw accountingErrors.bankAccountInactive();
  return account;
}
