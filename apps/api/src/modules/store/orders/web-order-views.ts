import type { Prisma } from '@prisma/client';
import { canUploadProof, type StoreOrderView, type StorePaymentInstructions, type StorePickupOption } from '@rodasoft/domain';

/** Everything the public view of an order reads. Never the customer record: only what the buyer typed. */
export const PUBLIC_ORDER_INCLUDE = {
  order: {
    include: {
      items: { orderBy: { sortOrder: 'asc' }, include: { product: { select: { name: true, manufacturerCode: true } } } },
      // only whether another branch takes part: no warehouse reaches the public
      allocations: { select: { warehouse: { select: { branchId: true } } } },
      transfers: { where: { status: { not: 'CANCELLED' } }, select: { originWarehouse: { select: { branchId: true } } } },
    },
  },
  pickupBranch: { select: { name: true, address: true, city: true, storePickupPoint: { select: { openingHours: true, instructions: true } } } },
} satisfies Prisma.WebOrderInclude;

export type PublicOrderRow = Prisma.WebOrderGetPayload<{ include: typeof PUBLIC_ORDER_INCLUDE }>;

export function publicOrderView(row: PublicOrderRow, instructions: (method: 'QR' | 'TRANSFER') => StorePaymentInstructions): StoreOrderView {
  const { order } = row;
  const shipping = row.shippingCost?.toFixed(2) ?? null;
  const pickup: StorePickupOption = {
    branchId: row.pickupBranchId ?? '',
    name: row.pickupBranch?.name ?? '',
    address: row.pickupBranch?.address ?? null,
    city: row.pickupBranch?.city ?? '',
    openingHours: row.pickupBranch?.storePickupPoint?.openingHours ?? null,
    instructions: row.pickupBranch?.storePickupPoint?.instructions ?? null,
  };
  const open = canUploadProof(row.paymentStatus);
  return {
    code: order.number,
    createdAt: order.createdAt.toISOString(),
    paymentStatus: row.paymentStatus,
    orderStatus: order.status,
    gatheredFromBranches: [...order.allocations.map((a) => a.warehouse.branchId), ...order.transfers.map((t) => t.originWarehouse.branchId)].some(
      (branchId) => branchId !== order.branchId,
    ),
    items: order.items.map((item) => ({
      name: item.product.name,
      code: item.product.manufacturerCode,
      quantity: item.quantity,
      unitPrice: item.unitPrice.toFixed(2),
      lineTotal: item.lineTotal.toFixed(2),
    })),
    subtotal: order.subtotal.toFixed(2),
    roundingAmount: order.roundingAmount.toFixed(2),
    shippingCost: shipping,
    total: order.total.add(row.shippingCost ?? 0).toFixed(2),
    fulfillment:
      row.fulfillment === 'PICKUP'
        ? { type: 'PICKUP', pickup }
        : { type: 'DELIVERY', zoneName: row.shippingZoneName ?? '', address: row.deliveryAddress ?? '', reference: row.deliveryReference },
    contact: { name: row.contactName, phone: row.contactPhone, email: row.contactEmail },
    payment: open ? instructions(row.paymentMethod) : null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    canUploadProof: open,
    proofUploadedAt: row.proofUploadedAt?.toISOString() ?? null,
    rejectionReason: row.paymentStatus === 'REJECTED' ? row.rejectionReason : null,
  };
}
