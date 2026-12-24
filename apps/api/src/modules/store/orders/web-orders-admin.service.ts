import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  SALES_DOCUMENT_PAGE_SIZE_DEFAULT,
  WEB_PAYMENT_STATUSES,
  type WebOrderDetail,
  type WebOrderListItem,
  type WebOrderListResponse,
  type WebPaymentStatus,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { StorageService } from '../../../common/storage/storage.service';
import { MembershipService } from '../../access/membership.service';
import type { ListWebOrdersQueryDto } from './web-orders-admin.dto';
import { WebOrderGatheringService } from './web-order-gathering.service';
import { webOrderErrors } from './web-order.errors';

const PROOF_TYPES: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf' };
const proofType = (file: string): string => PROOF_TYPES[file.slice(file.lastIndexOf('.') + 1)] ?? 'application/octet-stream';

const LIST_SELECT = {
  id: true,
  createdAt: true,
  contactPhone: true,
  fulfillment: true,
  paymentMethod: true,
  paymentStatus: true,
  shippingCost: true,
  billingName: true,
  expiresAt: true,
  order: { select: { number: true, status: true, total: true } },
} satisfies Prisma.WebOrderSelect;

function toListItem(row: Prisma.WebOrderGetPayload<{ select: typeof LIST_SELECT }>): WebOrderListItem {
  return {
    id: row.id,
    number: row.order.number,
    createdAt: row.createdAt.toISOString(),
    customerName: row.billingName,
    contactPhone: row.contactPhone,
    fulfillment: row.fulfillment,
    paymentMethod: row.paymentMethod,
    paymentStatus: row.paymentStatus,
    orderStatus: row.order.status,
    total: row.order.total.add(row.shippingCost ?? 0).toFixed(2),
    expiresAt: row.expiresAt?.toISOString() ?? null,
  };
}

/** The web orders inbox of the ERP (HU-TIE-01), limited to the branches the user operates. */
@Injectable()
export class WebOrdersAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly membership: MembershipService,
    private readonly storage: StorageService,
    private readonly gathering: WebOrderGatheringService,
  ) {}

  async list(query: ListWebOrdersQueryDto): Promise<WebOrderListResponse> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? SALES_DOCUMENT_PAGE_SIZE_DEFAULT;
    const text = query.q?.trim();
    const scope = await this.scope();
    const where: Prisma.WebOrderWhereInput = {
      ...scope,
      ...(query.status ? { paymentStatus: query.status } : {}),
      ...(text
        ? {
            OR: [
              { order: { number: { contains: text, mode: 'insensitive' } } },
              { billingName: { contains: text, mode: 'insensitive' } },
              { contactName: { contains: text, mode: 'insensitive' } },
              { contactPhone: { contains: text } },
              { billingDocumentNumber: { startsWith: text } },
            ],
          }
        : {}),
    };
    const [rows, total, grouped] = await Promise.all([
      this.prisma.tenant.webOrder.findMany({
        where,
        select: LIST_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.tenant.webOrder.count({ where }),
      this.prisma.tenant.webOrder.groupBy({ by: ['paymentStatus'], where: scope, _count: { _all: true } }),
    ]);
    const counts = Object.fromEntries(WEB_PAYMENT_STATUSES.map((s) => [s, 0])) as Record<WebPaymentStatus, number>;
    for (const group of grouped) counts[group.paymentStatus] = group._count._all;
    return { items: rows.map(toListItem), total, page, pageSize, counts };
  }

  async detail(id: string): Promise<WebOrderDetail> {
    const row = await this.prisma.tenant.webOrder.findFirst({
      where: { id, ...(await this.scope()) },
      include: {
        pickupBranch: { select: { name: true } },
        order: {
          include: {
            branch: { select: { name: true } },
            warehouse: { select: { name: true } },
            items: { orderBy: { sortOrder: 'asc' }, include: { product: { select: { sku: true, manufacturerCode: true, name: true } } } },
          },
        },
      },
    });
    if (!row) throw webOrderErrors.notFound();
    const { order } = row;
    const reviewer = row.reviewedById
      ? await this.prisma.user.findFirst({ where: { id: row.reviewedById }, select: { name: true } })
      : null;
    return {
      ...toListItem({ ...row, order }),
      salesOrderId: order.id,
      customerId: order.customerId,
      branchName: order.branch.name,
      warehouseName: order.warehouse.name,
      lines: order.items.map((item) => ({
        productId: item.productId,
        sku: item.product.sku,
        code: item.product.manufacturerCode,
        name: item.product.name,
        quantity: item.quantity,
        unitPrice: item.unitPrice.toFixed(2),
        lineTotal: item.lineTotal.toFixed(2),
      })),
      subtotal: order.subtotal.toFixed(2),
      roundingAmount: order.roundingAmount.toFixed(2),
      goodsTotal: order.total.toFixed(2),
      shippingCost: row.shippingCost?.toFixed(2) ?? null,
      shippingZoneName: row.shippingZoneName,
      deliveryAddress: row.deliveryAddress,
      deliveryReference: row.deliveryReference,
      pickupBranchName: row.pickupBranch?.name ?? null,
      needsTransfer: row.pickupBranchId !== null && row.pickupBranchId !== order.branchId,
      gathering: await this.gathering.view(order.id),
      contact: { name: row.contactName, phone: row.contactPhone, email: row.contactEmail },
      billing: {
        documentType: row.billingDocumentType,
        documentNumber: row.billingDocumentNumber,
        complement: row.billingComplement,
        name: row.billingName,
      },
      notes: row.notes,
      proof: row.proofFile && row.proofUploadedAt ? { uploadedAt: row.proofUploadedAt.toISOString(), contentType: proofType(row.proofFile) } : null,
      rejectionReason: row.rejectionReason,
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      reviewedByName: reviewer?.name ?? null,
      paymentReference: row.paymentReference,
    };
  }

  /** The private receipt: only through here, for an order the user may see. */
  async proof(id: string): Promise<{ bytes: Buffer; contentType: string; fileName: string }> {
    const row = await this.prisma.tenant.webOrder.findFirst({
      where: { id, ...(await this.scope()) },
      select: { proofFile: true, order: { select: { number: true } } },
    });
    if (!row) throw webOrderErrors.notFound();
    const bytes = row.proofFile ? await this.storage.read(`${this.cls.get('companyId')}/payment-proof/${row.proofFile}`) : null;
    if (!row.proofFile || !bytes) throw webOrderErrors.fileNotFound();
    return { bytes, contentType: proofType(row.proofFile), fileName: `comprobante-${row.order.number}${row.proofFile.slice(row.proofFile.lastIndexOf('.'))}` };
  }

  private async scope(): Promise<Prisma.WebOrderWhereInput> {
    const membershipId = this.cls.get('membershipId');
    const branchIds = membershipId ? await this.membership.operableBranchIds(membershipId) : [];
    return branchIds ? { order: { branchId: { in: branchIds } } } : {};
  }
}
