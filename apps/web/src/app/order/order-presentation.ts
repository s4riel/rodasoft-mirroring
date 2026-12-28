import type { StoreOrderView } from '@rodasoft/domain';
import type { StatusTimelineStep } from '@rodasoft/ui';

export const BUSINESS_TIMEZONE = 'America/La_Paz';

export interface OrderHeadline {
  title: string;
  message: string;
  tone: 'action' | 'waiting' | 'success' | 'problem';
}

const dateTime = new Intl.DateTimeFormat('es-BO', {
  timeZone: BUSINESS_TIMEZONE,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const shortDate = new Intl.DateTimeFormat('es-BO', { timeZone: BUSINESS_TIMEZONE, day: 'numeric', month: 'short' });

export const formatDeadline = (iso: string): string => dateTime.format(new Date(iso));

/** "23 h 5 min"; null once the time is over. */
export function timeLeft(iso: string, now: number): string | null {
  const minutes = Math.floor((new Date(iso).getTime() - now) / 60_000);
  if (minutes < 0) return null;
  if (minutes < 1) return 'menos de 1 minuto';
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

/** What to tell the buyer first. Nothing here promises a message: the store sends no e-mails or notices. */
export function orderHeadline(order: StoreOrderView): OrderHeadline {
  const pickup = order.fulfillment.type === 'PICKUP';
  switch (order.paymentStatus) {
    case 'AWAITING_PROOF':
      return { tone: 'action', title: 'Falta tu pago', message: 'Paga el monto exacto y sube aquí la foto o el PDF de tu comprobante.' };
    case 'IN_REVIEW':
      return {
        tone: 'waiting',
        title: 'Estamos revisando tu pago',
        message: 'Recibimos tu comprobante. Vuelve a esta página para ver el resultado.',
      };
    case 'REJECTED':
      return { tone: 'problem', title: 'No pudimos confirmar tu pago', message: 'Revisa el motivo y sube otro comprobante.' };
    case 'CONFIRMED':
      if (order.orderStatus === 'DISPATCHED') {
        return pickup
          ? { tone: 'success', title: 'Pedido entregado', message: 'Tu pedido ya salió de nuestro almacén. ¡Gracias por tu compra!' }
          : { tone: 'success', title: 'Pedido despachado', message: 'Tu pedido ya salió de nuestro almacén. ¡Gracias por tu compra!' };
      }
      if (order.orderStatus === 'PARTIALLY_DISPATCHED') {
        return { tone: 'success', title: 'Entregamos una parte', message: 'Parte de tu pedido ya salió. Escríbenos por WhatsApp para coordinar lo que falta.' };
      }
      return {
        tone: 'success',
        title: 'Pago confirmado',
        message: pickup
          ? 'Estamos preparando tu pedido. Antes de ir a recogerlo, escríbenos por WhatsApp para saber si ya está listo.'
          : 'Estamos preparando tu pedido. Escríbenos por WhatsApp para coordinar la entrega.',
      };
    case 'EXPIRED':
      return { tone: 'problem', title: 'Tu pedido venció', message: 'No recibimos el pago a tiempo y el pedido se anuló. Puedes comprar de nuevo.' };
    case 'CANCELLED':
      return { tone: 'problem', title: 'Pedido anulado', message: 'Este pedido fue anulado. Si ya habías pagado, escríbenos por WhatsApp.' };
  }
}

export function orderTimeline(order: StoreOrderView): StatusTimelineStep[] {
  const received: StatusTimelineStep = { label: 'Pedido recibido', caption: shortDate.format(new Date(order.createdAt)), state: 'done', stateLabel: 'Completado' };
  if (order.paymentStatus === 'EXPIRED' || order.paymentStatus === 'CANCELLED') {
    return [received, { label: order.paymentStatus === 'EXPIRED' ? 'Vencido' : 'Anulado', state: 'warning', stateLabel: 'Pedido detenido' }];
  }
  const paid = order.paymentStatus === 'CONFIRMED';
  const dispatched = order.orderStatus === 'DISPATCHED';
  const step = (label: string, done: boolean, current: boolean): StatusTimelineStep => ({
    label,
    state: done ? 'done' : current ? 'current' : 'pending',
    stateLabel: done ? 'Completado' : current ? 'En curso' : 'Pendiente',
  });
  const payment: StatusTimelineStep =
    order.paymentStatus === 'REJECTED'
      ? { label: 'Pago', caption: 'Revisar', state: 'warning', stateLabel: 'Con un problema' }
      : step('Pago', paid, !paid);
  return [
    received,
    payment,
    step('Preparación', paid && dispatched, paid && !dispatched),
    step(order.fulfillment.type === 'PICKUP' ? 'Entrega en sucursal' : 'Envío', dispatched, false),
  ];
}
