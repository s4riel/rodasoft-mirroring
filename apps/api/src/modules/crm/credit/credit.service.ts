import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  creditStatus,
  creditTermLabel,
  customerDiscountInputValid,
  laPazToday,
  validateCreditConditions,
  type CrmCreditListItem,
  type CrmCreditListQuery,
  type CrmCustomerDetail,
  type Page,
  type SetCreditInput,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { customerErrors } from '../../sales/customers/customers.errors';
import { CustomersService } from '../../sales/customers/customers.service';
import { dayOf } from '../crm-format';
import { CrmVisibilityService } from '../crm-visibility.service';
import { crmErrors } from '../crm.errors';
import { CrmCustomersService, customerAudit, termWhere } from '../customers/crm-customers.service';

/**
 * Credit conditions of a customer (HU-CRM-05): the term (cash, days or a limit date) and the discount, edited directly by Management with
 * a required reason and audited with before and after. There is no amount limit (decision #53) and no approval flow.
 */
@Injectable()
export class CreditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly visibility: CrmVisibilityService,
    private readonly customers: CustomersService,
    private readonly crmCustomers: CrmCustomersService,
  ) {}

  async list(query: CrmCreditListQuery): Promise<Page<CrmCreditListItem>> {
    const items = await this.listAll(query);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    return { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize };
  }

  /** Every row of the credit list that matches the filters (the status is derived from the balance, so it filters after the balances load). */
  async listAll(query: CrmCreditListQuery): Promise<CrmCreditListItem[]> {
    const visibility = await this.visibility.resolve();
    const text = (query.q ?? '').trim();
    const rows = await this.prisma.tenant.customer.findMany({
      where: {
        AND: [
          visibility.customerWhere,
          termWhere(query.term),
          ...(text ? [{ OR: [{ name: { contains: text, mode: 'insensitive' as const } }, { code: { contains: text, mode: 'insensitive' as const } }] }] : []),
        ],
        status: 'ACTIVE',
        ...(query.sellerId ? { assignedUserId: query.sellerId } : {}),
      },
      orderBy: [{ code: 'asc' }, { id: 'asc' }],
      include: { assignedUser: { select: { name: true } } },
    });
    const balances = await this.customers.balancesFor(rows.map((row) => row.id));
    const items = rows.map((row): CrmCreditListItem => {
      const terms = { creditEnabled: row.creditEnabled, creditTermDays: row.creditTermDays, creditUntil: row.creditUntil ? dayOf(row.creditUntil) : null };
      const balance = balances.get(row.id);
      return {
        id: row.id,
        code: row.code,
        name: row.name,
        term: creditTermLabel(terms),
        discount: { type: row.discountType, value: row.discountValue.toFixed(2) },
        balance: balance?.balance ?? '0.00',
        overdue: balance?.overdue ?? '0.00',
        creditStatus: creditStatus(terms, balance?.overdue ?? '0.00'),
        assignedUserName: row.assignedUser?.name ?? null,
      };
    });
    return query.status ? items.filter((item) => item.creditStatus === query.status) : items;
  }

  async set(customerId: string, input: SetCreditInput): Promise<CrmCustomerDetail> {
    const today = laPazToday(new Date());
    const conditions = validateCreditConditions({ mode: input.mode, termDays: input.termDays, until: input.until, reason: input.reason }, today);
    if (conditions.error === 'CREDIT_REASON_REQUIRED') throw crmErrors.creditReasonRequired();
    if (conditions.error === 'CREDIT_UNTIL_PAST') throw crmErrors.creditUntilPast();
    if (conditions.error) throw crmErrors.creditTermInvalid();
    if (!customerDiscountInputValid(input.discountType, input.discountValue)) throw customerErrors.invalidDiscount();

    await this.prisma.tenant.$transaction(async (tx) => {
      const current = await this.crmCustomers.lock(tx, customerId);
      const updated = await tx.customer.update({
        where: { id: customerId },
        data: {
          creditEnabled: conditions.creditEnabled,
          creditTermDays: conditions.creditTermDays,
          creditUntil: conditions.creditUntil ? new Date(`${conditions.creditUntil}T00:00:00.000Z`) : null,
          discountType: input.discountType,
          discountValue: input.discountValue,
          creditChangedAt: new Date(),
          creditChangedById: this.cls.get('userId') ?? null,
          updatedById: this.cls.get('userId') ?? null,
        },
      });
      await this.audit.log(
        { action: 'crm.customer.credit', entity: 'Customer', entityId: customerId, before: customerAudit(current), after: { ...customerAudit(updated), reason: input.reason.trim() } },
        tx as unknown as Prisma.TransactionClient,
      );
    });
    return this.crmCustomers.get(customerId);
  }
}
