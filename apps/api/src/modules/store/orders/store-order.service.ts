import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  canUploadProof,
  checkUpload,
  Decimal,
  lineTotal,
  mergeCartLines,
  validateInvoiceDocument,
  WEB_ORDER_MAX_UNPAID,
  webOrderTotals,
  webPaymentMachine,
  type CreateStoreOrderInput,
  type StoreOrderCreated,
  type StoreOrderView,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { StorageService } from '../../../common/storage/storage.service';
import { StockReservationService } from '../../inventory/stock-reservation.service';
import { nextDocumentNumber } from '../../sales/document-sequence';
import { canBeSoldOnline, exceedsWebStock, ONLINE_SALE_SELECT } from './online-sale.rules';
import { StoreCheckoutService } from './store-checkout.service';
import { PUBLIC_ORDER_INCLUDE, publicOrderView } from './web-order-views';
import { webOrderErrors } from './web-order.errors';
import { storeAvailability, warehousesThatFit } from './web-stock';

/** Receipts one order may receive: enough to fix mistakes, not to fill the storage. */
const MAX_PROOFS = 10;
const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 };

const asTx = (tx: TenantTransaction) => tx as unknown as Prisma.TransactionClient;

/** JSON with sorted keys, so the same request always hashes the same. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sameToken(expected: string, given: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

interface Destination {
  pickupBranchId: string | null;
  shippingZoneId: string | null;
  shippingZoneName: string | null;
  shippingCost: string | null;
  deliveryAddress: string | null;
  deliveryReference: string | null;
}

/**
 * Web orders of anonymous buyers (HU-WEB-10, 11, 20). An order is a `SalesOrder` with origin `WEB` plus its `WebOrder` row: the
 * server prices it, reserves its stock in one store warehouse and links the customer, all in one transaction.
 */
@Injectable()
export class StoreOrderService {
  private readonly logger = new Logger(StoreOrderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly settings: SettingsService,
    private readonly reservations: StockReservationService,
    private readonly checkout: StoreCheckoutService,
    private readonly storage: StorageService,
  ) {}

  /** A repeated or concurrent request with the same key returns the order the first one made. */
  async create(input: CreateStoreOrderInput, idempotencyKey: string): Promise<StoreOrderCreated> {
    const companyId = this.companyId();
    const document = validateInvoiceDocument(input.billing.documentType, input.billing.documentNumber, input.billing.complement);
    if (!document.valid) throw webOrderErrors.invalidBillingDocument(document.error);
    const items = mergeCartLines(input.items);
    const requestHash = createHash('sha256')
      .update(canonical({ ...input, items: [...items].sort((a, b) => (a.productId < b.productId ? -1 : 1)) }))
      .digest('hex');

    const { token, webOrderId } = await this.prisma.tenant.$transaction(async (tx) => {
      // two requests with one key run one after the other; the second finds the order of the first
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`web-order:${companyId}:${idempotencyKey}`}, 0))`;
      const previous = await tx.webOrder.findFirst({ where: { idempotencyKey }, select: { id: true, accessToken: true, requestHash: true } });
      if (previous) {
        if (previous.requestHash !== requestHash) throw webOrderErrors.idempotencyKeyReused();
        return { token: previous.accessToken, webOrderId: previous.id };
      }

      const payment = await this.checkout.paymentSetup(tx);
      if (!payment.methods.includes(input.paymentMethod)) throw webOrderErrors.paymentNotConfigured();
      const destination = await this.destinationOf(tx, input);

      // checked before any number or lock is taken
      await this.requireSellable(tx, items);
      const customerId = await this.customerFor(tx, input, document, companyId);

      const stock = await storeAvailability(tx, items.map((i) => i.productId));
      const [warehouse] = warehousesThatFit(stock, items, destination.pickupBranchId);
      if (!warehouse) {
        const short = items.filter((i) => warehousesThatFit(stock, [i], null).length === 0);
        throw webOrderErrors.insufficientStock((short.length ? short : items).map((i) => i.productId));
      }
      const number = await nextDocumentNumber(tx, companyId, 'order', warehouse.branchId);
      // locks every product and its level: from here prices and stock do not move under us
      await this.reservations.reserve(tx, warehouse.id, items);

      // the price comes from the database, never from the request
      const products = await this.requireSellable(tx, items);
      const lines = items.map((item, index) => ({
        ...item,
        sortOrder: index,
        unitPrice: (products.get(item.productId) as { salePrice: { toFixed(n: number): string } }).salePrice.toFixed(2),
      }));
      const totals = webOrderTotals(lines, destination.shippingCost, await this.settings.get('sales.roundingMode', tx));
      if (input.expectedTotal !== undefined && !Decimal.of(input.expectedTotal).eq(totals.payable)) {
        throw webOrderErrors.priceChanged(totals.payable.toString());
      }

      const order = await tx.salesOrder.create({
        data: {
          companyId,
          number,
          origin: 'WEB',
          customerId,
          branchId: warehouse.branchId,
          warehouseId: warehouse.id,
          subtotal: totals.subtotal.toString(),
          roundingAmount: totals.roundingAmount.toString(),
          total: totals.total.toString(),
          items: {
            create: lines.map((line) => ({
              companyId,
              productId: line.productId,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              lineTotal: lineTotal(line.unitPrice, line.quantity).toString(),
              sortOrder: line.sortOrder,
              reservedQuantity: line.quantity,
            })),
          },
        },
        select: { id: true },
      });
      const accessToken = randomBytes(32).toString('base64url');
      const webOrder = await tx.webOrder.create({
        data: {
          companyId,
          orderId: order.id,
          accessToken,
          idempotencyKey,
          requestHash,
          paymentMethod: input.paymentMethod,
          fulfillment: input.fulfillment.type,
          ...destination,
          contactName: input.contact.name.trim(),
          contactPhone: input.contact.phone.trim(),
          contactEmail: input.contact.email?.trim() || null,
          billingName: input.billing.name.trim(),
          billingDocumentType: input.billing.documentType,
          billingDocumentNumber: document.documentNumber,
          billingComplement: document.complement,
          notes: input.notes?.trim() || null,
          expiresAt: new Date(Date.now() + payment.expiryHours * 3_600_000),
        },
        select: { id: true },
      });
      await this.audit.log(
        {
          action: 'store.order.create',
          entity: 'SalesOrder',
          entityId: order.id,
          after: { number, warehouseId: warehouse.id, total: totals.total.toString(), shippingCost: destination.shippingCost, lines: lines.length },
        },
        asTx(tx),
      );
      await this.outbox.publish(
        'store.order.created',
        { orderId: order.id, orderNumber: number, total: totals.payable.toString() },
        { tx, idempotencyKey: `web-order-created:${order.id}` },
      );
      return { token: accessToken, webOrderId: webOrder.id };
    }, TX_OPTIONS);

    return { token, order: await this.viewById(webOrderId) };
  }

  async view(code: string, token: string): Promise<StoreOrderView> {
    return this.viewById((await this.authorize(code, token)).id);
  }

  /** `AWAITING_PROOF | IN_REVIEW | REJECTED → IN_REVIEW`. After a rejection the stock is reserved again. */
  async uploadProof(code: string, token: string, file: { buffer: Buffer } | undefined): Promise<StoreOrderView> {
    const webOrder = await this.authorize(code, token);
    if (!file) throw webOrderErrors.fileRequired();
    const checked = checkUpload('payment-proof', file.buffer);
    if ('rejection' in checked) throw checked.rejection === 'FILE_TOO_LARGE' ? webOrderErrors.fileTooLarge() : webOrderErrors.fileType();
    if (!canUploadProof(webOrder.paymentStatus)) throw webOrderErrors.proofNotAccepted(webOrder.paymentStatus);
    if (webOrder.proofCount >= MAX_PROOFS) throw webOrderErrors.tooManyProofs();

    const companyId = this.companyId();
    // a random name: the stored file cannot be guessed from the order
    const key = await this.storage.save(companyId, 'payment-proof', file.buffer, checked.type, randomUUID());
    const stored = key.slice(key.lastIndexOf('/') + 1);
    try {
      await this.attachProof(webOrder.id, webOrder.orderId, stored);
    } catch (err) {
      await this.storage.remove(`${companyId}/payment-proof/${stored}`);
      throw err;
    }
    return this.viewById(webOrder.id);
  }

  private async attachProof(webOrderId: string, orderId: string, proofFile: string): Promise<void> {
    const companyId = this.companyId();
    await this.prisma.tenant.$transaction(async (tx) => {
      // the order row first, as dispatch and cancel do
      await tx.$queryRaw`SELECT id FROM sales_orders WHERE id = ${orderId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
      const webOrder = await tx.webOrder.findFirstOrThrow({ where: { id: webOrderId }, include: { order: { include: { items: true } } } });
      const from = webOrder.paymentStatus;
      if (!webPaymentMachine.can(from, 'submit')) throw webOrderErrors.proofNotAccepted(from);
      if (from === 'REJECTED') {
        const lines = webOrder.order.items.map((i) => ({ productId: i.productId, quantity: i.quantity }));
        await this.reservations.reserve(tx, webOrder.order.warehouseId, lines);
        for (const item of webOrder.order.items) {
          await tx.salesOrderItem.update({ where: { id: item.id }, data: { reservedQuantity: item.quantity } });
        }
      }
      const next = webPaymentMachine.next(from, 'submit');
      await tx.webOrder.update({
        where: { id: webOrderId },
        data: { paymentStatus: next, proofFile, proofUploadedAt: new Date(), proofCount: { increment: 1 }, expiresAt: null },
      });
      await this.audit.log(
        { action: 'store.order.proof.submit', entity: 'SalesOrder', entityId: orderId, before: { paymentStatus: from }, after: { paymentStatus: next } },
        asTx(tx),
      );
      await this.outbox.publish(
        'store.order.proof-submitted',
        { orderId, orderNumber: webOrder.order.number },
        { tx, idempotencyKey: `web-order-proof:${webOrderId}:${webOrder.proofCount + 1}` },
      );
    }, TX_OPTIONS);
  }

  /** An unknown code and a wrong token give the same 404. */
  private async authorize(code: string, token: string) {
    const webOrder = await this.prisma.tenant.webOrder.findFirst({
      where: { order: { number: code } },
      select: { id: true, orderId: true, accessToken: true, paymentStatus: true, proofCount: true },
    });
    if (!sameToken(webOrder?.accessToken ?? '', token) || !webOrder) {
      this.logger.debug('Order access refused');
      throw webOrderErrors.notFound();
    }
    return webOrder;
  }

  private async viewById(id: string): Promise<StoreOrderView> {
    const row = await this.prisma.tenant.webOrder.findFirstOrThrow({ where: { id }, include: PUBLIC_ORDER_INCLUDE });
    const { instructions } = await this.checkout.paymentSetup();
    return publicOrderView(row, instructions);
  }

  private async requireSellable(tx: TenantTransaction, items: readonly { productId: string; quantity: number }[]) {
    const products = await tx.product.findMany({
      where: { id: { in: items.map((i) => i.productId) } },
      select: { ...ONLINE_SALE_SELECT, salePrice: true },
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    const refused = items.filter((i) => {
      const product = byId.get(i.productId);
      return !product || !canBeSoldOnline(product, i.quantity);
    });
    if (refused.length) throw webOrderErrors.notForSale(refused.map((i) => i.productId));
    const short = items.filter((i) => products.some((p) => p.id === i.productId && exceedsWebStock(p, i.quantity)));
    if (short.length) throw webOrderErrors.insufficientStock(short.map((i) => i.productId));
    return byId;
  }

  private async destinationOf(tx: TenantTransaction, input: CreateStoreOrderInput): Promise<Destination> {
    const none = { pickupBranchId: null, shippingZoneId: null, shippingZoneName: null, shippingCost: null, deliveryAddress: null, deliveryReference: null };
    const { fulfillment } = input;
    if (fulfillment.type === 'PICKUP') {
      const points = await this.checkout.pickupPoints(tx);
      if (!points.some((p) => p.branchId === fulfillment.branchId)) throw webOrderErrors.invalidPickup();
      return { ...none, pickupBranchId: fulfillment.branchId as string };
    }
    const zone = fulfillment.zoneId ? await tx.shippingZone.findFirst({ where: { id: fulfillment.zoneId, isActive: true } }) : null;
    if (!zone) throw webOrderErrors.invalidZone();
    const address = fulfillment.address?.trim();
    if (!address) throw webOrderErrors.addressRequired();
    return {
      ...none,
      shippingZoneId: zone.id,
      shippingZoneName: zone.name,
      shippingCost: zone.cost?.toFixed(2) ?? null,
      deliveryAddress: address,
      deliveryReference: fulfillment.reference?.trim() || null,
    };
  }

  /**
   * The customer of a guest order, found by document only (a phone or a name would let anyone hang orders on somebody else). An
   * existing customer is linked as it is and never changed; a new one is created with what was typed.
   */
  private async customerFor(
    tx: TenantTransaction,
    input: CreateStoreOrderInput,
    document: { documentNumber: string; complement: string | null },
    companyId: string,
  ): Promise<string> {
    const where = { documentType: input.billing.documentType, documentNumber: document.documentNumber };
    let customer = await tx.customer.findFirst({ where, select: { id: true } });
    if (!customer) {
      // skipDuplicates: two first orders of one buyer at once must not abort either transaction
      const { count } = await tx.customer.createMany({
        data: [
          {
            companyId,
            ...where,
            name: input.billing.name.trim(),
            complement: document.complement,
            email: input.contact.email?.trim() || null,
            phone: input.contact.phone.trim(),
          },
        ],
        skipDuplicates: true,
      });
      customer = await tx.customer.findFirstOrThrow({ where, select: { id: true } });
      if (count > 0) {
        await this.audit.log({ action: 'store.customer.create', entity: 'Customer', entityId: customer.id, after: where }, asTx(tx));
      }
    }
    // serialises the count below against another order of the same buyer
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`web-buyer:${companyId}:${customer.id}`}, 0))`;
    const unpaid = await tx.webOrder.count({
      where: { paymentStatus: { in: ['AWAITING_PROOF', 'REJECTED'] }, order: { customerId: customer.id } },
    });
    if (unpaid >= WEB_ORDER_MAX_UNPAID) throw webOrderErrors.tooManyUnpaid();
    return customer.id;
  }

  private companyId(): string {
    const id = this.cls.get('companyId');
    if (!id) throw webOrderErrors.notFound();
    return id;
  }
}
