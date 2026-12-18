import { Prisma } from '@prisma/client';
import {
  Decimal,
  convertedToStoreCredit,
  creditReductionOf,
  customerReceivable,
  laPazToday,
  splitSaleReturns,
  type CustomerCreditBalance,
  type OpenItemFigures,
  type SaleStatus,
} from '@rodasoft/domain';
import type { TenantTransaction } from '../../../common/prisma/prisma.service';

/** The delegates the balance reads: the tenant client or the one of a transaction. */
export type CreditBalanceDb = Pick<TenantTransaction, 'salePayment' | 'saleReturn' | 'collectionAllocation' | 'journalLine' | 'accountMapping'>;

const day = (date: Date): string => date.toISOString().slice(0, 10);
const zero = (): Decimal => Decimal.zero();

/**
 * The open items of the customers (`null` = every customer of the company), by customer: the `CREDIT` payments of their sales, with what the approved returns
 * of each sale reduced of its credit (`creditReductionOf`: the refunds beyond the money the sale collected) and what the active collections applied; plus the
 * receivable lines of the posted opening entry (HU-CON-13), each one an item due at the opening date. A customer without items is not in the map.
 */
export async function loadOpenItems(db: CreditBalanceDb, customerIds: string[] | null, options: { dueOnOrBefore?: string } = {}): Promise<Map<string, OpenItemFigures[]>> {
  // with a limit, the sales (and opening lines) whose credit falls due after it are not read, nor are the cancelled sales: the caller cannot need them
  const dueLimit = options.dueOnOrBefore ? new Date(`${options.dueOnOrBefore}T00:00:00Z`) : null;
  const result = new Map<string, OpenItemFigures[]>();
  const push = (customerId: string, item: OpenItemFigures): void => {
    result.set(customerId, [...(result.get(customerId) ?? []), item]);
  };
  if (customerIds !== null && customerIds.length === 0) return result;

  const payments = await db.salePayment.findMany({
    where: {
      method: 'CREDIT',
      // a sale keeps all its credit payments when any is due in time, so the reduction of its returns is shared among them as in the full read
      sale: {
        customerId: customerIds === null ? { not: null } : { in: customerIds },
        ...(dueLimit ? { status: { not: 'CANCELLED' as const }, payments: { some: { method: 'CREDIT' as const, dueDate: { lte: dueLimit } } } } : {}),
      },
    },
    orderBy: { id: 'asc' },
    select: { id: true, saleId: true, amount: true, dueDate: true, sale: { select: { number: true, status: true, customerId: true, createdAt: true } } },
  });
  if (payments.length > 0) {
    const saleIds = [...new Set(payments.map((payment) => payment.saleId))];
    const [others, returns, allocations] = await Promise.all([
      db.salePayment.findMany({ where: { saleId: { in: saleIds }, method: { not: 'CREDIT' } }, select: { saleId: true, amount: true } }),
      db.saleReturn.groupBy({ by: ['saleId'], where: { saleId: { in: saleIds }, status: 'APPROVED' }, _sum: { total: true } }),
      db.collectionAllocation.groupBy({ by: ['salePaymentId'], where: { salePaymentId: { in: payments.map((payment) => payment.id) }, collection: { status: 'REGISTERED' } }, _sum: { amount: true } }),
    ]);
    const collected = new Map<string, Decimal>();
    for (const row of others) collected.set(row.saleId, (collected.get(row.saleId) ?? zero()).add(Decimal.of(row.amount.toFixed(2))));
    const returned = new Map(returns.map((row) => [row.saleId, Decimal.of((row._sum.total ?? new Prisma.Decimal(0)).toFixed(2))]));
    const allocated = new Map(allocations.map((row) => [row.salePaymentId as string, (row._sum.amount ?? new Prisma.Decimal(0)).toFixed(2)]));
    // the reduction of a sale goes to its credit payments in order, so two credit payments of one sale never take it twice
    const reductionLeft = new Map<string, Decimal>();
    for (const payment of payments) {
      if (!reductionLeft.has(payment.saleId)) reductionLeft.set(payment.saleId, creditReductionOf(returned.get(payment.saleId) ?? zero(), collected.get(payment.saleId) ?? zero()));
      const amount = Decimal.of(payment.amount.toFixed(2));
      const left = reductionLeft.get(payment.saleId) as Decimal;
      const take = left.cmp(amount) < 0 ? left : amount;
      reductionLeft.set(payment.saleId, left.sub(take));
      push(payment.sale.customerId as string, {
        id: payment.id,
        saleId: payment.saleId,
        kind: 'SALE',
        documentNumber: payment.sale.number,
        date: laPazToday(payment.sale.createdAt),
        dueDate: day(payment.dueDate as Date),
        status: payment.sale.status as SaleStatus,
        amount: amount.toString(),
        creditReduction: take.toString(),
        allocated: allocated.get(payment.id) ?? '0.00',
      });
    }
  }

  const receivable = await db.accountMapping.findFirst({ where: { role: 'ar.customers', accountId: { not: null } }, select: { accountId: true } });
  if (receivable?.accountId) {
    const lines = await db.journalLine.findMany({
      where: { accountId: receivable.accountId, partyType: 'CUSTOMER', partyId: customerIds === null ? { not: null } : { in: customerIds }, entry: { type: 'OPENING', status: 'POSTED', ...(dueLimit ? { date: { lte: dueLimit } } : {}) } },
      orderBy: { id: 'asc' },
      select: { id: true, partyId: true, debit: true, credit: true, entry: { select: { date: true, number: true, fiscalYear: { select: { year: true } } } } },
    });
    const open = lines.filter((line) => line.debit.cmp(line.credit) > 0);
    if (open.length > 0) {
      const allocations = await db.collectionAllocation.groupBy({ by: ['openingLineId'], where: { openingLineId: { in: open.map((line) => line.id) }, collection: { status: 'REGISTERED' } }, _sum: { amount: true } });
      const allocated = new Map(allocations.map((row) => [row.openingLineId as string, (row._sum.amount ?? new Prisma.Decimal(0)).toFixed(2)]));
      for (const line of open) {
        push(line.partyId as string, {
          id: line.id,
          kind: 'OPENING',
          documentNumber: line.entry.number && line.entry.fiscalYear ? `A-${line.entry.fiscalYear.year}-${String(line.entry.number).padStart(4, '0')}` : 'Apertura',
          date: day(line.entry.date),
          dueDate: day(line.entry.date),
          status: null,
          amount: line.debit.sub(line.credit).toFixed(2),
          creditReduction: '0.00',
          allocated: allocated.get(line.id) ?? '0.00',
        });
      }
    }
  }
  return result;
}

/**
 * What each customer owes (see `customerReceivable` in the domain), from their open items. A customer without items is not in the map. `today` is the La Paz day.
 * It is the one place that computes the balance, so the POS check, the CRM list, the 360° and the receivables screens cannot drift apart.
 */
export async function loadCreditBalances(db: CreditBalanceDb, customerIds: string[], today: string): Promise<Map<string, CustomerCreditBalance>> {
  const items = await loadOpenItems(db, customerIds);
  return new Map([...items].map(([customerId, rows]) => [customerId, customerReceivable(customerId, rows, today)]));
}


/** What a return paid out as money and what it only took off the customer's credit (`splitSaleReturns`), by return id. */
export async function loadReturnSplits(db: Pick<TenantTransaction, 'salePayment' | 'saleReturn'>, returnIds: string[]): Promise<Map<string, { saleId: string; paidOut: string; onCredit: string }>> {
  const result = new Map<string, { saleId: string; paidOut: string; onCredit: string }>();
  if (returnIds.length === 0) return result;
  const wanted = await db.saleReturn.findMany({ where: { id: { in: returnIds } }, select: { saleId: true } });
  const saleIds = [...new Set(wanted.map((row) => row.saleId))];
  // the whole history of those sales: an earlier return consumes the money the sale collected before this one
  const [history, payments] = await Promise.all([
    db.saleReturn.findMany({ where: { saleId: { in: saleIds }, status: 'APPROVED' }, select: { id: true, saleId: true, total: true, approvedAt: true, createdAt: true } }),
    db.salePayment.findMany({ where: { saleId: { in: saleIds } }, select: { saleId: true, method: true, amount: true } }),
  ]);
  for (const saleId of saleIds) {
    const mine = history.filter((row) => row.saleId === saleId);
    const sale = payments.filter((payment) => payment.saleId === saleId);
    const everything = mine.reduce((acc, row) => acc.add(Decimal.of(row.total.toFixed(2))), zero());
    // a sale without credit collected all of its total: everything is paid out
    const collected = sale.some((payment) => payment.method === 'CREDIT')
      ? sale.filter((payment) => payment.method !== 'CREDIT').reduce((acc, payment) => acc.add(Decimal.of(payment.amount.toFixed(2))), zero())
      : everything;
    const splits = splitSaleReturns(
      mine.map((row) => ({ id: row.id, total: row.total.toFixed(2), at: (row.approvedAt ?? row.createdAt).toISOString() })),
      collected.toString(),
    );
    for (const split of splits) result.set(split.id, { saleId, paidOut: split.paidOut, onCredit: split.onCredit });
  }
  return result;
}

/** The delegates the store credit reads. */
export type StoreCreditDb = CreditBalanceDb & Pick<TenantTransaction, 'collectionTender' | 'storeCreditRefund'>;

/**
 * The store credit of customers (`null` = all), in Bs: what their returns refunded as `STORE_CREDIT` paid into it (the money part of each return, see
 * `splitSaleReturns`), plus what was collected on credit sales that were later cancelled or returned (`convertedToStoreCredit`), less what active collections
 * applied and active refunds gave back. A customer without any is not in the map.
 */
export async function loadStoreCredit(db: StoreCreditDb, customerIds: string[] | null): Promise<Map<string, Decimal>> {
  const credited = new Map<string, Decimal>();
  const returns = await db.saleReturn.findMany({
    where: { status: 'APPROVED', refundMethod: 'STORE_CREDIT', sale: { customerId: customerIds === null ? { not: null } : { in: customerIds } } },
    select: { id: true, sale: { select: { customerId: true } } },
  });
  if (returns.length > 0) {
    const splits = await loadReturnSplits(db, returns.map((row) => row.id));
    for (const row of returns) {
      const customerId = row.sale.customerId;
      if (!customerId) continue;
      credited.set(customerId, (credited.get(customerId) ?? zero()).add(Decimal.of(splits.get(row.id)?.paidOut ?? '0.00')));
    }
  }
  const converted = new Map<string, Decimal>();
  for (const [customerId, items] of await loadOpenItems(db, customerIds)) {
    const amount = convertedToStoreCredit(items);
    if (!amount.isZero()) converted.set(customerId, amount);
  }
  const [tenders, refunded] = await Promise.all([
    db.collectionTender.findMany({
      where: { method: 'STORE_CREDIT', collection: { status: 'REGISTERED', ...(customerIds === null ? {} : { customerId: { in: customerIds } }) } },
      select: { amount: true, collection: { select: { customerId: true } } },
    }),
    db.storeCreditRefund.groupBy({ by: ['customerId'], where: { status: 'REFUNDED', ...(customerIds === null ? {} : { customerId: { in: customerIds } }) }, _sum: { amount: true } }),
  ]);
  const appliedBy = new Map<string, Decimal>();
  for (const row of tenders) appliedBy.set(row.collection.customerId, (appliedBy.get(row.collection.customerId) ?? zero()).add(Decimal.of(row.amount.toFixed(2))));
  const result = new Map<string, Decimal>();
  const everyone = new Set([...credited.keys(), ...converted.keys(), ...appliedBy.keys(), ...refunded.map((row) => row.customerId)]);
  for (const customerId of everyone) {
    const refundedSum = Decimal.of((refunded.find((row) => row.customerId === customerId)?._sum.amount ?? new Prisma.Decimal(0)).toFixed(2));
    const balance = (credited.get(customerId) ?? zero()).add(converted.get(customerId) ?? zero()).sub(appliedBy.get(customerId) ?? zero()).sub(refundedSum);
    result.set(customerId, balance.isNegative() ? zero() : balance);
  }
  return result;
}
