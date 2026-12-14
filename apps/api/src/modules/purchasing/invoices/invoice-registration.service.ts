import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  amountInBob,
  COST_SCALE,
  Decimal,
  isNitFormatValid,
  normalizeNit,
  payableDueDate,
  purchaseInvoiceFigures,
  purchaseInvoiceMachine,
  purchaseOrderMachine,
  PURCHASE_INVOICE_BOOK_SOURCE,
  validatePurchaseInvoice,
  type PurchaseInvoiceDetail,
  type PurchaseInvoiceNitCheck,
  type PurchaseInvoiceWriteRequest,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { VatPeriodGuard, vatPeriodErrors } from '../../../common/siat/vat-period.guard';
import { lockOrder } from '../orders/orders.service';
import { purchasingErrors } from '../purchasing.errors';
import { SuppliersService } from '../suppliers/suppliers.service';
import { day, PurchaseInvoicesService } from './invoices.service';
import { asClient } from '../purchasing-transaction';

/**
 * Writing purchase invoices (HU-COM-05, 19): save a draft, edit it, register it, and fix the NIT of an observed one. Registering a
 * domestic invoice writes its entry in the purchases VAT book in the same transaction (in Bs, with the 13 % credit when the supplier's
 * NIT is verified and the invoice is "con crédito fiscal"), opens the payable and, when the order it pays was `RECEIVED`, moves it to
 * `INVOICED`. A closed VAT period refuses it (409 `PERIOD_CLOSED`). A draft writes nothing to the book or the balance.
 */
@Injectable()
export class PurchaseInvoiceRegistrationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly settings: SettingsService,
    private readonly guard: VatPeriodGuard,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly invoices: PurchaseInvoicesService,
    private readonly suppliers: SuppliersService,
  ) {}

  create(input: PurchaseInvoiceWriteRequest): Promise<PurchaseInvoiceDetail> {
    return this.save(input);
  }

  /** Edits a draft (and registers it when `draft` is false): the editor sends the whole invoice again. */
  update(id: string, input: PurchaseInvoiceWriteRequest): Promise<PurchaseInvoiceDetail> {
    return this.save(input, id);
  }

  /** Registers a saved draft as it is. */
  async register(id: string, expectedUpdatedAt: string): Promise<PurchaseInvoiceDetail> {
    const draft = await this.prisma.tenant.purchaseInvoice.findFirst({ where: { id } });
    if (!draft) throw purchasingErrors.invoiceNotFound();
    if (draft.status !== 'DRAFT') throw purchasingErrors.invoiceNotEditable(draft.status);
    return this.save(
      {
        supplierId: draft.supplierId,
        invoiceNumber: draft.invoiceNumber,
        authorizationCode: draft.authorizationCode,
        date: day(draft.date),
        purchaseOrderId: draft.purchaseOrderId,
        goodsReceiptId: draft.goodsReceiptId,
        currency: draft.currency,
        total: draft.total.toFixed(2),
        withVatCredit: draft.withVatCredit,
        documentKind: draft.documentKind,
        withholdingKind: draft.withholdingKind,
        notes: draft.notes,
        draft: false,
        expectedUpdatedAt,
      },
      id,
    );
  }

  private async save(input: PurchaseInvoiceWriteRequest, existingId?: string): Promise<PurchaseInvoiceDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    const supplier = await this.prisma.tenant.supplier.findFirst({ where: { id: input.supplierId } });
    if (!supplier) throw purchasingErrors.supplierNotFound();
    const documentKind = input.documentKind ?? 'INVOICE';
    const noInvoice = documentKind === 'NO_INVOICE';
    // a receipt has no authorization code and no VAT credit, and it is paid in Bs (the withholding is booked in Bs)
    const authorizationCode = noInvoice ? '' : (input.authorizationCode ?? '').trim();
    const withVatCredit = noInvoice ? false : input.withVatCredit;
    const invoiceNumber = input.invoiceNumber.trim();
    const errors = validatePurchaseInvoice({ origin: supplier.origin, invoiceNumber, authorizationCode, date: input.date, total: input.total, documentKind });
    if (errors.length > 0) throw purchasingErrors.validation(errors);
    if (noInvoice && !input.withholdingKind) throw purchasingErrors.withholdingKindRequired();
    if (noInvoice && input.currency !== 'BOB') throw purchasingErrors.noInvoiceCurrency();
    const withholdingKind = input.withholdingKind ?? 'GOODS';
    const total = Decimal.of(input.total).toString();
    const period = input.date.slice(0, 7);
    const writesBook = !input.draft && supplier.origin === 'DOMESTIC' && !noInvoice;
    // a closed period no longer changes: refuse before anything else (the transaction checks again under the period lock)
    if (writesBook && (await this.guard.isClosed(companyId, period))) throw vatPeriodErrors.closed(period);

    const id = await this.prisma.tenant.$transaction(async (tx) => {
      if (writesBook) await this.guard.assertOpen(tx, companyId, period);
      if (existingId) await this.lockDraft(tx, existingId, companyId, input.expectedUpdatedAt);
      else if (supplier.status !== 'ACTIVE') throw purchasingErrors.supplierInactive();

      const links = await this.resolveLinks(tx, supplier.id, input);
      const duplicate = await tx.purchaseInvoice.findFirst({
        where: { supplierId: supplier.id, invoiceNumber, authorizationCode, ...(existingId ? { id: { not: existingId } } : {}) },
        select: { id: true },
      });
      if (duplicate) throw purchasingErrors.invoiceDuplicate();

      const rate =
        input.currency === 'BOB'
          ? Decimal.of('1', COST_SCALE).toString()
          : links.order?.currency === 'USD'
            ? links.order.exchangeRate.toFixed(4)
            : Decimal.of(await this.settings.usdRate(tx), COST_SCALE).toString();
      const figures = input.draft ? null : purchaseInvoiceFigures({ origin: supplier.origin, nitStatus: supplier.nitStatus, withVatCredit, total, exchangeRate: rate, documentKind });
      const status = figures === null ? 'DRAFT' : purchaseInvoiceMachine.next('DRAFT', figures.status === 'OBSERVED' ? 'registerObserved' : 'register');
      const now = new Date();
      const data = {
        supplierId: supplier.id,
        invoiceNumber,
        authorizationCode,
        date: new Date(`${input.date}T00:00:00Z`),
        purchaseOrderId: links.orderId,
        goodsReceiptId: links.receiptId,
        currency: input.currency,
        exchangeRate: rate,
        total,
        withVatCredit,
        documentKind,
        withholdingKind,
        vatCredit: figures?.vatCredit ?? '0.00',
        status: status as 'DRAFT' | 'REGISTERED' | 'OBSERVED',
        dueDate: new Date(`${payableDueDate(input.date, supplier.paymentTermDays)}T00:00:00Z`),
        paymentTermDays: supplier.paymentTermDays,
        notes: input.notes ?? null,
        registeredAt: figures === null ? null : now,
      };
      const saved = existingId
        ? await tx.purchaseInvoice.update({ where: { id: existingId }, data: { ...data, updatedById: userId }, select: { id: true } })
        : await tx.purchaseInvoice.create({ data: { ...data, companyId, createdById: userId }, select: { id: true } });

      if (figures !== null) {
        if (figures.writesBook) {
          await tx.purchaseBookEntry.create({
            data: {
              companyId,
              period,
              date: data.date,
              supplierNit: supplier.nit ?? '',
              supplierName: supplier.name,
              authorizationCode,
              invoiceNumber,
              total: figures.bookTotal,
              vatCredit: figures.bookVatCredit,
              status: figures.bookStatus,
              observation: figures.bookStatus === 'OBSERVED' ? 'NIT observado por el SIN' : null,
              nitVerifiedAt: figures.bookStatus === 'VALID' ? supplier.nitVerifiedAt : null,
              source: PURCHASE_INVOICE_BOOK_SOURCE,
              purchaseInvoiceId: saved.id,
            },
          });
        }
        await this.invoiceOrder(tx, links.orderId, companyId, userId);
        await this.outbox.publish(
          'purchase-invoice.registered',
          {
            invoiceId: saved.id,
            supplierId: supplier.id,
            invoiceNumber,
            date: input.date,
            dueDate: day(data.dueDate),
            currency: input.currency,
            exchangeRate: rate,
            total,
            totalInBob: amountInBob(total, rate),
            vatCredit: figures.vatCredit,
            status,
            orderId: links.orderId,
            receiptId: links.receiptId,
          },
          { tx, companyId, idempotencyKey: `purchase-invoice.registered:${saved.id}` },
        );
      }
      await this.audit.log(
        {
          action: figures === null ? (existingId ? 'purchasing.invoice.update' : 'purchasing.invoice.create') : 'purchasing.invoice.register',
          entity: 'PurchaseInvoice',
          entityId: saved.id,
          after: {
            invoiceNumber,
            supplierId: supplier.id,
            status,
            currency: input.currency,
            total,
            vatCredit: data.vatCredit,
            withVatCredit,
            documentKind,
            withholdingKind: noInvoice ? withholdingKind : null,
            bookStatus: figures?.writesBook ? figures.bookStatus : null,
            period,
          },
        },
        asClient(tx),
      );
      return saved.id;
    }).catch((error: unknown) => {
      // two registrations of the same invoice at once: the unique index decides, the loser gets the same error as the check
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw purchasingErrors.invoiceDuplicate();
      throw error;
    });
    return this.invoices.detail(id);
  }

  /**
   * "Corregir NIT" (CO-20): optionally corrects the NIT of the supplier, asks the SIN again and, when it now knows it, the invoice
   * becomes `REGISTERED`, its entry in the book `VALID` and its credit counts (when it was asked for). A closed period refuses it; an
   * unreachable SIAT answers 503 and changes nothing.
   */
  async verifyNit(id: string, input: { nit?: string | null }): Promise<PurchaseInvoiceNitCheck> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    const invoice = await this.prisma.tenant.purchaseInvoice.findFirst({ where: { id }, include: { supplier: true } });
    if (!invoice) throw purchasingErrors.invoiceNotFound();
    if (invoice.status !== 'OBSERVED') throw purchasingErrors.invoiceNotObserved(invoice.status);
    const period = day(invoice.date).slice(0, 7);
    if (await this.guard.isClosed(companyId, period)) throw vatPeriodErrors.closed(period);

    if (input.nit?.trim()) await this.correctSupplierNit(invoice.supplierId, input.nit, userId);
    // asks the SIN; an unreachable SIAT is a 503 and nothing changes
    const supplier = await this.suppliers.verifyNit(invoice.supplierId);
    if (supplier.nitStatus !== 'VERIFIED') return { verified: false, messages: [], invoice: await this.invoices.detail(id) };

    await this.prisma.tenant.$transaction(async (tx) => {
      await this.guard.assertOpen(tx, companyId, period);
      const [row] = await tx.$queryRaw<{ status: string }[]>`
        SELECT status::text AS status FROM purchase_invoices WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
      if (!row) throw purchasingErrors.invoiceNotFound();
      // someone fixed it first
      if (row.status !== 'OBSERVED') throw purchasingErrors.invoiceNotObserved(row.status);
      const to = purchaseInvoiceMachine.next('OBSERVED', 'fixNit');
      const figures = purchaseInvoiceFigures({
        origin: invoice.supplier.origin,
        nitStatus: 'VERIFIED',
        withVatCredit: invoice.withVatCredit,
        total: invoice.total.toFixed(2),
        exchangeRate: invoice.exchangeRate.toFixed(4),
      });
      await tx.purchaseInvoice.update({ where: { id }, data: { status: to as 'REGISTERED', vatCredit: figures.vatCredit, updatedById: userId } });
      await tx.purchaseBookEntry.updateMany({
        where: { purchaseInvoiceId: id },
        data: { status: 'VALID', vatCredit: figures.bookVatCredit, supplierNit: supplier.nit ?? '', nitVerifiedAt: new Date(), observation: null },
      });
      await this.audit.log(
        {
          action: 'purchasing.invoice.fix-nit',
          entity: 'PurchaseInvoice',
          entityId: id,
          before: { status: 'OBSERVED', vatCredit: invoice.vatCredit.toFixed(2) },
          after: { status: to, vatCredit: figures.vatCredit, supplierNit: supplier.nit },
        },
        asClient(tx),
      );
    });
    return { verified: true, messages: [], invoice: await this.invoices.detail(id) };
  }

  /** The NIT the user typed replaces the one of the supplier (format and uniqueness checked); it stays observed until the SIN confirms it. */
  private async correctSupplierNit(supplierId: string, typed: string, userId: string): Promise<void> {
    const nit = normalizeNit(typed.trim());
    if (!isNitFormatValid(nit)) throw purchasingErrors.supplierNitInvalid();
    const current = await this.prisma.tenant.supplier.findFirst({ where: { id: supplierId }, select: { nit: true } });
    if (current?.nit === nit) return;
    if (await this.prisma.tenant.supplier.findFirst({ where: { nit, id: { not: supplierId } }, select: { id: true } })) throw purchasingErrors.supplierNitDuplicate();
    await this.prisma.tenant.$transaction(async (tx) => {
      await tx.supplier.update({ where: { id: supplierId }, data: { nit, nitStatus: 'OBSERVED', nitVerifiedAt: null, nitVerifiedById: null, updatedById: userId } });
      await this.audit.log(
        { action: 'purchasing.supplier.update-nit', entity: 'Supplier', entityId: supplierId, before: { nit: current?.nit ?? null }, after: { nit, nitStatus: 'OBSERVED' } },
        asClient(tx),
      );
    });
  }

  /** The order and receipt an invoice is for: the receipt must belong to the order, and the order to the supplier. */
  private async resolveLinks(tx: TenantTransaction, supplierId: string, input: PurchaseInvoiceWriteRequest) {
    let orderId = input.purchaseOrderId ?? null;
    const receiptId = input.goodsReceiptId ?? null;
    if (receiptId) {
      const receipt = await tx.goodsReceipt.findFirst({ where: { id: receiptId }, select: { purchaseOrderId: true } });
      if (!receipt) throw purchasingErrors.receiptNotFound();
      if (orderId && receipt.purchaseOrderId !== orderId) throw purchasingErrors.invoiceLinkMismatch();
      orderId = receipt.purchaseOrderId;
    }
    if (!orderId) return { orderId: null, receiptId: null, order: null };
    const order = await tx.purchaseOrder.findFirst({ where: { id: orderId }, select: { supplierId: true, currency: true, exchangeRate: true } });
    if (!order) throw purchasingErrors.orderNotFound();
    if (order.supplierId !== supplierId) throw purchasingErrors.invoiceLinkMismatch();
    return { orderId, receiptId, order };
  }

  /** A received order that is now invoiced moves to `INVOICED`; one still receiving stays as it is. */
  private async invoiceOrder(tx: TenantTransaction, orderId: string | null, companyId: string, userId: string): Promise<void> {
    if (!orderId) return;
    const locked = await lockOrder(tx, orderId, companyId);
    if (!purchaseOrderMachine.can(locked.status, 'invoice')) return;
    await tx.purchaseOrder.update({ where: { id: orderId }, data: { status: purchaseOrderMachine.next(locked.status, 'invoice'), updatedById: userId } });
  }

  private async lockDraft(tx: TenantTransaction, id: string, companyId: string, expectedUpdatedAt: string | undefined): Promise<void> {
    const [row] = await tx.$queryRaw<{ status: string; updated_at: Date }[]>`
      SELECT status::text AS status, updated_at FROM purchase_invoices WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
    if (!row) throw purchasingErrors.invoiceNotFound();
    if (expectedUpdatedAt !== undefined && row.updated_at.getTime() !== new Date(expectedUpdatedAt).getTime()) throw purchasingErrors.invoiceModified();
    if (row.status !== 'DRAFT') throw purchasingErrors.invoiceNotEditable(row.status);
  }

  private requireCompany(): string {
    const id = this.cls.get('companyId');
    if (!id) throw purchasingErrors.invoiceNotFound();
    return id;
  }

  private requireUser(): string {
    const id = this.cls.get('userId');
    if (!id) throw purchasingErrors.invoiceNotFound();
    return id;
  }
}
