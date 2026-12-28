import { IdentityDocumentType, type WebFulfillmentType, type WebPaymentMethod } from '@rodasoft/domain';

export const DRAFT_KEY = 'rs-checkout-draft';

export type CheckoutStep = 1 | 2 | 3;

/** What the buyer typed. It holds personal data, so it only ever lives in `sessionStorage`. */
export interface CheckoutDraft {
  step: CheckoutStep;
  name: string;
  phone: string;
  email: string;
  documentType: number;
  documentNumber: string;
  complement: string;
  businessName: string;
  fulfillment: WebFulfillmentType | null;
  branchId: string | null;
  zoneId: string | null;
  address: string;
  reference: string;
  paymentMethod: WebPaymentMethod | null;
  notes: string;
}

export const emptyDraft = (): CheckoutDraft => ({
  step: 1,
  name: '',
  phone: '',
  email: '',
  documentType: IdentityDocumentType.CI,
  documentNumber: '',
  complement: '',
  businessName: '',
  fulfillment: null,
  branchId: null,
  zoneId: null,
  address: '',
  reference: '',
  paymentMethod: null,
  notes: '',
});

/** A stored draft is never trusted: each field is taken only when it has the right shape. */
export function parseDraft(stored: unknown): CheckoutDraft {
  const draft = emptyDraft();
  if (!stored || typeof stored !== 'object') return draft;
  const value = stored as Record<string, unknown>;
  for (const key of ['name', 'phone', 'email', 'documentNumber', 'complement', 'businessName', 'address', 'reference', 'notes'] as const) {
    if (typeof value[key] === 'string') draft[key] = value[key];
  }
  if (value['step'] === 2 || value['step'] === 3) draft.step = value['step'];
  const type = value['documentType'];
  if (typeof type === 'number' && Number.isInteger(type) && type >= 1 && type <= 5) draft.documentType = type;
  if (value['fulfillment'] === 'PICKUP' || value['fulfillment'] === 'DELIVERY') draft.fulfillment = value['fulfillment'];
  if (value['paymentMethod'] === 'QR' || value['paymentMethod'] === 'TRANSFER') draft.paymentMethod = value['paymentMethod'];
  if (typeof value['branchId'] === 'string') draft.branchId = value['branchId'];
  if (typeof value['zoneId'] === 'string') draft.zoneId = value['zoneId'];
  return draft;
}
