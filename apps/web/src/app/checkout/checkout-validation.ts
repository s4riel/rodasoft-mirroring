import {
  IdentityDocumentType,
  validateInvoiceDocument,
  WEB_PHONE_PATTERN,
  type DocumentErrorKind,
  type StoreCheckoutQuote,
  type WebFulfillmentType,
} from '@rodasoft/domain';
import type { CheckoutDraft, CheckoutStep } from './checkout-draft';

export type CheckoutField =
  | 'name'
  | 'phone'
  | 'email'
  | 'documentNumber'
  | 'complement'
  | 'businessName'
  | 'fulfillment'
  | 'branchId'
  | 'zoneId'
  | 'address'
  | 'paymentMethod';

export type CheckoutErrors = Partial<Record<CheckoutField, string>>;

/** What the buyer's choices amount to with what the store offers right now. */
export interface CheckoutSelection {
  fulfillment: WebFulfillmentType | null;
  branchId: string | null;
  zoneId: string | null;
  paymentMethod: CheckoutDraft['paymentMethod'];
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function documentMessage(reason: DocumentErrorKind, documentType: number): string {
  if (reason === 'REQUIRED') return 'Escribe el número de tu documento.';
  if (reason === 'COMPLEMENT') return 'El complemento es solo para CI y tiene hasta 2 letras o números.';
  if (documentType === IdentityDocumentType.NIT) return 'El NIT tiene solo números, de 5 a 13.';
  if (documentType === IdentityDocumentType.CI) return 'El CI tiene solo números, de 5 a 10. El complemento va en su propio campo.';
  return 'Revisa el número: solo letras y números.';
}

/** Keeps the choices the store still offers, and picks by itself when there is only one. */
export function selectionOf(draft: CheckoutDraft, quote: StoreCheckoutQuote | null): CheckoutSelection {
  const points = quote?.pickupPoints ?? [];
  const zones = quote?.shippingZones ?? [];
  const methods = quote?.paymentMethods ?? [];
  const types: WebFulfillmentType[] = [...(points.length ? (['PICKUP'] as const) : []), ...(zones.length ? (['DELIVERY'] as const) : [])];
  const only = <T>(list: readonly T[]): T | null => (list.length === 1 ? (list[0] as T) : null);
  return {
    fulfillment: draft.fulfillment && types.includes(draft.fulfillment) ? draft.fulfillment : only(types),
    branchId: points.find((p) => p.branchId === draft.branchId)?.branchId ?? only(points)?.branchId ?? null,
    zoneId: zones.find((z) => z.zoneId === draft.zoneId)?.zoneId ?? only(zones)?.zoneId ?? null,
    paymentMethod: draft.paymentMethod && methods.includes(draft.paymentMethod) ? draft.paymentMethod : only(methods),
  };
}

export function stepErrors(step: CheckoutStep, draft: CheckoutDraft, selection: CheckoutSelection): CheckoutErrors {
  const errors: CheckoutErrors = {};
  if (step === 1) {
    if (!draft.name.trim()) errors.name = 'Escribe tu nombre.';
    const phone = draft.phone.trim();
    if (!WEB_PHONE_PATTERN.test(phone)) {
      errors.phone = phone ? 'Revisa el teléfono: solo números, por ejemplo 70712345.' : 'Escribe tu teléfono o celular.';
    }
    if (draft.email.trim() && !EMAIL.test(draft.email.trim())) errors.email = 'Revisa el correo, por ejemplo nombre@correo.com. O déjalo vacío.';
    const complement = draft.documentType === IdentityDocumentType.CI ? draft.complement : '';
    const document = validateInvoiceDocument(draft.documentType, draft.documentNumber, complement);
    if (!document.valid) errors[document.error === 'COMPLEMENT' ? 'complement' : 'documentNumber'] = documentMessage(document.error, draft.documentType);
    if (!draft.businessName.trim()) errors.businessName = 'Escribe el nombre que irá en la factura.';
  } else if (step === 2) {
    if (!selection.fulfillment) errors.fulfillment = 'Elige cómo quieres recibir tu pedido.';
    else if (selection.fulfillment === 'PICKUP') {
      if (!selection.branchId) errors.branchId = 'Elige la sucursal donde lo vas a recoger.';
    } else {
      if (!selection.zoneId) errors.zoneId = 'Elige tu zona de envío.';
      if (!draft.address.trim()) errors.address = 'Escribe la dirección de entrega.';
    }
  } else if (!selection.paymentMethod) errors.paymentMethod = 'Elige cómo vas a pagar.';
  return errors;
}
