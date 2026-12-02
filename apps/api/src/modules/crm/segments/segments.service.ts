import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CRM_DOCUMENT_SERIES,
  creditTermLabel,
  describeSegmentRules,
  Decimal,
  formatCrmNumber,
  laPazDayStart,
  laPazToday,
  MONEY_SCALE,
  validateSegmentRules,
  type CrmSegmentItem,
  type CrmSegmentListQuery,
  type CrmSegmentListResponse,
  type SaveSegmentInput,
  type SegmentMember,
  type SegmentPreview,
  type SegmentRules,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { nextDocumentSequence } from '../../sales/document-sequence';
import { dayOf } from '../crm-format';
import { CrmVisibilityService } from '../crm-visibility.service';
import { crmErrors } from '../crm.errors';
import { CrmOptionsService } from '../options/crm-options.service';
import { segmentMembersQuery } from './segment-query';

const SEGMENT_RULE_KIND = {
  SECTOR: 'sectorId',
  LAST_PURCHASE: 'lastPurchaseOverDays',
  DISCOUNT: 'minDiscountPercent',
  CREDIT_TERM: 'creditTerm',
  SELLER: 'assignedUserId',
} as const;

const audited = (row: Prisma.CustomerSegmentGetPayload<object>) => ({ code: row.code, name: row.name, rules: row.rules, status: row.status, ownerId: row.ownerId });

/**
 * Customer segments (HU-CRM-04): a segment is a set of rules evaluated on read, never a list of members, so a customer joins and leaves as its
 * data changes and can sit in several segments. The members come from one parameterized query (`segment-query.ts`).
 */
@Injectable()
export class SegmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly visibility: CrmVisibilityService,
    private readonly options: CrmOptionsService,
  ) {}

  async list(query: CrmSegmentListQuery): Promise<CrmSegmentListResponse> {
    const rows = await this.prisma.tenant.customerSegment.findMany({
      where: { ...(query.status ? { status: query.status } : {}), ...(query.ownerId ? { ownerId: query.ownerId } : {}) },
      orderBy: { code: 'asc' },
    });
    const filtered = query.rule ? rows.filter((row) => (this.rulesOf(row) as Record<string, unknown>)[SEGMENT_RULE_KIND[query.rule as keyof typeof SEGMENT_RULE_KIND]] != null) : rows;
    const owners = await this.names(filtered.map((row) => row.ownerId));
    const items: CrmSegmentItem[] = [];
    let customers = 0;
    let purchases = Decimal.zero(MONEY_SCALE);
    for (const row of filtered) {
      const ids = await this.memberIds(this.rulesOf(row));
      const year = await this.purchasesYear(ids);
      customers += ids.length;
      purchases = purchases.add(Decimal.of(year));
      items.push({ id: row.id, code: row.code, name: row.name, rules: this.rulesOf(row), status: row.status, ownerId: row.ownerId, ownerName: owners.get(row.ownerId) ?? '', customers: ids.length, purchasesYear: year });
    }
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    return { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize, totals: { customers, purchasesYear: purchases.toString() } };
  }

  async get(id: string): Promise<CrmSegmentItem> {
    const row = await this.prisma.tenant.customerSegment.findFirst({ where: { id } });
    if (!row) throw crmErrors.segmentNotFound();
    const ids = await this.memberIds(this.rulesOf(row));
    const owners = await this.names([row.ownerId]);
    return { id: row.id, code: row.code, name: row.name, rules: this.rulesOf(row), status: row.status, ownerId: row.ownerId, ownerName: owners.get(row.ownerId) ?? '', customers: ids.length, purchasesYear: await this.purchasesYear(ids) };
  }

  async create(input: SaveSegmentInput): Promise<CrmSegmentItem> {
    const rules = await this.cleanRules(input);
    const companyId = this.companyId();
    const id = await this.prisma.tenant.$transaction(async (tx) => {
      const sequence = await nextDocumentSequence(tx, companyId, CRM_DOCUMENT_SERIES.segment.key);
      const row = await tx.customerSegment.create({
        data: { companyId, code: formatCrmNumber('segment', sequence), name: input.name.trim(), rules: rules as Prisma.InputJsonValue, status: input.status, ownerId: this.userId(), createdById: this.userId(), updatedById: this.userId() },
      });
      await this.audit.log({ action: 'crm.segment.create', entity: 'CustomerSegment', entityId: row.id, after: audited(row) }, tx as unknown as Prisma.TransactionClient);
      return row.id;
    });
    return this.get(id);
  }

  async update(id: string, input: SaveSegmentInput): Promise<CrmSegmentItem> {
    const rules = await this.cleanRules(input);
    await this.prisma.tenant.$transaction(async (tx) => {
      const current = await tx.customerSegment.findFirst({ where: { id } });
      if (!current) throw crmErrors.segmentNotFound();
      const row = await tx.customerSegment.update({ where: { id }, data: { name: input.name.trim(), rules: rules as Prisma.InputJsonValue, status: input.status, updatedById: this.userId() } });
      await this.audit.log({ action: 'crm.segment.update', entity: 'CustomerSegment', entityId: id, before: audited(current), after: audited(row) }, tx as unknown as Prisma.TransactionClient);
    });
    return this.get(id);
  }

  async remove(id: string): Promise<void> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const current = await tx.customerSegment.findFirst({ where: { id } });
      if (!current) throw crmErrors.segmentNotFound();
      await tx.customerSegment.delete({ where: { id } });
      await this.audit.log({ action: 'crm.segment.delete', entity: 'CustomerSegment', entityId: id, before: audited(current) }, tx as unknown as Prisma.TransactionClient);
    });
  }

  /** The form's preview: how many customers the rules match out of all the active ones, and the first few. */
  async preview(rules: SegmentRules): Promise<SegmentPreview> {
    const checked = validateSegmentRules(rules, { requireRule: false });
    if (checked.error) throw crmErrors.segmentRulesInvalid(checked.error);
    const visibility = await this.visibility.resolve();
    const ids = await this.memberIds(checked.rules);
    const total = await this.prisma.tenant.customer.count({ where: { status: 'ACTIVE', ...visibility.customerWhere } });
    return { matching: ids.length, total, sample: (await this.membersOf(ids.slice(0, 5))) };
  }

  /** The members of a segment with the data the export and the "uno por uno" dialog need. */
  async members(id: string): Promise<{ segment: { id: string; code: string; name: string }; members: SegmentMember[] }> {
    const row = await this.prisma.tenant.customerSegment.findFirst({ where: { id }, select: { id: true, code: true, name: true, rules: true } });
    if (!row) throw crmErrors.segmentNotFound();
    const ids = await this.memberIds(this.rulesOf(row));
    return { segment: { id: row.id, code: row.code, name: row.name }, members: await this.membersOf(ids) };
  }

  async membersOf(ids: string[]): Promise<SegmentMember[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tenant.customer.findMany({
      where: { id: { in: ids } },
      orderBy: { code: 'asc' },
      include: { contacts: { where: { isPrimary: true }, take: 1 } },
    });
    return rows.map((row) => {
      const contact = row.contacts[0];
      return {
        id: row.id,
        code: row.code,
        name: row.name,
        contactName: contact?.name ?? null,
        phone: contact?.phone ?? row.phone,
        whatsapp: contact?.whatsapp ?? contact?.phone ?? row.phone,
        email: contact?.email ?? row.email,
        term: creditTermLabel({ creditEnabled: row.creditEnabled, creditTermDays: row.creditTermDays, creditUntil: row.creditUntil ? dayOf(row.creditUntil) : null }),
        discount: { type: row.discountType, value: row.discountValue.toFixed(2) },
      };
    });
  }

  private async memberIds(rules: SegmentRules): Promise<string[]> {
    // a draft without rules is not "everyone": it has no members until it has a rule
    if (describeSegmentRules(rules).length === 0) return [];
    const visibility = await this.visibility.resolve();
    const rows = await this.prisma.tenant.$queryRaw<{ id: string }[]>(segmentMembersQuery(this.companyId(), rules, visibility.all ? null : visibility.userId));
    return rows.map((row) => row.id);
  }

  /** What the members bought this La Paz year, less approved returns. */
  private async purchasesYear(ids: string[]): Promise<string> {
    if (ids.length === 0) return '0.00';
    const year = Number(laPazToday(new Date()).slice(0, 4));
    const range = { gte: laPazDayStart(`${year}-01-01`), lt: laPazDayStart(`${year + 1}-01-01`) };
    const [sales, returns] = await Promise.all([
      this.prisma.tenant.sale.aggregate({ where: { customerId: { in: ids }, status: 'COMPLETED', createdAt: range }, _sum: { total: true } }),
      this.prisma.tenant.saleReturn.aggregate({ where: { status: 'APPROVED', sale: { customerId: { in: ids }, status: 'COMPLETED', createdAt: range } }, _sum: { total: true } }),
    ]);
    const net = Decimal.of((sales._sum.total ?? new Prisma.Decimal(0)).toFixed(2)).sub(Decimal.of((returns._sum.total ?? new Prisma.Decimal(0)).toFixed(2)));
    return (net.isNegative() ? Decimal.zero(MONEY_SCALE) : net).toString();
  }

  /** Validates the rules (an active segment needs at least one) and that the sector and seller they name exist. */
  private async cleanRules(input: SaveSegmentInput): Promise<SegmentRules> {
    const checked = validateSegmentRules(input.rules, { requireRule: input.status === 'ACTIVE' });
    if (checked.error) throw crmErrors.segmentRulesInvalid(checked.error);
    if (checked.rules.sectorId) {
      const sector = await this.prisma.tenant.customerSector.findFirst({ where: { id: checked.rules.sectorId }, select: { id: true } });
      if (!sector) throw crmErrors.customerSectorNotFound();
    }
    if (checked.rules.assignedUserId && !(await this.options.isSeller(checked.rules.assignedUserId))) throw crmErrors.customerSellerInvalid();
    return checked.rules;
  }

  private rulesOf(row: { rules: Prisma.JsonValue }): SegmentRules {
    return (row.rules ?? {}) as SegmentRules;
  }

  private async names(ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const users = await this.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
    return new Map(users.map((user) => [user.id, user.name]));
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
