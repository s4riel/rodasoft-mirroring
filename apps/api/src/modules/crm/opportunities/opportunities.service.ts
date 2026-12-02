import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  boardColumns,
  Decimal,
  InvalidTransitionError,
  isRealDay,
  isOpenStage,
  laPazToday,
  opportunityMachine,
  reopenTarget,
  stageAfterQuoteLink,
  stageChangeEvent,
  stageProbability,
  validateOpportunityClose,
  CRM_DOCUMENT_SERIES,
  formatCrmNumber,
  type ChangeStageInput,
  type OpportunityBoard,
  type OpportunityBoardQuery,
  type OpportunityCard,
  type OpportunityDetail,
  type OpportunityMachineStage,
  type SaveOpportunityInput,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { nextDocumentSequence } from '../../sales/document-sequence';
import { ACTIVITY_INCLUDE, toActivityItem } from '../activities/activity-mapper';
import { dayOf } from '../crm-format';
import { loadUserNames } from '../crm-user-names';
import { CrmVisibilityService } from '../crm-visibility.service';
import { crmErrors } from '../crm.errors';
import { CrmOptionsService } from '../options/crm-options.service';

const CARD_INCLUDE = {
  customer: { select: { name: true, code: true } },
  quote: { select: { number: true, status: true } },
} satisfies Prisma.OpportunityInclude;

type OpportunityRow = Prisma.OpportunityGetPayload<{ include: typeof CARD_INCLUDE }>;

/** What the audit trail keeps of an opportunity. */
const audited = (row: Prisma.OpportunityGetPayload<object>) => ({
  number: row.number,
  customerId: row.customerId,
  quoteId: row.quoteId,
  amount: row.amount.toFixed(2),
  expectedCloseDate: dayOf(row.expectedCloseDate),
  ownerId: row.ownerId,
  stage: row.stage,
  lastOpenStage: row.lastOpenStage,
  lostReason: row.lostReason,
  lostComment: row.lostComment,
  closedAt: row.closedAt ? row.closedAt.toISOString() : null,
});

/**
 * Opportunities (HU-CRM-02, 09): the board, the detail, the form and the stage moves. A move runs under the row lock and checks
 * `expectedUpdatedAt`, so two sellers dragging the same card cannot overwrite each other. Stages go through `opportunityMachine` and
 * every change is audited in its transaction.
 */
@Injectable()
export class OpportunitiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly visibility: CrmVisibilityService,
    private readonly options: CrmOptionsService,
  ) {}

  async board(query: OpportunityBoardQuery): Promise<OpportunityBoard> {
    const [openStages, probabilities, rows] = await Promise.all([this.settings.get('crm.opportunityStages'), this.settings.get('crm.stageProbabilities'), this.cards(query, true)]);
    const stages = boardColumns(openStages).filter((stage) => !query.stage || stage === query.stage);
    const owners = await loadUserNames(this.prisma, rows.map((row) => row.ownerId));
    return {
      columns: stages.map((stage) => {
        const inStage = rows.filter((row) => row.stage === stage);
        return { stage, count: inStage.length, items: inStage.map((row) => toCard(row, owners, probabilities)) };
      }),
    };
  }

  /** Every opportunity that matches the board filters (the export). */
  async listAll(query: OpportunityBoardQuery): Promise<OpportunityCard[]> {
    const [probabilities, rows] = await Promise.all([this.settings.get('crm.stageProbabilities'), this.cards(query)]);
    const owners = await loadUserNames(this.prisma, rows.map((row) => row.ownerId));
    return rows.map((row) => toCard(row, owners, probabilities));
  }

  async get(id: string): Promise<OpportunityDetail> {
    const visibility = await this.visibility.resolve();
    const row = await this.prisma.tenant.opportunity.findFirst({ where: { id, ...visibility.opportunityWhere }, include: CARD_INCLUDE });
    if (!row) throw crmErrors.opportunityNotFound();
    const [probabilities, owners, lines, activities] = await Promise.all([
      this.settings.get('crm.stageProbabilities'),
      loadUserNames(this.prisma, [row.ownerId]),
      this.quoteLines(row.quoteId),
      this.prisma.tenant.crmActivity.findMany({ where: { opportunityId: id }, include: ACTIVITY_INCLUDE, orderBy: [{ scheduledAt: 'desc' }, { id: 'desc' }] }),
    ]);
    const now = new Date();
    const items = activities.map((activity) => toActivityItem(activity, now));
    const pending = items.filter((item) => !item.completedAt).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
    return {
      ...toCard(row, owners, probabilities),
      customerCode: row.customer.code,
      lostReason: row.lostReason,
      lostComment: row.lostComment,
      closedAt: row.closedAt ? row.closedAt.toISOString() : null,
      lastOpenStage: row.lastOpenStage,
      createdAt: row.createdAt.toISOString(),
      quoteLines: lines,
      nextActivity: pending[0] ?? null,
      history: items,
      nextStage: nextStageOf(row.stage),
    };
  }

  async create(input: SaveOpportunityInput): Promise<OpportunityDetail> {
    const companyId = this.companyId();
    const userId = this.userId();
    const prepared = await this.prepare(input, null);
    const id = await this.prisma.tenant.$transaction(async (tx) => {
      const sequence = await nextDocumentSequence(tx, companyId, CRM_DOCUMENT_SERIES.opportunity.key);
      const row = await tx.opportunity.create({
        data: {
          companyId,
          number: formatCrmNumber('opportunity', sequence),
          customerId: input.customerId,
          quoteId: input.quoteId ?? null,
          amount: prepared.amount,
          expectedCloseDate: prepared.expectedCloseDate,
          ownerId: prepared.ownerId,
          stage: prepared.stage,
          lastOpenStage: prepared.stage,
          createdById: userId,
          updatedById: userId,
        },
      });
      await this.audit.log({ action: 'crm.opportunity.create', entity: 'Opportunity', entityId: row.id, after: audited(row) }, tx as unknown as Prisma.TransactionClient);
      return row.id;
    });
    return this.get(id);
  }

  async update(id: string, input: SaveOpportunityInput): Promise<OpportunityDetail> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const current = await this.lock(tx, id);
      if (!input.expectedUpdatedAt) throw crmErrors.expectedVersionRequired();
      if (new Date(input.expectedUpdatedAt).getTime() !== current.updatedAt.getTime()) throw crmErrors.opportunityModified();
      if (!isOpenStage(current.stage)) throw crmErrors.opportunityClosed();
      const prepared = await this.prepare(input, current);
      // a change of stage in the form goes through the same machine as the board, and is audited as a stage move
      if (prepared.stage !== current.stage) {
        try {
          opportunityMachine.next(current.stage, stageChangeEvent(current.stage, prepared.stage));
        } catch (error) {
          if (error instanceof InvalidTransitionError) throw crmErrors.invalidTransition(error.from, error.event);
          throw error;
        }
      }
      const row = await tx.opportunity.update({
        where: { id },
        data: {
          customerId: input.customerId,
          quoteId: input.quoteId ?? null,
          amount: prepared.amount,
          expectedCloseDate: prepared.expectedCloseDate,
          ownerId: prepared.ownerId,
          stage: prepared.stage,
          lastOpenStage: prepared.stage,
          updatedById: this.userId(),
        },
      });
      await this.audit.log(
        { action: prepared.stage !== current.stage ? 'crm.opportunity.stage' : 'crm.opportunity.update', entity: 'Opportunity', entityId: id, before: audited(current), after: audited(row) },
        tx as unknown as Prisma.TransactionClient,
      );
    });
    return this.get(id);
  }

  /** Moves the opportunity to another stage: between open stages, to won or lost (with its reason), or back from a closed one (reopen). */
  async changeStage(id: string, input: ChangeStageInput): Promise<OpportunityDetail> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const current = await this.lock(tx, id);
      if (new Date(input.expectedUpdatedAt).getTime() !== current.updatedAt.getTime()) throw crmErrors.opportunityModified();
      await this.move(tx, current, input.stage, input.lostReason, input.lostComment ?? null);
    });
    return this.get(id);
  }

  /** A won or lost opportunity goes back to the open stage it had before closing. */
  async reopen(id: string, expectedUpdatedAt: string): Promise<OpportunityDetail> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const current = await this.lock(tx, id);
      if (new Date(expectedUpdatedAt).getTime() !== current.updatedAt.getTime()) throw crmErrors.opportunityModified();
      await this.move(tx, current, reopenTarget(current.lastOpenStage), undefined, null);
    });
    return this.get(id);
  }

  private async move(
    tx: TenantTransaction,
    current: Prisma.OpportunityGetPayload<object>,
    target: OpportunityMachineStage,
    lostReason: string | undefined,
    lostComment: string | null,
  ): Promise<void> {
    if (target === 'WON' || target === 'LOST') {
      const error = validateOpportunityClose(target, lostReason, lostComment);
      if (error === 'LOST_COMMENT_TOO_LONG') throw crmErrors.opportunityLostCommentTooLong();
      if (error) throw crmErrors.opportunityLostReasonRequired();
    }
    let next: OpportunityMachineStage;
    try {
      next = opportunityMachine.next(current.stage, stageChangeEvent(current.stage, target));
    } catch (error) {
      if (error instanceof InvalidTransitionError) throw crmErrors.invalidTransition(error.from, error.event);
      throw error;
    }
    const closing = next === 'WON' || next === 'LOST';
    const row = await tx.opportunity.update({
      where: { id: current.id },
      data: {
        stage: next,
        // an open stage is remembered so a closed opportunity can be reopened there
        lastOpenStage: isOpenStage(next) ? next : current.lastOpenStage,
        closedAt: closing ? new Date() : null,
        lostReason: next === 'LOST' ? (lostReason as 'PRICE' | 'DELIVERY_TIME' | 'OTHER_BRAND' | 'OTHER') : null,
        lostComment: next === 'LOST' ? lostComment?.trim() || null : null,
        updatedById: this.userId(),
      },
    });
    await this.audit.log(
      {
        action: !isOpenStage(current.stage) && isOpenStage(next) ? 'crm.opportunity.reopen' : 'crm.opportunity.stage',
        entity: 'Opportunity',
        entityId: current.id,
        before: audited(current),
        after: audited(row),
      },
      tx as unknown as Prisma.TransactionClient,
    );
  }

  /** The row inside the transaction with its lock, if the caller may see it. */
  private async lock(tx: TenantTransaction, id: string) {
    const visibility = await this.visibility.resolve();
    const visible = await tx.opportunity.findFirst({ where: { id, ...visibility.opportunityWhere }, select: { id: true } });
    if (!visible) throw crmErrors.opportunityNotFound();
    await tx.$queryRaw`SELECT id FROM opportunities WHERE id = ${id}::uuid FOR UPDATE`;
    const row = await tx.opportunity.findFirst({ where: { id } });
    if (!row) throw crmErrors.opportunityNotFound();
    return row;
  }

  /** Checks the form: the customer, the quote that must be its own, the amount, the day and the owner. */
  private async prepare(input: SaveOpportunityInput, current: Prisma.OpportunityGetPayload<object> | null) {
    const visibility = await this.visibility.resolve();
    const customer = await this.prisma.tenant.customer.findFirst({ where: { id: input.customerId, ...visibility.customerWhere }, select: { id: true, status: true } });
    if (!customer) throw crmErrors.customerNotFound();
    if (customer.status !== 'ACTIVE' && (!current || current.customerId !== customer.id)) throw crmErrors.customerInactive();

    let quoteTotal: string | null = null;
    if (input.quoteId) {
      const quote = await this.prisma.tenant.quote.findFirst({ where: { id: input.quoteId }, select: { customerId: true, total: true } });
      if (!quote) throw crmErrors.quoteNotFound();
      if (quote.customerId !== input.customerId) throw crmErrors.opportunityQuoteMismatch();
      quoteTotal = quote.total.toFixed(2);
    }
    const amountText = input.amount ?? quoteTotal ?? '0';
    let amount: Decimal;
    try {
      amount = Decimal.of(amountText);
    } catch {
      throw crmErrors.opportunityAmountInvalid();
    }
    if (amount.isNegative() || amount.isZero()) throw crmErrors.opportunityAmountInvalid();
    if (!isRealDay(input.expectedCloseDate)) throw crmErrors.opportunityDateInvalid();
    // the day may be today; an older one only when the record already had it (an edit that does not touch the day)
    if (input.expectedCloseDate < laPazToday(new Date()) && (!current || dayOf(current.expectedCloseDate) !== input.expectedCloseDate)) throw crmErrors.opportunityDateInvalid();

    const ownerId = input.ownerId ?? current?.ownerId ?? this.userId();
    if (ownerId !== current?.ownerId && !(await this.options.isSeller(ownerId))) throw crmErrors.customerSellerInvalid();

    const chosen = input.stage ?? (current && isOpenStage(current.stage) ? current.stage : 'PROSPECT');
    // linking a quote to a prospect moves it to "Cotizado"
    const stage = input.quoteId && (!current || current.quoteId !== input.quoteId) ? stageAfterQuoteLink(chosen) : chosen;
    return { amount: amount.toString(), expectedCloseDate: new Date(`${input.expectedCloseDate}T00:00:00.000Z`), ownerId, stage: stage as 'PROSPECT' | 'QUOTED' | 'NEGOTIATION' };
  }

  /** `recentClosedOnly`: the board shows the won and lost of the last 90 days, not all of history (the export has them all). */
  private async cards(query: OpportunityBoardQuery, recentClosedOnly = false): Promise<OpportunityRow[]> {
    const visibility = await this.visibility.resolve();
    const cutoff = new Date(Date.now() - 90 * 86_400_000);
    const text = (query.q ?? '').trim();
    return this.prisma.tenant.opportunity.findMany({
      where: {
        AND: [
          visibility.opportunityWhere,
          ...(recentClosedOnly ? [{ OR: [{ stage: { in: ['PROSPECT' as const, 'QUOTED' as const, 'NEGOTIATION' as const] } }, { closedAt: { gte: cutoff } }] }] : []),
          ...(text
            ? [{ OR: [{ number: { contains: text, mode: 'insensitive' as const } }, { customer: { name: { contains: text, mode: 'insensitive' as const } } }, { customer: { code: { contains: text, mode: 'insensitive' as const } } }] }]
            : []),
        ],
        ...(query.sectorId ? { customer: { sectorId: query.sectorId } } : {}),
        ...(query.ownerId ? { ownerId: query.ownerId } : {}),
      },
      include: CARD_INCLUDE,
      orderBy: [{ expectedCloseDate: 'asc' }, { number: 'asc' }],
    });
  }

  private async quoteLines(quoteId: string | null): Promise<OpportunityDetail['quoteLines']> {
    if (!quoteId) return [];
    const items = await this.prisma.tenant.quoteItem.findMany({
      where: { quoteId },
      orderBy: { sortOrder: 'asc' },
      include: { product: { select: { id: true, sku: true, name: true } } },
    });
    const productIds = items.map((item) => item.productId);
    const [levels, thresholds] = await Promise.all([
      this.prisma.tenant.stockLevel.groupBy({ by: ['productId'], where: { productId: { in: productIds } }, _sum: { quantity: true } }),
      this.prisma.tenant.stockThreshold.groupBy({ by: ['productId'], where: { productId: { in: productIds } }, _sum: { minStock: true }, _count: { minStock: true } }),
    ]);
    const stock = new Map(levels.map((level) => [level.productId, level._sum.quantity ?? 0]));
    const minimum = new Map(thresholds.map((threshold) => [threshold.productId, threshold._count.minStock > 0 ? (threshold._sum.minStock ?? 0) : null]));
    return items.map((item) => {
      const onHand = stock.get(item.productId) ?? 0;
      const min = minimum.get(item.productId) ?? null;
      return {
        productId: item.productId,
        code: item.product.sku,
        name: item.product.name,
        quantity: item.quantity,
        unitPrice: item.unitPrice.toFixed(2),
        lineTotal: item.lineTotal.toFixed(2),
        stock: onHand,
        minStock: min,
        lowStock: min !== null && onHand < min,
      };
    });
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

/** The stage the "Pasar a …" action goes to: the next open stage, "Ganada" from the last one, nothing once closed. */
function nextStageOf(stage: OpportunityMachineStage): OpportunityMachineStage | null {
  if (stage === 'PROSPECT') return 'QUOTED';
  if (stage === 'QUOTED') return 'NEGOTIATION';
  if (stage === 'NEGOTIATION') return 'WON';
  return null;
}

function toCard(row: OpportunityRow, owners: Map<string, string>, probabilities: Parameters<typeof stageProbability>[1]): OpportunityCard {
  return {
    id: row.id,
    number: row.number,
    stage: row.stage,
    customerId: row.customerId,
    customerName: row.customer.name,
    quoteId: row.quoteId,
    quoteNumber: row.quote?.number ?? null,
    quoteStatus: row.quote?.status ?? null,
    amount: row.amount.toFixed(2),
    expectedCloseDate: dayOf(row.expectedCloseDate),
    ownerId: row.ownerId,
    ownerName: owners.get(row.ownerId) ?? '',
    probability: stageProbability(row.stage, probabilities),
    updatedAt: row.updatedAt.toISOString(),
  };
}
