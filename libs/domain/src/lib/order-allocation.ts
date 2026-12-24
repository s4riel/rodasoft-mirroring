/**
 * Where the units of a web order come from (decision of 23 Dec 2026). An order picked up at a branch with a store warehouse is
 * gathered there. Otherwise one warehouse when one holds everything, else a gathering warehouse plus as few others as possible.
 * Pure: the caller reads the availability under its own locks.
 */

export interface AllocationWarehouse {
  id: string;
  branchId: string;
  isMain: boolean;
  code: string;
}

export interface AllocationLine {
  productId: string;
  quantity: number;
}

export interface AllocationPick {
  warehouseId: string;
  productId: string;
  quantity: number;
}

export interface AllocationInput {
  lines: readonly AllocationLine[];
  warehouses: readonly AllocationWarehouse[];
  /** units free to reserve */
  availableIn: (warehouseId: string, productId: string) => number;
  /** the branch the buyer picks the order up at */
  preferredBranchId?: string | null;
  /** an order that already has its warehouse gathers there */
  gatheringWarehouseId?: string | null;
}

export type Allocation =
  | { ok: true; gatheringWarehouseId: string; picks: AllocationPick[] }
  | { ok: false; shortProductIds: string[] };

/** Above this many warehouses the exact search of the smallest set gives way to a greedy one. */
const EXACT_SEARCH_LIMIT = 12;

const byPriority = (a: AllocationWarehouse, b: AllocationWarehouse) =>
  Number(b.isMain) - Number(a.isMain) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0);

export function allocateOrder(input: AllocationInput): Allocation {
  const { lines, availableIn } = input;
  const warehouses = [...input.warehouses].sort(byPriority);
  const free = (warehouseId: string, productId: string) => Math.max(0, availableIn(warehouseId, productId));
  const fixed = input.gatheringWarehouseId ?? null;

  const short = lines
    .filter((line) => warehouses.reduce((sum, w) => sum + free(w.id, line.productId), 0) < line.quantity)
    .map((line) => line.productId);
  if (short.length > 0 || warehouses.length === 0) return { ok: false, shortProductIds: short.length ? short : lines.map((l) => l.productId) };

  const holdsAll = (warehouseId: string) => lines.every((line) => free(warehouseId, line.productId) >= line.quantity);
  const covered = (warehouseId: string) => lines.reduce((sum, line) => sum + Math.min(free(warehouseId, line.productId), line.quantity), 0);

  let gathering: string;
  if (fixed) {
    gathering = fixed;
  } else {
    // the goods must end where the buyer picks them up, whoever holds them now
    const preferred = warehouses.filter((w) => w.branchId === input.preferredBranchId);
    const whole = warehouses.find((w) => holdsAll(w.id));
    const pool = preferred.length ? preferred : whole ? [whole] : warehouses;
    // the sort is stable, so ties keep the main warehouse and code order
    gathering = [...pool].sort((a, b) => covered(b.id) - covered(a.id))[0].id;
  }

  const remaining = lines.map((line) => ({ ...line, quantity: line.quantity - Math.min(free(gathering, line.productId), line.quantity) }));
  // among equally small sets, the other warehouses of the gathering branch come first: they are the shortest trip
  const gatheringBranch = warehouses.find((w) => w.id === gathering)?.branchId;
  const others = warehouses
    .filter((w) => w.id !== gathering)
    .sort((a, b) => Number(b.branchId === gatheringBranch) - Number(a.branchId === gatheringBranch));
  const chosen = smallestCover(others, remaining.filter((line) => line.quantity > 0), free);

  const picks: AllocationPick[] = [];
  for (const line of lines) {
    let need = line.quantity;
    for (const warehouseId of [gathering, ...chosen.map((w) => w.id)]) {
      const take = Math.min(need, free(warehouseId, line.productId));
      if (take <= 0) continue;
      picks.push({ warehouseId, productId: line.productId, quantity: take });
      need -= take;
    }
  }
  return { ok: true, gatheringWarehouseId: gathering, picks };
}

/** The fewest warehouses that together cover the lines; among equals, the first in priority order. */
function smallestCover(
  warehouses: readonly AllocationWarehouse[],
  lines: readonly AllocationLine[],
  free: (warehouseId: string, productId: string) => number,
): AllocationWarehouse[] {
  if (lines.length === 0) return [];
  const covers = (set: readonly AllocationWarehouse[]) =>
    lines.every((line) => set.reduce((sum, w) => sum + free(w.id, line.productId), 0) >= line.quantity);

  if (warehouses.length <= EXACT_SEARCH_LIMIT) {
    for (let size = 1; size <= warehouses.length; size++) {
      const found = firstOfSize(warehouses, size, covers);
      if (found) return found;
    }
    return [...warehouses];
  }

  const chosen: AllocationWarehouse[] = [];
  let pending = lines.map((line) => ({ ...line }));
  while (pending.length > 0) {
    const gain = (w: AllocationWarehouse) => pending.reduce((sum, line) => sum + Math.min(free(w.id, line.productId), line.quantity), 0);
    const best = warehouses.filter((w) => !chosen.includes(w)).sort((a, b) => gain(b) - gain(a))[0];
    if (!best || gain(best) === 0) break;
    chosen.push(best);
    pending = pending.map((line) => ({ ...line, quantity: line.quantity - free(best.id, line.productId) })).filter((line) => line.quantity > 0);
  }
  return chosen;
}

function firstOfSize<T>(items: readonly T[], size: number, accept: (set: T[]) => boolean, start = 0, set: T[] = []): T[] | null {
  if (set.length === size) return accept(set) ? [...set] : null;
  for (let i = start; i <= items.length - (size - set.length); i++) {
    const found = firstOfSize(items, size, accept, i + 1, [...set, items[i]]);
    if (found) return found;
  }
  return null;
}

/** Whether the goods come from more than one branch. */
export function gathersFromSeveralBranches(
  allocation: Extract<Allocation, { ok: true }>,
  warehouses: readonly Pick<AllocationWarehouse, 'id' | 'branchId'>[],
): boolean {
  const branchOf = new Map(warehouses.map((w) => [w.id, w.branchId]));
  return new Set([allocation.gatheringWarehouseId, ...allocation.picks.map((p) => p.warehouseId)].map((id) => branchOf.get(id))).size > 1;
}

/** Where the units of one order line stand while the order is gathered. */
export interface LineGathering {
  quantity: number;
  /** reserved in the gathering warehouse, or already dispatched */
  ready: number;
  /** on a transfer towards the gathering warehouse */
  inTransit: number;
  /** reserved in other warehouses, not sent yet */
  elsewhere: number;
  /** reserved nowhere: no stock was found */
  missing: number;
}

export function lineGathering(line: { quantity: number; reserved: number; inTransit: number; elsewhere: number }): LineGathering {
  const { quantity, inTransit, elsewhere } = line;
  const ready = Math.min(quantity, line.reserved);
  return { quantity, ready, inTransit, elsewhere, missing: Math.max(0, quantity - ready - inTransit - elsewhere) };
}

/** Units of a transfer line that belong to an order and reached the destination: the first ones to arrive are the order's. */
export function claimedArrivals(claimed: number, received: number): number {
  return Math.max(0, Math.min(claimed, received));
}
