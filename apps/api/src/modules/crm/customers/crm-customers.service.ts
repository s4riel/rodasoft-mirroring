import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  creditStatus,
  creditTermLabel,
  customerDiscountInputValid,
  Decimal,
  IdentityDocumentType,
  MONEY_SCALE,
  normalizeNit,
  validateInvoiceDocument,
  type CrmCustomerDetail,
  type CrmCustomerListItem,
  type CrmCustomerListQuery,
  type CrmCustomerListResponse,
  type CustomerCreditBalance,
  type SaveCrmCustomerInput,
} from '@rodasoft/domain';
import { SiatUnavailableError } from '@rodasoft/siat';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { SiatGatewayFactory } from '../../../common/siat/siat-gateway.factory';
import { customerErrors } from '../../sales/customers/customers.errors';
import { CustomersService } from '../../sales/customers/customers.service';
import { dayOf } from '../crm-format';
import { loadUserNames } from '../crm-user-names';
import { CrmVisibilityService } from '../crm-visibility.service';
import { crmErrors } from '../crm.errors';
import { CrmOptionsService } from '../options/crm-options.service';

type CustomerWithRelations = Prisma.CustomerGetPayload<{ include: { sector: { select: { name: true } }; assignedUser: { select: { name: true } } } }>;

const DEFAULT_PAGE_SIZE = 25;
/** A unique violation on the document of the customer (not on its code or anything else). */
const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && [error.meta?.['target']].flat().join(',').includes('document');

/** The term filter of the list and the credit list: cash, "fecha personalizada" or a number of days. */
export function termWhere(term: string | undefined): Prisma.CustomerWhereInput {
  if (!term) return {};
  if (term === 'CASH') return { creditEnabled: false };
  if (term === 'UNTIL') return { creditEnabled: true, creditUntil: { not: null } };
  return { creditEnabled: true, creditTermDays: Number(term) };
}

/** What the audit trail keeps of a CRM customer. */
export function customerAudit(row: CustomerWithRelations | Prisma.CustomerGetPayload<object>) {
  return {
    code: row.code,
    name: row.name,
    documentType: row.documentType,
    documentNumber: row.documentNumber,
    complement: row.complement,
    email: row.email,
    phone: row.phone,
    city: row.city,
    address: row.address,
    sectorId: row.sectorId,
    assignedUserId: row.assignedUserId,
    creditEnabled: row.creditEnabled,
    creditTermDays: row.creditTermDays,
    creditUntil: row.creditUntil ? dayOf(row.creditUntil) : null,
    discountType: row.discountType,
    discountValue: row.discountValue.toFixed(2),
    status: row.status,
  };
}

/**
 * Customers of the CRM (HU-CRM-01, 06): the list with its filters and totals, the record and the create / edit form. The credit
 * conditions and the discount are only written by Management (`crm.credit.approve`). Every write is audited in its transaction.
 */
@Injectable()
export class CrmCustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly gateways: SiatGatewayFactory,
    private readonly visibility: CrmVisibilityService,
    private readonly customers: CustomersService,
    private readonly options: CrmOptionsService,
  ) {}

  async list(query: CrmCustomerListQuery): Promise<CrmCustomerListResponse> {
    const where = await this.where(query);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
    const [rows, total, allIds] = await Promise.all([
      this.prisma.tenant.customer.findMany({
        where,
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { sector: { select: { name: true } }, assignedUser: { select: { name: true } } },
      }),
      this.prisma.tenant.customer.count({ where }),
      this.prisma.tenant.customer.findMany({ where, select: { id: true } }),
    ]);
    const balances = await this.customers.balancesFor(allIds.map((row) => row.id));
    let sum = Decimal.zero(MONEY_SCALE);
    for (const balance of balances.values()) sum = sum.add(Decimal.of(balance.balance));
    return { items: rows.map((row) => toListItem(row, balances.get(row.id))), total, page, pageSize, totals: { customers: total, balance: sum.toString() } };
  }

  /** Every customer that matches the filters (the export of the list). */
  async listAll(query: CrmCustomerListQuery): Promise<CrmCustomerListItem[]> {
    const rows = await this.prisma.tenant.customer.findMany({
      where: await this.where(query),
      orderBy: [{ code: 'asc' }, { id: 'asc' }],
      include: { sector: { select: { name: true } }, assignedUser: { select: { name: true } } },
    });
    const balances = await this.customers.balancesFor(rows.map((row) => row.id));
    return rows.map((row) => toListItem(row, balances.get(row.id)));
  }

  async get(id: string): Promise<CrmCustomerDetail> {
    const visibility = await this.visibility.resolve();
    const row = await this.prisma.tenant.customer.findFirst({
      where: { id, ...visibility.customerWhere },
      include: { sector: { select: { name: true } }, assignedUser: { select: { name: true } } },
    });
    if (!row) throw crmErrors.customerNotFound();
    return this.toDetail(row);
  }

  async create(input: SaveCrmCustomerInput): Promise<CrmCustomerDetail> {
    const data = await this.validated(input);
    const discount = await this.discountFor(input, null);
    const warning = await this.verifyNit(input.documentType, data.documentNumber);
    try {
      const created = await this.prisma.tenant.$transaction(async (tx) => {
        const row = await tx.customer.create({
          data: {
            ...data,
            ...discount,
            companyId: this.companyId(),
            assignedUserId: input.assignedUserId ?? this.userId(),
            createdById: this.userId(),
            updatedById: this.userId(),
          },
          include: { sector: { select: { name: true } }, assignedUser: { select: { name: true } } },
        });
        await this.audit.log({ action: 'crm.customer.create', entity: 'Customer', entityId: row.id, after: customerAudit(row) }, tx as unknown as Prisma.TransactionClient);
        return row;
      });
      return { ...(await this.toDetail(created)), ...(warning ? { warning } : {}) };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw await this.duplicate(data.documentType, data.documentNumber);
    }
  }

  async update(id: string, input: SaveCrmCustomerInput): Promise<CrmCustomerDetail> {
    const data = await this.validated(input);
    const warning = await this.verifyNit(input.documentType, data.documentNumber);
    try {
      const updated = await this.prisma.tenant.$transaction(async (tx) => {
        const current = await this.lock(tx, id);
        if (!input.expectedUpdatedAt) throw crmErrors.expectedVersionRequired();
        if (new Date(input.expectedUpdatedAt).getTime() !== current.updatedAt.getTime()) throw crmErrors.customerModified();
        const discount = await this.discountFor(input, current);
        const row = await tx.customer.update({
          where: { id },
          data: {
            ...data,
            ...discount,
            // an edit that does not say the status leaves it as it is (only `setStatus` deactivates and reactivates, audited)
            status: input.status ?? current.status,
            assignedUserId: input.assignedUserId === undefined ? current.assignedUserId : input.assignedUserId,
            updatedById: this.userId(),
          },
          include: { sector: { select: { name: true } }, assignedUser: { select: { name: true } } },
        });
        await this.audit.log(
          { action: 'crm.customer.update', entity: 'Customer', entityId: id, before: customerAudit(current), after: customerAudit(row) },
          tx as unknown as Prisma.TransactionClient,
        );
        return row;
      });
      return { ...(await this.toDetail(updated)), ...(warning ? { warning } : {}) };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw await this.duplicate(data.documentType, data.documentNumber);
    }
  }

  /** Deactivating keeps the history (sales, quotes, opportunities) and hides the customer from the POS search (HU-CRM-06). */
  async setStatus(id: string, status: 'ACTIVE' | 'INACTIVE'): Promise<CrmCustomerDetail> {
    const updated = await this.prisma.tenant.$transaction(async (tx) => {
      const current = await this.lock(tx, id);
      if (current.status === status) return { ...current, sector: null, assignedUser: null } as unknown as CustomerWithRelations;
      const row = await tx.customer.update({
        where: { id },
        data: { status, updatedById: this.userId() },
        include: { sector: { select: { name: true } }, assignedUser: { select: { name: true } } },
      });
      await this.audit.log(
        { action: status === 'INACTIVE' ? 'crm.customer.deactivate' : 'crm.customer.reactivate', entity: 'Customer', entityId: id, before: { status: current.status }, after: { status } },
        tx as unknown as Prisma.TransactionClient,
      );
      return row;
    });
    return this.get(updated.id);
  }

  /** The customer inside the transaction, with its row locked, if the caller may see it. */
  async lock(tx: TenantTransaction, id: string) {
    const visibility = await this.visibility.resolve();
    const visible = await tx.customer.findFirst({ where: { id, ...visibility.customerWhere }, select: { id: true } });
    if (!visible) throw crmErrors.customerNotFound();
    await tx.$queryRaw`SELECT id FROM customers WHERE id = ${id}::uuid FOR UPDATE`;
    const row = await tx.customer.findFirst({ where: { id } });
    if (!row) throw crmErrors.customerNotFound();
    return row;
  }

  /** The caller must be able to see the customer. */
  async requireVisible(id: string): Promise<{ id: string; code: string; name: string }> {
    const visibility = await this.visibility.resolve();
    const row = await this.prisma.tenant.customer.findFirst({ where: { id, ...visibility.customerWhere }, select: { id: true, code: true, name: true } });
    if (!row) throw crmErrors.customerNotFound();
    return row;
  }

  async toDetail(row: CustomerWithRelations): Promise<CrmCustomerDetail> {
    const names = await loadUserNames(this.prisma, [row.createdById, row.updatedById]);
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      documentType: row.documentType,
      documentNumber: row.documentNumber,
      complement: row.complement,
      email: row.email,
      phone: row.phone,
      city: row.city,
      address: row.address,
      sectorId: row.sectorId,
      sectorName: row.sector?.name ?? null,
      assignedUserId: row.assignedUserId,
      assignedUserName: row.assignedUser?.name ?? null,
      creditEnabled: row.creditEnabled,
      creditTermDays: row.creditTermDays,
      creditUntil: row.creditUntil ? dayOf(row.creditUntil) : null,
      discount: { type: row.discountType, value: row.discountValue.toFixed(2) },
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      createdByName: row.createdById ? (names.get(row.createdById) ?? null) : null,
      updatedByName: row.updatedById ? (names.get(row.updatedById) ?? null) : null,
    };
  }

  private async where(query: CrmCustomerListQuery): Promise<Prisma.CustomerWhereInput> {
    const visibility = await this.visibility.resolve();
    const status = query.status ?? 'ACTIVE';
    const text = (query.q ?? '').trim();
    const document = normalizeNit(text).toUpperCase();
    const looksLikeDocument = /^[0-9A-Z]{3,}$/.test(document) && /[0-9]/.test(document);
    const and: Prisma.CustomerWhereInput[] = [visibility.customerWhere, termWhere(query.term)];
    if (text) {
      and.push({
        OR: [
          { name: { contains: text, mode: 'insensitive' } },
          { code: { contains: text, mode: 'insensitive' } },
          ...(looksLikeDocument ? [{ documentNumber: { startsWith: document } }] : []),
        ],
      });
    }
    return {
      AND: and,
      ...(status === 'ALL' ? {} : { status }),
      ...(query.sectorId ? { sectorId: query.sectorId } : {}),
      // a seller who sees only their own customers cannot widen it by asking for another seller
      ...(query.sellerId ? { assignedUserId: query.sellerId } : {}),
    };
  }

  /** Checks the document, the sector and the seller, and returns the columns of the form. */
  private async validated(input: SaveCrmCustomerInput) {
    const document = validateInvoiceDocument(input.documentType, input.documentNumber, input.complement);
    if (!document.valid) throw customerErrors.invalidNit(document.error);
    if (input.sectorId) {
      const sector = await this.prisma.tenant.customerSector.findFirst({ where: { id: input.sectorId, status: 'ACTIVE' }, select: { id: true } });
      if (!sector) throw crmErrors.customerSectorNotFound();
    }
    if (input.assignedUserId && !(await this.options.isSeller(input.assignedUserId))) throw crmErrors.customerSellerInvalid();
    return {
      name: input.name.trim(),
      documentType: input.documentType,
      documentNumber: document.documentNumber,
      complement: document.complement,
      email: input.email ?? null,
      phone: input.phone ?? null,
      city: input.city ?? null,
      address: input.address ?? null,
      sectorId: input.sectorId ?? null,
      status: input.status ?? ('ACTIVE' as const),
    };
  }

  /** The discount of the form: only Management may set it, and a seller who sends the stored one back unchanged is not refused. */
  private async discountFor(input: SaveCrmCustomerInput, current: { discountType: string; discountValue: Prisma.Decimal } | null) {
    if (input.discountType === undefined && input.discountValue === undefined) return {};
    const type = input.discountType ?? (current?.discountType as 'NONE' | 'PERCENT' | 'AMOUNT' | undefined) ?? 'NONE';
    const value = input.discountValue ?? '0';
    const unchanged = current ? type === current.discountType && Decimal.of(value).cmp(Decimal.of(current.discountValue.toFixed(2))) === 0 : type === 'NONE' && Decimal.of(value).isZero();
    if (unchanged) return {};
    if (!(await this.visibility.can('crm.credit.approve'))) throw crmErrors.customerCreditForbidden();
    if (!customerDiscountInputValid(type, value)) throw customerErrors.invalidDiscount();
    return { discountType: type, discountValue: value };
  }

  /**
   * With `sales.nitVerification = SIAT` a NIT is asked to the SIN: one it does not know is refused, and a SIAT that does not answer
   * saves the customer anyway and returns a warning (the NIT is verified when the invoice is issued).
   */
  private async verifyNit(documentType: number, documentNumber: string): Promise<'SIAT_UNAVAILABLE' | null> {
    if (documentType !== IdentityDocumentType.NIT) return null;
    if ((await this.settings.get('sales.nitVerification')) !== 'SIAT') return null;
    try {
      const gateway = await this.gateways.forCurrentCompany();
      const answer = await gateway.verifyNit(documentNumber);
      if (!answer.valid) throw crmErrors.customerNitNotFound();
      return null;
    } catch (error) {
      if (error instanceof SiatUnavailableError || error instanceof ServiceUnavailableException) return 'SIAT_UNAVAILABLE';
      throw error;
    }
  }

  private async duplicate(documentType: number, documentNumber: string) {
    const existing = await this.prisma.tenant.customer.findFirst({ where: { documentType, documentNumber }, select: { id: true } });
    return customerErrors.documentDuplicated(existing ? await this.customers.get(existing.id) : null);
  }

  private companyId(): string {
    const companyId = this.cls.get('companyId');
    if (!companyId) throw new Error('CRM outside a company context');
    return companyId;
  }

  private userId(): string {
    const userId = this.cls.get('userId');
    if (!userId) throw new Error('CRM outside a user context');
    return userId;
  }
}

export function toListItem(row: CustomerWithRelations, balance: CustomerCreditBalance | undefined): CrmCustomerListItem {
  const terms = { creditEnabled: row.creditEnabled, creditTermDays: row.creditTermDays, creditUntil: row.creditUntil ? dayOf(row.creditUntil) : null };
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    documentNumber: row.documentNumber,
    sectorId: row.sectorId,
    sectorName: row.sector?.name ?? null,
    discount: { type: row.discountType, value: row.discountValue.toFixed(2) },
    balance: balance?.balance ?? '0.00',
    term: creditTermLabel(terms),
    creditStatus: creditStatus(terms, balance?.overdue ?? '0.00'),
    assignedUserId: row.assignedUserId,
    assignedUserName: row.assignedUser?.name ?? null,
    status: row.status,
  };
}
