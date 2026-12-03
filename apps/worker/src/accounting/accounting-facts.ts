import { Prisma } from '@prisma/client';
import {
  Decimal,
  cashExpenseRole,
  cashMovementEntry,
  cashShiftDifferenceEntry,
  costOfMovements,
  goodsReceiptEntry,
  importFileEntry,
  inBob,
  laPazToday,
  paymentAccountRole,
  purchaseInvoiceEntry,
  reverseLines,
  saleEntry,
  saleReturnEntry,
  supplierPaymentEntry,
  type EntryLineDraft,
} from '@rodasoft/domain';
import { PrismaService } from '../common/prisma.service';
import type { Prepared, SourceSpec } from './accounting-events';

type Db = Pick<
  PrismaService,
  | 'sale'
  | 'saleReturn'
  | 'creditNote'
  | 'stockMovement'
  | 'cashShift'
  | 'cashMovement'
  | 'goodsReceipt'
  | 'purchaseInvoice'
  | 'supplierPayment'
  | 'importFile'
  | 'costCenter'
  | 'journalEntry'
  | 'journalLine'
  | 'outboxEvent'
>;

const pending = (code: Extract<Prepared, { kind: 'PENDING' }>['code'], detail?: string | null, sourceNumber?: string | null, sourceDate?: Date | null): Prepared => ({
  kind: 'PENDING',
  code,
  detail: detail ?? null,
  sourceNumber: sourceNumber ?? null,
  sourceDate: sourceDate ?? null,
});

/** The decimal text of a Prisma decimal, a string or a number that came through the JSON of an event. */
const dec = (value: Prisma.Decimal | string | number | null | undefined, scale = 2): string => (value === null || value === undefined ? Decimal.zero().toString() : Decimal.of(String(value)).round(scale).toString());

/** The calendar day of a date-only column (`@db.Date`): it is stored at UTC midnight, so converting it to La Paz time would give the day before. */
const dayOfDate = (value: Date): string => value.toISOString().slice(0, 10);

/**
 * Reads the documents of the events and turns them into the facts the pure builders of `libs/domain` take. Nothing is written here: a missing document or
 * cost comes back as a reason to wait (`PENDING`), and a document with nothing to book as `SKIP`.
 */
export class AccountingFacts {
  constructor(
    private readonly db: Db,
    private readonly companyId: string,
    private readonly itRate: string,
  ) {}

  async prepare(event: string, spec: SourceSpec, payload: Record<string, unknown>, outboxId: string | null): Promise<Prepared> {
    switch (event) {
      case 'sale.completed':
        return this.sale(spec.sourceId);
      case 'sales.return.completed':
        return this.saleReturn(spec.sourceId, payload);
      case 'sales.cancellation.approved':
        return this.cancellation(spec.sourceId, outboxId);
      case 'sales.cash-shift.closed':
      case 'sales.cash-shift.reviewed':
        return this.shiftDifference(spec.sourceId);
      case 'sales.cash-movement.created':
      case 'sales.cash-expense.decided':
        return this.cashMovement(spec.sourceId);
      case 'goods-receipt.confirmed':
        return this.goodsReceipt(spec.sourceId);
      case 'purchase-invoice.registered':
        return this.purchaseInvoice(spec.sourceId);
      case 'supplier-payment.paid':
        return this.supplierPayment(spec.sourceId);
      case 'import-file.confirmed':
        return this.importFile(spec.sourceId, payload);
      default:
        return { kind: 'SKIP', reason: 'EVENT_NOT_BOOKED' };
    }
  }

  private async costCenterOf(branchId: string | null | undefined): Promise<string | null> {
    if (!branchId) return null;
    return (await this.db.costCenter.findFirst({ where: { companyId: this.companyId, branchId, status: 'ACTIVE' }, select: { id: true } }))?.id ?? null;
  }

  /** The stock movements of a document with their unit cost; `null` when one of them has none (the product had no cost yet). */
  private async movementCost(where: Prisma.StockMovementWhereInput): Promise<string | null> {
    const rows = await this.db.stockMovement.findMany({ where: { companyId: this.companyId, ...where }, select: { quantity: true, unitCost: true } });
    if (rows.some((row) => row.unitCost === null)) return null;
    return costOfMovements(rows.map((row) => ({ quantity: row.quantity, unitCost: row.unitCost?.toFixed(4) ?? '0.0000' }))).toString();
  }

  // ── Sales ──

  private async sale(saleId: string): Promise<Prepared> {
    const sale = await this.db.sale.findFirst({ where: { id: saleId, companyId: this.companyId }, include: { payments: true, shift: { select: { registerId: true } } } });
    if (!sale) return pending('SOURCE_NOT_FOUND');
    const cost = await this.movementCost({ type: 'SALE', refType: 'SALE', refId: saleId });
    if (cost === null) return pending('UNIT_COST_MISSING', null, sale.number, sale.createdAt);
    const costCenterId = await this.costCenterOf(sale.branchId);
    return {
      kind: 'ENTRY',
      day: laPazToday(sale.createdAt),
      sourceNumber: sale.number,
      sourceDate: sale.createdAt,
      build: (resolve) =>
        saleEntry(
          {
            number: sale.number,
            total: dec(sale.total),
            itRate: this.itRate,
            customerId: sale.customerId,
            origin: sale.origin,
            registerId: sale.shift?.registerId ?? null,
            costCenterId,
            payments: sale.payments.map((payment) => ({ method: payment.method, amount: dec(payment.amount) })),
            costOfSales: cost,
          },
          resolve,
        ),
    };
  }

  private async saleReturn(returnId: string, payload: Record<string, unknown>): Promise<Prepared> {
    const row = await this.db.saleReturn.findFirst({ where: { id: returnId, companyId: this.companyId }, include: { sale: { select: { number: true, customerId: true, branchId: true } }, creditNote: { select: { vatAdjusted: true } } } });
    if (!row) return pending('SOURCE_NOT_FOUND');
    const when = row.approvedAt ?? row.createdAt;
    const cost = await this.movementCost({ type: 'RETURN', refType: 'SALE_RETURN', refId: returnId });
    if (cost === null) return pending('UNIT_COST_MISSING', null, row.number, when);
    const shiftRegister = row.registerId ?? (row.shiftId ? (await this.db.cashShift.findFirst({ where: { id: row.shiftId, companyId: this.companyId }, select: { registerId: true } }))?.registerId : null) ?? null;
    const costCenterId = await this.costCenterOf(row.sale.branchId);
    return {
      kind: 'ENTRY',
      day: laPazToday(when),
      sourceNumber: row.number,
      sourceDate: when,
      build: (resolve) =>
        saleReturnEntry(
          {
            number: row.number,
            saleNumber: row.sale.number,
            total: dec(row.total),
            vatAdjusted: row.creditNote ? dec(row.creditNote.vatAdjusted) : undefined,
            itRate: this.itRate,
            refundMethod: row.refundMethod,
            paidOut: dec(payload['paidOut'] as string | number | undefined),
            creditReduction: dec(payload['creditReduction'] as string | number | undefined),
            customerId: row.sale.customerId,
            registerId: shiftRegister,
            costCenterId,
            returnedCost: cost,
          },
          resolve,
        ),
    };
  }

  /** The cancellation of a sale mirrors the entry the sale made, dated the day the cancellation was approved. */
  private async cancellation(saleId: string, outboxId: string | null): Promise<Prepared> {
    const sale = await this.db.sale.findFirst({ where: { id: saleId, companyId: this.companyId }, select: { number: true, createdAt: true } });
    if (!sale) return pending('SOURCE_NOT_FOUND');
    const original = await this.db.journalEntry.findFirst({
      where: { companyId: this.companyId, sourceType: 'SALE', sourceId: saleId, sourceEvent: 'sale.completed', status: { in: ['POSTED', 'REVERSED'] } },
      select: { id: true },
    });
    // a sale made before the books started has no entry to mirror: nothing to cancel
    if (!original) return pending('ORIGINAL_ENTRY_MISSING', null, sale.number, sale.createdAt);
    const lines = await this.db.journalLine.findMany({ where: { entryId: original.id }, orderBy: { lineNo: 'asc' } });
    const when = await this.eventTime(outboxId);
    const mirrored = reverseLines(
      lines.map(
        (line): EntryLineDraft => ({
          accountId: line.accountId,
          debit: dec(line.debit),
          credit: dec(line.credit),
          currency: line.currency,
          foreignAmount: line.foreignAmount ? dec(line.foreignAmount) : null,
          exchangeRate: line.exchangeRate ? dec(line.exchangeRate, 4) : null,
          partyType: line.partyType,
          partyId: line.partyId,
          costCenterId: line.costCenterId,
          gloss: line.gloss,
        }),
      ),
    );
    return { kind: 'ENTRY', day: laPazToday(when), sourceNumber: sale.number, sourceDate: when, build: () => ({ ok: true, entry: { gloss: `Anulación de venta ${sale.number}`, lines: mirrored } }) };
  }

  private async eventTime(outboxId: string | null): Promise<Date> {
    if (!outboxId || !/^\d+$/.test(outboxId)) return new Date();
    return (await this.db.outboxEvent.findUnique({ where: { id: BigInt(outboxId) }, select: { createdAt: true } }))?.createdAt ?? new Date();
  }

  // ── Cash ──

  private async shiftDifference(shiftId: string): Promise<Prepared> {
    const shift = await this.db.cashShift.findFirst({ where: { id: shiftId, companyId: this.companyId }, include: { register: { select: { branchId: true } } } });
    if (!shift) return pending('SOURCE_NOT_FOUND');
    const when = shift.closedAt ?? shift.openedAt;
    if (!shift.differenceAmount || shift.differenceAmount.isZero()) return { kind: 'SKIP', reason: 'NO_DIFFERENCE' };
    const costCenterId = await this.costCenterOf(shift.register.branchId);
    return {
      kind: 'ENTRY',
      day: laPazToday(when),
      sourceNumber: shift.number,
      sourceDate: when,
      build: (resolve) => cashShiftDifferenceEntry({ number: shift.number, difference: dec(shift.differenceAmount), registerId: shift.registerId, costCenterId }, resolve),
    };
  }

  private async cashMovement(movementId: string): Promise<Prepared> {
    const movement = await this.db.cashMovement.findFirst({ where: { id: movementId, companyId: this.companyId }, include: { shift: { include: { register: { select: { branchId: true } } } } } });
    if (!movement) return pending('SOURCE_NOT_FOUND');
    // an expense still waiting for approval, a rejected one, and the cash that sales and refunds already booked, post nothing here
    if (movement.status !== 'POSTED' || (movement.type !== 'INCOME' && movement.type !== 'EXPENSE')) return { kind: 'SKIP', reason: 'NOT_A_MANUAL_MOVEMENT' };
    const costCenterId = await this.costCenterOf(movement.shift.register.branchId);
    return {
      kind: 'ENTRY',
      day: laPazToday(movement.createdAt),
      sourceNumber: movement.shift.number,
      sourceDate: movement.createdAt,
      build: (resolve) =>
        cashMovementEntry(
          {
            type: movement.type as 'INCOME' | 'EXPENSE',
            amount: dec(movement.amount),
            concept: movement.concept,
            detail: movement.reason,
            shiftNumber: movement.shift.number,
            registerId: movement.shift.registerId,
            costCenterId,
          },
          resolve,
        ),
    };
  }

  // ── Purchasing ──

  private async goodsReceipt(receiptId: string): Promise<Prepared> {
    const receipt = await this.db.goodsReceipt.findFirst({ where: { id: receiptId, companyId: this.companyId } });
    if (!receipt) return pending('SOURCE_NOT_FOUND');
    // the receipt of an import is booked by its file (inventory against imports in transit)
    if (receipt.importFileId) return { kind: 'SKIP', reason: 'IMPORT_RECEIPT' };
    return {
      kind: 'ENTRY',
      day: laPazToday(receipt.confirmedAt),
      sourceNumber: receipt.number,
      sourceDate: receipt.confirmedAt,
      build: (resolve) => goodsReceiptEntry({ number: receipt.number, total: dec(receipt.total), currency: receipt.currency, exchangeRate: dec(receipt.exchangeRate, 4) }, resolve),
    };
  }

  private async purchaseInvoice(invoiceId: string): Promise<Prepared> {
    const invoice = await this.db.purchaseInvoice.findFirst({ where: { id: invoiceId, companyId: this.companyId } });
    if (!invoice) return pending('SOURCE_NOT_FOUND');
    const when = invoice.registeredAt ?? invoice.createdAt;
    const imported = invoice.purchaseOrderId ? await this.db.importFile.findFirst({ where: { companyId: this.companyId, purchaseOrderId: invoice.purchaseOrderId }, select: { id: true } }) : null;
    const destination = imported ? 'IN_TRANSIT' : invoice.purchaseOrderId || invoice.goodsReceiptId ? 'GRNI' : 'EXPENSE';
    // an observed invoice gives no VAT credit
    const vat = invoice.withVatCredit && invoice.status === 'REGISTERED' ? inBob(dec(invoice.vatCredit), invoice.currency, dec(invoice.exchangeRate, 4)).toString() : '0.00';
    return {
      kind: 'ENTRY',
      day: dayOfDate(invoice.date),
      sourceNumber: invoice.invoiceNumber,
      sourceDate: when,
      build: (resolve) =>
        purchaseInvoiceEntry(
          { invoiceNumber: invoice.invoiceNumber, supplierId: invoice.supplierId, totalBob: inBob(dec(invoice.total), invoice.currency, dec(invoice.exchangeRate, 4)).toString(), vatCreditBob: vat, destination },
          resolve,
        ),
    };
  }

  private async supplierPayment(paymentId: string): Promise<Prepared> {
    const payment = await this.db.supplierPayment.findFirst({ where: { id: paymentId, companyId: this.companyId }, include: { allocations: { include: { invoice: { select: { exchangeRate: true } } } } } });
    if (!payment) return pending('SOURCE_NOT_FOUND');
    const when = payment.paidAt ?? payment.createdAt;
    return {
      kind: 'ENTRY',
      day: dayOfDate(payment.date),
      sourceNumber: payment.number,
      sourceDate: when,
      build: (resolve) =>
        supplierPaymentEntry(
          {
            number: payment.number,
            supplierId: payment.supplierId,
            currency: payment.currency,
            paymentRate: payment.currency === 'USD' ? dec(payment.exchangeRate, 4) : '1.0000',
            bankRoles: [paymentAccountRole(payment.paymentAccountId), payment.currency === 'USD' ? 'bank.usd' : 'bank.bob'],
            allocations: payment.allocations.map((allocation) => ({ amount: dec(allocation.amount), invoiceRate: dec(allocation.invoice.exchangeRate, 4) })),
          },
          resolve,
        ),
    };
  }

  private async importFile(importFileId: string, payload: Record<string, unknown>): Promise<Prepared> {
    const file = await this.db.importFile.findFirst({ where: { id: importFileId, companyId: this.companyId } });
    if (!file) return pending('SOURCE_NOT_FOUND');
    const when = file.confirmedAt ?? file.createdAt;
    return {
      kind: 'ENTRY',
      day: laPazToday(when),
      sourceNumber: file.number,
      sourceDate: when,
      build: (resolve) => importFileEntry({ number: file.number, fobBob: dec(payload['fobBob'] as string | number | undefined), expensesBob: dec(payload['expensesBob'] as string | number | undefined) }, resolve),
    };
  }
}

export { cashExpenseRole };
