import type { TenantTransaction } from '../../../common/prisma/prisma.service';
import type { PrismaService } from '../../../common/prisma/prisma.service';

/** Either the tenant client or the client of a transaction: the same delegates. */
export type StoreDb = TenantTransaction | PrismaService['tenant'];

export interface StoreWarehouse {
  id: string;
  branchId: string;
  isMain: boolean;
}

/** Available units (`quantity − reserved`) of each product in each warehouse the store sells from. */
export async function storeAvailability(db: StoreDb, productIds: readonly string[]) {
  const client = db as TenantTransaction;
  const warehouses: StoreWarehouse[] = await client.warehouse.findMany({
    where: { visibleInStore: true, status: 'ACTIVE', branch: { status: 'ACTIVE' } },
    select: { id: true, branchId: true, isMain: true },
    orderBy: [{ isMain: 'desc' }, { code: 'asc' }],
  });
  const levels = await client.stockLevel.findMany({
    where: { productId: { in: [...productIds] }, warehouseId: { in: warehouses.map((w) => w.id) } },
    select: { productId: true, warehouseId: true, quantity: true, reserved: true },
  });
  const units = new Map(levels.map((l) => [`${l.warehouseId}:${l.productId}`, Math.max(0, l.quantity - l.reserved)]));
  return { warehouses, availableIn: (warehouseId: string, productId: string) => units.get(`${warehouseId}:${productId}`) ?? 0 };
}

/** The warehouses that hold every line, the preferred branch first, then the main warehouses. One order leaves from one warehouse. */
export function warehousesThatFit(
  stock: Awaited<ReturnType<typeof storeAvailability>>,
  lines: readonly { productId: string; quantity: number }[],
  preferredBranchId: string | null,
): StoreWarehouse[] {
  const fit = stock.warehouses.filter((w) => lines.every((line) => stock.availableIn(w.id, line.productId) >= line.quantity));
  return fit.sort((a, b) => Number(b.branchId === preferredBranchId) - Number(a.branchId === preferredBranchId));
}
