import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  Decimal,
  RECEIVABLES_DOCUMENT_SERIES,
  conversionsBySale,
  laPazToday,
  RECEIVABLES_PAGE_SIZE_DEFAULT,
  formatEntryNumber,
  collectionMachine,
  isBankTender,
  openItemsOf,
  validateCollection,
  type CancelRequest,
  type CollectionDetail,
  type CollectionFormContext,
  type CollectionListRow,
  type CollectionsListResponse,
  type CollectionWriteRequest,
  type OpenItem,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { loadOpenItems, loadStoreCredit } from '../../sales/customers/customer-credit-balance';
import { nextSeriesNumber } from '../../sales/document-sequence';
import { lockShiftForUpdate } from '../../sales/cash/cash-ledger';
import { isRealDay } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { asClient } from '../../purchasing/purchasing-transaction';
import { CANCEL_REASON_MAX, CANCEL_REASON_MIN, type CollectionsQueryDto } from './receivables.dto';
import { accountOption, checkReason, dayOf, lockMyOpenShift, openingNumber, requireBankAccount } from './receivables.shared';

const WRITE_OPTIONS = { timeout: 30_000, maxWait: 15_000 } as const;

/**
 * Collections from customers (HU-CON-03). A collection pays one or several open items of ONE customer, in cash, bank money or store credit. It is created
 * already `REGISTERED`: the open items and the store credit are read under `FOR UPDATE` locks (the customer, then the payments), so two collections of the same
 * item at once give one winner. Cash goes into the collector's open shift as an INCOME movement (it counts in the expected cash), or to "Caja general" without one.
 * The entry is written by the worker from the `collection.registered` event; cancelling publishes `collection.cancelled` and the worker posts the reversal.
 */
@Injectable()
export class CollectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  /** What the form needs about a customer: open items, store credit, accounts, and where the cash will go. */
  async formContext(customerId: string): Promise<CollectionFormContext> {
    const customer = await this.prisma.tenant.customer.findFirst({ where: { id: customerId }, select: { id: true, code: true, name: true } });
    if (!customer) throw accountingErrors.customerNotFound();
    const db = this.prisma.tenant;
    const [items, credit, accounts, shift, allowPartial] = await Promise.all([
      loadOpenItems(db, [customerId]),
      loadStoreCredit(db, [customerId]),
      db.paymentAccount.findMany({ where: { status: 'ACTIVE', currency: 'BOB' }, orderBy: { name: 'asc' }, select: { id: true, name: true, bankName: true } }),
      db.cashShift.findFirst({ where: { openedById: this.requireUser(), status: 'OPEN' }, select: { id: true, number: true, register: { select: { name: true } } } }),
      this.settings.get('accounting.receivables.allowPartial'),
    ]);
    return {
      customer,
      openItems: openItemsOf(items.get(customerId) ?? []),
      storeCredit: (credit.get(customerId) ?? Decimal.zero()).toString(),
      accounts: accounts.map(accountOption),
      shift: shift ? { id: shift.id, number: shift.number, registerName: shift.register.name } : null,
      allowPartial,
    };
  }

  async create(input: CollectionWriteRequest): Promise<CollectionDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    if (!isRealDay(input.date) || input.date > laPazToday(new Date())) throw accountingErrors.collectionDateInvalid();
    const id = await this.prisma.tenant.$transaction(async (tx) => {
      const customer = await tx.customer.findFirst({ where: { id: input.customerId }, select: { id: true } });
      if (!customer) throw accountingErrors.customerNotFound();
      // bank methods name an active account in Bs; cash and store credit never do
      for (const tender of input.tenders) {
        if (isBankTender(tender.method)) await requireBankAccount(tx, tender.paymentAccountId);
        else if (tender.paymentAccountId) throw accountingErrors.collectionInvalid('PAYMENT_ACCOUNT_NOT_ALLOWED');
      }
      const cash = input.tenders.filter((tender) => tender.method === 'CASH').reduce((acc, tender) => acc.add(Decimal.of(tender.amount)), Decimal.zero());
      // lock order: the cash shift, the customer, the payments and opening lines, then the document sequence
      const shift = cash.isZero() ? null : await lockMyOpenShift(tx, userId, companyId);
      await tx.$queryRaw`SELECT id FROM customers WHERE id = ${customer.id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
      await this.lockItems(tx, companyId, input.allocations.map((allocation) => allocation.itemId));

      const open = openItemsOf((await loadOpenItems(tx, [customer.id])).get(customer.id) ?? []);
      const credit = (await loadStoreCredit(tx, [customer.id])).get(customer.id) ?? Decimal.zero();
      const error = validateCollection(input, open, credit.toString(), await this.settings.get('accounting.receivables.allowPartial', tx));
      if (error) throw accountingErrors.collectionInvalid(error);

      const total = input.allocations.reduce((acc, allocation) => acc.add(Decimal.of(allocation.amount)), Decimal.zero());
      const number = await nextSeriesNumber(tx, companyId, RECEIVABLES_DOCUMENT_SERIES.collection);
      const kindOf = new Map<string, OpenItem['kind']>(open.map((item) => [item.id, item.kind]));
      const collection = await tx.collection.create({
        select: { id: true },
        data: {
          companyId,
          number,
          customerId: customer.id,
          date: new Date(`${input.date}T00:00:00Z`),
          total: total.toString(),
          shiftId: shift?.id ?? null,
          createdById: userId,
          tenders: {
            create: input.tenders.map((tender) => ({
              companyId,
              method: tender.method,
              amount: Decimal.of(tender.amount).toString(),
              paymentAccountId: isBankTender(tender.method) ? (tender.paymentAccountId as string) : null,
              reference: tender.reference?.trim() || null,
            })),
          },
          allocations: {
            create: input.allocations.map((allocation) => ({
              companyId,
              amount: Decimal.of(allocation.amount).toString(),
              ...(kindOf.get(allocation.itemId) === 'OPENING' ? { openingLineId: allocation.itemId } : { salePaymentId: allocation.itemId }),
            })),
          },
        },
      });
      if (shift && !cash.isZero()) {
        await tx.cashMovement.create({
          data: {
            companyId,
            shiftId: shift.id,
            type: 'INCOME',
            amount: cash.toString(),
            reason: `Cobro ${number}`,
            refType: 'COLLECTION',
            refId: collection.id,
            idempotencyKey: `collection:${collection.id}`,
            userId,
          },
        });
      }
      await this.outbox.publish(
        'collection.registered',
        { collectionId: collection.id, number, customerId: customer.id, total: total.toString(), shiftId: shift?.id ?? null, userId },
        { tx: asClient(tx), companyId, idempotencyKey: `collection.registered:${collection.id}` },
      );
      await this.audit.log(
        {
          action: 'accounting.collection.register',
          entity: 'Collection',
          entityId: collection.id,
          after: { number, customerId: customer.id, total: total.toString(), items: input.allocations.length, methods: input.tenders.map((tender) => tender.method), shiftId: shift?.id ?? null },
        },
        asClient(tx),
      );
      return collection.id;
    }, WRITE_OPTIONS);
    return this.detail(id);
  }

  /** Cancels a collection with a reason: its items owe again, the store credit it applied comes back, and the worker reverses its entry. */
  async cancel(id: string, input: CancelRequest): Promise<CollectionDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    const reason = checkReason(input.reason, CANCEL_REASON_MIN, CANCEL_REASON_MAX);
    await this.prisma.tenant.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<{ status: string; updated_at: Date; shift_id: string | null }[]>`
        SELECT status::text AS status, updated_at, shift_id::text AS shift_id FROM collections WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
      if (!row) throw accountingErrors.collectionNotFound();
      if (row.status === 'CANCELLED') throw accountingErrors.collectionAlreadyCancelled();
      if (row.updated_at.getTime() !== new Date(input.expectedUpdatedAt).getTime()) throw accountingErrors.collectionModified();
      if (!collectionMachine.can('REGISTERED', 'cancel')) throw accountingErrors.collectionAlreadyCancelled();
      const collection = await tx.collection.findFirstOrThrow({ where: { id }, select: { number: true, customerId: true, total: true, tenders: { select: { method: true, amount: true } } } });

      // lock order of registering and returning: the shift first, then the customer
      const shift = row.shift_id ? await lockShiftForUpdate(tx, row.shift_id, companyId) : null;

      // what a collection paid on a sale that was cancelled or returned afterwards is already store credit of the customer: it cannot be taken back
      await tx.$queryRaw`SELECT id FROM customers WHERE id = ${collection.customerId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
      const converted = conversionsBySale((await loadOpenItems(tx, [collection.customerId])).get(collection.customerId) ?? []);
      if (converted.size > 0) {
        const touched = await tx.collectionAllocation.findMany({ where: { collectionId: id, salePayment: { saleId: { in: [...converted.keys()] } } }, select: { id: true } });
        if (touched.length > 0) throw accountingErrors.collectionFundsConverted();
      }

      // the cash went through a shift: it can only be given back while that shift is open
      if (row.shift_id) {
        if (!shift || shift.status !== 'OPEN') throw accountingErrors.cashShiftClosed();
        const cash = collection.tenders.filter((tender) => tender.method === 'CASH').reduce((acc, tender) => acc.add(Decimal.of(tender.amount.toFixed(2))), Decimal.zero());
        if (!cash.isZero()) {
          await tx.cashMovement.create({
            data: {
              companyId,
              shiftId: shift.id,
              type: 'REFUND',
              amount: cash.toString(),
              reason: `Anulación del cobro ${collection.number}`,
              refType: 'COLLECTION_CANCEL',
              refId: id,
              idempotencyKey: `collection-cancel:${id}`,
              userId,
            },
          });
        }
      }
      const to = collectionMachine.next('REGISTERED', 'cancel');
      await tx.collection.update({ where: { id }, data: { status: to, cancelReason: reason, cancelledAt: new Date(), cancelledById: userId } });
      await this.outbox.publish(
        'collection.cancelled',
        { collectionId: id, number: collection.number, customerId: collection.customerId, total: collection.total.toFixed(2), reason, userId },
        { tx: asClient(tx), companyId, idempotencyKey: `collection.cancelled:${id}` },
      );
      await this.audit.log(
        { action: 'accounting.collection.cancel', entity: 'Collection', entityId: id, before: { status: 'REGISTERED' }, after: { status: to, number: collection.number, total: collection.total.toFixed(2), reason } },
        asClient(tx),
      );
    }, WRITE_OPTIONS);
    return this.detail(id);
  }

  async list(query: CollectionsQueryDto): Promise<CollectionsListResponse> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? RECEIVABLES_PAGE_SIZE_DEFAULT;
    if ((query.from && !isRealDay(query.from)) || (query.to && !isRealDay(query.to)) || (query.from && query.to && query.from > query.to)) throw accountingErrors.rangeInvalid();
    const where: Prisma.CollectionWhereInput = {
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.from || query.to ? { date: { ...(query.from ? { gte: new Date(`${query.from}T00:00:00Z`) } : {}), ...(query.to ? { lte: new Date(`${query.to}T00:00:00Z`) } : {}) } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.tenant.collection.count({ where }),
      this.prisma.tenant.collection.findMany({
        where,
        orderBy: [{ date: 'desc' }, { number: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: { id: true, number: true, date: true, total: true, status: true, customer: { select: { id: true, code: true, name: true } } },
      }),
    ]);
    return {
      rows: rows.map((row): CollectionListRow => ({ id: row.id, number: row.number, customer: row.customer, date: dayOf(row.date), total: row.total.toFixed(2), status: row.status })),
      total,
      page,
      pageSize,
    };
  }

  async detail(id: string): Promise<CollectionDetail> {
    const row = await this.prisma.tenant.collection.findFirst({
      where: { id },
      include: {
        customer: { select: { id: true, code: true, name: true } },
        shift: { select: { id: true, number: true, status: true } },
        tenders: { orderBy: { id: 'asc' }, include: { paymentAccount: { select: { id: true, name: true, bankName: true } } } },
        allocations: {
          orderBy: { id: 'asc' },
          include: { salePayment: { select: { sale: { select: { number: true } } } }, openingLine: { select: { entry: { select: { number: true, fiscalYear: { select: { year: true } } } } } } },
        },
      },
    });
    if (!row) throw accountingErrors.collectionNotFound();
    const [entry, creator] = await Promise.all([
      this.prisma.tenant.journalEntry.findFirst({
        where: { sourceType: 'COLLECTION', sourceId: id, sourceEvent: 'collection.registered', status: { in: ['POSTED', 'REVERSED'] } },
        select: { id: true, type: true, number: true, fiscalYear: { select: { year: true } } },
      }),
      this.prisma.user.findFirst({ where: { id: row.createdById }, select: { name: true } }),
    ]);
    return {
      id: row.id,
      number: row.number,
      customer: row.customer,
      date: dayOf(row.date),
      total: row.total.toFixed(2),
      status: row.status,
      tenders: row.tenders.map((tender) => ({ method: tender.method, amount: tender.amount.toFixed(2), reference: tender.reference, account: tender.paymentAccount ? accountOption(tender.paymentAccount) : null })),
      allocations: row.allocations.map((allocation) => ({
        kind: allocation.salePaymentId ? ('SALE' as const) : ('OPENING' as const),
        documentNumber: allocation.salePayment ? allocation.salePayment.sale.number : openingNumber(allocation.openingLine?.entry ?? { number: null, fiscalYear: null }),
        amount: allocation.amount.toFixed(2),
      })),
      shift: row.shift ? { id: row.shift.id, number: row.shift.number } : null,
      entry: entry && entry.number !== null && entry.fiscalYear ? { id: entry.id, number: formatEntryNumber(entry.type, entry.fiscalYear.year, entry.number) } : null,
      cancelReason: row.cancelReason,
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      createdBy: creator?.name ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      canCancel: collectionMachine.can(row.status, 'cancel') && (!row.shift || row.shift.status === 'OPEN'),
    };
  }

  /** Locks the credit payments and the opening lines the collection touches, sorted by id: every collection takes them in the same order. */
  private async lockItems(tx: TenantTransaction, companyId: string, itemIds: string[]): Promise<void> {
    const ids = [...new Set(itemIds)].sort();
    if (ids.length === 0) return;
    await tx.$queryRaw`SELECT id FROM sale_payments WHERE id = ANY(${ids}::uuid[]) AND company_id = ${companyId}::uuid ORDER BY id FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM journal_lines WHERE id = ANY(${ids}::uuid[]) AND company_id = ${companyId}::uuid ORDER BY id FOR UPDATE`;
  }

  private requireCompany(): string {
    const id = this.cls.get('companyId');
    if (!id) throw accountingErrors.collectionNotFound();
    return id;
  }

  private requireUser(): string {
    const id = this.cls.get('userId');
    if (!id) throw accountingErrors.collectionNotFound();
    return id;
  }
}
