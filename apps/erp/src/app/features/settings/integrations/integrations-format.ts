import type { IntegrationsSummary, MailProvider, MailResultStatus } from '@rodasoft/domain';
import type { Status } from '@rodasoft/ui';

/** An ISO instant as `dd/mm/aaaa hh:mm` in the business timezone. */
export function formatMoment(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
}

export const MAIL_PROVIDER_LABELS: Record<MailProvider, string> = { SMTP: 'Servidor SMTP', RESEND: 'Resend (API HTTP)' };

export const RESULT_LABELS: Record<MailResultStatus, { status: Status; label: string }> = {
  PENDING: { status: 'info', label: 'Enviando…' },
  OK: { status: 'success', label: 'Correcto' },
  FAILED: { status: 'danger', label: 'Falló' },
};

export interface CardState {
  status: Status;
  label: string;
}

/** The state of the e-mail card: the company's own configuration with its last results, or the system fallback. */
export function mailState(mail: IntegrationsSummary['mail']): CardState {
  if (!mail.enabled) return { status: 'info', label: 'Configuración del sistema' };
  if (mail.lastDelivery?.status === 'FAILED' || mail.lastTest?.status === 'FAILED') return { status: 'danger', label: 'Requiere atención' };
  if (mail.lastTest?.status === 'OK') return { status: 'success', label: 'Configurado' };
  return { status: 'warning', label: 'Sin probar' };
}

const CONNECTION: Record<string, CardState> = {
  ONLINE: { status: 'success', label: 'En línea' },
  OFFLINE: { status: 'danger', label: 'Sin conexión' },
  UNKNOWN: { status: 'idle', label: 'Sin verificar' },
};

export const connectionState = (status: string): CardState => CONNECTION[status] ?? CONNECTION['UNKNOWN'];

/** The state of the SIAT card: the worst of its signature and connection. */
export function siatState(siat: IntegrationsSummary['siat']): CardState {
  if (siat.signature.health === 'EXPIRED' || siat.credentials.tokenHealth === 'EXPIRED' || siat.connection.status === 'OFFLINE') return { status: 'danger', label: 'Requiere atención' };
  if (!siat.signature.present || siat.signature.health === 'EXPIRING' || siat.credentials.tokenHealth === 'EXPIRING') return { status: 'warning', label: 'Pendiente' };
  return { status: 'success', label: siat.environment === 'PRODUCTION' ? 'En producción' : 'En pruebas' };
}

const ERROR_TEXTS: Record<string, string> = {
  NO_RESPONSE: 'El servicio de correo no respondió.',
  MAIL_HOST_NOT_ALLOWED: 'El servidor de correo apunta a una dirección privada o local, así que no se usa.',
  NO_ACTIVE_CONFIGURATION: 'No hay una configuración de correo activa.',
};

/** The error of a test or a delivery: our own codes in Spanish, the provider's message as it came (it says what to fix). */
export const mailErrorText = (error: string | null | undefined): string => (error ? (ERROR_TEXTS[error] ?? `Detalle del servidor: ${error}`) : '');
