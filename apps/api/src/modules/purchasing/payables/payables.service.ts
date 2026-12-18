import { Injectable } from '@nestjs/common';
import {
  Decimal,
  laPazToday,
  PURCHASING_PAGE_SIZE_DEFAULT,
  payableStatus,
  payablesAging,
  daysBetween,
  sumByCurrency,
  type PayableInvoiceOption,
  type PayableRow,
  type PayablesAging,
  type PayablesQuery,
  type PayablesResponse,
  type PaymentAccountOption,
  type PaymentFormContext,
  type SupplierStatement,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { purchasingErrors } from '../purchasing.errors';
import { loadInvoiceBalances, type InvoiceBalance } from './payable-balances';

/** `Banco Unión · ···4521`: the account number is never sent whole. */
export const accountLabel = (accountNumber: string): string => `···${accountNumber.slice(-4)}`;

/**
 * Reading the payables (HU-COM-20, 06): what is owed per document with its status and days, the aging of it in Bs, the statement of a
 * supplier, and what the form of a payment offers (the accounts and the invoices that can still be paid). Balances are derived from
 * the PAID payments, so a scheduled payment lowers nothing.
 */
@Injectable()
export class PayablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly settings: SettingsService,
  ) {}

  async list(query: PayablesQuery): Promise<PayablesResponse> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? PURCHASING_PAGE_SIZE_DEFAULT;
    const [entries, any] = await Promise.all([this.entries(query), this.prisma.tenant.purchaseInvoice.count({ where: { status: { in: ['REGISTERED', 'OBSERVED'] } } })]);
    // by default only what is owed; "Pagada" asks for the settled ones
    const shown = query.status ? entries.filter((entry) => entry.row.status === query.status) : entries.filter((entry) => entry.row.status !== 'PAID');
    const today = laPazToday(new Date());
    return {
      items: shown.slice((page - 1) * pageSize, page * pageSize).map((entry) => entry.row),
      total: shown.length,
      page,
      pageSize,
      totals: sumByCurrency(shown.map((entry) => ({ currency: entry.row.currency, amount: entry.row.balance }))),
      aging: payablesAging(
        shown.filter((entry) => entry.row.status !== 'PAID').map((entry) => ({ date: entry.invoice.date, balance: entry.row.balance, exchangeRate: entry.invoice.exchangeRate })),
        today,
      ),
      empty: any === 0 && shown.length === 0,
    };
  }

  /**
   * What is owed, aged and grouped by supplier, in Bs (HU-REP-04): the same `payablesAging` the payables screen shows, applied per supplier. The
   * `total` row equals the `aging` of `list()` for the unpaid documents.
   */
  async agingBySupplier(today: string = laPazToday(new Date())): Promise<{ today: string; rows: { supplierId: string; name: string; aging: PayablesAging }[]; totals: PayablesAging }> {
    const open = (await this.entries({})).filter((entry) => entry.row.status !== 'PAID');
    const bySupplier = new Map<string, { name: string; documents: { date: string; balance: string; exchangeRate: string }[] }>();
    for (const { invoice, row } of open) {
      const group = bySupplier.get(row.supplierId) ?? { name: row.supplierName, documents: [] };
      group.documents.push({ date: invoice.date, balance: row.balance, exchangeRate: invoice.exchangeRate });
      bySupplier.set(row.supplierId, group);
    }
    const rows = [...bySupplier.entries()]
      .map(([supplierId, group]) => ({ supplierId, name: group.name, aging: payablesAging(group.documents, today) }))
      .filter((row) => !Decimal.of(row.aging.total).isZero())
      .sort((a, b) => Decimal.of(b.aging.total).cmp(Decimal.of(a.aging.total)) || a.name.localeCompare(b.name));
    const all = open.map(({ invoice, row }) => ({ date: invoice.date, balance: row.balance, exchangeRate: invoice.exchangeRate }));
    return { today, rows, totals: payablesAging(all, today) };
  }

  /** Every row that matches the filters but the status and the page: the export and the totals read them all. */
  async allRows(query: PayablesQuery): Promise<PayableRow[]> {
    const rows = (await this.entries(query)).map((entry) => entry.row);
    return query.status ? rows.filter((row) => row.status === query.status) : rows.filter((row) => row.status !== 'PAID');
  }

  async accounts(): Promise<PaymentAccountOption[]> {
    const accounts = await this.prisma.tenant.paymentAccount.findMany({ where: { status: 'ACTIVE' }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
    return accounts.map((account) => ({ id: account.id, name: account.name, bankName: account.bankName, accountLabel: accountLabel(account.accountNumber), currency: account.currency }));
  }

  /** The form of a payment: the accounts, the setting that allows partial amounts and, for a supplier, its invoices that can still be paid. */
  async formContext(supplierId?: string): Promise<PaymentFormContext> {
    const [accounts, allowPartialPayments] = await Promise.all([this.accounts(), this.settings.get('purchasing.allowPartialPayments')]);
    if (!supplierId) return { accounts, allowPartialPayments, invoices: [] };
    const supplier = await this.prisma.tenant.supplier.findFirst({ where: { id: supplierId }, select: { id: true } });
    if (!supplier) throw purchasingErrors.supplierNotFound();
    const rows = (await this.entries({ supplierId })).map((entry) => entry.row);
    const options = rows
      .filter((row) => row.status !== 'PAID')
      .map(
        (row): PayableInvoiceOption => ({ invoiceId: row.invoiceId, invoiceNumber: row.invoiceNumber, date: row.date, dueDate: row.dueDate, currency: row.currency, total: row.total, balance: row.balance, status: row.status, documentKind: row.documentKind, withholdingKind: row.withholdingKind }),
      );
    return { accounts, allowPartialPayments, invoices: options };
  }

  /** CO-24 · the invoices (current or paid) and the payments (applied or scheduled) of a supplier, and what it is owed now. */
  async statement(supplierId: string): Promise<SupplierStatement> {
    const supplier = await this.prisma.tenant.supplier.findFirst({ where: { id: supplierId }, select: { id: true, code: true, name: true, currency: true } });
    if (!supplier) throw purchasingErrors.supplierNotFound();
    const [rows, payments] = await Promise.all([
      this.entries({ supplierId }).then((entries) => entries.map((entry) => entry.row)),
      this.prisma.tenant.supplierPayment.findMany({
        where: { supplierId, status: { in: ['PAID', 'SCHEDULED'] } },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, number: true, date: true, currency: true, total: true, method: true, status: true },
      }),
    ]);
    const open = rows.filter((row) => row.status !== 'PAID' && row.currency === supplier.currency);
    const balance = open.reduce((sum, row) => sum.add(Decimal.of(row.balance)), Decimal.zero()).toString();
    const due = rows.filter((row) => row.status !== 'PAID').map((row) => row.dueDate).sort();
    return {
      supplier,
      invoices: rows.map((row) => ({ id: row.invoiceId, invoiceNumber: row.invoiceNumber, date: row.date, dueDate: row.dueDate, currency: row.currency, total: row.total, balance: row.balance, status: row.status })),
      payments: payments.map((payment) => ({ id: payment.id, number: payment.number, date: payment.date.toISOString().slice(0, 10), currency: payment.currency, total: payment.total.toFixed(2), method: payment.method, status: payment.status })),
      balance,
      nextDueDate: due[0] ?? null,
    };
  }

  /** The invoices that match the filters (not paginated) with their payable row, oldest due date first. */
  private async entries(query: PayablesQuery): Promise<{ invoice: InvoiceBalance; row: PayableRow }[]> {
    const dueSoonDays = await this.settings.get('purchasing.dueSoonDays');
    const today = laPazToday(new Date());
    const text = query.q?.trim();
    const balances = await loadInvoiceBalances(this.prisma.tenant, {
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(query.currency ? { currency: query.currency } : {}),
      ...(text ? { OR: [{ invoiceNumber: { contains: text, mode: 'insensitive' as const } }, { supplier: { name: { contains: text, mode: 'insensitive' as const } } }] } : {}),
    });
    return balances.map((invoice) => ({ invoice, row: toRow(invoice, today, dueSoonDays) }));
  }
}

function toRow(invoice: InvoiceBalance, today: string, dueSoonDays: number): PayableRow {
  return {
    invoiceId: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    supplierId: invoice.supplierId,
    supplierName: invoice.supplierName,
    date: invoice.date,
    dueDate: invoice.dueDate,
    daysToDue: daysBetween(today, invoice.dueDate),
    currency: invoice.currency,
    total: invoice.total,
    balance: invoice.balance,
    documentKind: invoice.documentKind,
    withholdingKind: invoice.withholdingKind,
    status: payableStatus(invoice.dueDate, invoice.balance, today, dueSoonDays),
  };
}
