import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { weightedAverageCost } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../common/audit/audit.service';
import type { AppClsStore } from '../../common/cls';
import type { TenantTransaction } from '../../common/prisma/prisma.service';

/**
 * The weighted average cost of a product (`Product.cost`), changed by purchasing only (HU-COM-03 on a domestic receipt, HU-COM-17 when an
 * import is confirmed). The cost is company-wide while stock is per warehouse, so the average uses the total stock of the company.
 * Call it inside the transaction of the receipt or the confirmation, after the stock was written, so the quantity it reads is final.
 */
@Injectable()
export class ProductCostService {
  constructor(
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
  ) {}

  /**
   * Recomputes the average after `inQty` pieces came in at `inUnitCost` (Bs, scale 4). The pieces are already in `stock_levels`, so the
   * stock before them is the total now minus `inQty`; with no stock before (or none left over) the cost is the cost of the new pieces.
   */
  async applyAverage(
    tx: TenantTransaction,
    input: { productId: string; inQty: number; inUnitCost: string; source: { type: string; id: string; number: string }; onlyOnHand?: boolean },
  ): Promise<{ before: string | null; after: string; skipped?: boolean }> {
    const companyId = this.cls.get('companyId');
    if (!companyId) throw new Error('Cost update outside a company context');
    // the product row lock is the one `StockMovementService.apply` takes; taking it again in the same transaction is a no-op
    const [row] = await tx.$queryRaw<{ cost: Prisma.Decimal | null }[]>`
      SELECT cost FROM products WHERE id = ${input.productId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
    const before = row?.cost ? row.cost.toFixed(4) : null;
    const total = await tx.stockLevel.aggregate({ where: { productId: input.productId }, _sum: { quantity: true } });
    const onHand = total._sum.quantity ?? 0;
    // an import is revalued when it is confirmed, maybe after some pieces left: only the pieces still on hand are counted
    const inQty = input.onlyOnHand ? Math.min(input.inQty, onHand) : input.inQty;
    if (inQty <= 0) return { before, after: before ?? input.inUnitCost, skipped: true };
    const stockBefore = onHand - inQty;
    const after = weightedAverageCost(stockBefore, before, inQty, input.inUnitCost);

    await tx.product.update({ where: { id: input.productId }, data: { cost: after } });
    await this.audit.log(
      {
        action: 'inventory.product.cost-update',
        entity: 'Product',
        entityId: input.productId,
        before: { cost: before },
        after: { cost: after, stockBefore, inQty, inUnitCost: input.inUnitCost, source: input.source },
      },
      tx as unknown as Prisma.TransactionClient,
    );
    return { before, after };
  }
}
