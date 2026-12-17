import { Injectable } from '@nestjs/common';
import { Decimal, amountInBob, bankingRisk, type BankingRiskResponse, type BankingRiskRow } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { accountingErrors } from '../accounting.errors';
import { isRealDay } from '../accounting-validation';
import { bookFilename, dmy, type BookFile } from '../books/book-pdf';
import { tablesToXlsx, type TableSpec } from '../books/table-files';
import { dayOf } from './taxes.shared';
import { XLSX_TYPE, safeText } from '../../../common/export';

/**
 * "Crédito fiscal en riesgo" (HU-CON-28, Ley 843 Bancarización): the registered purchase invoices at or above the threshold that were not paid completely
 * through the bank, with the VAT credit that could be lost, and the cash expenses of the POS at or above it. The supplier payments of the system are always
 * transfers or cheques, so what is missing is what no payment covers yet or what was paid outside the system.
 */
@Injectable()
export class BankingRiskService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  async report(from: string, to: string): Promise<BankingRiskResponse> {
    if (!isRealDay(from) || !isRealDay(to) || from > to) throw accountingErrors.rangeInvalid();
    const threshold = await this.settings.get('accounting.bankingThreshold');
    const range = { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) };
    const invoices = await this.prisma.tenant.purchaseInvoice.findMany({
      where: { documentKind: 'INVOICE', status: { in: ['REGISTERED', 'OBSERVED'] }, date: range },
      orderBy: [{ date: 'asc' }, { invoiceNumber: 'asc' }],
      select: { id: true, invoiceNumber: true, date: true, total: true, vatCredit: true, exchangeRate: true, supplier: { select: { name: true } } },
    });
    const paid = invoices.length
      ? await this.prisma.tenant.supplierPaymentAllocation.groupBy({ by: ['invoiceId'], where: { invoiceId: { in: invoices.map((invoice) => invoice.id) }, payment: { status: 'PAID' } }, _sum: { amount: true } })
      : [];
    const paidBy = new Map(paid.map((row) => [row.invoiceId, row._sum.amount?.toFixed(2) ?? '0.00']));
    const byId = new Map(invoices.map((invoice) => [invoice.id, invoice]));
    const risks = bankingRisk(
      invoices.map((invoice) => {
        const rate = invoice.exchangeRate.toFixed(4);
        return { id: invoice.id, total: amountInBob(invoice.total.toFixed(2), rate), vatCredit: amountInBob(invoice.vatCredit.toFixed(2), rate), bankPaid: amountInBob(paidBy.get(invoice.id) ?? '0.00', rate) };
      }),
      threshold,
    );
    const rows: BankingRiskRow[] = risks.map((risk) => {
      const invoice = byId.get(risk.id);
      return {
        kind: 'PURCHASE_INVOICE',
        id: risk.id,
        date: invoice ? dayOf(invoice.date) : from,
        description: invoice?.supplier.name ?? '',
        reference: invoice?.invoiceNumber ?? '',
        total: risk.total,
        bankPaid: risk.bankPaid,
        unbanked: risk.unbanked,
        vatCredit: risk.vatCredit,
      };
    });

    const expenses = await this.prisma.tenant.cashMovement.findMany({
      where: { type: 'EXPENSE', status: 'POSTED', amount: { gte: threshold }, createdAt: { gte: new Date(`${from}T04:00:00Z`), lt: new Date(`${dayAfter(to)}T04:00:00Z`) } },
      orderBy: { createdAt: 'asc' },
      select: { id: true, amount: true, concept: true, reason: true, createdAt: true },
    });
    for (const expense of expenses) {
      rows.push({
        kind: 'CASH_EXPENSE',
        id: expense.id,
        date: dayOf(new Date(expense.createdAt.getTime() - 4 * 3_600_000)),
        description: expense.reason ?? expense.concept ?? '',
        reference: expense.concept ?? '',
        total: expense.amount.toFixed(2),
        bankPaid: '0.00',
        unbanked: expense.amount.toFixed(2),
        vatCredit: '0.00',
      });
    }
    rows.sort((a, b) => a.date.localeCompare(b.date));
    const sum = (pick: (row: BankingRiskRow) => string): string => rows.reduce((acc, row) => acc.add(Decimal.of(pick(row))), Decimal.zero()).toString();
    return { from, to, threshold, rows, totals: { unbanked: sum((row) => row.unbanked), vatCredit: sum((row) => row.vatCredit) } };
  }

  async export(from: string, to: string): Promise<BookFile> {
    const data = await this.report(from, to);
    const companyId = this.cls.get('companyId');
    const company = companyId ? await this.prisma.company.findUnique({ where: { id: companyId }, select: { legalName: true, nit: true } }) : null;
    const table: TableSpec = {
      title: `Compras y pagos desde Bs ${data.threshold} sin pago bancario`,
      columns: [
        { header: 'Documento', width: 130 },
        { header: 'Fecha', width: 62 },
        { header: 'Total', width: 64 },
        { header: 'Pagado por banco', width: 74 },
        { header: 'Sin banco', width: 64 },
        { header: 'Crédito fiscal en riesgo', width: 84 },
      ],
      rows: [
        ...data.rows.map((row) => ({ cells: [safeText(`${row.kind === 'PURCHASE_INVOICE' ? 'Factura' : 'Egreso de caja'} ${row.reference} · ${row.description}`), dmy(row.date), row.total, row.bankPaid, row.unbanked, row.vatCredit] })),
        { cells: ['Totales', '', '', '', data.totals.unbanked, data.totals.vatCredit], bold: true },
      ],
    };
    const content = await tablesToXlsx({
      sheetName: 'Crédito fiscal en riesgo',
      heading: 'CRÉDITO FISCAL EN RIESGO · BANCARIZACIÓN',
      infoTitle: 'Bancarización',
      header: { company: company?.legalName ?? '', nit: company?.nit ?? '', range: `${dmy(from)} al ${dmy(to)}`, draft: false },
      tables: [table],
    });
    await this.audit.log({ action: 'accounting.banking-risk.export', entity: 'BankingRisk', after: { from, to, rows: data.rows.length, threshold: data.threshold } });
    return { filename: bookFilename(`bancarizacion-${from}-${to}`, 'xlsx', false), contentType: XLSX_TYPE, content, draft: false };
  }
}

const dayAfter = (day: string): string => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
};
