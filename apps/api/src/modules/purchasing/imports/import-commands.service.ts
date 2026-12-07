import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  apportionImportCosts,
  Decimal,
  importCostBob,
  importFileMachine,
  InvalidTransitionError,
  MONEY_SCALE,
  purchaseOrderMachine,
  validateImportCosts,
  type ImportConfirmRequest,
  type ImportCostsRequest,
  type ImportFileDetail,
  type ImportFileMachineStatus,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { MembershipService } from '../../access/membership.service';
import { lockOrder } from '../orders/orders.service';
import { ProductCostService } from '../product-cost.service';
import { nextPurchasingNumber } from '../purchasing-numbering';
import { purchasingErrors } from '../purchasing.errors';
import { apportionOrFail, ImportFilesService } from './import-files.service';
import { asClient, LONG_WRITE_TRANSACTION_OPTIONS } from '../purchasing-transaction';

/** The order of a foreign supplier as the file opens from it. */
export interface OrderToImport {
  id: string;
  /** The branch of the order: the file takes its number from the series of that branch. */
  branchId: string;
  supplierId: string;
  currency: 'BOB' | 'USD';
  exchangeRate: Prisma.Decimal;
  items: { id: string; productId: string; position: number; quantity: number; unitCost: Prisma.Decimal; weightKg: Prisma.Decimal | null }[];
}

/**
 * What happens to an import file (HU-COM-15, 16, 04, 17): it opens with the order, ships, arrives, saves its costs, and is confirmed
 * (apportioned and, if asked, revalued) or cancelled while nothing arrived. Every command locks the file row, then the order row, then
 * the products (sorted by id): the same order the receipts follow. Confirming cannot be undone.
 */
@Injectable()
export class ImportCommandsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly costs: ProductCostService,
    private readonly files: ImportFilesService,
    private readonly membership: MembershipService,
  ) {}

  /** Opens the file `IMP-007` of an order that was just sent to a foreign supplier: a snapshot of its lines, in the same transaction. */
  async openForOrder(tx: TenantTransaction, input: { companyId: string; userId: string; order: OrderToImport }): Promise<{ id: string; number: string }> {
    const { companyId, userId, order } = input;
    const number = await nextPurchasingNumber(tx, companyId, 'importFile', order.branchId);
    const file = await tx.importFile.create({
      select: { id: true },
      data: {
        companyId,
        number,
        purchaseOrderId: order.id,
        supplierId: order.supplierId,
        currency: order.currency,
        exchangeRate: order.exchangeRate,
        createdById: userId,
        items: {
          create: order.items.map((item) => ({
            companyId,
            orderItemId: item.id,
            productId: item.productId,
            position: item.position,
            quantity: item.quantity,
            fobUnit: item.unitCost,
            weightKg: item.weightKg,
          })),
        },
      },
    });
    await this.audit.log(
      { action: 'purchasing.import.open', entity: 'ImportFile', entityId: file.id, after: { number, orderId: order.id, status: 'ORDERED', items: order.items.length } },
      asClient(tx),
    );
    return { id: file.id, number };
  }

  /** "Embarcado": the supplier shipped the goods. */
  ship(id: string, expectedUpdatedAt: string): Promise<ImportFileDetail> {
    return this.move(id, expectedUpdatedAt, 'ship', 'purchasing.import.ship', (now) => ({ shippedAt: now }));
  }

  /** "En aduana": the goods reached customs. */
  arrive(id: string, expectedUpdatedAt: string): Promise<ImportFileDetail> {
    return this.move(id, expectedUpdatedAt, 'arrive', 'purchasing.import.arrive', (now) => ({ arrivedAt: now }));
  }

  /** Cancels the file, and with it the order, while nothing was received. */
  async cancel(id: string, expectedUpdatedAt: string): Promise<ImportFileDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    await this.prisma.tenant.$transaction(async (tx) => {
      const file = await this.lockFile(tx, id, companyId, expectedUpdatedAt);
      const order = await tx.importFile.findFirstOrThrow({ where: { id }, select: { purchaseOrderId: true, _count: { select: { receipts: true } } } });
      await this.assertVisible(tx, order.purchaseOrderId);
      if (!importFileMachine.can(file.status, 'cancel')) throw purchasingErrors.invalidTransition(file.status);
      if (order._count.receipts > 0) throw purchasingErrors.importHasReceipts();
      const locked = await lockOrder(tx, order.purchaseOrderId, companyId);
      const now = new Date();
      await tx.importFile.update({ where: { id }, data: { status: importFileMachine.next(file.status, 'cancel'), cancelledAt: now } });
      if (purchaseOrderMachine.can(locked.status, 'cancelImport')) {
        await tx.purchaseOrder.update({ where: { id: order.purchaseOrderId }, data: { status: purchaseOrderMachine.next(locked.status, 'cancelImport'), cancelledAt: now, updatedById: userId } });
      }
      await this.audit.log({ action: 'purchasing.import.cancel', entity: 'ImportFile', entityId: id, before: { status: file.status }, after: { status: 'CANCELLED' } }, asClient(tx));
    });
    return this.files.detail(id);
  }

  /**
   * "Guardar costos" (CO-15): the DUI, the customs agent, the rate and the expenses. It replaces the cost rows, so saving twice leaves the
   * same file. A Bs cost has rate 1,00; the Bs of each line is computed here, never trusted from the client.
   */
  async saveCosts(id: string, input: ImportCostsRequest): Promise<ImportFileDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    const errors = validateImportCosts(input);
    for (const error of errors) {
      if (error.field === 'dui') throw purchasingErrors.importDuiRequired();
      if (error.field === 'customsAgent') throw purchasingErrors.importCustomsAgentRequired();
      if (error.field === 'exchangeRate') throw purchasingErrors.importRateRequired();
    }
    if (errors.length > 0) throw purchasingErrors.importCostInvalid(errors);

    await this.prisma.tenant.$transaction(async (tx) => {
      const file = await this.lockFile(tx, id, companyId, input.expectedUpdatedAt);
      const owner = await tx.importFile.findFirstOrThrow({ where: { id }, select: { purchaseOrderId: true } });
      await this.assertVisible(tx, owner.purchaseOrderId);
      if (file.status === 'CLOSED' || file.status === 'CANCELLED') throw purchasingErrors.importNotEditable(file.status);
      await tx.importCost.deleteMany({ where: { importFileId: id } });
      await tx.importCost.createMany({
        data: input.costs.map((cost, position) => ({
          companyId,
          importFileId: id,
          position,
          type: cost.type,
          concept: cost.concept.trim(),
          currency: cost.currency,
          amount: Decimal.of(cost.amount).toString(),
          exchangeRate: Decimal.of(cost.exchangeRate, 4).toString(),
          amountBob: importCostBob(cost.amount, cost.exchangeRate),
        })),
      });
      await tx.importFile.update({ where: { id }, data: { dui: input.dui.trim(), customsAgent: input.customsAgent.trim(), exchangeRate: Decimal.of(input.exchangeRate, 4).toString() } });
      const expenses = input.costs.reduce((sum, cost) => sum.add(Decimal.of(importCostBob(cost.amount, cost.exchangeRate))), Decimal.zero(MONEY_SCALE)).toString();
      await this.audit.log(
        { action: 'purchasing.import.save-costs', entity: 'ImportFile', entityId: id, after: { dui: input.dui.trim(), customsAgent: input.customsAgent.trim(), exchangeRate: input.exchangeRate, costs: input.costs.length, expensesBob: expenses, userId } },
        asClient(tx),
      );
    });
    return this.files.detail(id);
  }

  /**
   * "Confirmar" (CO-17): apportions the expenses with the chosen basis and scope, stores the result on the lines, closes the file and the
   * order, and, with `UPDATE`, revalues the weighted average cost of each product that arrived. It cannot be undone: a second confirmation
   * finds the file closed.
   */
  async confirm(id: string, input: ImportConfirmRequest): Promise<ImportFileDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    const comment = input.comment?.trim() || null;
    await this.prisma.tenant.$transaction(async (tx) => {
      const locked = await this.lockFile(tx, id, companyId, input.expectedUpdatedAt);
      const file = await tx.importFile.findFirstOrThrow({
        where: { id },
        include: { items: { orderBy: { position: 'asc' } }, costs: true, purchaseOrder: { select: { id: true, items: { select: { id: true, receivedQuantity: true } } } }, _count: { select: { receipts: true } } },
      });
      await this.assertVisible(tx, file.purchaseOrderId);
      if (locked.status === 'CLOSED' || locked.status === 'CANCELLED') throw purchasingErrors.invalidTransition(locked.status);
      // every piece arrived, or (only the received ones) at least one receipt exists
      const received = locked.status === 'RECEIVED';
      if (input.scope === 'ALL_PRODUCTS' ? !received : file._count.receipts === 0) throw purchasingErrors.importNotReceived();
      if (file.dui === null || file.customsAgent === null) throw purchasingErrors.importDuiRequired();
      const branch = await tx.branch.findFirst({ where: { id: input.branchId, status: 'ACTIVE' }, select: { id: true } });
      if (!branch) throw purchasingErrors.branchNotFound();
      const branchIds = await this.operableBranchIds();
      if (branchIds && !branchIds.includes(branch.id)) throw purchasingErrors.branchNotAllowed();

      const order = await lockOrder(tx, file.purchaseOrderId, companyId);
      const expensesBob = file.costs.reduce((sum, cost) => sum.add(Decimal.of(cost.amountBob.toFixed(2))), Decimal.zero(MONEY_SCALE)).toString();
      const result = apportionOrFail(() =>
        apportionImportCosts({ basis: input.basis, scope: input.scope, items: this.files.apportionItems(file), exchangeRate: file.exchangeRate.toFixed(4), expensesBob }),
      );

      // a file that is not fully received (only the received ones) is received first, so the machine is followed step by step
      let status: ImportFileMachineStatus = locked.status;
      if (status !== 'RECEIVED') status = importFileMachine.next(status, 'receive');
      const to = importFileMachine.next(status, 'confirmCosts');
      const now = new Date();
      const byItem = new Map(result.items.map((item) => [item.id, item]));
      for (const item of file.items) {
        const apportioned = byItem.get(item.id);
        await tx.importFileItem.update({ where: { id: item.id }, data: { expensesBob: apportioned?.expensesBob ?? null, finalUnitCost: apportioned?.finalUnitCost ?? null } });
      }
      await tx.importFile.update({
        where: { id },
        data: {
          status: to,
          branchId: branch.id,
          basis: input.basis,
          scope: input.scope,
          factor: result.factor,
          costDecision: input.decision,
          comment,
          confirmedAt: now,
          confirmedById: userId,
          ...(locked.status !== 'RECEIVED' ? { receivedAt: now } : {}),
        },
      });
      if (purchaseOrderMachine.can(order.status, 'closeImport')) {
        await tx.purchaseOrder.update({ where: { id: file.purchaseOrderId }, data: { status: purchaseOrderMachine.next(order.status, 'closeImport'), receivedAt: now, updatedById: userId } });
      }

      // the products in id order, the same order every other writer locks them in
      let updated = 0;
      if (input.decision === 'UPDATE') {
        const arrived = new Map(file.purchaseOrder.items.map((orderItem) => [orderItem.id, orderItem.receivedQuantity]));
        const targets = file.items
          .map((item) => ({ productId: item.productId, pieces: arrived.get(item.orderItemId) ?? 0, final: byItem.get(item.id)?.finalUnitCost }))
          .filter((target): target is { productId: string; pieces: number; final: string } => target.pieces > 0 && target.final !== undefined)
          .sort((a, b) => (a.productId < b.productId ? -1 : 1));
        for (const target of targets) {
          const revalued = await this.costs.applyAverage(tx, { productId: target.productId, inQty: target.pieces, inUnitCost: target.final, source: { type: 'IMPORT_FILE', id, number: file.number }, onlyOnHand: true });
          if (!revalued.skipped) updated += 1;
        }
      }
      await this.audit.log(
        {
          action: 'purchasing.import.confirm',
          entity: 'ImportFile',
          entityId: id,
          before: { status: locked.status },
          after: { number: file.number, status: to, basis: input.basis, scope: input.scope, decision: input.decision, factor: result.factor, expensesBob, productsUpdated: updated, branchId: branch.id, comment },
        },
        asClient(tx),
      );
      await this.outbox.publish(
        'import-file.confirmed',
        { importFileId: id, number: file.number, orderId: file.purchaseOrderId, currency: file.currency, exchangeRate: file.exchangeRate.toFixed(4), fobBob: result.fobBob, expensesBob, factor: result.factor, decision: input.decision, productsUpdated: updated, userId },
        { tx, companyId, idempotencyKey: `import-file.confirmed:${id}` },
      );
    }, LONG_WRITE_TRANSACTION_OPTIONS);
    return this.files.detail(id);
  }

  /** One step of the shipping: locks the file, moves it through the machine and stamps the date. */
  private async move(id: string, expectedUpdatedAt: string, event: 'ship' | 'arrive', action: string, stamp: (now: Date) => Prisma.ImportFileUpdateInput): Promise<ImportFileDetail> {
    const companyId = this.requireCompany();
    await this.prisma.tenant.$transaction(async (tx) => {
      const file = await this.lockFile(tx, id, companyId, expectedUpdatedAt);
      const owner = await tx.importFile.findFirstOrThrow({ where: { id }, select: { purchaseOrderId: true } });
      await this.assertVisible(tx, owner.purchaseOrderId);
      if (!importFileMachine.can(file.status, event)) throw purchasingErrors.invalidTransition(file.status);
      const to = this.next(file.status, event);
      await tx.importFile.update({ where: { id }, data: { status: to, ...stamp(new Date()) } });
      await this.audit.log({ action, entity: 'ImportFile', entityId: id, before: { status: file.status }, after: { status: to } }, asClient(tx));
    });
    return this.files.detail(id);
  }

  private next(from: Parameters<typeof importFileMachine.next>[0], event: Parameters<typeof importFileMachine.next>[1]) {
    try {
      return importFileMachine.next(from, event);
    } catch (error) {
      if (error instanceof InvalidTransitionError) throw purchasingErrors.invalidTransition(from);
      throw error;
    }
  }

  /** `FOR UPDATE` on the file row, then the optimistic check against the `updatedAt` the screen read. */
  private async lockFile(tx: TenantTransaction, id: string, companyId: string, expectedUpdatedAt: string): Promise<{ status: Parameters<typeof importFileMachine.next>[0] }> {
    const [row] = await tx.$queryRaw<{ status: string; updated_at: Date }[]>`
      SELECT status::text AS status, updated_at FROM import_files WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
    if (!row) throw purchasingErrors.importNotFound();
    if (row.updated_at.getTime() !== new Date(expectedUpdatedAt).getTime()) throw purchasingErrors.importModified();
    return { status: row.status as Parameters<typeof importFileMachine.next>[0] };
  }

  /** The file of an order of a branch the user does not operate does not exist for them. */
  private async assertVisible(tx: TenantTransaction, orderId: string): Promise<void> {
    const branchIds = await this.operableBranchIds();
    if (!branchIds) return;
    const order = await tx.purchaseOrder.findFirst({ where: { id: orderId, branchId: { in: branchIds } }, select: { id: true } });
    if (!order) throw purchasingErrors.importNotFound();
  }

  private async operableBranchIds(): Promise<string[] | null> {
    const membershipId = this.cls.get('membershipId');
    return membershipId ? this.membership.operableBranchIds(membershipId) : [];
  }

  private requireCompany(): string {
    const id = this.cls.get('companyId');
    if (!id) throw purchasingErrors.importNotFound();
    return id;
  }

  private requireUser(): string {
    const id = this.cls.get('userId');
    if (!id) throw purchasingErrors.importNotFound();
    return id;
  }
}
