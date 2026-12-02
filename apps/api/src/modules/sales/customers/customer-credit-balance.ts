import { Prisma } from '@prisma/client';
import { creditBalance, type CustomerCreditBalance, type SaleStatus } from '@rodasoft/domain';
import type { TenantTransaction } from '../../../common/prisma/prisma.service';

/** The delegates the balance reads: the tenant client or the one of a transaction. */
export type CreditBalanceDb = Pick<TenantTransaction, 'salePayment' | 'saleReturn'>;

/**
 * What each customer owes on credit sales (see `creditBalance` in the domain): the `CREDIT` payments of their sales that are not
 * cancelled, less the approved returns of each. A customer without credit sales is not in the map. `today` is the La Paz day.
 * It is the one place that computes the balance, so the POS check, the CRM list and the 360° cannot drift apart.
 */
export async function loadCreditBalances(db: CreditBalanceDb, customerIds: string[], today: string): Promise<Map<string, CustomerCreditBalance>> {
  const result = new Map<string, CustomerCreditBalance>();
  if (customerIds.length === 0) return result;
  const payments = await db.salePayment.findMany({
    where: { method: 'CREDIT', sale: { customerId: { in: customerIds } } },
    select: { saleId: true, amount: true, dueDate: true, sale: { select: { status: true, customerId: true } } },
  });
  if (payments.length === 0) return result;
  const returns = await db.saleReturn.groupBy({
    by: ['saleId'],
    where: { saleId: { in: payments.map((payment) => payment.saleId) }, status: 'APPROVED' },
    _sum: { total: true },
  });
  const returned = new Map(returns.map((row) => [row.saleId, (row._sum.total ?? new Prisma.Decimal(0)).toFixed(2)]));
  const byCustomer = new Map<string, typeof payments>();
  for (const payment of payments) {
    const customerId = payment.sale.customerId as string;
    byCustomer.set(customerId, [...(byCustomer.get(customerId) ?? []), payment]);
  }
  for (const [customerId, rows] of byCustomer) {
    result.set(
      customerId,
      creditBalance(
        customerId,
        rows.map((payment) => ({
          status: payment.sale.status as SaleStatus,
          amount: payment.amount.toFixed(2),
          dueDate: (payment.dueDate as Date).toISOString().slice(0, 10),
          returned: returned.get(payment.saleId) ?? '0.00',
        })),
        today,
      ),
    );
  }
  return result;
}
