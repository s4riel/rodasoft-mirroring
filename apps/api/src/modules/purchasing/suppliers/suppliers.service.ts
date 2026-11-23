import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  laPazToday,
  type Currency,
  PURCHASING_PAGE_SIZE_DEFAULT,
  supplierCurrencyFor,
  supplierStoredNit,
  supplierTermLabel,
  sumByCurrency,
  validateSupplierInput,
  type SupplierDetail,
  type SupplierFieldError,
  type SupplierListItem,
  type SupplierListQuery,
  type SupplierCountryOption,
  type SupplierListResponse,
  type SupplierNitCheck,
  type SupplierNitStatus,
  type SupplierWriteRequest,
} from '@rodasoft/domain';
import { SiatUnavailableError } from '@rodasoft/siat';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { SiatGatewayFactory } from '../../../common/siat/siat-gateway.factory';
import { MembershipService } from '../../access/membership.service';
import { nextPurchasingNumber } from '../purchasing-numbering';
import { supplierBalances } from '../payables/payable-balances';
import { purchasingErrors } from '../purchasing.errors';
import { asClient } from '../purchasing-transaction';

/** The orders that count as a purchase: a cancelled or rejected one never happened. */
const COUNTED_ORDERS: Prisma.PurchaseOrderWhereInput = { status: { notIn: ['CANCELLED', 'REJECTED'] } };

/** The filters of the list and of its export. */
export function supplierWhere(query: SupplierListQuery): Prisma.SupplierWhereInput {
  const and: Prisma.SupplierWhereInput[] = [];
  const text = query.q?.trim();
  if (text) {
    and.push({
      OR: [
        { code: { contains: text, mode: 'insensitive' } },
        { name: { contains: text, mode: 'insensitive' } },
        { nit: { contains: text } },
      ],
    });
  }
  if (query.origin) and.push({ origin: query.origin });
  if (query.currency) and.push({ currency: query.currency });
  if (query.status) and.push({ status: query.status });
  if (query.condition === 'ADVANCE') and.push({ advancePercent: { gt: 0 } });
  else if (query.condition !== undefined) {
    if (!/^\d{1,3}$/.test(query.condition)) throw purchasingErrors.invalidFilter('condition');
    and.push({ paymentTermDays: Number(query.condition), OR: [{ advancePercent: null }, { advancePercent: 0 }] });
  }
  return and.length > 0 ? { AND: and } : {};
}

/** Credit notes and advances of a supplier are not designed yet: the file shows them at zero. */
const otherCurrency = (currency: Currency): Currency => (currency === 'BOB' ? 'USD' : 'BOB');
const NO_BALANCE = '0.00';

/**
 * Suppliers (HU-COM-01, 07, 08): the list, the file, the form with the SIAT check of the NIT, and deactivation. A supplier with
 * orders is never deleted. Every change is audited in the same transaction. The SIAT is asked outside the transaction: when it
 * does not answer, the supplier is saved `OBSERVED` and can be verified again later.
 */
@Injectable()
export class SuppliersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly gateways: SiatGatewayFactory,
    private readonly membership: MembershipService,
  ) {}

  /** The orders of the branches the user operates; an order of another branch is not theirs to see through the supplier. */
  private async visibleOrders(): Promise<Prisma.PurchaseOrderWhereInput> {
    const membershipId = this.cls.get('membershipId');
    const branchIds = membershipId ? await this.membership.operableBranchIds(membershipId) : [];
    return branchIds ? { branchId: { in: branchIds } } : {};
  }

  async list(query: SupplierListQuery): Promise<SupplierListResponse> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? PURCHASING_PAGE_SIZE_DEFAULT;
    const where = supplierWhere(query);
    const visible = await this.visibleOrders();
    const [rows, total] = await Promise.all([
      this.prisma.tenant.supplier.findMany({
        where,
        orderBy: [{ code: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { _count: { select: { orders: { where: { ...COUNTED_ORDERS, ...visible } } } } },
      }),
      this.prisma.tenant.supplier.count({ where }),
    ]);
    const balances = await supplierBalances(this.prisma.tenant, rows.map((row) => row.id));
    const items = rows.map(
      (row): SupplierListItem => ({
        id: row.id,
        code: row.code,
        name: row.name,
        origin: row.origin,
        currency: row.currency,
        nit: row.nit,
        nitStatus: row.nitStatus,
        status: row.status,
        purchasesCount: row._count.orders,
        // what is owed in the currency of the supplier, from its registered invoices less its paid payments
        balance: balances.get(row.id)?.[row.currency] ?? NO_BALANCE,
        otherBalance: balances.get(row.id)?.[otherCurrency(row.currency)] ?? NO_BALANCE,
        termLabel: supplierTermLabel({ days: row.paymentTermDays, advancePercent: row.advancePercent?.toFixed(2) ?? null }),
      }),
    );
    // the balance of every supplier that matches (not only this page); each currency apart
    const matching = await this.prisma.tenant.supplier.findMany({ where, select: { id: true, currency: true } });
    const owed = await supplierBalances(this.prisma.tenant, matching.map((row) => row.id));
    const totals = sumByCurrency(matching.flatMap((row) => (['BOB', 'USD'] as const).map((currency) => ({ currency, amount: owed.get(row.id)?.[currency] ?? NO_BALANCE }))));
    return { items, total, page, pageSize, totals };
  }

  /** The countries of origin of the company, for the form of a foreign supplier. */
  countries(): Promise<SupplierCountryOption[]> {
    return this.prisma.tenant.country.findMany({ orderBy: { name: 'asc' }, select: { id: true, code: true, name: true } });
  }

  async detail(id: string): Promise<SupplierDetail> {
    const supplier = await this.prisma.tenant.supplier.findFirst({
      where: { id },
      include: {
        country: { select: { id: true, code: true, name: true } },
        documents: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!supplier) throw purchasingErrors.supplierNotFound();

    const year = Number(laPazToday(new Date()).slice(0, 4));
    const owed = (await supplierBalances(this.prisma.tenant, [supplier.id])).get(supplier.id);
    const owedByCurrency = owed?.[supplier.currency] ?? NO_BALANCE;
    const owedOther = owed?.[otherCurrency(supplier.currency)] ?? NO_BALANCE;
    // the "Pagos" tab: the last payments made or scheduled
    const payments = await this.prisma.tenant.supplierPayment.findMany({
      where: { supplierId: supplier.id, status: { in: ['PAID', 'SCHEDULED'] } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: 10,
      select: { id: true, number: true, date: true, currency: true, total: true, method: true, status: true },
    });
    const yearStart = new Date(`${year}-01-01T00:00:00-04:00`);
    const nextYearStart = new Date(`${year + 1}-01-01T00:00:00-04:00`);
    const visible = await this.visibleOrders();
    const [orderCount, yearTotals, last, recent, users] = await Promise.all([
      this.prisma.tenant.purchaseOrder.count({ where: { supplierId: id } }),
      this.prisma.tenant.purchaseOrder.groupBy({
        by: ['currency'],
        where: { supplierId: id, ...visible, ...COUNTED_ORDERS, createdAt: { gte: yearStart, lt: nextYearStart } },
        _sum: { total: true },
      }),
      this.prisma.tenant.purchaseOrder.findFirst({
        where: { supplierId: id, ...visible, ...COUNTED_ORDERS },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { number: true, createdAt: true, currency: true, total: true },
      }),
      this.prisma.tenant.purchaseOrder.findMany({
        where: { supplierId: id, ...visible },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 5,
        select: { id: true, number: true, createdAt: true, currency: true, total: true, status: true },
      }),
      this.userNames([supplier.createdById, supplier.updatedById, supplier.nitVerifiedById]),
    ]);

    return {
      id: supplier.id,
      code: supplier.code,
      name: supplier.name,
      origin: supplier.origin,
      currency: supplier.currency,
      nit: supplier.nit,
      nitStatus: supplier.nitStatus,
      nitVerifiedAt: supplier.nitVerifiedAt?.toISOString() ?? null,
      nitVerifiedBy: supplier.nitVerifiedById ? (users.get(supplier.nitVerifiedById) ?? null) : null,
      country: supplier.country,
      paymentTermDays: supplier.paymentTermDays,
      advancePercent: supplier.advancePercent?.toFixed(2) ?? null,
      termLabel: supplierTermLabel({ days: supplier.paymentTermDays, advancePercent: supplier.advancePercent?.toFixed(2) ?? null }),
      address: supplier.address,
      phone: supplier.phone,
      email: supplier.email,
      contactName: supplier.contactName,
      categories: supplier.categories,
      notes: supplier.notes,
      status: supplier.status,
      createdAt: supplier.createdAt.toISOString(),
      createdBy: users.get(supplier.createdById) ?? null,
      updatedAt: supplier.updatedById ? supplier.updatedAt.toISOString() : null,
      updatedBy: supplier.updatedById ? (users.get(supplier.updatedById) ?? null) : null,
      hasPurchases: orderCount > 0,
      kpis: {
        year,
        purchasesYear: sumByCurrency(yearTotals.map((row) => ({ currency: row.currency, amount: row._sum.total?.toFixed(2) ?? '0.00' }))),
        balance: owedByCurrency,
        otherBalance: owedOther,
        nextDueDate: owed?.nextDueDate ?? null,
        lastPurchase: last ? { number: last.number, date: last.createdAt.toISOString(), currency: last.currency, total: last.total.toFixed(2) } : null,
      },
      balanceSplit: { invoices: owedByCurrency, creditNotes: NO_BALANCE, advances: NO_BALANCE },
      recentPayments: payments.map((payment) => ({ id: payment.id, number: payment.number, date: payment.date.toISOString().slice(0, 10), currency: payment.currency, total: payment.total.toFixed(2), method: payment.method, status: payment.status })),
      recentOrders: recent.map((order) => ({
        id: order.id,
        number: order.number,
        createdAt: order.createdAt.toISOString(),
        currency: order.currency,
        total: order.total.toFixed(2),
        status: order.status,
      })),
      documents: supplier.documents.map((doc) => ({ id: doc.id, kind: doc.kind, name: doc.name, sizeBytes: doc.sizeBytes, uploadedAt: doc.createdAt.toISOString() })),
    };
  }

  /** Asks the SIN about a NIT typed in the form, before saving. Nothing is stored. */
  async checkNit(nit: string): Promise<SupplierNitCheck> {
    const stored = supplierStoredNit('DOMESTIC', nit);
    if (!stored) throw purchasingErrors.supplierNitRequired();
    const errors = validateSupplierInput({ name: 'x', origin: 'DOMESTIC', nit: stored, paymentTermDays: 0 });
    if (errors.some((error) => error.field === 'nit')) throw purchasingErrors.supplierNitInvalid();
    const answer = await this.askSiat(stored);
    if (answer.unavailable) throw purchasingErrors.siatUnavailable();
    return { nitStatus: answer.status, messages: answer.messages };
  }

  async create(input: SupplierWriteRequest): Promise<SupplierDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    this.assertValid(input);
    const country = await this.resolveCountry(input);
    const nit = supplierStoredNit(input.origin, input.nit);
    if (nit !== null && (await this.prisma.tenant.supplier.findFirst({ where: { nit }, select: { id: true } }))) throw purchasingErrors.supplierNitDuplicate();
    const verification = nit === null ? null : await this.askSiat(nit);

    const id = await this.write(async (tx) => {
      const code = await nextPurchasingNumber(tx, companyId, 'supplier');
      const supplier = await tx.supplier.create({
        data: {
          companyId,
          code,
          name: input.name.trim(),
          origin: input.origin,
          nit,
          nitStatus: nitStatusOf(verification),
          nitVerifiedAt: verification?.status === 'VERIFIED' ? new Date() : null,
          nitVerifiedById: verification?.status === 'VERIFIED' ? userId : null,
          countryId: country,
          currency: supplierCurrencyFor(input.origin),
          paymentTermDays: input.paymentTermDays,
          advancePercent: advanceOf(input),
          address: input.address ?? null,
          phone: input.phone ?? null,
          email: input.email ?? null,
          contactName: input.contactName ?? null,
          categories: input.categories ?? [],
          notes: input.notes ?? null,
          createdById: userId,
        },
        select: { id: true },
      });
      await this.audit.log(
        {
          action: 'purchasing.supplier.create',
          entity: 'Supplier',
          entityId: supplier.id,
          after: { code, name: input.name.trim(), origin: input.origin, nit, nitStatus: nitStatusOf(verification) },
        },
        asClient(tx),
      );
      return supplier.id;
    });
    return this.detail(id);
  }

  async update(id: string, input: SupplierWriteRequest): Promise<SupplierDetail> {
    const userId = this.requireUser();
    this.assertValid(input);
    const current = await this.prisma.tenant.supplier.findFirst({ where: { id } });
    if (!current) throw purchasingErrors.supplierNotFound();
    const country = await this.resolveCountry(input);
    const nit = supplierStoredNit(input.origin, input.nit);
    if (nit !== null && nit !== current.nit && (await this.prisma.tenant.supplier.findFirst({ where: { nit, id: { not: id } }, select: { id: true } }))) {
      throw purchasingErrors.supplierNitDuplicate();
    }
    const originChanged = input.origin !== current.origin;
    // a NIT that did not change keeps its verification; a new one is asked to the SIN again
    const verification = nit === null || nit === current.nit ? null : await this.askSiat(nit);

    await this.write(async (tx) => {
      // the count and the change run under the lock of the supplier row, so an order created meanwhile cannot slip in
      if (originChanged) {
        await tx.$queryRaw`SELECT id FROM suppliers WHERE id = ${id}::uuid AND company_id = ${this.requireCompany()}::uuid FOR UPDATE`;
        if ((await tx.purchaseOrder.count({ where: { supplierId: id } })) > 0) throw purchasingErrors.supplierHasPurchases();
      }
      const data: Prisma.SupplierUncheckedUpdateInput = {
        name: input.name.trim(),
        origin: input.origin,
        nit,
        countryId: country,
        currency: supplierCurrencyFor(input.origin),
        paymentTermDays: input.paymentTermDays,
        advancePercent: advanceOf(input),
        address: input.address ?? null,
        phone: input.phone ?? null,
        email: input.email ?? null,
        contactName: input.contactName ?? null,
        categories: input.categories ?? [],
        notes: input.notes ?? null,
        updatedById: userId,
      };
      if (nit === null) Object.assign(data, { nitStatus: 'NOT_APPLICABLE' satisfies SupplierNitStatus, nitVerifiedAt: null, nitVerifiedById: null });
      else if (verification) {
        Object.assign(data, {
          nitStatus: nitStatusOf(verification),
          nitVerifiedAt: verification.status === 'VERIFIED' ? new Date() : null,
          nitVerifiedById: verification.status === 'VERIFIED' ? userId : null,
        });
      }
      await tx.supplier.update({ where: { id }, data });
      await this.audit.log(
        {
          action: 'purchasing.supplier.update',
          entity: 'Supplier',
          entityId: id,
          before: { name: current.name, origin: current.origin, nit: current.nit, nitStatus: current.nitStatus, paymentTermDays: current.paymentTermDays },
          after: { name: input.name.trim(), origin: input.origin, nit, paymentTermDays: input.paymentTermDays, nitStatus: verification ? nitStatusOf(verification) : undefined },
        },
        asClient(tx),
      );
    });
    return this.detail(id);
  }

  /** Verifies the NIT of a saved supplier again (it was `OBSERVED` or the SIAT was down when it was saved). */
  async verifyNit(id: string): Promise<SupplierDetail> {
    const userId = this.requireUser();
    const supplier = await this.prisma.tenant.supplier.findFirst({ where: { id }, select: { id: true, nit: true, nitStatus: true } });
    if (!supplier) throw purchasingErrors.supplierNotFound();
    if (supplier.nit === null) throw purchasingErrors.supplierNitNotApplicable();
    const answer = await this.askSiat(supplier.nit);
    if (answer.unavailable) throw purchasingErrors.siatUnavailable();

    await this.write(async (tx) => {
      await tx.supplier.update({
        where: { id },
        data: {
          nitStatus: answer.status,
          nitVerifiedAt: answer.status === 'VERIFIED' ? new Date() : null,
          nitVerifiedById: answer.status === 'VERIFIED' ? userId : null,
          updatedById: userId,
        },
      });
      await this.audit.log(
        {
          action: 'purchasing.supplier.verify-nit',
          entity: 'Supplier',
          entityId: id,
          before: { nitStatus: supplier.nitStatus },
          after: { nitStatus: answer.status, message: answer.messages.join('; ') || undefined },
        },
        asClient(tx),
      );
    });
    return this.detail(id);
  }

  deactivate(id: string): Promise<SupplierDetail> {
    return this.setStatus(id, 'INACTIVE');
  }

  reactivate(id: string): Promise<SupplierDetail> {
    return this.setStatus(id, 'ACTIVE');
  }

  /** Deletes a supplier that never had an order; one with orders can only be deactivated. */
  async remove(id: string): Promise<void> {
    await this.write(async (tx) => {
      const [locked] = await tx.$queryRaw<{ id: string; code: string; name: string }[]>`
        SELECT id, code, name FROM suppliers WHERE id = ${id}::uuid AND company_id = ${this.requireCompany()}::uuid FOR UPDATE`;
      if (!locked) throw purchasingErrors.supplierNotFound();
      if ((await tx.purchaseOrder.count({ where: { supplierId: id } })) > 0) throw purchasingErrors.supplierHasPurchases();
      await tx.supplier.delete({ where: { id } });
      await this.audit.log({ action: 'purchasing.supplier.delete', entity: 'Supplier', entityId: id, before: { code: locked.code, name: locked.name } }, asClient(tx));
    });
  }

  private async setStatus(id: string, status: 'ACTIVE' | 'INACTIVE'): Promise<SupplierDetail> {
    const userId = this.requireUser();
    await this.write(async (tx) => {
      const [locked] = await tx.$queryRaw<{ status: string }[]>`
        SELECT status::text AS status FROM suppliers WHERE id = ${id}::uuid AND company_id = ${this.requireCompany()}::uuid FOR UPDATE`;
      if (!locked) throw purchasingErrors.supplierNotFound();
      if (locked.status === status) return;
      await tx.supplier.update({ where: { id }, data: { status, updatedById: userId } });
      await this.audit.log(
        {
          action: status === 'INACTIVE' ? 'purchasing.supplier.deactivate' : 'purchasing.supplier.reactivate',
          entity: 'Supplier',
          entityId: id,
          before: { status: locked.status },
          after: { status },
        },
        asClient(tx),
      );
    });
    return this.detail(id);
  }

  /** The form rules of the domain, with the error code of each field the ERP translates. */
  private assertValid(input: SupplierWriteRequest): void {
    const errors: SupplierFieldError[] = validateSupplierInput(input);
    if (errors.length === 0) return;
    const nitError = errors.find((error) => error.field === 'nit');
    if (nitError?.error === 'REQUIRED') throw purchasingErrors.supplierNitRequired();
    if (nitError?.error === 'FORMAT') throw purchasingErrors.supplierNitInvalid();
    throw purchasingErrors.validation(errors.map((error) => ({ field: error.field, error: error.error })));
  }

  /** The country of a foreign supplier, which must belong to the company; none for a domestic one. */
  private async resolveCountry(input: SupplierWriteRequest): Promise<string | null> {
    if (input.origin === 'DOMESTIC' || !input.countryId) return null;
    const country = await this.prisma.tenant.country.findFirst({ where: { id: input.countryId }, select: { id: true } });
    if (!country) throw purchasingErrors.countryNotFound();
    return country.id;
  }

  /** The answer of the SIN about a NIT. A SIAT that does not answer is not an error here: the caller decides what it means. */
  private async askSiat(nit: string): Promise<{ status: 'VERIFIED' | 'OBSERVED'; messages: string[]; unavailable: boolean }> {
    try {
      const gateway = await this.gateways.forCurrentCompany();
      const result = await gateway.verifyNit(nit);
      return { status: result.valid ? 'VERIFIED' : 'OBSERVED', messages: result.messages.map((message) => message.description), unavailable: false };
    } catch (error) {
      if (error instanceof SiatUnavailableError || error instanceof ServiceUnavailableException) return { status: 'OBSERVED', messages: [], unavailable: true };
      throw error;
    }
  }

  private async userNames(ids: (string | null)[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((id): id is string => !!id))];
    if (unique.length === 0) return new Map();
    const users = await this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
    return new Map(users.map((user) => [user.id, user.name]));
  }

  /** A transaction that turns the unique-NIT violation of a race into the same error as the check before it. */
  private async write<T>(fn: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.tenant.$transaction(fn);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw purchasingErrors.supplierNitDuplicate();
      throw error;
    }
  }

  private requireCompany(): string {
    const id = this.cls.get('companyId');
    if (!id) throw purchasingErrors.supplierNotFound();
    return id;
  }

  private requireUser(): string {
    const id = this.cls.get('userId');
    if (!id) throw purchasingErrors.supplierNotFound();
    return id;
  }
}

/** A foreign supplier has no NIT to check; a domestic one is `OBSERVED` when the SIN does not know it or does not answer. */
function nitStatusOf(verification: { status: 'VERIFIED' | 'OBSERVED' } | null): SupplierNitStatus {
  return verification === null ? 'NOT_APPLICABLE' : verification.status;
}

/** Only a foreign supplier has an advance ("50 % anticipo"); zero means none. */
function advanceOf(input: SupplierWriteRequest): string | null {
  if (input.origin !== 'FOREIGN' || !input.advancePercent || Number(input.advancePercent) === 0) return null;
  return input.advancePercent;
}
