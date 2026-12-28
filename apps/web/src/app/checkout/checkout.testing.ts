import type { StoreCheckoutQuote, StoreOrderView } from '@rodasoft/domain';
import { CART_KEY } from '../cart/cart-storage';
import { DRAFT_KEY, emptyDraft, type CheckoutDraft } from './checkout-draft';

/** Shared data of the checkout and order specs. */
export const checkoutQuote = (changes: Partial<StoreCheckoutQuote> = {}): StoreCheckoutQuote => ({
  lines: [{ productId: 'a', name: 'Rodamiento 6205', code: '6205', quantity: 2, unitPrice: '85.00', lineTotal: '170.00', available: true, reason: null, availableQuantity: null }],
  subtotal: '170.00',
  roundingAmount: '0.00',
  total: '170.00',
  pickupPoints: [{ branchId: 'b1', name: 'Sucursal de prueba', address: 'Calle de prueba 1', city: 'Cochabamba', openingHours: null, instructions: null }],
  shippingZones: [
    { zoneId: 'z1', name: 'Zona con costo', city: 'Cochabamba', cost: '15.50', description: null },
    { zoneId: 'z2', name: 'Zona a coordinar', city: 'Cochabamba', cost: null, description: null },
  ],
  paymentMethods: ['QR', 'TRANSFER'],
  expiryHours: 24,
  gatheredFromBranches: false,
  ...changes,
});

export const orderView = (changes: Partial<StoreOrderView> = {}): StoreOrderView => ({
  code: 'PED-000001',
  createdAt: '2026-12-24T14:00:00.000Z',
  paymentStatus: 'AWAITING_PROOF',
  orderStatus: 'OPEN',
  gatheredFromBranches: false,
  items: [{ name: 'Rodamiento 6205', code: '6205', quantity: 2, unitPrice: '85.00', lineTotal: '170.00' }],
  subtotal: '170.00',
  roundingAmount: '0.00',
  shippingCost: null,
  total: '170.00',
  fulfillment: { type: 'DELIVERY', zoneName: 'Zona a coordinar', address: 'Calle de prueba 2', reference: null },
  contact: { name: 'Compradora de Prueba', phone: '70000000', email: null },
  payment: { method: 'TRANSFER', bankName: 'Banco de prueba', accountHolder: 'Titular de prueba', accountNumber: '000-TEST', accountType: null, holderDocument: null, instructions: null, hasQr: false },
  expiresAt: '2026-12-25T14:00:00.000Z',
  canUploadProof: true,
  proofUploadedAt: null,
  rejectionReason: null,
  ...changes,
});

export const filledDraft = (changes: Partial<CheckoutDraft> = {}): CheckoutDraft => ({
  ...emptyDraft(),
  step: 3,
  name: 'Compradora de Prueba',
  phone: '70000000',
  documentNumber: '1234567',
  businessName: 'Compradora de Prueba',
  fulfillment: 'PICKUP',
  paymentMethod: 'QR',
  ...changes,
});

export const storeCart = (quantity = 2) =>
  localStorage.setItem(CART_KEY, JSON.stringify({ v: 1, items: [{ productId: 'a', quantity, code: '6205', name: 'Rodamiento 6205', slug: '6205' }] }));

export const storeDraft = (draft: CheckoutDraft) => sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
