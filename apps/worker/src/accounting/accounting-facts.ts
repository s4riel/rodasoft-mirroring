import { Prisma } from '@prisma/client';
import {
  Decimal,
  cashExpenseRole,
  cashMovementEntry,
  acquisitionEntry,
  bankMovementEntry,
  bankRolesOf,
  cashShiftDifferenceEntry,
  collectionEntry,
  cancellationWithStoreCredit,
  costOfMovements,
  depreciationRunEntry,
  disposalEntry,
  goodsReceiptEntry,
  importFileEntry,
  inBob,
  laPazToday,
  lastDayOfPeriod,
  paymentAccountRole,
  purchaseInvoiceEntry,
  reverseLines,
  saleEntry,
  saleReturnEntry,
  storeCreditRefundEntry,
  supplierPaymentEntry,
  vatSettlementEntry,
  itSettlementEntry,
  iueProvisionEntry,
  taxPaymentEntry,
  TAX_PAYABLE_ROLE,
  TAX_FORM_LABELS,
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
  | 'collection'
  | 'collectionAllocation'
  | 'storeCreditRefund'
  | 'bankMovement'
  | 'fixedAsset'
  | 'depreciationRun'
  | 'taxReturn'
  | 'withholding'
  | 'fiscalYear'
  | 'paymentAccount'
  | 'costCenter'
  | 'journalEntry'
  | 'journalLine'
  | 'outboxEvent'
>;

/** `refType` of the cash movements that receivables write: they are booked by the collection or the refund entry, never as `income.other`. */
const RECEIVABLES_REF_TYPES: readonly string[] = ['COLLECTION', 'COLLECTION_CANCEL', 'STORE_CREDIT_REFUND', 'STORE_CREDIT_REFUND_CANCEL'];

/** `refType` of the cash movements of a bank deposit or withdrawal (HU-CON-16): the bank movement entry already debits or credits the register. */
const BANK_REF_TYPES: readonly string[] = ['BANK_DEPOSIT', 'BANK_DEPOSIT_CANCEL', 'BANK_WITHDRAWAL', 'BANK_WITHDRAWAL_CANCEL'];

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
      case 'collection.registered':
        return this.collection(spec.sourceId);
      case 'collection.cancelled':
        return this.collectionCancelled(spec.sourceId, outboxId);
      case 'store-credit.refunded':
        return this.storeCreditRefund(spec.sourceId);
      case 'store-credit.refund-cancelled':
        return this.storeCreditRefundCancelled(spec.sourceId, outboxId);
      case 'bank-movement.registered':
        return this.bankMovement(spec.sourceId);
      case 'bank-movement.cancelled':
        return this.bankMovementCancelled(spec.sourceId, outboxId);
      case 'fixed-asset.registered':
        return this.fixedAssetRegistered(spec.sourceId);
      case 'fixed-asset.disposed':
        return this.fixedAssetDisposed(spec.sourceId, payload);
      case 'depreciation-run.posted':
        return this.depreciationRunPosted(spec.sourceId);
      case 'depreciation-run.cancelled':
        return this.depreciationRunCancelled(spec.sourceId, outboxId);
      case 'tax-return.filed':
        return this.taxReturnFiled(spec.sourceId);
      case 'tax-return.reopened':
        return this.taxReturnReopened(spec.sourceId, payload, outboxId);
      case 'tax-return.paid':
        return this.taxReturnPaid(spec.sourceId);
      case 'iue.provisioned':
        return this.iueProvisioned(spec.sourceId);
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
    const posBankAccounts = await this.posBankAccounts();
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
            // a web order is invoiced as an ORDER sale; `WEB` only marks sales orders
            origin: sale.origin === 'POS' ? 'POS' : 'ORDER',
            registerId: sale.shift?.registerId ?? null,
            costCenterId,
            payments: sale.payments.map((payment) => ({ method: payment.method, amount: dec(payment.amount) })),
            posBankAccounts,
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
    const posBankAccounts = await this.posBankAccounts();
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
            posBankAccounts,
            paidOut: dec(payload['paidOut'] as string | number | undefined),
            creditReduction: dec(payload['creditReduction'] as string | number | undefined),
            creditConverted: dec(payload['creditConverted'] as string | number | undefined),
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
    const sale = await this.db.sale.findFirst({ where: { id: saleId, companyId: this.companyId }, select: { number: true, createdAt: true, customerId: true } });
    if (!sale) return pending('SOURCE_NOT_FOUND');
    const gloss = `Anulación de venta ${sale.number}`;
    const prepared = await this.reversalOf({ sourceType: 'SALE', sourceId: saleId, sourceEvent: 'sale.completed' }, sale.number, sale.createdAt, gloss, outboxId);
    if (prepared.kind !== 'ENTRY') return prepared;
    // what the customer already paid on the credit is not given back from Cuentas por cobrar: it becomes Saldo a favor (HU-CON-03)
    const collected = await this.db.collectionAllocation.aggregate({
      where: { companyId: this.companyId, salePayment: { saleId, method: 'CREDIT' }, collection: { status: 'REGISTERED' } },
      _sum: { amount: true },
    });
    const converted = dec(collected._sum.amount);
    if (Decimal.of(converted).isZero()) return prepared;
    const base = prepared.build;
    return {
      ...prepared,
      build: (resolve) => {
        const built = base(resolve);
        return built.ok ? cancellationWithStoreCredit(gloss, built.entry.lines, converted, sale.customerId, resolve) : built;
      },
    };
  }

  /** The mirror of the entry a document made (swapped debits and credits), dated the day the event happened. A document with no entry has nothing to reverse. */
  private async reversalOf(original: SourceSpec, number: string, createdAt: Date, gloss: string, outboxId: string | null): Promise<Prepared> {
    const entry = await this.db.journalEntry.findFirst({
      where: { companyId: this.companyId, sourceType: original.sourceType, sourceId: original.sourceId, sourceEvent: original.sourceEvent, status: { in: ['POSTED', 'REVERSED'] } },
      select: { id: true },
    });
    // a document made before the books started has no entry to mirror: nothing to cancel
    if (!entry) return pending('ORIGINAL_ENTRY_MISSING', null, number, createdAt);
    const lines = await this.db.journalLine.findMany({ where: { entryId: entry.id }, orderBy: { lineNo: 'asc' } });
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
          bankAccountId: line.bankAccountId,
          gloss: line.gloss,
        }),
      ),
    );
    return { kind: 'ENTRY', day: laPazToday(when), sourceNumber: number, sourceDate: when, build: () => ({ ok: true, entry: { gloss, lines: mirrored } }) };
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
    // an expense still waiting for approval, a rejected one, and the cash that sales and refunds already booked, post nothing here;
    // neither does the cash of a collection or of a store-credit refund: their own entry already debits or credits the register
    if (movement.status !== 'POSTED' || (movement.type !== 'INCOME' && movement.type !== 'EXPENSE')) return { kind: 'SKIP', reason: 'NOT_A_MANUAL_MOVEMENT' };
    if (movement.refType !== null && RECEIVABLES_REF_TYPES.includes(movement.refType)) return { kind: 'SKIP', reason: 'BOOKED_BY_RECEIVABLES' };
    if (movement.refType !== null && BANK_REF_TYPES.includes(movement.refType)) return { kind: 'SKIP', reason: 'BOOKED_BY_BANKS' };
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
    const withholdings = await this.db.withholding.findMany({ where: { companyId: this.companyId, paymentId, status: 'ACTIVE' }, select: { iueAmount: true, itAmount: true, grossedUp: true } });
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
            bankRoles: bankRolesOf(payment.paymentAccountId, payment.currency),
            bankAccountId: payment.paymentAccountId,
            allocations: payment.allocations.map((allocation) => ({ amount: dec(allocation.amount), invoiceRate: dec(allocation.invoice.exchangeRate, 4) })),
            withholdings: withholdings.map((row) => ({ iueAmount: dec(row.iueAmount), itAmount: dec(row.itAmount), grossedUp: row.grossedUp })),
          },
          resolve,
        ),
    };
  }

  // ── Receivables ──

  private async registerOf(shiftId: string | null): Promise<string | null> {
    if (!shiftId) return null;
    return (await this.db.cashShift.findFirst({ where: { id: shiftId, companyId: this.companyId }, select: { registerId: true } }))?.registerId ?? null;
  }

  private async collection(collectionId: string): Promise<Prepared> {
    const row = await this.db.collection.findFirst({ where: { id: collectionId, companyId: this.companyId }, include: { tenders: { orderBy: { id: 'asc' } } } });
    if (!row) return pending('SOURCE_NOT_FOUND');
    const registerId = await this.registerOf(row.shiftId);
    return {
      kind: 'ENTRY',
      day: dayOfDate(row.date),
      sourceNumber: row.number,
      sourceDate: row.createdAt,
      build: (resolve) =>
        collectionEntry(
          {
            number: row.number,
            customerId: row.customerId,
            registerId,
            // the API only stores a collection whose allocations, tenders and total are equal
            applied: dec(row.total),
            tenders: row.tenders.map((tender) => ({
              method: tender.method,
              amount: dec(tender.amount),
              bankRoles: tender.paymentAccountId ? [paymentAccountRole(tender.paymentAccountId), 'bank.bob'] : [],
              bankAccountId: tender.paymentAccountId,
            })),
          },
          resolve,
        ),
    };
  }

  private async collectionCancelled(collectionId: string, outboxId: string | null): Promise<Prepared> {
    const row = await this.db.collection.findFirst({ where: { id: collectionId, companyId: this.companyId }, select: { number: true, createdAt: true } });
    if (!row) return pending('SOURCE_NOT_FOUND');
    return this.reversalOf({ sourceType: 'COLLECTION', sourceId: collectionId, sourceEvent: 'collection.registered' }, row.number, row.createdAt, `Anulación de cobro ${row.number}`, outboxId);
  }

  private async storeCreditRefund(refundId: string): Promise<Prepared> {
    const row = await this.db.storeCreditRefund.findFirst({ where: { id: refundId, companyId: this.companyId } });
    if (!row) return pending('SOURCE_NOT_FOUND');
    const registerId = await this.registerOf(row.shiftId);
    return {
      kind: 'ENTRY',
      day: dayOfDate(row.date),
      sourceNumber: row.number,
      sourceDate: row.createdAt,
      build: (resolve) =>
        storeCreditRefundEntry(
          {
            number: row.number,
            customerId: row.customerId,
            amount: dec(row.amount),
            method: row.method,
            registerId,
            bankRoles: row.paymentAccountId ? [paymentAccountRole(row.paymentAccountId), 'bank.bob'] : [],
            bankAccountId: row.paymentAccountId,
          },
          resolve,
        ),
    };
  }

  private async storeCreditRefundCancelled(refundId: string, outboxId: string | null): Promise<Prepared> {
    const row = await this.db.storeCreditRefund.findFirst({ where: { id: refundId, companyId: this.companyId }, select: { number: true, createdAt: true } });
    if (!row) return pending('SOURCE_NOT_FOUND');
    return this.reversalOf({ sourceType: 'STORE_CREDIT_REFUND', sourceId: refundId, sourceEvent: 'store-credit.refunded' }, row.number, row.createdAt, `Anulación de devolución de saldo a favor ${row.number}`, outboxId);
  }

  // ── Banks (HU-CON-16) ──

  /** The bank account that receives each POS method (`payment_accounts.pos_methods`); a method nobody receives stays untagged. */
  private async posBankAccounts(): Promise<Partial<Record<'QR' | 'CARD' | 'TRANSFER', string>>> {
    const accounts = await this.db.paymentAccount.findMany({ where: { companyId: this.companyId, status: 'ACTIVE' }, select: { id: true, posMethods: true }, orderBy: { id: 'asc' } });
    const result: Partial<Record<'QR' | 'CARD' | 'TRANSFER', string>> = {};
    for (const account of accounts) {
      for (const method of account.posMethods) if ((method === 'QR' || method === 'CARD' || method === 'TRANSFER') && !result[method]) result[method] = account.id;
    }
    return result;
  }

  private async bankMovement(movementId: string): Promise<Prepared> {
    const row = await this.db.bankMovement.findFirst({
      where: { id: movementId, companyId: this.companyId },
      include: { bankAccount: { select: { id: true, currency: true } }, counterBankAccount: { select: { id: true, currency: true } } },
    });
    if (!row) return pending('SOURCE_NOT_FOUND');
    return {
      kind: 'ENTRY',
      day: dayOfDate(row.date),
      sourceNumber: row.number,
      sourceDate: row.createdAt,
      build: (resolve) =>
        bankMovementEntry(
          {
            number: row.number,
            type: row.type,
            amount: dec(row.amount),
            exchangeRate: row.exchangeRate ? dec(row.exchangeRate, 4) : null,
            account: { id: row.bankAccount.id, currency: row.bankAccount.currency, roles: bankRolesOf(row.bankAccount.id, row.bankAccount.currency) },
            counter: row.counterBankAccount ? { id: row.counterBankAccount.id, currency: row.counterBankAccount.currency, roles: bankRolesOf(row.counterBankAccount.id, row.counterBankAccount.currency), amount: dec(row.counterAmount) } : null,
            registerId: row.registerId,
            gloss: row.gloss,
          },
          resolve,
        ),
    };
  }

  private async bankMovementCancelled(movementId: string, outboxId: string | null): Promise<Prepared> {
    const row = await this.db.bankMovement.findFirst({ where: { id: movementId, companyId: this.companyId }, select: { number: true, createdAt: true } });
    if (!row) return pending('SOURCE_NOT_FOUND');
    return this.reversalOf({ sourceType: 'BANK_MOVEMENT', sourceId: movementId, sourceEvent: 'bank-movement.registered' }, row.number, row.createdAt, `Anulación de movimiento bancario ${row.number}`, outboxId);
  }

  // ── Fixed assets (HU-CON-29, 30) ──

  /** An asset registered from a purchase invoice or against a counter account: debit its category account, credit what the cost was booked to. */
  private async fixedAssetRegistered(assetId: string): Promise<Prepared> {
    const asset = await this.db.fixedAsset.findFirst({ where: { id: assetId, companyId: this.companyId }, include: { category: true, purchaseInvoice: true } });
    if (!asset) return pending('SOURCE_NOT_FOUND');
    if (asset.acquisitionSource === 'EXISTING') return { kind: 'SKIP', reason: 'OPENING_BALANCE' };
    let invoiceRole: string | null = null;
    if (asset.acquisitionSource === 'PURCHASE_INVOICE') {
      // the role the purchase invoice used for its net cost: the asset takes it over
      const invoice = asset.purchaseInvoice;
      const imported = invoice?.purchaseOrderId ? await this.db.importFile.findFirst({ where: { companyId: this.companyId, purchaseOrderId: invoice.purchaseOrderId }, select: { id: true } }) : null;
      invoiceRole = imported ? 'imports.in-transit' : invoice?.purchaseOrderId || invoice?.goodsReceiptId ? 'grni' : 'expenses.default';
    }
    return {
      kind: 'ENTRY',
      day: dayOfDate(asset.acquisitionDate),
      sourceNumber: asset.number,
      sourceDate: asset.createdAt,
      build: (resolve) =>
        acquisitionEntry(
          { number: asset.number, name: asset.name, value: dec(asset.acquisitionValue), assetAccountId: asset.category.assetAccountId, costCenterId: asset.costCenterId, invoiceRole, counterAccountId: asset.counterAccountId },
          resolve,
        ),
    };
  }

  private async fixedAssetDisposed(assetId: string, payload: Record<string, unknown>): Promise<Prepared> {
    const asset = await this.db.fixedAsset.findFirst({ where: { id: assetId, companyId: this.companyId }, include: { category: true } });
    if (!asset || !asset.disposedAt) return pending('SOURCE_NOT_FOUND');
    const accumulated = dec(payload['accumulated'] as string | number | undefined);
    const price = dec(payload['price'] as string | number | undefined);
    if (!asset.category.accumulatedAccountId && Decimal.of(accumulated).cmp(Decimal.zero()) > 0) return pending('MAPPING_MISSING', 'asset-category:' + asset.categoryId, asset.number, asset.createdAt);
    return {
      kind: 'ENTRY',
      day: dayOfDate(asset.disposedAt),
      sourceNumber: asset.number,
      sourceDate: asset.updatedAt,
      build: (resolve) =>
        disposalEntry(
          {
            number: asset.number,
            name: asset.name,
            kind: asset.status === 'SOLD' ? 'SALE' : 'DISPOSAL',
            cost: dec(asset.acquisitionValue),
            accumulated,
            price,
            assetAccountId: asset.category.assetAccountId,
            accumulatedAccountId: asset.category.accumulatedAccountId,
            counterAccountId: asset.disposalCounterAccountId,
            costCenterId: asset.costCenterId,
          },
          resolve,
        ),
    };
  }

  private async depreciationRunPosted(runId: string): Promise<Prepared> {
    const run = await this.db.depreciationRun.findFirst({
      where: { id: runId, companyId: this.companyId },
      include: { lines: { include: { asset: { select: { costCenterId: true, category: { select: { id: true, expenseAccountId: true, accumulatedAccountId: true } } } } } } },
    });
    if (!run) return pending('SOURCE_NOT_FOUND');
    const groups = new Map<string, { expenseAccountId: string | null; accumulatedAccountId: string; costCenterId: string | null; amount: Decimal }>();
    for (const line of run.lines) {
      const category = line.asset.category;
      if (!category.accumulatedAccountId) return pending('MAPPING_MISSING', 'asset-category:' + category.id, run.period, run.createdAt);
      const key = `${category.id}|${line.asset.costCenterId ?? ''}`;
      const group = groups.get(key) ?? { expenseAccountId: category.expenseAccountId, accumulatedAccountId: category.accumulatedAccountId, costCenterId: line.asset.costCenterId, amount: Decimal.zero() };
      group.amount = group.amount.add(Decimal.of(dec(line.amount)));
      groups.set(key, group);
    }
    return {
      kind: 'ENTRY',
      day: lastDayOfPeriod(run.period),
      sourceNumber: run.period,
      sourceDate: run.createdAt,
      build: (resolve) => depreciationRunEntry({ period: run.period, groups: [...groups.values()].map((group) => ({ ...group, amount: group.amount.toString() })) }, resolve),
    };
  }

  private async depreciationRunCancelled(runId: string, outboxId: string | null): Promise<Prepared> {
    const run = await this.db.depreciationRun.findFirst({ where: { id: runId, companyId: this.companyId }, select: { period: true, createdAt: true } });
    if (!run) return pending('SOURCE_NOT_FOUND');
    return this.reversalOf({ sourceType: 'DEPRECIATION_RUN', sourceId: runId, sourceEvent: 'depreciation-run.posted' }, run.period, run.createdAt, `Anulación de depreciación ${run.period}`, outboxId);
  }

  // ── Taxes (HU-CON-25, 26) ──

  private async taxReturnRow(returnId: string) {
    return this.db.taxReturn.findFirst({ where: { id: returnId, companyId: this.companyId } });
  }

  /** The settlement of a filed F-200 (IVA) or F-400 (IT), dated the last day of its period. */
  private async taxReturnFiled(returnId: string): Promise<Prepared> {
    const row = await this.taxReturnRow(returnId);
    if (!row) return pending('SOURCE_NOT_FOUND');
    const figures = (row.figures ?? {}) as Record<string, string>;
    const when = row.filedAt ?? row.createdAt;
    const number = `${row.form} ${row.period}`;
    if (row.form === 'F200') {
      return {
        kind: 'ENTRY',
        day: lastDayOfPeriod(row.period),
        sourceNumber: number,
        sourceDate: when,
        build: (resolve) => vatSettlementEntry({ period: row.period, fiscalDebit: dec(figures['fiscalDebit']), creditUsed: dec(figures['creditUsed']), toPay: dec(figures['toPay']) }, resolve),
      };
    }
    if (row.form === 'F400') {
      return {
        kind: 'ENTRY',
        day: lastDayOfPeriod(row.period),
        sourceNumber: number,
        sourceDate: when,
        build: (resolve) => itSettlementEntry({ period: row.period, iueCompensated: dec(figures['iueCompensated']) }, resolve),
      };
    }
    return { kind: 'SKIP', reason: 'NO_SETTLEMENT_ENTRY' };
  }

  /** Reopening mirrors the settlement entry of the cycle that was filed. */
  private async taxReturnReopened(returnId: string, payload: Record<string, unknown>, outboxId: string | null): Promise<Prepared> {
    const row = await this.taxReturnRow(returnId);
    if (!row) return pending('SOURCE_NOT_FOUND');
    const cycle = typeof payload['cycle'] === 'number' ? payload['cycle'] : 0;
    return this.reversalOf({ sourceType: 'TAX_RETURN', sourceId: returnId, sourceEvent: `tax-return.filed:${cycle}` }, `${row.form} ${row.period}`, row.filedAt ?? row.createdAt, `Reapertura de ${TAX_FORM_LABELS[row.form]} ${row.period}`, outboxId);
  }

  /** The payment of a return: the liability goes out of the bank account; the IUE paid also becomes a credit against the next years' IT. */
  private async taxReturnPaid(returnId: string): Promise<Prepared> {
    const row = await this.taxReturnRow(returnId);
    if (!row) return pending('SOURCE_NOT_FOUND');
    if (!row.paidOn || !row.paymentAccountId || !row.paidAmount) return pending('SOURCE_NOT_FOUND');
    const payableRole = TAX_PAYABLE_ROLE[row.form];
    if (!payableRole) return { kind: 'SKIP', reason: 'NO_PAYABLE_ROLE' };
    const accountId = row.paymentAccountId;
    const amount = dec(row.paidAmount);
    return {
      kind: 'ENTRY',
      day: dayOfDate(row.paidOn),
      sourceNumber: `${row.form} ${row.period}`,
      sourceDate: row.paidAt ?? row.createdAt,
      build: (resolve) =>
        taxPaymentEntry({ label: TAX_FORM_LABELS[row.form], period: row.period, payableRole, amount, bankRoles: bankRolesOf(accountId, 'BOB'), bankAccountId: accountId, iueCredit: row.form === 'F500' }, resolve),
    };
  }

  /** The provision of the IUE, dated the last day of the fiscal year. */
  private async iueProvisioned(returnId: string): Promise<Prepared> {
    const row = await this.taxReturnRow(returnId);
    if (!row) return pending('SOURCE_NOT_FOUND');
    const fiscalYear = await this.db.fiscalYear.findFirst({ where: { companyId: this.companyId, year: Number(row.period) }, select: { endDate: true } });
    if (!fiscalYear || !row.provisionAmount) return pending('SOURCE_NOT_FOUND');
    const amount = dec(row.provisionAmount);
    return {
      kind: 'ENTRY',
      day: dayOfDate(fiscalYear.endDate),
      sourceNumber: `F500 ${row.period}`,
      sourceDate: row.provisionedAt ?? row.createdAt,
      build: (resolve) => iueProvisionEntry({ year: row.period, iue: amount }, resolve),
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
