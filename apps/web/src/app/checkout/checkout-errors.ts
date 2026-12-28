import { HttpErrorResponse } from '@angular/common/http';
import { Decimal, type ApiProblem, type DocumentErrorKind } from '@rodasoft/domain';
import type { CheckoutStep } from './checkout-draft';
import { documentMessage, type CheckoutErrors, type CheckoutField } from './checkout-validation';

/** A problem of the order request, said so the buyer knows what to do. */
export interface CheckoutProblem {
  code: string;
  title: string;
  message: string;
  /** step where it is fixed, when it is not the last one */
  step?: CheckoutStep;
  fieldErrors?: CheckoutErrors;
  /** show the way back to the cart */
  cartLink?: boolean;
  /** show the way to WhatsApp */
  whatsapp?: boolean;
}

export interface ProblemContext {
  /** name of a product of the cart, to say which one failed */
  productName(id: string): string;
  documentType: number;
  /** the total the buyer had accepted */
  expectedTotal: string | null;
}

export const problemCode = (error: unknown): string => (error instanceof HttpErrorResponse ? ((error.error as ApiProblem | null)?.code ?? '') : '');

/** No answer, or one that does not say whether the server did the work. */
export function outcomeUnknown(error: unknown): boolean {
  if (!(error instanceof HttpErrorResponse)) return true;
  // a 2xx that lands here is an answer that could not be read
  return error.status === 0 || error.status === 408 || error.status >= 500 || error.status < 300;
}

/** Refusals the order endpoint itself writes: they say that this body created nothing. */
const REFUSALS: ReadonlySet<string> = new Set([
  'PRICE_CHANGED',
  'INSUFFICIENT_STOCK',
  'PRODUCT_NOT_FOR_SALE',
  'PICKUP_POINT_UNAVAILABLE',
  'SHIPPING_ZONE_UNAVAILABLE',
  'DELIVERY_ADDRESS_REQUIRED',
  'INVALID_BILLING_DOCUMENT',
  'TOO_MANY_UNPAID_ORDERS',
  'PAYMENT_NOT_CONFIGURED',
  'IDEMPOTENCY_KEY_REUSED',
  'BAD_REQUEST',
]);

/**
 * Whether the answer to a repeated request settles the first one. A throttle, or a 403 or 404 from something in between,
 * says nothing about it.
 */
export const settlesRepeat = (error: unknown): boolean => !outcomeUnknown(error) && REFUSALS.has(problemCode(error));

export const UNKNOWN_OUTCOME: CheckoutProblem = {
  code: 'UNKNOWN_OUTCOME',
  title: 'No sabemos si tu pedido llegó',
  message: 'Revisa tu conexión a internet y toca "Comprobar mi pedido". No se creará dos veces.',
  whatsapp: true,
};

const names = (details: unknown, context: ProblemContext): string =>
  ((details as { productIds?: string[] } | null)?.productIds ?? []).map((id) => context.productName(id)).join(', ');

/** Which field of the form an API validation message is about (`contact.phone must match…`). */
const VALIDATED: readonly { path: string; field: CheckoutField; step: CheckoutStep; message: string }[] = [
  { path: 'contact.name', field: 'name', step: 1, message: 'Revisa tu nombre.' },
  { path: 'contact.phone', field: 'phone', step: 1, message: 'Revisa el teléfono: solo números, por ejemplo 70712345.' },
  { path: 'contact.email', field: 'email', step: 1, message: 'Revisa el correo o déjalo vacío.' },
  { path: 'billing.documentNumber', field: 'documentNumber', step: 1, message: 'Revisa el número de tu documento.' },
  { path: 'billing.name', field: 'businessName', step: 1, message: 'Revisa el nombre de la factura.' },
  { path: 'fulfillment.address', field: 'address', step: 2, message: 'Revisa la dirección.' },
];

const money = (amount: string | null | undefined): string | null => (amount ? Decimal.of(amount).format() : null);

export function checkoutProblem(error: unknown, context: ProblemContext): CheckoutProblem {
  if (outcomeUnknown(error)) return UNKNOWN_OUTCOME;
  const { status, error: body } = error as HttpErrorResponse;
  const problem = body as ApiProblem | null;
  const code = problem?.code ?? '';
  const details = problem?.details;
  if (status === 429) {
    return { code: 'TOO_MANY_REQUESTS', title: 'Hiciste muchos intentos seguidos', message: 'Espera un minuto y vuelve a intentar.' };
  }
  switch (code) {
    case 'PRICE_CHANGED': {
      const now = money((details as { total?: string } | null)?.total);
      const before = money(context.expectedTotal);
      const change = now ? `Ahora son ${now}${before ? ` (antes ${before})` : ''}. ` : '';
      return { code, title: 'El total cambió', message: `${change}Revisa el resumen y confirma de nuevo si estás de acuerdo.` };
    }
    case 'INSUFFICIENT_STOCK':
      return { code, title: 'Ya no hay suficientes unidades', message: `Ajusta en tu carrito: ${names(details, context)}.`, cartLink: true };
    case 'PRODUCT_NOT_FOR_SALE':
      return { code, title: 'Un producto ya no está a la venta', message: `Quítalo de tu carrito: ${names(details, context)}.`, cartLink: true };
    case 'PICKUP_POINT_UNAVAILABLE':
      return { code, step: 2, title: 'Esa sucursal ya no está disponible', message: 'Elige otra forma de recibir tu pedido.' };
    case 'SHIPPING_ZONE_UNAVAILABLE':
      return { code, step: 2, title: 'Esa zona de envío ya no está disponible', message: 'Elige otra zona o recoge en sucursal.' };
    case 'DELIVERY_ADDRESS_REQUIRED':
      return { code, step: 2, title: 'Falta la dirección', message: 'Escribe la dirección de entrega.', fieldErrors: { address: 'Escribe la dirección de entrega.' } };
    case 'INVALID_BILLING_DOCUMENT': {
      const reason = (details as { reason?: DocumentErrorKind } | null)?.reason ?? 'FORMAT';
      const message = documentMessage(reason, context.documentType);
      return { code, step: 1, title: 'Revisa tu documento', message, fieldErrors: reason === 'COMPLEMENT' ? { complement: message } : { documentNumber: message } };
    }
    case 'TOO_MANY_UNPAID_ORDERS':
      return {
        code,
        title: 'Tienes pedidos sin pagar',
        message: 'Sube el comprobante de tus pedidos anteriores o espera a que venzan. Si necesitas ayuda, escríbenos.',
        whatsapp: true,
      };
    case 'PAYMENT_NOT_CONFIGURED':
      return { code, title: 'Esa forma de pago no está disponible', message: 'Elige otra o termina tu pedido por WhatsApp.', whatsapp: true };
  }
  const messages = Array.isArray(details) ? details.filter((m): m is string => typeof m === 'string') : [];
  const fields = VALIDATED.filter(({ path }) => messages.some((m) => m.includes(path)));
  if (fields.length) {
    return {
      code: 'VALIDATION_FAILED',
      step: fields[0]?.step,
      title: 'Revisa tus datos',
      message: 'Hay un dato que no pudimos aceptar.',
      fieldErrors: Object.fromEntries(fields.map(({ field, message }) => [field, message])),
    };
  }
  return { code: code || 'ERROR', title: 'No pudimos crear tu pedido', message: 'Vuelve a intentarlo. Si sigue igual, escríbenos.', whatsapp: true };
}
