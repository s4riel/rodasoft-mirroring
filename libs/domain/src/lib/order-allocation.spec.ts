import { allocateOrder, claimedArrivals, gathersFromSeveralBranches, lineGathering, type AllocationWarehouse } from './order-allocation';

const CENTRAL: AllocationWarehouse = { id: 'central', branchId: 'b1', isMain: true, code: 'A-01' };
const NORTH: AllocationWarehouse = { id: 'north', branchId: 'b2', isMain: false, code: 'B-01' };
const SOUTH: AllocationWarehouse = { id: 'south', branchId: 'b3', isMain: false, code: 'C-01' };
const ALL = [SOUTH, NORTH, CENTRAL];

const stock = (units: Record<string, Record<string, number>>) => (warehouseId: string, productId: string) => units[warehouseId]?.[productId] ?? 0;
const line = (productId: string, quantity: number) => ({ productId, quantity });

describe('allocateOrder', () => {
  it('takes everything from one warehouse when one holds it, the pickup branch first', () => {
    const availableIn = stock({ central: { a: 5 }, north: { a: 5 } });
    expect(allocateOrder({ lines: [line('a', 3)], warehouses: ALL, availableIn })).toEqual({
      ok: true,
      gatheringWarehouseId: 'central',
      picks: [{ warehouseId: 'central', productId: 'a', quantity: 3 }],
    });
    expect(allocateOrder({ lines: [line('a', 3)], warehouses: ALL, availableIn, preferredBranchId: 'b2' })).toMatchObject({ gatheringWarehouseId: 'north' });
  });

  it('gathers at the pickup branch even when a warehouse of another one holds everything', () => {
    const availableIn = stock({ north: { a: 1 }, south: { a: 3 } });
    expect(allocateOrder({ lines: [line('a', 3)], warehouses: ALL, availableIn, preferredBranchId: 'b2' })).toEqual({
      ok: true,
      gatheringWarehouseId: 'north',
      picks: [
        { warehouseId: 'north', productId: 'a', quantity: 1 },
        { warehouseId: 'south', productId: 'a', quantity: 2 },
      ],
    });
    // the pickup branch holds nothing: it still receives the order
    expect(allocateOrder({ lines: [line('a', 2)], warehouses: ALL, availableIn: stock({ south: { a: 3 } }), preferredBranchId: 'b2' })).toEqual({
      ok: true,
      gatheringWarehouseId: 'north',
      picks: [{ warehouseId: 'south', productId: 'a', quantity: 2 }],
    });
  });

  it('keeps the whole warehouse for delivery and for a pickup branch without a store warehouse', () => {
    const availableIn = stock({ north: { a: 1 }, south: { a: 3 } });
    for (const preferredBranchId of [null, 'b9']) {
      expect(allocateOrder({ lines: [line('a', 3)], warehouses: ALL, availableIn, preferredBranchId })).toMatchObject({
        gatheringWarehouseId: 'south',
      });
    }
  });

  it('prefers the other warehouse of the pickup branch among equally small sets', () => {
    const annex: AllocationWarehouse = { id: 'annex', branchId: 'b2', isMain: false, code: 'Z-01' };
    const availableIn = stock({ north: { a: 2 }, annex: { a: 2 }, central: { a: 2 } });
    const allocation = allocateOrder({ lines: [line('a', 4)], warehouses: [...ALL, annex], availableIn, preferredBranchId: 'b2' });
    expect(allocation.ok && allocation.picks.map((p) => p.warehouseId)).toEqual(['north', 'annex']);
  });

  it('gathers at the pickup branch and takes the rest from as few warehouses as possible', () => {
    const availableIn = stock({ north: { a: 1 }, central: { a: 2 }, south: { a: 2, b: 4 } });
    expect(allocateOrder({ lines: [line('a', 3), line('b', 4)], warehouses: ALL, availableIn, preferredBranchId: 'b2' })).toEqual({
      ok: true,
      gatheringWarehouseId: 'north',
      picks: [
        { warehouseId: 'north', productId: 'a', quantity: 1 },
        { warehouseId: 'south', productId: 'a', quantity: 2 },
        { warehouseId: 'south', productId: 'b', quantity: 4 },
      ],
    });
  });

  it('gathers where most units are when no pickup branch was chosen, ties by main warehouse and code', () => {
    expect(allocateOrder({ lines: [line('a', 6)], warehouses: ALL, availableIn: stock({ central: { a: 2 }, south: { a: 4 } }) })).toMatchObject({
      gatheringWarehouseId: 'south',
    });
    expect(allocateOrder({ lines: [line('a', 6)], warehouses: ALL, availableIn: stock({ central: { a: 3 }, south: { a: 3 } }) })).toMatchObject({
      gatheringWarehouseId: 'central',
    });
  });

  it('keeps the warehouse an order already has', () => {
    const availableIn = stock({ central: { a: 9 } });
    expect(allocateOrder({ lines: [line('a', 2)], warehouses: ALL, availableIn, gatheringWarehouseId: 'north' })).toEqual({
      ok: true,
      gatheringWarehouseId: 'north',
      picks: [{ warehouseId: 'central', productId: 'a', quantity: 2 }],
    });
  });

  it('refuses only when the total is short, naming the short products', () => {
    const availableIn = stock({ central: { a: 2, b: 1 }, north: { a: 2 } });
    expect(allocateOrder({ lines: [line('a', 5), line('b', 1)], warehouses: ALL, availableIn })).toEqual({ ok: false, shortProductIds: ['a'] });
    expect(allocateOrder({ lines: [line('a', 4)], warehouses: ALL, availableIn }).ok).toBe(true);
    expect(allocateOrder({ lines: [line('a', 1)], warehouses: [], availableIn })).toEqual({ ok: false, shortProductIds: ['a'] });
  });

  it('says whether several branches take part', () => {
    const split = allocateOrder({ lines: [line('a', 4)], warehouses: ALL, availableIn: stock({ central: { a: 2 }, north: { a: 2 } }) });
    const whole = allocateOrder({ lines: [line('a', 1)], warehouses: ALL, availableIn: stock({ central: { a: 2 } }) });
    expect(split.ok && gathersFromSeveralBranches(split, ALL)).toBe(true);
    expect(whole.ok && gathersFromSeveralBranches(whole, ALL)).toBe(false);
  });
});

describe('gathering figures', () => {
  it('derives what is missing', () => {
    expect(lineGathering({ quantity: 10, reserved: 3, inTransit: 2, elsewhere: 1 })).toEqual({ quantity: 10, ready: 3, inTransit: 2, elsewhere: 1, missing: 4 });
    expect(lineGathering({ quantity: 2, reserved: 2, inTransit: 0, elsewhere: 0 }).missing).toBe(0);
  });

  it('gives the order the first pieces that arrive, never more than it claimed', () => {
    expect(claimedArrivals(3, 1)).toBe(1);
    expect(claimedArrivals(3, 5)).toBe(3);
    expect(claimedArrivals(0, 5)).toBe(0);
  });
});
