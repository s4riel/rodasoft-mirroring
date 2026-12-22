import { Injectable } from '@nestjs/common';
import {
  mergeCartLines,
  missingPaymentData,
  WEB_ORDER_EXPIRY_HOURS_DEFAULT,
  webOrderTotals,
  type CartLine,
  type StoreCheckoutQuote,
  type StorePaymentInstructions,
  type StorePickupOption,
  type StoreQuoteLine,
  type StoreShippingOption,
  type WebPaymentMethod,
} from '@rodasoft/domain';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { StorageService } from '../../../common/storage/storage.service';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { canBeSoldOnline, exceedsWebStock, ONLINE_SALE_SELECT, type OnlineSaleProduct } from './online-sale.rules';
import { storeAvailability, warehousesThatFit, type StoreDb } from './web-stock';
import { webOrderErrors } from './web-order.errors';

/** Read side of the checkout: what a cart costs, where it can go and how it can be paid. */
@Injectable()
export class StoreCheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
  ) {}

  async quote(items: readonly CartLine[]): Promise<StoreCheckoutQuote> {
    const lines = mergeCartLines(items);
    const products = await this.prisma.tenant.product.findMany({
      where: { id: { in: lines.map((l) => l.productId) } },
      select: { ...ONLINE_SALE_SELECT, name: true, manufacturerCode: true, salePrice: true },
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    const stock = await storeAvailability(this.prisma.tenant, [...byId.keys()]);
    const sellable = lines.filter((line) => {
      const product = byId.get(line.productId);
      return product && canBeSoldOnline(product, line.quantity);
    });
    // a line is short when no single warehouse holds it; the whole cart must also fit in one warehouse
    const short = new Set(sellable.filter((l) => warehousesThatFit(stock, [l], null).length === 0).map((l) => l.productId));
    for (const l of sellable) {
      if (exceedsWebStock(byId.get(l.productId) as OnlineSaleProduct, l.quantity)) short.add(l.productId);
    }
    if (short.size === 0 && sellable.length > 0 && warehousesThatFit(stock, sellable, null).length === 0) {
      for (const l of sellable) short.add(l.productId);
    }

    const quoted: StoreQuoteLine[] = lines.map((line) => {
      const product = byId.get(line.productId);
      if (!product || !canBeSoldOnline(product, line.quantity)) {
        return { productId: line.productId, name: null, code: null, quantity: line.quantity, unitPrice: null, lineTotal: null, available: false, reason: 'NOT_FOR_SALE' };
      }
      const unitPrice = product.salePrice.toFixed(2);
      const available = !short.has(line.productId);
      return {
        productId: line.productId,
        name: product.name,
        code: product.manufacturerCode,
        quantity: line.quantity,
        unitPrice,
        lineTotal: webOrderTotals([{ unitPrice, quantity: line.quantity }], null, 'NONE').subtotal.toString(),
        available,
        reason: available ? null : 'INSUFFICIENT_STOCK',
      };
    });
    const totals = webOrderTotals(
      quoted.flatMap((l) => (l.available && l.unitPrice ? [{ unitPrice: l.unitPrice, quantity: l.quantity }] : [])),
      null,
      await this.settings.get('sales.roundingMode'),
    );
    const [pickupPoints, shippingZones, payment] = await Promise.all([this.pickupPoints(), this.shippingZones(), this.paymentSetup()]);
    return {
      lines: quoted,
      subtotal: totals.subtotal.toString(),
      roundingAmount: totals.roundingAmount.toString(),
      total: totals.total.toString(),
      pickupPoints,
      shippingZones,
      paymentMethods: payment.methods,
      expiryHours: payment.expiryHours,
    };
  }

  async pickupPoints(db: StoreDb = this.prisma.tenant): Promise<StorePickupOption[]> {
    const rows = await (db as PrismaService['tenant']).storePickupPoint.findMany({
      where: { isActive: true, branch: { status: 'ACTIVE' } },
      include: { branch: { select: { name: true, address: true, city: true } } },
      orderBy: { branch: { code: 'asc' } },
    });
    return rows.map((row) => ({
      branchId: row.branchId,
      name: row.branch.name,
      address: row.branch.address,
      city: row.branch.city,
      openingHours: row.openingHours,
      instructions: row.instructions,
    }));
  }

  async shippingZones(): Promise<StoreShippingOption[]> {
    const rows = await this.prisma.tenant.shippingZone.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
    return rows.map((row) => ({ zoneId: row.id, name: row.name, city: row.city, cost: row.cost?.toFixed(2) ?? null, description: row.description }));
  }

  /** The methods the company set up completely, and the data a buyer pays with. */
  async paymentSetup(db: StoreDb = this.prisma.tenant) {
    const row = await (db as PrismaService['tenant']).storePaymentSettings.findFirst({});
    const data = {
      bankName: row?.bankName ?? null,
      accountHolder: row?.accountHolder ?? null,
      accountNumber: row?.accountNumber ?? null,
      hasQr: Boolean(row?.qrFile),
    };
    const methods: WebPaymentMethod[] = [];
    if (row?.qrEnabled && missingPaymentData('QR', data).length === 0) methods.push('QR');
    if (row?.transferEnabled && missingPaymentData('TRANSFER', data).length === 0) methods.push('TRANSFER');
    const instructions = (method: WebPaymentMethod): StorePaymentInstructions => ({
      method,
      bankName: data.bankName,
      accountHolder: data.accountHolder,
      accountNumber: data.accountNumber,
      accountType: row?.accountType ?? null,
      holderDocument: row?.holderDocument ?? null,
      instructions: row?.instructions ?? null,
      hasQr: method === 'QR' && data.hasQr,
    });
    return { methods, instructions, expiryHours: row?.expiryHours ?? WEB_ORDER_EXPIRY_HOURS_DEFAULT, qrFile: row?.qrFile ?? null };
  }

  /** The bank QR, only while the company offers paying with it. */
  async paymentQr(): Promise<{ bytes: Buffer; file: string }> {
    const { methods, qrFile } = await this.paymentSetup();
    if (!qrFile || !methods.includes('QR')) throw webOrderErrors.fileNotFound();
    const bytes = await this.storage.read(`${this.cls.get('companyId')}/payment-qr/${qrFile}`);
    if (!bytes) throw webOrderErrors.fileNotFound();
    return { bytes, file: qrFile };
  }
}
