import { Injectable } from '@nestjs/common';
import {
  Decimal,
  WITHHOLDING_KIND_LABELS,
  WITHHOLDING_SERIES,
  isTaxPeriodOf,
  lastDayOfPeriod,
  withholdingFor,
  type WithholdingKind,
  type WithholdingRates,
  type WithholdingRow,
  type WithholdingsResponse,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { nextSeriesNumber } from '../../sales/document-sequence';
import { accountingErrors } from '../accounting.errors';
import { XLSX_TYPE, safeText } from '../accounting-validation';
import { bookFilename, createBookPdf, dmy, type BookFile } from '../books/book-pdf';
import { tablesToXlsx, type TableSpec } from '../books/table-files';
import { dayOf } from './taxes.shared';

export interface WithholdingFact {
  number: string;
  invoiceId: string;
  iueAmount: string;
  itAmount: string;
  grossedUp: boolean;
}

/**
 * Creates the withholdings of a supplier payment (HU-CON-27): one row per allocation to a purchase without invoice, numbered `RT-0001`, with the
 * amounts the settings' rates give. Called by the purchasing payments service inside its transaction, so the payment and its withholdings never disagree.
 */
export async function createWithholdings(
  tx: TenantTransaction,
  input: {
    companyId: string;
    paymentId: string;
    assume: boolean;
    allocations: readonly { invoiceId: string; amount: string }[];
    invoices: ReadonlyMap<string, { documentKind: string; withholdingKind: WithholdingKind }>;
    rates: WithholdingRates;
  },
): Promise<WithholdingFact[]> {
  const facts: WithholdingFact[] = [];
  // sorted by invoice so that two payments take their numbers in the same order
  const sorted = [...input.allocations].sort((a, b) => a.invoiceId.localeCompare(b.invoiceId));
  for (const allocation of sorted) {
    const invoice = input.invoices.get(allocation.invoiceId);
    if (!invoice || invoice.documentKind !== 'NO_INVOICE') continue;
    const result = withholdingFor(allocation.amount, invoice.withholdingKind, input.rates, input.assume);
    const rate = input.rates[invoice.withholdingKind];
    const number = await nextSeriesNumber(tx, input.companyId, WITHHOLDING_SERIES);
    await tx.withholding.create({
      data: {
        companyId: input.companyId,
        number,
        paymentId: input.paymentId,
        invoiceId: allocation.invoiceId,
        kind: invoice.withholdingKind,
        base: result.base,
        iueAmount: result.iueAmount,
        itAmount: result.itAmount,
        iueRate: rate.iue,
        itRate: rate.it,
        grossedUp: result.grossedUp,
      },
    });
    facts.push({ number, invoiceId: allocation.invoiceId, iueAmount: result.iueAmount, itAmount: result.itAmount, grossedUp: result.grossedUp });
  }
  return facts;
}

const COLUMNS = [
  { header: 'Comprobante', width: 60 },
  { header: 'Fecha', width: 62 },
  { header: 'Pago', width: 56 },
  { header: 'Proveedor / documento', width: 150 },
  { header: 'Base', width: 62 },
  { header: 'IUE', width: 56 },
  { header: 'IT', width: 56 },
];

/** The withholding vouchers: the monthly list that feeds the F-570 and F-410, their Excel and the printable voucher of each one. */
@Injectable()
export class WithholdingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
  ) {}

  async list(month: string): Promise<WithholdingsResponse> {
    if (!isTaxPeriodOf('F200', month)) throw accountingErrors.taxMonthInvalid();
    const rows = await this.prisma.tenant.withholding.findMany({
      where: { payment: { status: 'PAID', date: { gte: new Date(`${month}-01T00:00:00Z`), lte: new Date(`${lastDayOfPeriod(month)}T00:00:00Z`) } } },
      orderBy: [{ number: 'asc' }],
      include: { payment: { select: { id: true, number: true, date: true, supplier: { select: { name: true } } } }, invoice: { select: { invoiceNumber: true } } },
    });
    const mapped = rows.map(
      (row): WithholdingRow => ({
        id: row.id,
        number: row.number,
        date: dayOf(row.payment.date),
        paymentNumber: row.payment.number,
        paymentId: row.payment.id,
        invoiceNumber: row.invoice.invoiceNumber,
        supplierName: row.payment.supplier.name,
        kind: row.kind,
        base: row.base.toFixed(2),
        iueAmount: row.iueAmount.toFixed(2),
        itAmount: row.itAmount.toFixed(2),
        total: row.iueAmount.add(row.itAmount).toFixed(2),
        grossedUp: row.grossedUp,
        status: row.status,
      }),
    );
    const active = mapped.filter((row) => row.status === 'ACTIVE');
    const sum = (pick: (row: WithholdingRow) => string): string => active.reduce((acc, row) => acc.add(Decimal.of(pick(row))), Decimal.zero()).toString();
    return { month, rows: mapped, totals: { base: sum((row) => row.base), iue: sum((row) => row.iueAmount), it: sum((row) => row.itAmount), total: sum((row) => row.total) } };
  }

  /** The month's vouchers and the totals of the two forms, as an Excel file. */
  async exportMonth(month: string): Promise<BookFile> {
    const data = await this.list(month);
    const company = await this.company();
    const active = data.rows.filter((row) => row.status === 'ACTIVE');
    const table: TableSpec = {
      title: `Retenciones de ${month}`,
      columns: COLUMNS,
      rows: [
        ...active.map((row) => ({
          cells: [
            safeText(row.number),
            dmy(row.date),
            row.paymentNumber,
            safeText(`${row.supplierName} · ${row.invoiceNumber} · ${WITHHOLDING_KIND_LABELS[row.kind]}${row.grossedUp ? ' (asumida)' : ''}`),
            row.base,
            row.iueAmount,
            row.itAmount,
          ],
        })),
        { cells: ['Totales', '', '', '', data.totals.base, data.totals.iue, data.totals.it], bold: true },
      ],
      notes: [`F-570 (IUE): Bs ${data.totals.iue} · F-410 (IT): Bs ${data.totals.it}`],
    };
    const content = await tablesToXlsx({
      sheetName: 'Retenciones',
      heading: 'RESUMEN MENSUAL DE RETENCIONES',
      infoTitle: 'Retenciones',
      header: { company: company.name, nit: company.nit, range: `${dmy(`${month}-01`)} al ${dmy(lastDayOfPeriod(month))}`, draft: false },
      tables: [table],
    });
    await this.audit.log({ action: 'accounting.withholdings.export', entity: 'Withholding', after: { month, vouchers: active.length } });
    return { filename: bookFilename(`retenciones-${month}`, 'xlsx', false), contentType: XLSX_TYPE, content, draft: false };
  }

  /** The printable voucher of one withholding. */
  async voucherPdf(id: string): Promise<BookFile> {
    const row = await this.prisma.tenant.withholding.findFirst({
      where: { id },
      include: {
        payment: { select: { number: true, date: true, supplier: { select: { name: true, nit: true } } } },
        invoice: { select: { invoiceNumber: true, date: true } },
      },
    });
    if (!row) throw accountingErrors.withholdingNotFound();
    const company = await this.company();
    const lines: [string, string][] = [
      ['Comprobante', row.number],
      ['Fecha del pago', dmy(dayOf(row.payment.date))],
      ['Pago a proveedor', row.payment.number],
      ['Proveedor', `${row.payment.supplier.name}${row.payment.supplier.nit ? ` · NIT ${row.payment.supplier.nit}` : ''}`],
      ['Documento', `Recibo ${row.invoice.invoiceNumber} del ${dmy(dayOf(row.invoice.date))}`],
      ['Tipo de compra', WITHHOLDING_KIND_LABELS[row.kind]],
      ['Base de cálculo', `Bs ${row.base.toFixed(2)}${row.grossedUp ? ' (incluye la retención asumida por la empresa)' : ''}`],
      [`IUE ${row.iueRate.toFixed(2)} %`, `Bs ${row.iueAmount.toFixed(2)}`],
      [`IT ${row.itRate.toFixed(2)} %`, `Bs ${row.itAmount.toFixed(2)}`],
      ['Total retenido', `Bs ${row.iueAmount.add(row.itAmount).toFixed(2)}`],
      ['Estado', row.status === 'ACTIVE' ? 'Vigente' : 'Anulado'],
    ];
    const content = await createBookPdf(
      {
        heading: 'COMPROBANTE DE RETENCIÓN',
        infoTitle: `Comprobante de retención ${row.number}`,
        header: { company: company.name, nit: company.nit, range: dmy(dayOf(row.payment.date)), draft: false },
        periodLabel: `Comprobante ${row.number}`,
      },
      (doc) => {
        doc.moveDown(1);
        for (const [label, value] of lines) {
          const y = doc.y;
          doc.font('Helvetica-Bold').fontSize(10).text(label, 40, y, { width: 170, lineBreak: false });
          doc.font('Helvetica').fontSize(10).text(value, 215, y, { width: 357 });
          doc.moveDown(0.6);
        }
        doc.moveDown(4);
        const y = doc.y;
        doc.moveTo(60, y).lineTo(260, y).lineWidth(0.5).stroke();
        doc.moveTo(340, y).lineTo(540, y).lineWidth(0.5).stroke();
        doc.font('Helvetica').fontSize(8).text('Firma del agente de retención', 60, y + 4, { width: 200, align: 'center' });
        doc.text('Recibí conforme (proveedor)', 340, y + 4, { width: 200, align: 'center' });
      },
    );
    await this.audit.log({ action: 'accounting.withholdings.print', entity: 'Withholding', entityId: id, after: { number: row.number } });
    return { filename: `${row.number}.pdf`, contentType: 'application/pdf', content, draft: false };
  }

  private async company(): Promise<{ name: string; nit: string }> {
    const companyId = this.cls.get('companyId');
    const company = companyId ? await this.prisma.company.findUnique({ where: { id: companyId }, select: { legalName: true, nit: true } }) : null;
    return { name: company?.legalName ?? '', nit: company?.nit ?? '' };
  }
}
