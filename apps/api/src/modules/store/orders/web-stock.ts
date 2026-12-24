import { allocateOrder, gathersFromSeveralBranches, type AllocationWarehouse } from '@rodasoft/domain';
import type { TenantTransaction } from '../../../common/prisma/prisma.service';
import type { PrismaService } from '../../../common/prisma/prisma.service';

/** Either the tenant client or the client of a transaction: the same delegates. */
export type StoreDb = TenantTransaction | PrismaService['tenant'];

/** Available units (`quantity − reserved`) of each product in each warehouse the store sells from. */
export async function storeAvailability(db: StoreDb, productIds: readonly string[]) {
  const client = db as TenantTransaction;
  const warehouses: AllocationWarehouse[] = await client.warehouse.findMany({
    where: { visibleInStore: true, status: 'ACTIVE', branch: { status: 'ACTIVE' } },
    select: { id: true, branchId: true, isMain: true, code: true },
    orderBy: [{ isMain: 'desc' }, { code: 'asc' }],
  });
  const levels = await client.stockLevel.findMany({
    where: { productId: { in: [...productIds] }, warehouseId: { in: warehouses.map((w) => w.id) } },
    select: { productId: true, warehouseId: true, quantity: true, reserved: true },
  });
  const units = new Map(levels.map((l) => [`${l.warehouseId}:${l.productId}`, Math.max(0, l.quantity - l.reserved)]));
  const availableIn = (warehouseId: string, productId: string) => units.get(`${warehouseId}:${productId}`) ?? 0;
  return {
    warehouses,
    availableIn,
    total: (productId: string) => warehouses.reduce((sum, w) => sum + availableIn(w.id, productId), 0),
  };
}

export type StoreAvailability = Awaited<ReturnType<typeof storeAvailability>>;

export function allocateFrom(
  stock: StoreAvailability,
  lines: readonly { productId: string; quantity: number }[],
  target: { preferredBranchId?: string | null; gatheringWarehouseId?: string | null } = {},
) {
  return allocateOrder({ lines, warehouses: stock.warehouses, availableIn: stock.availableIn, ...target });
}

/** Whether these lines would have to be brought together from several branches. */
export function wouldGather(
  stock: StoreAvailability,
  lines: readonly { productId: string; quantity: number }[],
  pickupBranchId: string | null = null,
): boolean {
  if (lines.length === 0) return false;
  const allocation = allocateFrom(stock, lines, { preferredBranchId: pickupBranchId });
  return allocation.ok && gathersFromSeveralBranches(allocation, stock.warehouses);
}
