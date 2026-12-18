import { Injectable } from '@nestjs/common';
import {
  AGING_BUCKETS,
  Decimal,
  RECEIVABLES_PAGE_SIZE_DEFAULT,
  agingBuckets,
  customerReceivable,
  laPazToday,
  type AgingResponse,
  type AgingRow,
  type OpenItemFigures,
  type ReceivableRow,
  type ReceivablesResponse,
} from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { loadOpenItems, loadStoreCredit } from '../../sales/customers/customer-credit-balance';
import { isRealDay } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { dmy, type BookFile } from '../books/book-pdf';
import type { AgingQueryDto, ReceivablesQueryDto } from './receivables.dto';
import { XLSX_TYPE, safeText } from '../../../common/export';

const AGING_LABELS: Record<(typeof AGING_BUCKETS)[number], string> = {
  CURRENT: 'Por vencer',
  DAYS_1_30: '1 a 30 días',
  DAYS_31_60: '31 a 60 días',
  DAYS_61_90: '61 a 90 días',
  OVER_90: 'Más de 90 días',
};

/**
 * The customers' receivables (HU-CON-03, 14): who owes what, and the aging report. Everything comes from the same open items the POS and the CRM read
 * (`loadOpenItems`), so the figures cannot drift apart; a test proves they equal the ledger balance of `ar.customers` per customer.
 */
@Injectable()
export class ReceivablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
  ) {}

  /** Customers that owe something or hold store credit. "Solo vencidos" keeps those with an overdue amount. */
  async list(query: ReceivablesQueryDto): Promise<ReceivablesResponse> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? RECEIVABLES_PAGE_SIZE_DEFAULT;
    const today = laPazToday(new Date());
    const db = this.prisma.tenant;
    const [items, credit] = await Promise.all([loadOpenItems(db, null), loadStoreCredit(db, null)]);
    const ids = new Set([...items.keys(), ...credit.keys()]);
    const search = query.search?.trim();
    const customers = await db.customer.findMany({
      where: {
        id: { in: [...ids] },
        ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { code: { contains: search, mode: 'insensitive' } }, { documentNumber: { contains: search } }] } : {}),
      },
      select: { id: true, code: true, name: true },
    });
    const rows = customers
      .map((customer): ReceivableRow => {
        const receivable = customerReceivable(customer.id, items.get(customer.id) ?? [], today);
        return {
          customerId: customer.id,
          code: customer.code,
          name: customer.name,
          balance: receivable.balance,
          overdue: receivable.overdue,
          openItems: receivable.openSales,
          nextDueDate: receivable.nextDueDate,
          storeCredit: (credit.get(customer.id) ?? Decimal.zero()).toString(),
        };
      })
      .filter((row) => {
        const owes = !Decimal.of(row.balance).isZero();
        if (query.status === 'overdue') return !Decimal.of(row.overdue).isZero();
        if (query.status === 'open') return owes;
        return owes || !Decimal.of(row.storeCredit).isZero();
      })
      .sort((a, b) => Decimal.of(b.overdue).cmp(Decimal.of(a.overdue)) || Decimal.of(b.balance).cmp(Decimal.of(a.balance)) || a.name.localeCompare(b.name));
    const sum = (pick: (row: ReceivableRow) => string): string => rows.reduce((acc, row) => acc.add(Decimal.of(pick(row))), Decimal.zero()).toString();
    return {
      rows: rows.slice((page - 1) * pageSize, page * pageSize),
      total: rows.length,
      page,
      pageSize,
      totals: { balance: sum((row) => row.balance), overdue: sum((row) => row.overdue), storeCredit: sum((row) => row.storeCredit) },
    };
  }

  /** The aging of the receivables on a day: each customer's open items in "Por vencer", 1–30, 31–60, 61–90 and more than 90 days past due. */
  async aging(query: AgingQueryDto): Promise<AgingResponse> {
    const asOf = query.asOf ?? laPazToday(new Date());
    if (!isRealDay(asOf)) throw accountingErrors.rangeInvalid();
    const items = await loadOpenItems(this.prisma.tenant, null);
    const customers = await this.prisma.tenant.customer.findMany({ where: { id: { in: [...items.keys()] } }, select: { id: true, code: true, name: true } });
    const rows: AgingRow[] = [];
    let all: OpenItemFigures[] = [];
    for (const customer of customers) {
      const mine = items.get(customer.id) ?? [];
      const buckets = agingBuckets(mine, asOf);
      if (Decimal.of(buckets.total).isZero()) continue;
      all = all.concat(mine);
      const { total, ...byBucket } = buckets;
      rows.push({ customerId: customer.id, code: customer.code, name: customer.name, buckets: byBucket, total });
    }
    rows.sort((a, b) => Decimal.of(b.total).cmp(Decimal.of(a.total)) || a.name.localeCompare(b.name));
    return { asOf, rows, totals: agingBuckets(all, asOf) };
  }

  /** The aging as an Excel file. Exporting is audited. */
  async exportAging(query: AgingQueryDto, format: string): Promise<BookFile> {
    if (format !== 'xlsx') throw accountingErrors.formatInvalid();
    const report = await this.aging(query);
    const companyId = this.cls.get('companyId') ?? '';
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { legalName: true, nit: true } });
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Antigüedad');
    sheet.addRow([`ANTIGÜEDAD DE SALDOS POR COBRAR · al ${dmy(report.asOf)}`]).font = { bold: true };
    sheet.addRow([`${safeText(company?.legalName ?? '')} · NIT ${safeText(company?.nit ?? '')} · Expresado en bolivianos`]);
    sheet.addRow([]);
    sheet.addRow(['Código', 'Cliente', ...AGING_BUCKETS.map((bucket) => `${AGING_LABELS[bucket]} (Bs)`), 'Total (Bs)']).font = { bold: true };
    for (const row of report.rows) sheet.addRow([safeText(row.code), safeText(row.name), ...AGING_BUCKETS.map((bucket) => row.buckets[bucket]), row.total]);
    sheet.addRow(['', 'TOTAL', ...AGING_BUCKETS.map((bucket) => report.totals[bucket]), report.totals.total]).font = { bold: true };
    const content = Buffer.from(await workbook.xlsx.writeBuffer());
    await this.audit.log({ action: 'accounting.receivables.aging-export', entity: 'Receivables', entityId: report.asOf, after: { asOf: report.asOf, customers: report.rows.length, total: report.totals.total } });
    return { filename: `antiguedad-de-saldos-${report.asOf}.xlsx`, contentType: XLSX_TYPE, content, draft: false };
  }
}
