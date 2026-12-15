import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  COST_SCALE,
  Decimal,
  PURCHASING_PAGE_SIZE_DEFAULT,
  sumByCurrency,
  type PurchaseInvoiceDetail,
  type PurchaseInvoiceFormContext,
  type PurchaseInvoiceListItem,
  type PurchaseInvoiceListQuery,
  type PurchaseInvoiceListResponse,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { VatPeriodGuard } from '../../../common/siat/vat-period.guard';
import { MembershipService } from '../../access/membership.service';
import { purchasingErrors } from '../purchasing.errors';

export const day = (date: Date): string => date.toISOString().slice(0, 10);

/** What the detail of an invoice reads, shared with the commands that return it. */
export const INVOICE_INCLUDE = {
  supplier: { select: { id: true, code: true, name: true, origin: true, nit: true, nitStatus: true } },
  purchaseOrder: { select: { id: true, number: true } },
  goodsReceipt: { select: { id: true, number: true } },
  bookEntry: { select: { period: true, status: true, total: true, vatCredit: true } },
} satisfies Prisma.PurchaseInvoiceInclude;

/** The first and the next first day of a `YYYY-MM` period, as the dates the `date` column holds. */
export function periodRange(period: string): { gte: Date; lt: Date } {
  const [year, month] = period.split('-').map(Number);
  return { gte: new Date(Date.UTC(year, month - 1, 1)), lt: new Date(Date.UTC(year, month, 1)) };
}

/**
 * Reading purchase invoices (HU-COM-18, 05, 19): the list with its totals per currency and the number of observed invoices, the
 * detail of one, and the context the form starts from when it is opened from a receipt or an order.
 */
@Injectable()
export class PurchaseInvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly settings: SettingsService,
    private readonly guard: VatPeriodGuard,
    private readonly membership: MembershipService,
  ) {}

  async list(query: PurchaseInvoiceListQuery): Promise<PurchaseInvoiceListResponse> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? PURCHASING_PAGE_SIZE_DEFAULT;
    const where = invoiceWhere(query);
    // the totals count what is owed: a draft opens no payable and a voided invoice was cancelled
    const counted: Prisma.PurchaseInvoiceWhereInput = { AND: [where, { status: { in: ['REGISTERED', 'OBSERVED'] } }] };
    const [rows, total, sums, observedCount] = await Promise.all([
      this.prisma.tenant.purchaseInvoice.findMany({
        where,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: { id: true, invoiceNumber: true, supplierId: true, date: true, currency: true, total: true, vatCredit: true, withVatCredit: true, documentKind: true, status: true, supplier: { select: { name: true } } },
      }),
      this.prisma.tenant.purchaseInvoice.count({ where }),
      this.prisma.tenant.purchaseInvoice.groupBy({ by: ['currency'], where: counted, _sum: { total: true } }),
      this.prisma.tenant.purchaseInvoice.count({ where: { AND: [where, { status: 'OBSERVED' }] } }),
    ]);
    const empty = total === 0 && (await this.prisma.tenant.purchaseInvoice.count()) === 0;
    return {
      items: rows.map(
        (row): PurchaseInvoiceListItem => ({
          id: row.id,
          invoiceNumber: row.invoiceNumber,
          supplierId: row.supplierId,
          supplierName: row.supplier.name,
          date: day(row.date),
          currency: row.currency,
          total: row.total.toFixed(2),
          vatCredit: row.vatCredit.toFixed(2),
          withVatCredit: row.withVatCredit,
          documentKind: row.documentKind,
          status: row.status,
        }),
      ),
      total,
      page,
      pageSize,
      totals: sumByCurrency(sums.map((row) => ({ currency: row.currency, amount: row._sum.total?.toFixed(2) ?? '0.00' }))),
      observedCount,
      empty,
    };
  }

  async detail(id: string): Promise<PurchaseInvoiceDetail> {
    const companyId = this.cls.get('companyId') ?? '';
    const invoice = await this.prisma.tenant.purchaseInvoice.findFirst({ where: { id }, include: INVOICE_INCLUDE });
    if (!invoice) throw purchasingErrors.invoiceNotFound();
    const creator = await this.prisma.user.findUnique({ where: { id: invoice.createdById }, select: { name: true } });
    const period = day(invoice.date).slice(0, 7);
    const open = invoice.status === 'OBSERVED' ? !(await this.guard.isClosed(companyId, period)) : false;
    const owed = invoice.status === 'REGISTERED' || invoice.status === 'OBSERVED';
    return {
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      authorizationCode: invoice.authorizationCode,
      status: invoice.status,
      supplier: invoice.supplier,
      date: day(invoice.date),
      dueDate: day(invoice.dueDate),
      paymentTermDays: invoice.paymentTermDays,
      order: invoice.purchaseOrder,
      receipt: invoice.goodsReceipt,
      currency: invoice.currency,
      exchangeRate: invoice.exchangeRate.toFixed(4),
      total: invoice.total.toFixed(2),
      withVatCredit: invoice.withVatCredit,
      documentKind: invoice.documentKind,
      withholdingKind: invoice.withholdingKind,
      vatCredit: invoice.vatCredit.toFixed(2),
      book: invoice.bookEntry
        ? { period: invoice.bookEntry.period, status: invoice.bookEntry.status, total: invoice.bookEntry.total.toFixed(2), vatCredit: invoice.bookEntry.vatCredit.toFixed(2) }
        : null,
      notes: invoice.notes,
      registeredAt: invoice.registeredAt?.toISOString() ?? null,
      createdAt: invoice.createdAt.toISOString(),
      createdBy: creator?.name ?? null,
      updatedAt: invoice.updatedAt.toISOString(),
      balance: owed ? invoice.total.toFixed(2) : '0.00',
      canEdit: invoice.status === 'DRAFT',
      canRegister: invoice.status === 'DRAFT',
      canFixNit: open,
    };
  }

  /** What the form starts from: the supplier, order and receipt it was opened from, the currency and the value to prefill. */
  async formContext(query: { receiptId?: string; orderId?: string }): Promise<PurchaseInvoiceFormContext> {
    const rate = await this.settings.usdRate();
    const empty: PurchaseInvoiceFormContext = { usdExchangeRate: Decimal.of(rate, COST_SCALE).toString(), supplier: null, order: null, receipt: null, currency: null, suggestedTotal: null };
    const branchIds = await this.operableBranchIds();
    const scope = branchIds ? { branchId: { in: branchIds } } : {};
    if (query.receiptId) {
      const receipt = await this.prisma.tenant.goodsReceipt.findFirst({
        where: { id: query.receiptId, ...scope },
        select: { id: true, number: true, total: true, currency: true, purchaseOrder: { select: { id: true, number: true, supplier: { select: { id: true, name: true, origin: true, currency: true } } } } },
      });
      if (!receipt) throw purchasingErrors.receiptNotFound();
      return { ...empty, supplier: receipt.purchaseOrder.supplier, order: { id: receipt.purchaseOrder.id, number: receipt.purchaseOrder.number }, receipt: { id: receipt.id, number: receipt.number }, currency: receipt.currency, suggestedTotal: receipt.total.toFixed(2) };
    }
    if (query.orderId) {
      const order = await this.prisma.tenant.purchaseOrder.findFirst({
        where: { id: query.orderId, ...scope },
        select: { id: true, number: true, total: true, currency: true, supplier: { select: { id: true, name: true, origin: true, currency: true } } },
      });
      if (!order) throw purchasingErrors.orderNotFound();
      return { ...empty, supplier: order.supplier, order: { id: order.id, number: order.number }, currency: order.currency, suggestedTotal: order.total.toFixed(2) };
    }
    return empty;
  }

  private async operableBranchIds(): Promise<string[] | null> {
    const membershipId = this.cls.get('membershipId');
    return membershipId ? this.membership.operableBranchIds(membershipId) : [];
  }
}

/** The filters of the list as a Prisma `where`; shared with the export. */
export function invoiceWhere(query: PurchaseInvoiceListQuery): Prisma.PurchaseInvoiceWhereInput {
  const and: Prisma.PurchaseInvoiceWhereInput[] = [];
  const text = query.q?.trim();
  if (text) and.push({ OR: [{ invoiceNumber: { contains: text, mode: 'insensitive' } }, { supplier: { name: { contains: text, mode: 'insensitive' } } }] });
  if (query.supplierId) and.push({ supplierId: query.supplierId });
  if (query.period) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(query.period)) throw purchasingErrors.invalidFilter('period');
    and.push({ date: periodRange(query.period) });
  }
  if (query.status) and.push({ status: query.status });
  return and.length > 0 ? { AND: and } : {};
}
