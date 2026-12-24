/**
 * Integration test of the web orders (block S5a) against the real Postgres: idempotency under concurrency, server-side pricing,
 * the last unit wanted by two buyers, the stock released by rejection, expiry and cancellation, the access token, the company
 * boundary, and the ERP flow up to the invoice.
 */
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import type { CreateStoreOrderInput } from '@rodasoft/domain';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../../common/audit/audit.service';
import { OutboxService } from '../../../common/outbox/outbox.service';
import type { PrismaService } from '../../../common/prisma/prisma.service';
import { StorageService } from '../../../common/storage/storage.service';
import { OrderAllocationService } from '../../inventory/order-allocation.service';
import { StockMovementService } from '../../inventory/stock-movement.service';
import { StockReservationService } from '../../inventory/stock-reservation.service';
import { TransfersService } from '../../inventory/transfers.service';
import { codeOf, createPosFixture, detailsOf } from '../../sales/pos/pos.int-fixture';
import { CreateStoreOrderDto } from './store-checkout.dto';
import { StoreCheckoutService } from './store-checkout.service';
import { StoreOrderService } from './store-order.service';
import { StoreSettingsService } from './store-settings.service';
import { WebOrderGatheringService } from './web-order-gathering.service';
import { WebOrderPaymentService } from './web-order-payment.service';
import { WebOrdersAdminService } from './web-orders-admin.service';

jest.setTimeout(60_000);

const fx = createPosFixture('weborder');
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
/** null = every branch; a list = only those. */
let operable: string[] | null = null;
const membership = { operableBranchIds: async () => operable } as never;
const MEMBERSHIP = 'erp-member';

function services() {
  const audit = new AuditService(prisma(), cls);
  const outbox = new OutboxService(prisma(), cls);
  const settings = fx.settingsService();
  const reservations = new StockReservationService(cls, settings);
  const checkout = new StoreCheckoutService(prisma(), cls, settings, storage);
  const allocations = new OrderAllocationService(cls, audit, reservations);
  const transfers = new TransfersService(prisma(), cls, new StockMovementService(cls, settings), settings, audit, outbox, membership, allocations, reservations);
  const gathering = new WebOrderGatheringService(prisma(), cls, membership, allocations, transfers);
  return {
    checkout,
    orders: new StoreOrderService(prisma(), cls, audit, outbox, settings, reservations, allocations, checkout, storage),
    payments: new WebOrderPaymentService(prisma(), cls, audit, outbox, allocations, membership, checkout),
    inbox: new WebOrdersAdminService(prisma(), cls, membership, storage, gathering),
    settings: new StoreSettingsService(prisma(), cls, audit, storage),
  };
}

const PDF = { buffer: Buffer.from('%PDF-1.4 receipt') };
let zoneId = '';
let freeZoneId = '';
let docSeq = 0;

async function publishedProduct(stock: number, price = '100.00') {
  const product = await fx.newProduct({ price, stock: stock ? { [state.centralId]: stock } : {} });
  return base().product.update({ where: { id: product.id }, data: { isPublished: true, slug: `p-${product.id}` } });
}

const orderInput = (items: { productId: string; quantity: number }[], overrides: Partial<CreateStoreOrderInput> = {}): CreateStoreOrderInput => {
  docSeq += 1;
  return {
    items,
    fulfillment: { type: 'PICKUP', branchId: state.branchId },
    contact: { name: 'Juana Flores', phone: '70712345', email: 'juana@example.com' },
    billing: { documentType: 1, documentNumber: `${4_000_000 + docSeq}`, name: 'Juana Flores' },
    paymentMethod: 'TRANSFER',
    ...overrides,
  };
};
const place = (input: CreateStoreOrderInput, key: string = randomUUID()) => services().orders.create(input, key);
const level = (productId: string) => base().stockLevel.findFirstOrThrow({ where: { productId, warehouseId: state.centralId } });
const webOrderOf = (code: string) => base().webOrder.findFirstOrThrow({ where: { companyId: state.companyId, order: { number: code } } });

beforeAll(async () => {
  await fx.setup();
  useCompany(state.companyId);
  currentUser = null;
  currentMember = MEMBERSHIP;
  await base().storePaymentSettings.create({
    data: { companyId: state.companyId, bankName: 'Banco de prueba', accountHolder: 'Prueba', accountNumber: '000-TEST', transferEnabled: true },
  });
  await base().storePickupPoint.create({ data: { companyId: state.companyId, branchId: state.branchId } });
  zoneId = (await base().shippingZone.create({ data: { companyId: state.companyId, name: 'Cercado', city: 'Cochabamba', cost: '15.00' } })).id;
  freeZoneId = (await base().shippingZone.create({ data: { companyId: state.companyId, name: 'Otro', city: 'La Paz' } })).id;
}, 60_000);

afterEach(async () => {
  useCompany(state.companyId);
  currentUser = null;
  currentMember = MEMBERSHIP;
  operable = null;
  const companyId = state.companyId;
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

describe('creating a web order', () => {
  it('prices from the database, reserves the stock and records the order, the audit and the event', async () => {
    const a = await publishedProduct(10, '100.00');
    const b = await publishedProduct(10, '12.50');
    const { token, order } = await place(orderInput([{ productId: a.id, quantity: 2 }, { productId: b.id, quantity: 3 }], {
      fulfillment: { type: 'DELIVERY', zoneId, address: 'Av. Ayacucho 100' },
      expectedTotal: '252.50',
    }));

    expect(token.length).toBeGreaterThanOrEqual(40);
    expect(order).toMatchObject({ paymentStatus: 'AWAITING_PROOF', subtotal: '237.50', shippingCost: '15.00', total: '252.50', canUploadProof: true });
    expect(order.payment).toMatchObject({ method: 'TRANSFER', accountNumber: '000-TEST' });
    expect(await level(a.id)).toMatchObject({ quantity: 10, reserved: 2 });
    expect(await level(b.id)).toMatchObject({ reserved: 3 });
    const saved = await base().salesOrder.findFirstOrThrow({ where: { companyId: state.companyId }, include: { webOrder: true } });
    expect(saved).toMatchObject({ origin: 'WEB', createdById: null, status: 'OPEN' });
    expect(saved.total.toFixed(2)).toBe('237.50');
    expect(await base().auditLog.count({ where: { companyId: state.companyId, action: 'store.order.create', entityId: saved.id } })).toBe(1);
    expect(await base().outboxEvent.count({ where: { idempotencyKey: `web-order-created:${saved.id}` } })).toBe(1);
  });

  it('charges nothing for a zone "a coordinar"', async () => {
    const p = await publishedProduct(2);
    const { order } = await place(orderInput([{ productId: p.id, quantity: 1 }], { fulfillment: { type: 'DELIVERY', zoneId: freeZoneId, address: 'Calle 1' } }));
    expect(order).toMatchObject({ shippingCost: null, total: '100.00' });
  });

  it('refuses a price sent by the client and a total that differs from the server', async () => {
    const p = await publishedProduct(5);
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
    const body = orderInput([{ productId: p.id, quantity: 1 }]);
    const meta = { type: 'body' as const, metatype: CreateStoreOrderDto };
    await expect(pipe.transform({ ...body, total: '1.00' }, meta)).rejects.toBeInstanceOf(BadRequestException);
    await expect(pipe.transform({ ...body, items: [{ productId: p.id, quantity: 1, unitPrice: '1.00' }] }, meta)).rejects.toBeInstanceOf(BadRequestException);
    await expect(pipe.transform(body, meta)).resolves.toBeInstanceOf(CreateStoreOrderDto);

    expect(await codeOf(place({ ...body, expectedTotal: '1.00' }))).toBe('PRICE_CHANGED');
    expect(await base().salesOrder.count({ where: { companyId: state.companyId } })).toBe(0);
    expect((await level(p.id)).reserved).toBe(0);
  });

  it('refuses a product that is not published and leaves nothing behind', async () => {
    const hidden = await fx.newProduct({ stock: { [state.centralId]: 3 } });
    expect(await codeOf(place(orderInput([{ productId: hidden.id, quantity: 1 }])))).toBe('PRODUCT_NOT_FOR_SALE');
    expect(await base().customer.count({ where: { companyId: state.companyId } })).toBe(0);
  });

  it('creates one order for a repeated and for concurrent requests with the same key', async () => {
    const p = await publishedProduct(10);
    const input = orderInput([{ productId: p.id, quantity: 1 }]);
    const key = randomUUID();
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => place(input, key)));

    expect(new Set(results.map((r) => r.order.code)).size).toBe(1);
    expect(new Set(results.map((r) => r.token)).size).toBe(1);
    expect((await place(input, key)).order.code).toBe(results[0]?.order.code);
    expect(await base().salesOrder.count({ where: { companyId: state.companyId } })).toBe(1);
    expect((await level(p.id)).reserved).toBe(1);
    expect(await codeOf(place(orderInput([{ productId: p.id, quantity: 2 }]), key))).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('gives the last unit to one of two buyers', async () => {
    const p = await publishedProduct(1);
    const results = await Promise.allSettled([place(orderInput([{ productId: p.id, quantity: 1 }])), place(orderInput([{ productId: p.id, quantity: 1 }]))]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(failed.reason.getResponse().code).toBe('INSUFFICIENT_STOCK');
    expect((await level(p.id)).reserved).toBe(1);
    expect(await base().salesOrder.count({ where: { companyId: state.companyId } })).toBe(1);
  });

  it('links an existing customer by document without changing or showing it, and keeps the typed billing data', async () => {
    const p = await publishedProduct(5);
    const existing = await base().customer.create({
      data: { companyId: state.companyId, name: 'Empresa Real SRL', documentType: 5, documentNumber: '1023456027', phone: '44000000', email: 'real@example.com' },
    });
    const { order } = await place(
      orderInput([{ productId: p.id, quantity: 1 }], { billing: { documentType: 5, documentNumber: '1023456027', name: 'Otro nombre' } }),
    );

    const after = await base().customer.findUniqueOrThrow({ where: { id: existing.id } });
    expect(after).toMatchObject({ name: 'Empresa Real SRL', phone: '44000000', email: 'real@example.com' });
    expect(await base().customer.count({ where: { companyId: state.companyId } })).toBe(1);
    expect(JSON.stringify(order)).not.toContain('Empresa Real');
    expect(JSON.stringify(order)).not.toContain('real@example.com');
    expect((await base().salesOrder.findFirstOrThrow({ where: { companyId: state.companyId } })).customerId).toBe(existing.id);
  });

  it('stops one buyer from holding more than three unpaid orders', async () => {
    const p = await publishedProduct(10);
    const billing = { documentType: 1, documentNumber: '7777777', name: 'Acaparador' };
    for (let i = 0; i < 3; i++) await place(orderInput([{ productId: p.id, quantity: 1 }], { billing }));
    expect(await codeOf(place(orderInput([{ productId: p.id, quantity: 1 }], { billing })))).toBe('TOO_MANY_UNPAID_ORDERS');
  });
});

describe('reading an order', () => {
  it('needs the token, and answers the same for a wrong token and an unknown code', async () => {
    const p = await publishedProduct(2);
    const { token, order } = await place(orderInput([{ productId: p.id, quantity: 1 }]));
    const { orders } = services();

    await expect(orders.view(order.code, token)).resolves.toMatchObject({ code: order.code });
    for (const [code, given] of [[order.code, ''], [order.code, `${token}x`], ['PED-999999', token]] as const) {
      expect(await codeOf(orders.view(code, given))).toBe('ORDER_NOT_FOUND');
    }
    expect(await codeOf(orders.uploadProof(order.code, 'wrong', PDF))).toBe('ORDER_NOT_FOUND');
  });

  it('never reaches the order of another company, with its own token', async () => {
    const p = await publishedProduct(2);
    const { token, order } = await place(orderInput([{ productId: p.id, quantity: 1 }]));
    const web = await webOrderOf(order.code);

    useCompany(state.otherCompanyId);
    const { orders, inbox, payments } = services();
    expect(await codeOf(orders.view(order.code, token))).toBe('ORDER_NOT_FOUND');
    expect(await codeOf(inbox.detail(web.id))).toBe('ORDER_NOT_FOUND');
    expect(await codeOf(inbox.proof(web.id))).toBe('ORDER_NOT_FOUND');
    expect(await codeOf(payments.confirm(web.id, null))).toBe('ORDER_NOT_FOUND');
    expect((await inbox.list({})).total).toBe(0);
  });
});

describe('payment', () => {
  async function placed(stock = 3, quantity = 2) {
    const p = await publishedProduct(stock);
    const result = await place(orderInput([{ productId: p.id, quantity }]));
    return { product: p, ...result, web: await webOrderOf(result.order.code) };
  }

  it('takes a receipt, refuses a wrong file, and serves it only through the ERP', async () => {
    const { order, token, web } = await placed();
    const { orders, inbox } = services();

    expect(await codeOf(orders.uploadProof(order.code, token, { buffer: Buffer.from('<html>') }))).toBe('UNSUPPORTED_FILE_TYPE');
    expect(await codeOf(orders.uploadProof(order.code, token, { buffer: Buffer.concat([PDF.buffer, Buffer.alloc(5 * 1024 * 1024)]) }))).toBe('FILE_TOO_LARGE');
    const view = await orders.uploadProof(order.code, token, PDF);

    expect(view).toMatchObject({ paymentStatus: 'IN_REVIEW', expiresAt: null });
    const proof = await inbox.proof(web.id);
    expect(proof.contentType).toBe('application/pdf');
    expect(proof.bytes.toString()).toBe(PDF.buffer.toString());
    expect((await inbox.detail(web.id)).proof).toMatchObject({ contentType: 'application/pdf' });
    expect((await inbox.list({ status: 'IN_REVIEW' })).counts.IN_REVIEW).toBe(1);
  });

  it('hides the order from a user who does not operate its branch', async () => {
    const { order, token, web } = await placed();
    const { orders, inbox, payments } = services();
    await orders.uploadProof(order.code, token, PDF);
    operable = [];

    expect((await inbox.list({})).total).toBe(0);
    expect(await codeOf(inbox.proof(web.id))).toBe('ORDER_NOT_FOUND');
    expect(await codeOf(payments.confirm(web.id, null))).toBe('ORDER_NOT_FOUND');
  });

  it('rejection gives the stock back and a new receipt takes it again', async () => {
    const { order, token, web, product } = await placed();
    const { orders, payments } = services();
    await orders.uploadProof(order.code, token, PDF);
    currentUser = state.cashier.userId;

    await payments.reject(web.id, 'El monto no coincide');

    expect((await level(product.id)).reserved).toBe(0);
    const rejected = await orders.view(order.code, token);
    expect(rejected).toMatchObject({ paymentStatus: 'REJECTED', rejectionReason: 'El monto no coincide', canUploadProof: true });
    expect(rejected.expiresAt).not.toBeNull();

    await orders.uploadProof(order.code, token, PDF);
    expect((await level(product.id)).reserved).toBe(2);
    expect((await orders.view(order.code, token)).paymentStatus).toBe('IN_REVIEW');
  });

  it('refuses the retry when the units were sold meanwhile', async () => {
    const { order, token, web, product } = await placed(2, 2);
    const { orders, payments } = services();
    await orders.uploadProof(order.code, token, PDF);
    await payments.reject(web.id, 'Comprobante ilegible');
    await place(orderInput([{ productId: product.id, quantity: 2 }]));

    expect(await codeOf(orders.uploadProof(order.code, token, PDF))).toBe('INSUFFICIENT_STOCK');
    expect((await webOrderOf(order.code)).paymentStatus).toBe('REJECTED');
    expect((await level(product.id)).reserved).toBe(2);
  });

  it('expires unpaid orders and releases their stock, never one in review', async () => {
    const unpaid = await placed();
    const reviewing = await placed();
    const { orders, payments } = services();
    await orders.uploadProof(reviewing.order.code, reviewing.token, PDF);
    await base().webOrder.update({ where: { id: unpaid.web.id }, data: { expiresAt: new Date(Date.now() - 1000) } });

    expect(await payments.expireOverdue()).toBe(1);
    useCompany(state.companyId);
    expect(await payments.expireOverdue()).toBe(0);
    useCompany(state.companyId);

    expect((await level(unpaid.product.id)).reserved).toBe(0);
    expect((await level(reviewing.product.id)).reserved).toBe(2);
    const view = await orders.view(unpaid.order.code, unpaid.token);
    expect(view).toMatchObject({ paymentStatus: 'EXPIRED', orderStatus: 'CANCELLED', canUploadProof: false, payment: null });
    expect(await codeOf(orders.uploadProof(unpaid.order.code, unpaid.token, PDF))).toBe('PROOF_NOT_ACCEPTED');
  });

  it('cancelling the order in sales cancels its payment and releases the stock', async () => {
    const { order, token, web, product } = await placed();
    currentUser = state.cashier.userId;
    await fx.as(state.cashier).orders.cancel(web.orderId, 'Pedido duplicado');

    expect((await level(product.id)).reserved).toBe(0);
    expect((await services().orders.view(order.code, token)).paymentStatus).toBe('CANCELLED');
  });

  it('ships and invoices only after the payment is confirmed, to the billing data typed at checkout', async () => {
    const { order, token, web, product } = await placed();
    const { orders, payments } = services();
    currentUser = state.cashier.userId;
    const sales = () => fx.as(state.cashier);
    const detail = await sales().orders.detail(web.orderId);
    expect(detail).toMatchObject({ dispatchable: false, web: { paymentStatus: 'AWAITING_PROOF' } });
    const give = { items: detail.lines.map((l) => ({ orderItemId: l.id, quantity: l.quantity })) };
    expect(await codeOf(sales().dispatches.dispatch(web.orderId, give, randomUUID()))).toBe('WEB_ORDER_PAYMENT_PENDING');
    expect(await codeOf(payments.confirm(web.id, null))).toBe('PAYMENT_STATE');
    expect(await detailsOf(payments.reject(web.id, 'sin comprobante'))).toEqual({ paymentStatus: 'AWAITING_PROOF' });

    await orders.uploadProof(order.code, token, PDF);
    await payments.confirm(web.id, 'OP-123');
    await base().customer.updateMany({ where: { companyId: state.companyId }, data: { name: 'Nombre del sistema' } });
    const dispatched = await sales().dispatches.dispatch(web.orderId, give, randomUUID());

    expect(dispatched.status).toBe('DISPATCHED');
    const invoice = await base().invoice.findFirstOrThrow({ where: { companyId: state.companyId } });
    expect(invoice).toMatchObject({ status: 'PENDING', customerTaxName: 'Juana Flores', customerDocumentType: 1 });
    expect(await level(product.id)).toMatchObject({ quantity: 1, reserved: 0 });
  });

  it('lets only one of two confirmations win', async () => {
    const { order, token, web } = await placed();
    const { orders, payments } = services();
    await orders.uploadProof(order.code, token, PDF);

    const results = await Promise.allSettled([payments.confirm(web.id, null), payments.reject(web.id, 'no llegó el dinero')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });
});

describe('store setup', () => {
  it('quotes lines, pickup points, zones and the methods that are set up', async () => {
    const p = await publishedProduct(1, '33.00');
    const hidden = await fx.newProduct({ stock: { [state.centralId]: 3 } });
    const quote = await services().checkout.quote([{ productId: p.id, quantity: 2 }, { productId: hidden.id, quantity: 1 }]);

    expect(quote.lines.map((l) => [l.available, l.reason, l.name === null])).toEqual([
      [false, 'INSUFFICIENT_STOCK', false],
      [false, 'NOT_FOR_SALE', true],
    ]);
    expect(quote.pickupPoints.map((x) => x.branchId)).toEqual([state.branchId]);
    expect(quote.shippingZones.map((z) => z.cost).sort()).toEqual(['15.00', null].sort());
    expect(quote.paymentMethods).toEqual(['TRANSFER']);
  });

  it('never sells more than the stock the ERP lets the store show', async () => {
    const p = await publishedProduct(10, '33.00');
    await base().product.update({ where: { id: p.id }, data: { storeStockCap: 3 } });
    const reasonFor = async (quantity: number) => (await services().checkout.quote([{ productId: p.id, quantity }])).lines[0].reason;
    expect(await reasonFor(3)).toBeNull();
    expect(await reasonFor(4)).toBe('INSUFFICIENT_STOCK');
    expect(await codeOf(place(orderInput([{ productId: p.id, quantity: 4 }])))).toBe('INSUFFICIENT_STOCK');
  });

  it('does not enable a payment method without its data', async () => {
    const { settings } = services();
    const current = await settings.payment();
    const { hasQr: _hasQr, ...input } = current;
    expect(await codeOf(settings.savePayment({ ...input, qrEnabled: true }))).toBe('PAYMENT_DATA_MISSING');
    expect(await codeOf(settings.savePayment({ ...input, accountNumber: null }))).toBe('PAYMENT_DATA_MISSING');
  });
});
