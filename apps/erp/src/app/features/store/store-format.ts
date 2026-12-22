import type { ApiProblem, WebFulfillmentType, WebPaymentMethod, WebPaymentStatus } from '@rodasoft/domain';
import type { Status } from '@rodasoft/ui';
import { messageFor } from '../../core/api-error';

export { formatBs, formatDateTime } from '../sales/cash/cash-format';

export const PAYMENT_STATUS_PILLS: Record<WebPaymentStatus, { label: string; status: Status }> = {
  IN_REVIEW: { label: 'Por revisar', status: 'warning' },
  AWAITING_PROOF: { label: 'Esperando pago', status: 'info' },
  REJECTED: { label: 'Pago rechazado', status: 'danger' },
  CONFIRMED: { label: 'Pago confirmado', status: 'success' },
  EXPIRED: { label: 'Vencido', status: 'idle' },
  CANCELLED: { label: 'Anulado', status: 'idle' },
};

export const PAYMENT_METHOD_LABELS: Record<WebPaymentMethod, string> = { QR: 'QR bancario', TRANSFER: 'Transferencia' };

export const FULFILLMENT_LABELS: Record<WebFulfillmentType, string> = { PICKUP: 'Retiro en tienda', DELIVERY: 'Envío' };

/** The message of an API error for the store screens (the shared Spanish messages, or the server's text). */
export function storeMessage(problem: Pick<ApiProblem, 'code' | 'message'>): string {
  return messageFor(problem.code) ?? problem.message;
}
