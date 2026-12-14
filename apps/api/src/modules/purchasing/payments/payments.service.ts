import { Injectable } from '@nestjs/common';
import {
  COST_SCALE,
  Decimal,
  paymentTotal,
  withholdingFor,
  supplierPaymentMachine,
  validateAllocations,
  type SupplierPaymentDetail,
  type SupplierPaymentWriteRequest,
  type WithholdingPreviewRequest,
  type WithholdingPreviewResponse,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { createWithholdings, type WithholdingFact } from '../../accounting/taxes/withholdings.service';
import { loadWithholdingRates } from '../../accounting/taxes/taxes.shared';
import { nextPurchasingNumber } from '../purchasing-numbering';
import { purchasingErrors } from '../purchasing.errors';
import { loadInvoiceBalances, type InvoiceBalance } from '../payables/payable-balances';
import { accountLabel } from '../payables/payables.service';
import { asClient } from '../purchasing-transaction';

/** A payment locks every invoice it pays: give a big one the room a receipt gets. */
const WRITE_TRANSACTION_OPTIONS = { timeout: 60_000, maxWait: 30_000 } as const;

const day = (date: Date): string => date.toISOString().slice(0, 10);

/**
 * Paying suppliers (HU-COM-06). A payment is applied to one or several invoices of ONE supplier and ONE currency, from an account of that
 * currency. "Pagar" creates it already `PAID` and lowers the balances; "Programar" creates it `SCHEDULED` and lowers nothing until
 * `pay`. The allocated invoices are locked `FOR UPDATE` sorted by id and their balances are read under that lock, so two payments of the
 * same invoice at once give one winner. Paying publishes `supplier-payment.paid` for the future accounting entry.
 */
@Injectable()
export class SupplierPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  /** "Registrar pago" / "Programar": validates, applies the amounts and numbers the payment `PG-xxxx`. */
  async create(input: SupplierPaymentWriteRequest): Promise<SupplierPaymentDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || new Date(`${input.date}T00:00:00Z`).toISOString().slice(0, 10) !== input.date) throw purchasingErrors.paymentDateInvalid();
    const id = await this.prisma.tenant.$transaction(async (tx) => {
      // read inside the transaction: an account deactivated meanwhile does not receive the payment
      const supplier = await tx.supplier.findFirst({ where: { id: input.supplierId }, select: { id: true } });
      if (!supplier) throw purchasingErrors.supplierNotFound();
      const account = await tx.paymentAccount.findFirst({ where: { id: input.paymentAccountId } });
      if (!account) throw purchasingErrors.paymentAccountNotFound();
      if (account.status !== 'ACTIVE') throw purchasingErrors.paymentAccountInactive();
      const invoiceIds = [...new Set(input.allocations.map((allocation) => allocation.invoiceId))].sort();
      const invoices = await this.lockAndLoad(tx, companyId, invoiceIds, supplier.id);
      this.checkCurrency(invoices, account.currency);
      this.checkAllocations(input.allocations, invoices, await this.settings.get('purchasing.allowPartialPayments', tx));

      const currency = account.currency;
      const rate = currency === 'USD' ? Decimal.of(await this.settings.usdRate(tx), COST_SCALE).toString() : Decimal.of('1', COST_SCALE).toString();
      const total = paymentTotal(input.allocations);
      const number = await nextPurchasingNumber(tx, companyId, 'supplierPayment');
      const now = new Date();
      const payment = await tx.supplierPayment.create({
        select: { id: true },
        data: {
          companyId,
          number,
          supplierId: supplier.id,
          date: new Date(`${input.date}T00:00:00Z`),
          currency,
          exchangeRate: rate,
          paymentAccountId: account.id,
          method: input.method,
          reference: input.reference?.trim() || null,
          total,
          status: input.schedule ? 'SCHEDULED' : 'PAID',
          ...(input.schedule ? {} : { paidAt: now, paidById: userId }),
          createdById: userId,
          allocations: { create: input.allocations.map((allocation) => ({ companyId, invoiceId: allocation.invoiceId, amount: Decimal.of(allocation.amount).toString() })) },
        },
      });
      // the purchases without invoice withhold IUE and IT: rows now, so a scheduled payment already knows what it will keep
      const withholdings = await createWithholdings(tx, {
        companyId,
        paymentId: payment.id,
        assume: input.assumeWithholding === true,
        allocations: input.allocations,
        invoices: new Map(invoices.map((invoice) => [invoice.id, { documentKind: invoice.documentKind, withholdingKind: invoice.withholdingKind }])),
        rates: await loadWithholdingRates(this.settings, tx),
      });
      if (!input.schedule) await this.publishPaid(tx, { id: payment.id, number, supplierId: supplier.id, currency, rate, total, accountId: account.id, method: input.method, invoices: input.allocations, withholdings }, companyId, userId);
      await this.audit.log(
        {
          action: input.schedule ? 'purchasing.payment.schedule' : 'purchasing.payment.pay',
          entity: 'SupplierPayment',
          entityId: payment.id,
          after: { number, status: input.schedule ? 'SCHEDULED' : 'PAID', supplierId: supplier.id, currency, total, invoices: input.allocations.length, method: input.method },
        },
        asClient(tx),
      );
      return payment.id;
    }, WRITE_TRANSACTION_OPTIONS);
    return this.detail(id);
  }

  /** Pays a scheduled payment: the balances are checked again, because other payments may have been made since. */
  async pay(id: string, expectedUpdatedAt: string): Promise<SupplierPaymentDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    await this.prisma.tenant.$transaction(async (tx) => {
      const payment = await this.lockPayment(tx, id, companyId, expectedUpdatedAt);
      if (!supplierPaymentMachine.can(payment.status, 'pay')) throw purchasingErrors.paymentNotPending(payment.status);
      const row = await tx.supplierPayment.findFirstOrThrow({
        where: { id },
        select: { number: true, supplierId: true, currency: true, exchangeRate: true, total: true, paymentAccountId: true, method: true, allocations: { select: { invoiceId: true, amount: true } } },
      });
      const allocations = row.allocations.map((allocation) => ({ invoiceId: allocation.invoiceId, amount: allocation.amount.toFixed(2) }));
      const invoices = await this.lockAndLoad(tx, companyId, [...new Set(allocations.map((allocation) => allocation.invoiceId))].sort(), row.supplierId);
      this.checkAllocations(allocations, invoices, await this.settings.get('purchasing.allowPartialPayments', tx));

      const to = supplierPaymentMachine.next(payment.status, 'pay');
      await tx.supplierPayment.update({ where: { id }, data: { status: to, paidAt: new Date(), paidById: userId } });
      const stored = await tx.withholding.findMany({ where: { paymentId: id, status: 'ACTIVE' }, orderBy: { number: 'asc' }, select: { number: true, invoiceId: true, iueAmount: true, itAmount: true, grossedUp: true } });
      const withholdings = stored.map((item): WithholdingFact => ({ number: item.number, invoiceId: item.invoiceId, iueAmount: item.iueAmount.toFixed(2), itAmount: item.itAmount.toFixed(2), grossedUp: item.grossedUp }));
      await this.publishPaid(tx, { id, number: row.number, supplierId: row.supplierId, currency: row.currency, rate: row.exchangeRate.toFixed(4), total: row.total.toFixed(2), accountId: row.paymentAccountId, method: row.method, invoices: allocations, withholdings }, companyId, userId);
      await this.audit.log({ action: 'purchasing.payment.pay', entity: 'SupplierPayment', entityId: id, before: { status: payment.status }, after: { number: row.number, status: to, total: row.total.toFixed(2) } }, asClient(tx));
    }, WRITE_TRANSACTION_OPTIONS);
    return this.detail(id);
  }

  /** Cancels a scheduled payment; it lowered nothing, so nothing is given back. */
  async cancel(id: string, expectedUpdatedAt: string): Promise<SupplierPaymentDetail> {
    const companyId = this.requireCompany();
    await this.prisma.tenant.$transaction(async (tx) => {
      const payment = await this.lockPayment(tx, id, companyId, expectedUpdatedAt);
      if (!supplierPaymentMachine.can(payment.status, 'cancel')) throw purchasingErrors.paymentNotPending(payment.status);
      const to = supplierPaymentMachine.next(payment.status, 'cancel');
      await tx.supplierPayment.update({ where: { id }, data: { status: to, cancelledAt: new Date() } });
      await tx.withholding.updateMany({ where: { paymentId: id }, data: { status: 'CANCELLED' } });
      await this.audit.log({ action: 'purchasing.payment.cancel', entity: 'SupplierPayment', entityId: id, before: { status: payment.status }, after: { status: to } }, asClient(tx));
    });
    return this.detail(id);
  }

  /** What a payment would withhold on its allocations to purchases without invoice: the form shows it before paying. */
  async previewWithholdings(input: WithholdingPreviewRequest): Promise<WithholdingPreviewResponse> {
    const rates = await loadWithholdingRates(this.settings);
    const invoices = await this.prisma.tenant.purchaseInvoice.findMany({
      where: { id: { in: input.allocations.map((allocation) => allocation.invoiceId) }, supplierId: input.supplierId, documentKind: 'NO_INVOICE' },
      select: { id: true, withholdingKind: true },
    });
    const kinds = new Map(invoices.map((invoice) => [invoice.id, invoice.withholdingKind]));
    let total = Decimal.zero();
    const rows: WithholdingPreviewResponse['rows'] = [];
    for (const allocation of input.allocations) {
      const kind = kinds.get(allocation.invoiceId);
      if (!kind) continue;
      const result = withholdingFor(allocation.amount, kind, rates, input.assume);
      total = total.add(Decimal.of(result.total));
      rows.push({ invoiceId: allocation.invoiceId, kind, base: result.base, iueAmount: result.iueAmount, itAmount: result.itAmount, total: result.total, netToSupplier: result.netToSupplier });
    }
    return { rows, total: total.toString() };
  }

  async detail(id: string): Promise<SupplierPaymentDetail> {
    const payment = await this.prisma.tenant.supplierPayment.findFirst({
      where: { id },
      include: {
        supplier: { select: { id: true, code: true, name: true } },
        paymentAccount: { select: { id: true, name: true, bankName: true, accountNumber: true } },
        allocations: { orderBy: { id: 'asc' }, include: { invoice: { select: { invoiceNumber: true } } } },
        withholdings: { where: { status: 'ACTIVE' }, orderBy: { number: 'asc' }, include: { invoice: { select: { invoiceNumber: true } } } },
      },
    });
    if (!payment) throw purchasingErrors.paymentNotFound();
    const names = await this.prisma.user.findMany({ where: { id: { in: [payment.createdById, ...(payment.paidById ? [payment.paidById] : [])] } }, select: { id: true, name: true } });
    const nameOf = (userId: string | null) => names.find((user) => user.id === userId)?.name ?? null;
    return {
      id: payment.id,
      number: payment.number,
      status: payment.status,
      supplier: payment.supplier,
      date: day(payment.date),
      currency: payment.currency,
      exchangeRate: payment.exchangeRate.toFixed(4),
      method: payment.method,
      reference: payment.reference,
      account: { id: payment.paymentAccount.id, name: payment.paymentAccount.name, bankName: payment.paymentAccount.bankName, accountLabel: accountLabel(payment.paymentAccount.accountNumber) },
      total: payment.total.toFixed(2),
      lines: payment.allocations.map((allocation) => ({ invoiceId: allocation.invoiceId, invoiceNumber: allocation.invoice.invoiceNumber, amount: allocation.amount.toFixed(2) })),
      withholdings: payment.withholdings.map((item) => ({
        id: item.id,
        number: item.number,
        invoiceNumber: item.invoice.invoiceNumber,
        kind: item.kind,
        base: item.base.toFixed(2),
        iueAmount: item.iueAmount.toFixed(2),
        itAmount: item.itAmount.toFixed(2),
        total: item.iueAmount.add(item.itAmount).toFixed(2),
        grossedUp: item.grossedUp,
      })),
      bankTotal: payment.withholdings.reduce((acc, item) => (item.grossedUp ? acc : acc.sub(item.iueAmount).sub(item.itAmount)), payment.total).toFixed(2),
      paidAt: payment.paidAt?.toISOString() ?? null,
      paidBy: nameOf(payment.paidById),
      cancelledAt: payment.cancelledAt?.toISOString() ?? null,
      createdAt: payment.createdAt.toISOString(),
      createdBy: nameOf(payment.createdById),
      updatedAt: payment.updatedAt.toISOString(),
      canPay: supplierPaymentMachine.can(payment.status, 'pay'),
      canCancel: supplierPaymentMachine.can(payment.status, 'cancel'),
    };
  }

  /** Locks the invoices (sorted by id, the same order every payment uses) and reads their balances under the lock. */
  private async lockAndLoad(tx: TenantTransaction, companyId: string, invoiceIds: string[], supplierId: string): Promise<InvoiceBalance[]> {
    if (invoiceIds.length === 0) throw purchasingErrors.validation([{ field: 'allocations', error: 'EMPTY' }]);
    await tx.$queryRaw`SELECT id FROM purchase_invoices WHERE id = ANY(${invoiceIds}::uuid[]) AND company_id = ${companyId}::uuid ORDER BY id FOR UPDATE`;
    const invoices = await loadInvoiceBalances(tx, { id: { in: invoiceIds } });
    // every invoice must exist, be registered and belong to the supplier of the payment
    if (invoices.length !== invoiceIds.length || invoices.some((invoice) => invoice.supplierId !== supplierId)) throw purchasingErrors.paymentInvoiceNotPayable();
    return invoices;
  }

  private checkCurrency(invoices: readonly InvoiceBalance[], accountCurrency: string): void {
    if (invoices.some((invoice) => invoice.currency !== accountCurrency)) throw purchasingErrors.paymentCurrencyMismatch();
  }

  private checkAllocations(allocations: readonly { invoiceId: string; amount: string }[], invoices: readonly InvoiceBalance[], allowPartial: boolean): void {
    const balances = new Map(invoices.map((invoice) => [invoice.id, invoice.balance]));
    const error = validateAllocations(allocations.map((allocation) => ({ ...allocation, balance: balances.get(allocation.invoiceId) ?? '0.00' })), allowPartial);
    if (error === 'EXCEEDS_BALANCE') throw purchasingErrors.paymentExceedsBalance();
    if (error === 'PARTIAL_NOT_ALLOWED') throw purchasingErrors.paymentPartialNotAllowed();
    if (error) throw purchasingErrors.validation([{ field: 'allocations', error }]);
  }

  private async publishPaid(
    tx: TenantTransaction,
    payment: {
      id: string;
      number: string;
      supplierId: string;
      currency: string;
      rate: string;
      total: string;
      accountId: string;
      method: string;
      invoices: readonly { invoiceId: string; amount: string }[];
      withholdings: readonly WithholdingFact[];
    },
    companyId: string,
    userId: string,
  ): Promise<void> {
    await this.outbox.publish(
      'supplier-payment.paid',
      { paymentId: payment.id, number: payment.number, supplierId: payment.supplierId, currency: payment.currency, exchangeRate: payment.rate, total: payment.total, paymentAccountId: payment.accountId, method: payment.method, allocations: payment.invoices, withholdings: payment.withholdings, userId },
      { tx, companyId, idempotencyKey: `supplier-payment.paid:${payment.id}` },
    );
  }

  private async lockPayment(tx: TenantTransaction, id: string, companyId: string, expectedUpdatedAt: string): Promise<{ status: 'SCHEDULED' | 'PAID' | 'CANCELLED' }> {
    const [row] = await tx.$queryRaw<{ status: string; updated_at: Date }[]>`
      SELECT status::text AS status, updated_at FROM supplier_payments WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
    if (!row) throw purchasingErrors.paymentNotFound();
    if (row.updated_at.getTime() !== new Date(expectedUpdatedAt).getTime()) throw purchasingErrors.paymentModified();
    return { status: row.status as 'SCHEDULED' | 'PAID' | 'CANCELLED' };
  }

  private requireCompany(): string {
    const id = this.cls.get('companyId');
    if (!id) throw purchasingErrors.paymentNotFound();
    return id;
  }

  private requireUser(): string {
    const id = this.cls.get('userId');
    if (!id) throw purchasingErrors.paymentNotFound();
    return id;
  }
}
