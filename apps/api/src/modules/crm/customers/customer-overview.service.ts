import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  creditStatus,
  creditTermLabel,
  Decimal,
  laPazDayOf,
  laPazDayStart,
  laPazToday,
  MONEY_SCALE,
  type CustomerHistoryItem,
  type CustomerOverview,
  type Page,
} from '@rodasoft/domain';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { CustomersService } from '../../sales/customers/customers.service';
import { dayOf } from '../crm-format';
import { CrmCustomersService } from './crm-customers.service';

/** The 360° view of a customer (HU-CRM-08): the numbers of the "Resumen" tab and the paged "Compras y documentos" history. */
@Injectable()
export class CustomerOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly customers: CustomersService,
    private readonly crmCustomers: CrmCustomersService,
  ) {}

  async overview(customerId: string): Promise<CustomerOverview> {
    const customer = await this.crmCustomers.get(customerId);
    const now = new Date();
    const today = laPazToday(now);
    const year = Number(today.slice(0, 4));
    const yearStart = laPazDayStart(`${year}-01-01`);
    const yearEnd = laPazDayStart(`${year + 1}-01-01`);
    const inYear = { gte: yearStart, lt: yearEnd };

    const [sales, returns, lastSale, balances, files, openOpportunities, nextActivity, recent] = await Promise.all([
      this.prisma.tenant.sale.aggregate({ where: { customerId, status: 'COMPLETED', createdAt: inYear }, _sum: { total: true } }),
      this.prisma.tenant.saleReturn.aggregate({ where: { status: 'APPROVED', sale: { customerId, status: 'COMPLETED', createdAt: inYear } }, _sum: { total: true } }),
      this.prisma.tenant.sale.findFirst({ where: { customerId, status: 'COMPLETED' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
      this.customers.balancesFor([customerId]),
      this.prisma.tenant.customerDocument.findMany({ where: { customerId }, orderBy: { createdAt: 'desc' } }),
      this.prisma.tenant.opportunity.count({ where: { customerId, stage: { in: ['PROSPECT', 'QUOTED', 'NEGOTIATION'] } } }),
      this.prisma.tenant.crmActivity.findFirst({ where: { customerId, completedAt: null }, orderBy: { scheduledAt: 'asc' }, select: { id: true, type: true, scheduledAt: true } }),
      this.history(customerId, { page: 1, pageSize: 5 }),
    ]);
    const purchases = Decimal.of((sales._sum.total ?? new Prisma.Decimal(0)).toFixed(2)).sub(Decimal.of((returns._sum.total ?? new Prisma.Decimal(0)).toFixed(2)));
    const balance = balances.get(customerId);
    const terms = { creditEnabled: customer.creditEnabled, creditTermDays: customer.creditTermDays, creditUntil: customer.creditUntil };
    return {
      customer,
      purchasesYear: (purchases.isNegative() ? Decimal.zero(MONEY_SCALE) : purchases).toString(),
      year,
      lastPurchaseDay: lastSale ? laPazDayOf(lastSale.createdAt) : null,
      nextDueDay: balance?.nextDueDate ?? null,
      balance: balance?.balance ?? '0.00',
      overdue: balance?.overdue ?? '0.00',
      openCreditSales: balance?.openSales ?? 0,
      creditStatus: creditStatus(terms, balance?.overdue ?? '0.00'),
      term: creditTermLabel(terms),
      recentDocuments: recent.items,
      files: files.map((file) => ({ id: file.id, name: file.name, sizeBytes: file.sizeBytes, uploadedAt: file.createdAt.toISOString() })),
      openOpportunities,
      nextActivity: nextActivity ? { id: nextActivity.id, type: nextActivity.type, scheduledAt: nextActivity.scheduledAt.toISOString() } : null,
    };
  }

  /** Sales, their invoices and quotes of the customer, newest first (HU-CRM-08, "Compras y documentos"). */
  async history(customerId: string, query: { page?: number; pageSize?: number }): Promise<Page<CustomerHistoryItem>> {
    await this.crmCustomers.requireVisible(customerId);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    const take = page * pageSize;
    const [sales, quotes, saleCount, quoteCount] = await Promise.all([
      this.prisma.tenant.sale.findMany({
        where: { customerId },
        orderBy: { createdAt: 'desc' },
        take,
        select: {
          id: true,
          number: true,
          total: true,
          status: true,
          createdAt: true,
          payments: { where: { method: 'CREDIT' }, select: { dueDate: true } },
          invoice: { select: { id: true, number: true, status: true, total: true, createdAt: true } },
        },
      }),
      this.prisma.tenant.quote.findMany({ where: { customerId }, orderBy: { createdAt: 'desc' }, take, select: { id: true, number: true, total: true, status: true, validUntil: true, createdAt: true } }),
      this.prisma.tenant.sale.count({ where: { customerId } }),
      this.prisma.tenant.quote.count({ where: { customerId } }),
    ]);
    const invoiceCount = await this.prisma.tenant.invoice.count({ where: { sale: { customerId } } });
    const items: (CustomerHistoryItem & { at: number })[] = [];
    for (const sale of sales) {
      items.push({
        kind: 'SALE',
        id: sale.id,
        number: sale.number,
        day: laPazDayOf(sale.createdAt),
        dueDay: sale.payments[0]?.dueDate ? dayOf(sale.payments[0].dueDate) : null,
        total: sale.total.toFixed(2),
        status: sale.status,
        at: sale.createdAt.getTime(),
      });
      if (sale.invoice) {
        items.push({
          kind: 'INVOICE',
          id: sale.invoice.id,
          number: sale.invoice.number === null ? '—' : String(sale.invoice.number),
          day: laPazDayOf(sale.invoice.createdAt),
          dueDay: null,
          total: sale.invoice.total.toFixed(2),
          status: sale.invoice.status,
          at: sale.invoice.createdAt.getTime() - 1,
        });
      }
    }
    for (const quote of quotes) {
      items.push({ kind: 'QUOTE', id: quote.id, number: quote.number, day: laPazDayOf(quote.createdAt), dueDay: dayOf(quote.validUntil), total: quote.total.toFixed(2), status: quote.status, at: quote.createdAt.getTime() });
    }
    items.sort((a, b) => b.at - a.at);
    return {
      items: items.slice((page - 1) * pageSize, page * pageSize).map((entry) => ({ kind: entry.kind, id: entry.id, number: entry.number, day: entry.day, dueDay: entry.dueDay, total: entry.total, status: entry.status })),
      total: saleCount + quoteCount + invoiceCount,
      page,
      pageSize,
    };
  }
}
