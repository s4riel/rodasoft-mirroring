import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  checkUpload,
  missingPaymentData,
  WEB_ORDER_EXPIRY_HOURS_DEFAULT,
  type PickupPointRow,
  type ShippingZoneRow,
  type StorePaymentSettingsView,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { StorageService } from '../../../common/storage/storage.service';
import type { PaymentSettingsDto, PickupPointDto, ShippingZoneDto } from './web-orders-admin.dto';
import { webOrderErrors } from './web-order.errors';

const asTx = (tx: TenantTransaction) => tx as unknown as Prisma.TransactionClient;
const isUnique = (err: unknown): boolean => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

type ZoneRecord = Prisma.ShippingZoneGetPayload<object>;
type PaymentRecord = Prisma.StorePaymentSettingsGetPayload<object> | null;

const toZone = (row: ZoneRecord): ShippingZoneRow => ({
  id: row.id,
  name: row.name,
  city: row.city,
  cost: row.cost?.toFixed(2) ?? null,
  description: row.description,
  isActive: row.isActive,
  sortOrder: row.sortOrder,
});

const toPayment = (row: PaymentRecord): StorePaymentSettingsView => ({
  bankName: row?.bankName ?? null,
  accountHolder: row?.accountHolder ?? null,
  accountNumber: row?.accountNumber ?? null,
  accountType: row?.accountType ?? null,
  holderDocument: row?.holderDocument ?? null,
  instructions: row?.instructions ?? null,
  qrEnabled: row?.qrEnabled ?? false,
  transferEnabled: row?.transferEnabled ?? false,
  expiryHours: row?.expiryHours ?? WEB_ORDER_EXPIRY_HOURS_DEFAULT,
  hasQr: Boolean(row?.qrFile),
});

/** What Management sets up for the store (HU-TIE-05 and the payment data of HU-WEB-10). Every change is audited. */
@Injectable()
export class StoreSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  // ── Shipping zones ──

  async zones(): Promise<ShippingZoneRow[]> {
    const rows = await this.prisma.tenant.shippingZone.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
    return rows.map(toZone);
  }

  async saveZone(id: string | null, input: ShippingZoneDto): Promise<ShippingZoneRow> {
    const data = {
      name: input.name,
      city: input.city,
      cost: input.cost,
      description: input.description ?? null,
      isActive: input.isActive ?? true,
      sortOrder: input.sortOrder ?? 0,
    };
    try {
      return await this.prisma.tenant.$transaction(async (tx) => {
        const before = id ? await tx.shippingZone.findFirst({ where: { id } }) : null;
        if (id && !before) throw webOrderErrors.zoneNotFound();
        const saved = id
          ? await tx.shippingZone.update({ where: { id }, data })
          : await tx.shippingZone.create({ data: { ...data, companyId: this.companyId() } });
        await this.audit.log(
          {
            action: id ? 'store.shipping-zone.update' : 'store.shipping-zone.create',
            entity: 'ShippingZone',
            entityId: saved.id,
            before: before ? toZone(before) : undefined,
            after: toZone(saved),
          },
          asTx(tx),
        );
        return toZone(saved);
      });
    } catch (err) {
      if (isUnique(err)) throw webOrderErrors.zoneDuplicated();
      throw err;
    }
  }

  /** Orders keep the name and cost they were made with, so a zone can be deleted. */
  async deleteZone(id: string): Promise<void> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const before = await tx.shippingZone.findFirst({ where: { id } });
      if (!before) throw webOrderErrors.zoneNotFound();
      await tx.shippingZone.delete({ where: { id } });
      await this.audit.log({ action: 'store.shipping-zone.delete', entity: 'ShippingZone', entityId: id, before: toZone(before) }, asTx(tx));
    });
  }

  // ── Pickup points ──

  async pickupPoints(): Promise<PickupPointRow[]> {
    const branches = await this.prisma.tenant.branch.findMany({
      where: { status: 'ACTIVE' },
      orderBy: { code: 'asc' },
      include: { storePickupPoint: true },
    });
    return branches.map((b) => ({
      branchId: b.id,
      branchName: b.name,
      address: b.address,
      city: b.city,
      enabled: b.storePickupPoint?.isActive ?? false,
      openingHours: b.storePickupPoint?.openingHours ?? null,
      instructions: b.storePickupPoint?.instructions ?? null,
    }));
  }

  async savePickupPoint(branchId: string, input: PickupPointDto): Promise<PickupPointRow[]> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const branch = await tx.branch.findFirst({ where: { id: branchId, status: 'ACTIVE' }, select: { id: true } });
      if (!branch) throw webOrderErrors.branchNotFound();
      const data = { isActive: input.enabled, openingHours: input.openingHours ?? null, instructions: input.instructions ?? null };
      const before = await tx.storePickupPoint.findFirst({ where: { branchId } });
      if (before) await tx.storePickupPoint.update({ where: { id: before.id }, data });
      else await tx.storePickupPoint.create({ data: { ...data, branchId, companyId: this.companyId() } });
      await this.audit.log(
        {
          action: 'store.pickup-point.update',
          entity: 'Branch',
          entityId: branchId,
          before: before ? { enabled: before.isActive, openingHours: before.openingHours, instructions: before.instructions } : undefined,
          after: input,
        },
        asTx(tx),
      );
    });
    return this.pickupPoints();
  }

  // ── Payment data ──

  async payment(): Promise<StorePaymentSettingsView> {
    return toPayment(await this.prisma.tenant.storePaymentSettings.findFirst({}));
  }

  async savePayment(input: PaymentSettingsDto): Promise<StorePaymentSettingsView> {
    const data = {
      bankName: input.bankName ?? null,
      accountHolder: input.accountHolder ?? null,
      accountNumber: input.accountNumber ?? null,
      accountType: input.accountType ?? null,
      holderDocument: input.holderDocument ?? null,
      instructions: input.instructions ?? null,
      qrEnabled: input.qrEnabled,
      transferEnabled: input.transferEnabled,
      expiryHours: input.expiryHours,
    };
    const current = await this.payment();
    const missing = [
      ...(input.qrEnabled ? missingPaymentData('QR', current) : []),
      ...(input.transferEnabled ? missingPaymentData('TRANSFER', { ...data, hasQr: current.hasQr }) : []),
    ];
    if (missing.length) throw webOrderErrors.paymentDataMissing(missing);
    return this.writePayment(data, 'store.payment-settings.update');
  }

  async saveQr(file: { buffer: Buffer } | undefined): Promise<StorePaymentSettingsView> {
    if (!file) throw webOrderErrors.fileRequired();
    const checked = checkUpload('payment-qr', file.buffer);
    if ('rejection' in checked) throw checked.rejection === 'FILE_TOO_LARGE' ? webOrderErrors.fileTooLarge() : webOrderErrors.fileType();
    const key = await this.storage.save(this.companyId(), 'payment-qr', file.buffer, checked.type, randomUUID());
    return this.writePayment({ qrFile: key.slice(key.lastIndexOf('/') + 1) }, 'store.payment-qr.update');
  }

  async qr(): Promise<{ bytes: Buffer; contentType: string }> {
    const file = (await this.prisma.tenant.storePaymentSettings.findFirst({}))?.qrFile;
    const bytes = file ? await this.storage.read(`${this.companyId()}/payment-qr/${file}`) : null;
    if (!file || !bytes) throw webOrderErrors.fileNotFound();
    const extension = file.slice(file.lastIndexOf('.') + 1);
    return { bytes, contentType: `image/${extension === 'jpg' ? 'jpeg' : extension}` };
  }

  /** Without an image the QR method cannot stay enabled. */
  async removeQr(): Promise<StorePaymentSettingsView> {
    return this.writePayment({ qrFile: null, qrEnabled: false }, 'store.payment-qr.delete');
  }

  private async writePayment(data: Partial<Prisma.StorePaymentSettingsUncheckedCreateInput>, action: string): Promise<StorePaymentSettingsView> {
    return this.prisma.tenant.$transaction(async (tx) => {
      const before = await tx.storePaymentSettings.findFirst({});
      const saved = before
        ? await tx.storePaymentSettings.update({ where: { id: before.id }, data })
        : await tx.storePaymentSettings.create({ data: { ...data, companyId: this.companyId() } });
      // where the money goes is the most sensitive setting of the store: before and after are kept
      await this.audit.log(
        { action, entity: 'StorePaymentSettings', entityId: saved.id, before: toPayment(before), after: { ...toPayment(saved), qrFile: saved.qrFile } },
        asTx(tx),
      );
      return toPayment(saved);
    });
  }

  private companyId(): string {
    const id = this.cls.get('companyId');
    if (!id) throw webOrderErrors.notFound();
    return id;
  }
}
