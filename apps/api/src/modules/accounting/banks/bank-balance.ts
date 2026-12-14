import { Decimal } from '@rodasoft/domain';
import type { TenantTransaction } from '../../../common/prisma/prisma.service';

type Db = Pick<TenantTransaction, '$queryRaw'>;

/**
 * What the books say each bank account holds, in the currency of the account: the opening balance of its first reconciliation plus the tagged lines of
 * posted entries since `reconcile_from`. A USD account adds its `foreign_amount` (the line in Bs is the same money at the rate of the day). `upTo` is a day
 * `YYYY-MM-DD` (inclusive); omitted: everything.
 */
export async function bookBalances(db: Db, companyId: string, accountIds: readonly string[], upTo?: string): Promise<Map<string, Decimal>> {
  const result = new Map<string, Decimal>();
  if (accountIds.length === 0) return result;
  const ids = [...accountIds];
  const day = upTo ?? '9999-12-31';
  const rows = await db.$queryRaw<{ id: string; opening: string | null; moved: string | null }[]>`
    SELECT pa.id::text AS id,
           pa.reconcile_opening_balance::text AS opening,
           (SELECT SUM(CASE WHEN pa.currency::text = 'USD' THEN CASE WHEN jl.debit > 0 THEN COALESCE(jl.foreign_amount, 0) ELSE -COALESCE(jl.foreign_amount, 0) END
                            ELSE jl.debit - jl.credit END)::text
            FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
            WHERE jl.company_id = pa.company_id AND jl.bank_account_id = pa.id AND je.status::text IN ('POSTED', 'REVERSED')
              AND (pa.reconcile_from IS NULL OR je.date >= pa.reconcile_from) AND je.date <= ${day}::date) AS moved
    FROM payment_accounts pa
    WHERE pa.company_id = ${companyId}::uuid AND pa.id = ANY(${ids}::uuid[])`;
  for (const row of rows) result.set(row.id, Decimal.of(row.opening ?? '0').add(Decimal.of(row.moved ?? '0')));
  return result;
}
