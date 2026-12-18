import { Injectable } from '@nestjs/common';
import { Decimal, conversionsBySale, customerReceivable, laPazToday, statementLines, type StatementEvent, type StatementResponse } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { asClient } from '../../purchasing/purchasing-transaction';
import { loadOpenItems, loadReturnSplits, loadStoreCredit } from '../../sales/customers/customer-credit-balance';
import { isRealDay } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { BOOK_MARGIN, BOOK_PAGE_BOTTOM, createBookPdf, dmy, type BookFile } from '../books/book-pdf';
import { dayOf } from './receivables.shared';
import { safeText } from '../../../common/export';

const MARGIN = BOOK_MARGIN;
const KIND_LABEL: Record<StatementEvent['kind'], string> = { OPENING: 'Apertura', SALE: 'Venta a crédito', RETURN: 'Devolución', COLLECTION: 'Cobro', CONVERSION: 'Pasa a saldo a favor', REFUND: 'Devolución de saldo' };
const METHOD_LABEL: Record<string, string> = { CASH: 'Efectivo', TRANSFER: 'Transferencia', DEPOSIT: 'Depósito', CHEQUE: 'Cheque', QR: 'QR', STORE_CREDIT: 'Saldo a favor', CARD: 'Tarjeta' };

/**
 * The customer statement (HU-CON-14, 15): the credit sales, returns, collections, store credit and refunds of one customer in date order with the running
 * balance, as data, as a PDF and by e-mail. Cancelled sales, collections and refunds have no effect, so they do not appear. It reads the same documents the
 * balance reads, so its closing balance is the balance of the customer.
 */
@Injectable()
export class StatementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly settings: SettingsService,
  ) {}

  async get(customerId: string, fromText?: string, toText?: string): Promise<StatementResponse> {
    const { from, to } = this.range(fromText, toText);
    const db = this.prisma.tenant;
    const customer = await db.customer.findFirst({ where: { id: customerId }, select: { id: true, code: true, name: true, email: true, documentNumber: true } });
    if (!customer) throw accountingErrors.customerNotFound();
    const today = laPazToday(new Date());
    const [events, items, credit] = await Promise.all([this.events(customerId), loadOpenItems(db, [customerId]), loadStoreCredit(db, [customerId])]);
    const receivable = customerReceivable(customerId, items.get(customerId) ?? [], today);
    return {
      customer: { id: customer.id, code: customer.code, name: customer.name, email: customer.email, nit: customer.documentNumber },
      statement: statementLines(events, { from, to }),
      balance: receivable.balance,
      overdue: receivable.overdue,
      storeCredit: (credit.get(customerId) ?? Decimal.zero()).toString(),
    };
  }

  async pdf(customerId: string, from?: string, to?: string): Promise<BookFile> {
    const response = await this.get(customerId, from, to);
    const content = await this.render(response);
    await this.audit.log({ action: 'accounting.statement.export', entity: 'Customer', entityId: customerId, after: { from: response.statement.from, to: response.statement.to, format: 'pdf' } });
    return { filename: `estado-de-cuenta-${response.customer.code}-${response.statement.to}.pdf`, contentType: 'application/pdf', content, draft: false };
  }

  /** Sends the statement as a PDF through the outbox. `email` defaults to the one of the customer. */
  async email(customerId: string, input: { email?: string; from?: string; to?: string }): Promise<{ queued: true; to: string }> {
    const companyId = this.cls.get('companyId') ?? '';
    const response = await this.get(customerId, input.from, input.to);
    const to = (input.email ?? response.customer.email ?? '').trim();
    if (!to) throw accountingErrors.customerEmailMissing();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw accountingErrors.customerEmailInvalid();
    const [company, subject] = await Promise.all([this.company(companyId), this.settings.get('accounting.statement.emailSubject')]);
    const pdf = await this.render(response);
    const { statement } = response;
    await this.prisma.tenant.$transaction(async (tx) => {
      await this.outbox.publish(
        'customer-statement.email',
        {
          email: to,
          subject,
          company: company.name,
          customerCode: response.customer.code,
          customer: response.customer.name,
          range: `del ${statement.from ? dmy(statement.from) : 'inicio'} al ${dmy(statement.to)}`,
          balanceText: `Saldo por cobrar a la fecha: Bs ${response.balance}`,
          pdfBase64: pdf.toString('base64'),
        },
        { tx: asClient(tx), companyId },
      );
      await this.audit.log({ action: 'accounting.statement.email', entity: 'Customer', entityId: customerId, after: { to, from: statement.from, toDate: statement.to } }, asClient(tx));
    });
    return { queued: true, to };
  }

  /** Every event of the customer's accounts, cancelled documents left out. */
  private async events(customerId: string): Promise<StatementEvent[]> {
    const db = this.prisma.tenant;
    const events: StatementEvent[] = [];
    const items = (await loadOpenItems(db, [customerId])).get(customerId) ?? [];
    for (const item of items) {
      if (item.status === 'CANCELLED') continue;
      events.push({ kind: item.kind, id: item.id, number: item.documentNumber, date: item.date, at: `${item.date}T00:00:00Z`, detail: item.kind === 'SALE' ? `Vence ${dmy(item.dueDate)}` : 'Saldo inicial', receivable: item.amount, storeCredit: '0.00' });
    }
    // a return of a credit sale reduces the debt by the part that was never collected, and the money part of a STORE_CREDIT return becomes store credit
    const returns = await db.saleReturn.findMany({
      where: { status: 'APPROVED', sale: { customerId, status: { not: 'CANCELLED' } } },
      select: { id: true, number: true, total: true, refundMethod: true, approvedAt: true, createdAt: true, sale: { select: { number: true } } },
    });
    const splits = await loadReturnSplits(db, returns.map((row) => row.id));
    for (const row of returns) {
      const split = splits.get(row.id);
      const onCredit = Decimal.of(split?.onCredit ?? '0.00');
      const paidOut = Decimal.of(split?.paidOut ?? row.total.toFixed(2));
      const credited = row.refundMethod === 'STORE_CREDIT' ? paidOut : Decimal.zero();
      if (onCredit.isZero() && credited.isZero()) continue;
      const when = row.approvedAt ?? row.createdAt;
      events.push({ kind: 'RETURN', id: row.id, number: row.number, date: laPazToday(when), at: when.toISOString(), detail: `Venta ${row.sale.number}`, receivable: onCredit.neg().toString(), storeCredit: credited.toString() });
    }
    const collections = await db.collection.findMany({
      where: { customerId, status: 'REGISTERED' },
      select: { id: true, number: true, date: true, createdAt: true, total: true, tenders: { select: { method: true, amount: true } } },
    });
    for (const row of collections) {
      const applied = row.tenders.filter((tender) => tender.method === 'STORE_CREDIT').reduce((acc, tender) => acc.add(Decimal.of(tender.amount.toFixed(2))), Decimal.zero());
      const methods = [...new Set(row.tenders.map((tender) => METHOD_LABEL[tender.method] ?? tender.method))].join(', ');
      events.push({ kind: 'COLLECTION', id: row.id, number: row.number, date: dayOf(row.date), at: row.createdAt.toISOString(), detail: methods, receivable: Decimal.of(row.total.toFixed(2)).neg().toString(), storeCredit: applied.neg().toString() });
    }
    // what was collected on a sale later cancelled or returned stops being receivable and becomes store credit (HU-CON-03)
    const conversions = conversionsBySale(items);
    if (conversions.size > 0) {
      const sales = await db.sale.findMany({
        where: { id: { in: [...conversions.keys()] } },
        select: { id: true, number: true, status: true, updatedAt: true, returns: { where: { status: 'APPROVED' }, select: { approvedAt: true, createdAt: true } } },
      });
      for (const sale of sales) {
        const amount = conversions.get(sale.id) as Decimal;
        const latest = sale.returns.map((row) => (row.approvedAt ?? row.createdAt).getTime()).reduce((max, time) => Math.max(max, time), 0);
        const when = sale.status === 'CANCELLED' ? sale.updatedAt : new Date(latest);
        events.push({ kind: 'CONVERSION', id: sale.id, number: sale.number, date: laPazToday(when), at: when.toISOString(), detail: sale.status === 'CANCELLED' ? 'Venta anulada' : 'Devolución', receivable: amount.toString(), storeCredit: amount.toString() });
      }
    }
    const refunds = await db.storeCreditRefund.findMany({ where: { customerId, status: 'REFUNDED' }, select: { id: true, number: true, date: true, createdAt: true, amount: true, method: true } });
    for (const row of refunds) {
      events.push({ kind: 'REFUND', id: row.id, number: row.number, date: dayOf(row.date), at: row.createdAt.toISOString(), detail: METHOD_LABEL[row.method] ?? row.method, receivable: '0.00', storeCredit: Decimal.of(row.amount.toFixed(2)).neg().toString() });
    }
    return events;
  }

  private range(fromText?: string, toText?: string): { from: string | null; to: string } {
    const to = toText ?? laPazToday(new Date());
    if (!isRealDay(to) || (fromText !== undefined && !isRealDay(fromText)) || (fromText !== undefined && fromText > to)) throw accountingErrors.rangeInvalid();
    return { from: fromText ?? null, to };
  }

  private async company(companyId: string): Promise<{ name: string; nit: string }> {
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { legalName: true, nit: true } });
    return { name: company?.legalName ?? '', nit: company?.nit ?? '' };
  }

  private async render(response: StatementResponse): Promise<Buffer> {
    const company = await this.company(this.cls.get('companyId') ?? '');
    const { statement, customer } = response;
    const header = { company: company.name, nit: company.nit, range: `${statement.from ? dmy(statement.from) : 'Inicio'} al ${dmy(statement.to)}`, draft: false };
    return createBookPdf({ heading: 'ESTADO DE CUENTA', infoTitle: `Estado de cuenta ${customer.code}`, header }, (doc) => {
      const x = { date: MARGIN, number: MARGIN + 52, detail: MARGIN + 130, charge: 350, payment: 410, balance: 480 };
      doc.font('Helvetica-Bold').fontSize(10).text(`${safeText(customer.code)} · ${safeText(customer.name)}${customer.nit ? ` · NIT/CI ${safeText(customer.nit)}` : ''}`, MARGIN, doc.y);
      doc.moveDown(0.3);
      const head = (): void => {
        const y = doc.y;
        doc.font('Helvetica-Bold').fontSize(8);
        doc.text('Fecha', x.date, y, { width: 50, lineBreak: false });
        doc.text('Documento', x.number, y, { width: 76, lineBreak: false });
        doc.text('Detalle', x.detail, y, { width: 210, lineBreak: false });
        doc.text('Cargo', x.charge, y, { width: 56, align: 'right', lineBreak: false });
        doc.text('Abono', x.payment, y, { width: 56, align: 'right', lineBreak: false });
        doc.text('Saldo', x.balance, y, { width: 90, align: 'right', lineBreak: false });
        doc.y = y + 13;
      };
      head();
      const row = (cells: { date?: string; number?: string; detail: string; charge?: string; payment?: string; balance: string }, bold = false): void => {
        if (doc.y > BOOK_PAGE_BOTTOM - 20) {
          doc.addPage();
          head();
        }
        const y = doc.y;
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
        doc.text(cells.date ?? '', x.date, y, { width: 50, lineBreak: false });
        doc.text(cells.number ?? '', x.number, y, { width: 76, lineBreak: false });
        doc.text(cells.detail, x.detail, y, { width: 210, lineBreak: false });
        doc.text(cells.charge ?? '', x.charge, y, { width: 56, align: 'right', lineBreak: false });
        doc.text(cells.payment ?? '', x.payment, y, { width: 56, align: 'right', lineBreak: false });
        doc.text(cells.balance, x.balance, y, { width: 90, align: 'right', lineBreak: false });
        doc.y = y + 11;
      };
      row({ detail: 'Saldo inicial', balance: statement.openingBalance }, true);
      for (const line of statement.lines) {
        row({
          date: dmy(line.date),
          number: line.number,
          detail: safeText(`${KIND_LABEL[line.kind]}${line.detail ? ` · ${line.detail}` : ''}`),
          charge: Decimal.of(line.charge).isZero() ? '' : line.charge,
          payment: Decimal.of(line.payment).isZero() ? '' : line.payment,
          balance: line.balance,
        });
      }
      row({ detail: 'TOTAL', charge: statement.totalCharges, payment: statement.totalPayments, balance: statement.closingBalance }, true);
      if (statement.lines.length === 0) doc.font('Helvetica').text('No hay movimientos en el rango.', MARGIN, doc.y + 6);
      doc.moveDown(1);
      doc.font('Helvetica-Bold').fontSize(9).text(`Saldo por cobrar a hoy: Bs ${response.balance}   ·   Vencido: Bs ${response.overdue}   ·   Saldo a favor: Bs ${response.storeCredit}`, MARGIN, doc.y);
    });
  }
}
