import type { Prisma } from '@prisma/client';
import { Decimal, payableBalance, type Currency, type PurchaseDocumentKind, type WithholdingKind } from '@rodasoft/domain';
import type { TenantClient } from '../../../common/prisma/prisma.service';

/** The part of a tenant client (or of its transaction) the balances read. */
type BalanceDb = Pick<TenantClient, 'purchaseInvoice' | 'supplierPaymentAllocation'>;

/** A registered invoice with what was paid on it: the unit of the payables. */
export interface InvoiceBalance {
  id: string;
  invoiceNumber: string;
  supplierId: string;
  supplierName: string;
  supplierCurrency: Currency;
  date: string;
  dueDate: string;
  currency: Currency;
  exchangeRate: string;
  total: string;
  paid: string;
  /** `total − paid`: what is still owed. A scheduled payment lowers nothing. */
  balance: string;
  documentKind: PurchaseDocumentKind;
  withholdingKind: WithholdingKind;
}

const day = (date: Date): string => date.toISOString().slice(0, 10);

/**
 * The registered (and observed) invoices that match `where`, each with what the PAID payments applied to it. The balance is derived,
 * never stored, so a payment and a balance cannot disagree. Run it inside the transaction (after locking the invoice rows) when the
 * decision must not change meanwhile.
 */
export async function loadInvoiceBalances(db: BalanceDb, where: Prisma.PurchaseInvoiceWhereInput = {}): Promise<InvoiceBalance[]> {
  const invoices = await db.purchaseInvoice.findMany({
    where: { AND: [where, { status: { in: ['REGISTERED', 'OBSERVED'] } }] },
    orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      invoiceNumber: true,
      supplierId: true,
      date: true,
      dueDate: true,
      currency: true,
      exchangeRate: true,
      total: true,
      documentKind: true,
      withholdingKind: true,
      supplier: { select: { name: true, currency: true } },
    },
  });
  if (invoices.length === 0) return [];
  const paid = await db.supplierPaymentAllocation.groupBy({
    by: ['invoiceId'],
    where: { invoiceId: { in: invoices.map((invoice) => invoice.id) }, payment: { status: 'PAID' } },
    _sum: { amount: true },
  });
  const paidBy = new Map(paid.map((row) => [row.invoiceId, row._sum.amount?.toFixed(2) ?? '0.00']));
  return invoices.map((invoice) => {
    const amountPaid = paidBy.get(invoice.id) ?? '0.00';
    return {
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      supplierId: invoice.supplierId,
      supplierName: invoice.supplier.name,
      supplierCurrency: invoice.supplier.currency,
      date: day(invoice.date),
      dueDate: day(invoice.dueDate),
      currency: invoice.currency,
      exchangeRate: invoice.exchangeRate.toFixed(4),
      total: invoice.total.toFixed(2),
      paid: amountPaid,
      balance: payableBalance(invoice.total.toFixed(2), amountPaid),
      documentKind: invoice.documentKind,
      withholdingKind: invoice.withholdingKind,
    };
  });
}

/** What a supplier is owed, per supplier, in the currency of the documents: the balance of the supplier list and file. */
export async function supplierBalances(db: BalanceDb, supplierIds?: string[]): Promise<Map<string, { BOB: string; USD: string; nextDueDate: string | null }>> {
  const open = await loadInvoiceBalances(db, supplierIds ? { supplierId: { in: supplierIds } } : {});
  const result = new Map<string, { BOB: Decimal; USD: Decimal; nextDueDate: string | null }>();
  for (const invoice of open) {
    if (Decimal.of(invoice.balance).isZero()) continue;
    const entry = result.get(invoice.supplierId) ?? { BOB: Decimal.zero(), USD: Decimal.zero(), nextDueDate: null };
    entry[invoice.currency] = entry[invoice.currency].add(Decimal.of(invoice.balance));
    if (entry.nextDueDate === null || invoice.dueDate < entry.nextDueDate) entry.nextDueDate = invoice.dueDate;
    result.set(invoice.supplierId, entry);
  }
  return new Map([...result].map(([id, entry]) => [id, { BOB: entry.BOB.toString(), USD: entry.USD.toString(), nextDueDate: entry.nextDueDate }]));
}
