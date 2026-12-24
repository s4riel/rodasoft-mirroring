/**
 * Integration test of web orders gathered from several branches (block S4, HU-TIE-01) against the real Postgres. Every case
 * checks `quantity` and `reserved` per warehouse: no unit may stay reserved, be released twice or be sold twice.
 */
import type { CreateStoreOrderInput } from '@rodasoft/domain';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../../common/audit/audit.service';
import { OutboxService } from '../../../common/outbox/outbox.service';
import type { PrismaService } from '../../../common/prisma/prisma.service';
import { StorageService } from '../../../common/storage/storage.service';
import { AdjustmentDocumentsService } from '../../inventory/adjustment-documents.service';
import { OrderAllocationService } from '../../inventory/order-allocation.service';
import { StockMovementService } from '../../inventory/stock-movement.service';
import { StockReservationService } from '../../inventory/stock-reservation.service';
import { TransferReceiptsService } from '../../inventory/transfer-receipts.service';
import { TransfersService } from '../../inventory/transfers.service';
import { codeOf, createPosFixture } from '../../sales/pos/pos.int-fixture';
import { StoreCheckoutService } from './store-checkout.service';
import { StoreOrderService } from './store-order.service';
import { WebOrderGatheringService } from './web-order-gathering.service';
import { WebOrderPaymentService } from './web-order-payment.service';
import { WebOrdersAdminService } from './web-orders-admin.service';

jest.setTimeout(60_000);

const fx = createPosFixture('webgather');
const { state } = fx;
const base = () => state.base;
const prisma = () => state.base as unknown as PrismaService;

let currentCompany = '';
let currentUser: string | null = null;
let currentMember: string | null = null;
const useCompany = (id: string) => {
  currentCompany = id;
  fx.useCompany(id);
};
const cls = {
  get: (k: string) => (k === 'companyId' ? currentCompany : k === 'userId' ? currentUser : k === 'membershipId' ? currentMember : null),
  set: (k: string, v: string | null) => {
    if (k === 'companyId') useCompany(v as string);
    if (k === 'userId') currentUser = v;
  },
  run: async <T>(fn: () => Promise<T>): Promise<T> => fn(),
} as never;

const storage = new StorageService({ get: (key: string) => (key === 'STORAGE_LOCAL_DIR' ? fx.storageDir : 'local') } as never);
const membership = {
  operableBranchIds: async () => null,
  permissions: async () => new Set(['inventory.transfers.create', 'inventory.transfers.receive']),
} as never;

function services() {
  const audit = new AuditService(prisma(), cls);
  const outbox = new OutboxService(prisma(), cls);
  const settings = fx.settingsService();
  const reservations = new StockReservationService(cls, settings);
  const allocations = new OrderAllocationService(cls, audit, reservations);
  const movements = new StockMovementService(cls, settings);
  const transfers = new TransfersService(prisma(), cls, movements, settings, audit, outbox, membership, allocations, reservations);
  const receipts = new TransferReceiptsService(prisma(), cls, movements, audit, outbox, membership, new AdjustmentDocumentsService(audit, outbox), transfers, allocations, reservations);
  const checkout = new StoreCheckoutService(prisma(), cls, settings, storage);
  const gathering = new WebOrderGatheringService(prisma(), cls, membership, allocations, transfers);
  return {
    checkout,
    gathering,
    transfers,
    receipts,
    orders: new StoreOrderService(prisma(), cls, audit, outbox, settings, reservations, allocations, checkout, storage),
    payments: new WebOrderPaymentService(prisma(), cls, audit, outbox, allocations, membership, checkout),
    inbox: new WebOrdersAdminService(prisma(), cls, membership, storage, gathering),
  };
}

const PDF = { buffer: Buffer.from('%PDF-1.4 receipt') };
/** Warehouses of two other branches; the pickup branch's is `state.centralId`. */
let north = '';
let south = '';
let docSeq = 0;

async function product(stock: { central?: number; north?: number; south?: number }) {
  const levels = Object.fromEntries(
    [
      [state.centralId, stock.central],
      [north, stock.north],
      [south, stock.south],
    ].filter((entry): entry is [string, number] => Boolean(entry[1])),
  );
  const created = await fx.newProduct({ price: '100.00', stock: levels });
  return base().product.update({ where: { id: created.id }, data: { isPublished: true, slug: `p-${created.id}` } });
}

const orderInput = (items: { productId: string; quantity: number }[]): CreateStoreOrderInput => {
  docSeq += 1;
  return {
    items,
    fulfillment: { type: 'PICKUP', branchId: state.branchId },
    contact: { name: 'Juana Flores', phone: '70712345', email: 'juana@example.com' },
    billing: { documentType: 1, documentNumber: `${5_000_000 + docSeq}`, name: 'Juana Flores' },
    paymentMethod: 'TRANSFER',
  };
};

async function place(items: { productId: string; quantity: number }[]) {
  const placed = await services().orders.create(orderInput(items), randomUUID());
  const web = await base().webOrder.findFirstOrThrow({ where: { companyId: state.companyId, order: { number: placed.order.code } } });
  return { ...placed, code: placed.order.code, web };
}
type Placed = Awaited<ReturnType<typeof place>>;

async function pay(placed: Placed) {
  await services().orders.uploadProof(placed.code, placed.token, PDF);
  currentUser = state.cashier.userId;
  await services().payments.confirm(placed.web.id, 'OP-1');
}

/** `[quantity, reserved]` of a product in each warehouse. */
async function levels(productId: string) {
  const rows = await base().stockLevel.findMany({ where: { productId } });
  const of = (warehouseId: string): [number, number] => {
    const row = rows.find((r) => r.warehouseId === warehouseId);
    return [row?.quantity ?? 0, row?.reserved ?? 0];
  };
  return { central: of(state.centralId), north: of(north), south: of(south) };
}

const allocationRows = () => base().salesOrderAllocation.count({ where: { companyId: state.companyId } });
const transfersOf = (orderId: string) => base().transfer.findMany({ where: { salesOrderId: orderId }, orderBy: { number: 'asc' } });

/** Creates the drafts of a confirmed order and returns their ids. */
async function draftsOf(placed: Placed): Promise<string[]> {
  await services().gathering.createTransfers(placed.web.id);
  return (await transfersOf(placed.web.orderId)).map((t) => t.id);
}
const send = (id: string) => services().transfers.send(id, {});
const stamp = async (id: string) => (await services().transfers.get(id)).updatedAt;
const receive = async (id: string, productId: string, quantity: number) =>
  services().receipts.receive(id, { lines: [{ productId, quantity }], expectedUpdatedAt: await stamp(id) });
const close = async (id: string) => services().receipts.close(id, { surplus: [], expectedUpdatedAt: await stamp(id) });

async function dispatchAll(orderId: string) {
  const sales = fx.as(state.cashier);
  const detail = await sales.orders.detail(orderId);
  return sales.dispatches.dispatch(orderId, { items: detail.lines.map((l) => ({ orderItemId: l.id, quantity: l.quantity })) }, randomUUID());
}

beforeAll(async () => {
  await fx.setup();
  useCompany(state.companyId);
  // the fixture's annex shares the branch and sorts first by code: the register's warehouse is the branch's main one
  await base().warehouse.update({ where: { id: state.centralId }, data: { isMain: true } });
  north = await fx.newBranch('Norte');
  south = await fx.newBranch('Sur');
  await base().storePaymentSettings.create({
    data: { companyId: state.companyId, bankName: 'Banco de prueba', accountHolder: 'Prueba', accountNumber: '000-TEST', transferEnabled: true },
  });
  await base().storePickupPoint.create({ data: { companyId: state.companyId, branchId: state.branchId } });
}, 60_000);

beforeEach(() => {
  useCompany(state.companyId);
  currentUser = null;
  currentMember = 'erp-member';
});

afterEach(async () => {
  useCompany(state.companyId);
  const companyId = state.companyId;
  await base().stockAdjustmentItem.deleteMany({ where: { companyId } });
  await base().stockAdjustment.deleteMany({ where: { companyId } });
  await base().transferReceiptItem.deleteMany({ where: { companyId } });
  await base().transferReceipt.deleteMany({ where: { companyId } });
  await base().transferItem.deleteMany({ where: { companyId } });
  await base().transfer.deleteMany({ where: { companyId } });
  await base().dispatch.deleteMany({ where: { companyId } });
  await base().salesOrder.deleteMany({ where: { companyId } });
  await base().invoice.deleteMany({ where: { companyId } });
  await base().sale.deleteMany({ where: { companyId } });
  await base().customer.deleteMany({ where: { companyId } });
});

afterAll(async () => {
  const companyId = { in: [state.companyId, state.otherCompanyId] };
  await base().storePaymentSettings.deleteMany({ where: { companyId } });
  await base().storePickupPoint.deleteMany({ where: { companyId } });
  await base().shippingZone.deleteMany({ where: { companyId } });
  await fx.teardown();
});

describe('allocating a web order', () => {
  it('keeps an order that fits in one warehouse as before, with no allocation rows', async () => {
    const p = await product({ central: 5, north: 3 });
    const placed = await place([{ productId: p.id, quantity: 4 }]);

    expect(await levels(p.id)).toMatchObject({ central: [5, 4], north: [3, 0] });
    expect(await allocationRows()).toBe(0);
    expect(placed.order.gatheredFromBranches).toBe(false);
    expect((await services().inbox.detail(placed.web.id)).gathering).toBeNull();
  });

  it('gathers in the pickup branch and takes the rest from as few warehouses as possible', async () => {
    const p = await product({ central: 2, north: 1, south: 3 });
    const q = await services().checkout.quote([{ productId: p.id, quantity: 5 }]);
    expect(q.lines[0]).toMatchObject({ available: true, availableQuantity: null });
    expect(q.gatheredFromBranches).toBe(true);
    expect(JSON.stringify(q)).not.toContain(north);

    const placed = await place([{ productId: p.id, quantity: 5 }]);

    expect(await levels(p.id)).toEqual({ central: [2, 2], north: [1, 0], south: [3, 3] });
    expect(placed.order.gatheredFromBranches).toBe(true);
    const order = await base().salesOrder.findFirstOrThrow({ where: { id: placed.web.orderId }, include: { items: true, allocations: true } });
    expect(order.warehouseId).toBe(state.centralId);
    expect(order.items[0]?.reservedQuantity).toBe(2);
    expect(order.allocations.map((a) => [a.warehouseId, a.quantity])).toEqual([[south, 3]]);
  });

  it('refuses when the total is short and says how many there are', async () => {
    const p = await product({ central: 2, north: 1 });
    const q = await services().checkout.quote([{ productId: p.id, quantity: 4 }]);
    expect(q.lines[0]).toMatchObject({ available: false, availableQuantity: 3, reason: 'INSUFFICIENT_STOCK' });

    expect(await codeOf(place([{ productId: p.id, quantity: 4 }]))).toBe('INSUFFICIENT_STOCK');
    expect(await levels(p.id)).toEqual({ central: [2, 0], north: [1, 0], south: [0, 0] });
    expect(await base().salesOrder.count({ where: { companyId: state.companyId } })).toBe(0);
  });

  it('keeps the store cap over the total of all branches', async () => {
    const p = await product({ central: 2, north: 4 });
    await base().product.update({ where: { id: p.id }, data: { storeStockCap: 3 } });
    expect(await codeOf(place([{ productId: p.id, quantity: 4 }]))).toBe('INSUFFICIENT_STOCK');
    await place([{ productId: p.id, quantity: 3 }]);
    expect((await levels(p.id)).central[1] + (await levels(p.id)).north[1]).toBe(3);
  });

  it('gives the last units to one of two concurrent split orders', async () => {
    const p = await product({ central: 1, north: 1 });
    const q = await product({ central: 1, north: 1 });
    const results = await Promise.allSettled([
      place([{ productId: p.id, quantity: 2 }, { productId: q.id, quantity: 2 }]),
      place([{ productId: q.id, quantity: 2 }, { productId: p.id, quantity: 2 }]),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(failed.reason.getResponse().code).toBe('INSUFFICIENT_STOCK');
    for (const id of [p.id, q.id]) expect(await levels(id)).toEqual({ central: [1, 1], north: [1, 1], south: [0, 0] });
  });
});

describe('picking up at a branch', () => {
  const branchOfWarehouse = async (id: string) => (await base().warehouse.findUniqueOrThrow({ where: { id } })).branchId;

  it('gathers at the pickup branch even when another branch holds everything', async () => {
    const p = await product({ north: 5 });
    const items = [{ productId: p.id, quantity: 3 }];
    expect((await services().checkout.quote(items)).gatheredFromBranches).toBe(false);
    expect((await services().checkout.quote(items, state.branchId)).gatheredFromBranches).toBe(true);

    const placed = await place(items);

    expect(await levels(p.id)).toEqual({ central: [0, 0], north: [5, 3], south: [0, 0] });
    const order = await base().salesOrder.findFirstOrThrow({ where: { id: placed.web.orderId } });
    expect(order).toMatchObject({ warehouseId: state.centralId, branchId: state.branchId });
    expect(placed.order.gatheredFromBranches).toBe(true);
    expect((await services().inbox.detail(placed.web.id)).needsTransfer).toBe(false);

    await pay(placed);
    const [id] = await draftsOf(placed);
    await send(id!);
    await receive(id!, p.id, 3);
    expect(await levels(p.id)).toEqual({ central: [3, 3], north: [2, 0], south: [0, 0] });
    expect((await dispatchAll(placed.web.orderId)).status).toBe('DISPATCHED');
    expect(await levels(p.id)).toEqual({ central: [0, 0], north: [2, 0], south: [0, 0] });
  });

  it('keeps a delivery in the warehouse that holds everything', async () => {
    const p = await product({ central: 1, north: 5 });
    const zone = await base().shippingZone.create({ data: { companyId: state.companyId, name: `Zona ${p.id}`, city: 'Cochabamba', cost: '15.00' } });
    const input = { ...orderInput([{ productId: p.id, quantity: 3 }]), fulfillment: { type: 'DELIVERY' as const, zoneId: zone.id, address: 'Calle 1' } };

    await services().orders.create(input, randomUUID());

    expect(await levels(p.id)).toEqual({ central: [1, 0], north: [5, 3], south: [0, 0] });
    expect(await allocationRows()).toBe(0);
    const order = await base().salesOrder.findFirstOrThrow({ where: { companyId: state.companyId } });
    expect(order.branchId).toBe(await branchOfWarehouse(north));
  });

  it('refuses a quote for a branch that is not a pickup point', async () => {
    const p = await product({ central: 1 });
    const items = [{ productId: p.id, quantity: 1 }];
    expect(await codeOf(services().checkout.quote(items, await branchOfWarehouse(north)))).toBe('PICKUP_POINT_UNAVAILABLE');
  });
});

describe('releasing a gathered order', () => {
  const split = async () => {
    const p = await product({ central: 2, north: 3 });
    return { p, placed: await place([{ productId: p.id, quantity: 4 }]) };
  };
  const free = { central: [2, 0], north: [3, 0], south: [0, 0] };
  const held = { central: [2, 2], north: [3, 2], south: [0, 0] };

  it('gives everything back on rejection and takes it again with a new receipt', async () => {
    const { p, placed } = await split();
    await services().orders.uploadProof(placed.code, placed.token, PDF);
    currentUser = state.cashier.userId;

    await services().payments.reject(placed.web.id, 'El monto no coincide');
    expect(await levels(p.id)).toEqual(free);
    expect(await allocationRows()).toBe(0);

    await services().orders.uploadProof(placed.code, placed.token, PDF);
    expect(await levels(p.id)).toEqual(held);
    expect(await allocationRows()).toBe(1);
  });

  it('releases every warehouse when the order expires', async () => {
    const { p, placed } = await split();
    await base().webOrder.update({ where: { id: placed.web.id }, data: { expiresAt: new Date(Date.now() - 1000) } });

    expect(await services().payments.expireOverdue()).toBe(1);
    useCompany(state.companyId);
    expect(await services().payments.expireOverdue()).toBe(0);
    useCompany(state.companyId);

    expect(await levels(p.id)).toEqual(free);
    expect(await allocationRows()).toBe(0);
  });

  it('releases every warehouse and drops the draft transfers on cancellation from sales', async () => {
    const { p, placed } = await split();
    await pay(placed);
    await draftsOf(placed);

    await fx.as(state.cashier).orders.cancel(placed.web.orderId, 'Pedido duplicado');

    expect(await levels(p.id)).toEqual(free);
    expect(await allocationRows()).toBe(0);
    expect((await transfersOf(placed.web.orderId)).map((t) => t.status)).toEqual(['CANCELLED']);
  });

  it('lets goods already on the way arrive as free stock when the order is cancelled', async () => {
    const { p, placed } = await split();
    await pay(placed);
    const [id] = await draftsOf(placed);
    await send(id!);

    await fx.as(state.cashier).orders.cancel(placed.web.orderId, 'El cliente desistió');
    expect(await levels(p.id)).toEqual({ central: [2, 0], north: [1, 0], south: [0, 0] });

    await receive(id!, p.id, 2);
    expect(await levels(p.id)).toEqual({ central: [4, 0], north: [1, 0], south: [0, 0] });
  });
});

describe('gathering the goods', () => {
  const paid = async () => {
    const p = await product({ central: 2, north: 3 });
    const placed = await place([{ productId: p.id, quantity: 4 }]);
    await pay(placed);
    return { p, placed };
  };
  const viewOf = async (placed: Placed) => (await services().inbox.detail(placed.web.id)).gathering;

  it('creates one draft per source only after the payment, and never twice', async () => {
    const p = await product({ central: 2, north: 3 });
    const placed = await place([{ productId: p.id, quantity: 4 }]);
    expect(await codeOf(services().gathering.createTransfers(placed.web.id))).toBe('PAYMENT_STATE');

    await pay(placed);
    expect(await draftsOf(placed)).toHaveLength(1);
    expect(await codeOf(services().gathering.createTransfers(placed.web.id))).toBe('NOTHING_TO_TRANSFER');
    expect((await transfersOf(placed.web.orderId))[0]).toMatchObject({ originWarehouseId: north, destinationWarehouseId: state.centralId, status: 'DRAFT' });
    expect(await viewOf(placed)).toMatchObject({ complete: false, sources: [{ lines: [{ quantity: 2, drafted: 2 }] }] });
  });

  it('moves the reservation with the goods: blocked dispatch, sent, received, dispatched', async () => {
    const { p, placed } = await paid();
    expect(await codeOf(dispatchAll(placed.web.orderId))).toBe('ORDER_NOT_GATHERED');

    const [id] = await draftsOf(placed);
    await send(id!);
    expect(await levels(p.id)).toEqual({ central: [2, 2], north: [1, 0], south: [0, 0] });
    expect(await viewOf(placed)).toMatchObject({ lines: [{ ready: 2, inTransit: 2, elsewhere: 0, missing: 0 }] });
    expect(await codeOf(dispatchAll(placed.web.orderId))).toBe('ORDER_NOT_GATHERED');

    await receive(id!, p.id, 2);
    expect(await levels(p.id)).toEqual({ central: [4, 4], north: [1, 0], south: [0, 0] });
    expect(await viewOf(placed)).toMatchObject({ complete: true });

    expect((await dispatchAll(placed.web.orderId)).status).toBe('DISPATCHED');
    expect(await levels(p.id)).toEqual({ central: [0, 0], north: [1, 0], south: [0, 0] });
  });

  it('keeps the claim through a partial receipt and looks again for what a short one lost', async () => {
    const { p, placed } = await paid();
    const [id] = await draftsOf(placed);
    await send(id!);

    await receive(id!, p.id, 1);
    expect(await levels(p.id)).toEqual({ central: [3, 3], north: [1, 0], south: [0, 0] });
    expect(await viewOf(placed)).toMatchObject({ lines: [{ ready: 3, inTransit: 1, missing: 0 }] });

    await close(id!);
    expect(await levels(p.id)).toEqual({ central: [3, 3], north: [1, 1], south: [0, 0] });
    expect(await viewOf(placed)).toMatchObject({ complete: false, lines: [{ ready: 3, inTransit: 0, elsewhere: 1, missing: 0 }] });
  });

  it('never invents stock when the lost units exist nowhere', async () => {
    const p = await product({ central: 2, north: 2 });
    const placed = await place([{ productId: p.id, quantity: 4 }]);
    await pay(placed);
    const [id] = await draftsOf(placed);
    await send(id!);

    await close(id!);

    expect(await levels(p.id)).toEqual({ central: [2, 2], north: [0, 0], south: [0, 0] });
    expect(await viewOf(placed)).toMatchObject({ lines: [{ ready: 2, missing: 2 }] });
    expect(await codeOf(services().gathering.findMissing(placed.web.id))).toBe('NO_STOCK_FOUND');
    expect(await codeOf(dispatchAll(placed.web.orderId))).toBe('ORDER_NOT_GATHERED');
  });

  it('gives the claim back to the origin when a sent transfer is cancelled', async () => {
    const { p, placed } = await paid();
    const [id] = await draftsOf(placed);
    await send(id!);

    await services().transfers.cancel(id!, {});

    expect(await levels(p.id)).toEqual({ central: [2, 2], north: [3, 2], south: [0, 0] });
    expect(await viewOf(placed)).toMatchObject({ lines: [{ ready: 2, inTransit: 0, elsewhere: 2, missing: 0 }] });
    expect(await draftsOf(placed)).toHaveLength(2);
  });

  it('dispatches an order without allocation rows exactly as before', async () => {
    const p = await product({ central: 3 });
    const placed = await place([{ productId: p.id, quantity: 2 }]);
    await pay(placed);
    expect(await allocationRows()).toBe(0);
    expect((await fx.as(state.cashier).orders.detail(placed.web.orderId)).gatheringPending).toBe(false);

    expect((await dispatchAll(placed.web.orderId)).status).toBe('DISPATCHED');
    expect(await levels(p.id)).toMatchObject({ central: [1, 0] });
  });
});
