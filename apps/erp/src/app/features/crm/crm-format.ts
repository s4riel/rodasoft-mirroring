import type {
  ApiProblem,
  CreditStatus,
  CreditTermDescription,
  CrmActivityType,
  CustomerDiscountType,
  OpportunityLostReason,
  OpportunityMachineStage,
  SegmentRuleDescription,
  SegmentRules,
} from '@rodasoft/domain';
import type { SelectOption } from '@rodasoft/ui';
import { messageFor } from '../../core/api-error';

export const CRM_PAGE_SIZE = 25;

/** Messages that say it better for the CRM than the shared ones (the same code, another screen). */
const LOCAL_MESSAGES: Record<string, string> = {
  CUSTOMER_NOT_FOUND: 'El cliente ya no existe o no tienes acceso a él.',
  CUSTOMER_NIT_NOT_FOUND: 'El SIN no reconoce este NIT. Revísalo antes de guardar.',
  CUSTOMER_DOCUMENT_DUPLICATED: 'Ya existe un cliente con este documento.',
  CUSTOMER_SECTOR_NOT_FOUND: 'El sector elegido ya no existe.',
  CUSTOMER_SELLER_INVALID: 'El vendedor elegido no puede tener clientes asignados.',
  CUSTOMER_CREDIT_FORBIDDEN: 'Solo Gerencia puede cambiar el plazo de crédito y el descuento.',
  CUSTOMER_MODIFIED: 'Otro usuario modificó este cliente. Recarga para ver los cambios.',
  CUSTOMER_INACTIVE: 'El cliente está inactivo.',
  CONTACT_NOT_FOUND: 'El contacto ya no existe. Actualiza la lista.',
  CREDIT_TERM_INVALID: 'El plazo debe ser contado, de 1 a 365 días o una fecha futura.',
  CREDIT_UNTIL_PAST: 'La fecha límite debe ser posterior a hoy.',
  CREDIT_REASON_REQUIRED: 'Escribe el motivo del cambio.',
  OPPORTUNITY_NOT_FOUND: 'La oportunidad ya no existe o no tienes acceso a ella.',
  OPPORTUNITY_CLOSED: 'Una oportunidad ganada o perdida no se edita: reábrela primero.',
  OPPORTUNITY_MODIFIED: 'Otro usuario movió esta oportunidad. Se actualizó el tablero.',
  OPPORTUNITY_QUOTE_MISMATCH: 'La cotización no pertenece a este cliente.',
  QUOTE_NOT_FOUND: 'La cotización ya no existe.',
  OPPORTUNITY_LOST_REASON_REQUIRED: 'Elige el motivo por el que se perdió.',
  OPPORTUNITY_LOST_COMMENT_TOO_LONG: 'El comentario es demasiado largo.',
  OPPORTUNITY_DATE_INVALID: 'El cierre estimado debe ser una fecha válida desde hoy.',
  OPPORTUNITY_AMOUNT_INVALID: 'Escribe un valor estimado mayor que cero.',
  INVALID_TRANSITION: 'La oportunidad no puede pasar a esa etapa.',
  ACTIVITY_NOT_FOUND: 'La actividad ya no existe.',
  ACTIVITY_ALREADY_COMPLETED: 'Esta actividad ya se completó.',
  ACTIVITY_CONTACT_MISMATCH: 'El contacto no pertenece al cliente.',
  ACTIVITY_OPPORTUNITY_MISMATCH: 'La oportunidad no pertenece al cliente.',
  ACTIVITY_RESULT_REQUIRED: 'Escribe el resultado de la actividad.',
  ACTIVITY_DATE_INVALID: 'La fecha o la hora no son válidas.',
  SEGMENT_NOT_FOUND: 'El segmento ya no existe.',
  SEGMENT_RULES_INVALID: 'Revisa las reglas del segmento: necesita al menos una y valores válidos.',
  IMPORT_FILE_INVALID: 'El archivo no es un Excel (.xlsx) válido.',
  CUSTOMER_DOCUMENT_NOT_FOUND: 'El archivo ya no existe.',
  FILE_REQUIRED: 'Adjunta un archivo.',
  FILE_TOO_LARGE: 'El archivo supera el límite de tamaño.',
  UNSUPPORTED_FILE_TYPE: 'Tipo de archivo no aceptado.',
  INVALID_FILTER: 'Los filtros no son válidos.',
};

/** The Spanish message of an API problem of the CRM screens. */
export function crmMessage(problem: Pick<ApiProblem, 'code' | 'message'>): string {
  return LOCAL_MESSAGES[problem.code] ?? messageFor(problem.code) ?? problem.message;
}

// ── Dates and money ──

/** `YYYY-MM-DD` as the Bolivian `dd/mm/aaaa`. */
export function formatDay(day: string | null | undefined): string {
  if (!day) return '—';
  return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
}

/** The La Paz day and time of an ISO instant: `24/11/2026 10:30`. */
export function formatDateTime(iso: string): string {
  const local = new Date(new Date(iso).getTime() - 4 * 3_600_000);
  const day = local.toISOString().slice(0, 10);
  return `${formatDay(day)} ${local.toISOString().slice(11, 16)}`;
}

export function formatTime(iso: string): string {
  return new Date(new Date(iso).getTime() - 4 * 3_600_000).toISOString().slice(11, 16);
}

/** `Bs 1.234,50` from a decimal string. */
export function formatBs(amount: string | null | undefined): string {
  const value = Number(amount ?? 0);
  return `Bs ${value.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A Spanish weekday and day for the agenda: `lun 24`. */
export function weekdayLabel(day: string): string {
  const names = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  return `${names[new Date(`${day}T00:00:00Z`).getUTCDay()]} ${day.slice(8, 10)}`;
}

export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? (words[words.length - 1]?.[0] ?? '') : '')).toUpperCase();
}

// ── Labels ──

/** "Contado", "30 días" or "Hasta 30/11/2026". */
export function termText(term: CreditTermDescription): string {
  if (term.kind === 'CASH') return 'Contado';
  if (term.kind === 'DAYS') return `${term.days} días`;
  return `Hasta ${formatDay(term.day)}`;
}

export const CREDIT_STATUS_PILLS: Record<CreditStatus, { label: string; status: 'success' | 'danger' | 'idle' }> = {
  CASH: { label: 'Contado', status: 'idle' },
  UP_TO_DATE: { label: 'Al día', status: 'success' },
  OVERDUE: { label: 'Vencido', status: 'danger' },
};

export function discountText(discount: { type: CustomerDiscountType; value: string }): string {
  if (discount.type === 'PERCENT') return `${Number(discount.value).toLocaleString('es-BO')} %`;
  if (discount.type === 'AMOUNT') return `${formatBs(discount.value)} por venta`;
  return '—';
}

export const STAGE_LABEL: Record<OpportunityMachineStage, string> = {
  PROSPECT: 'Prospecto',
  QUOTED: 'Cotizado',
  NEGOTIATION: 'Negociación',
  WON: 'Ganada',
  LOST: 'Perdida',
};

export const STAGE_PILL: Record<OpportunityMachineStage, 'idle' | 'info' | 'warning' | 'success' | 'danger'> = {
  PROSPECT: 'idle',
  QUOTED: 'info',
  NEGOTIATION: 'warning',
  WON: 'success',
  LOST: 'danger',
};

export const LOST_REASON_LABEL: Record<OpportunityLostReason, string> = {
  PRICE: 'Precio',
  DELIVERY_TIME: 'Plazo de entrega',
  OTHER_BRAND: 'Eligió otra marca',
  OTHER: 'Otro',
};

export const ACTIVITY_LABEL: Record<CrmActivityType, string> = { CALL: 'Llamada', VISIT: 'Visita', WHATSAPP: 'WhatsApp', EMAIL: 'Correo' };
export const ACTIVITY_ICON: Record<CrmActivityType, 'phone' | 'location' | 'mail' | 'whatsapp'> = { CALL: 'phone', VISIT: 'location', WHATSAPP: 'whatsapp', EMAIL: 'mail' };

export const ACTIVITY_OPTIONS: SelectOption<CrmActivityType>[] = (Object.keys(ACTIVITY_LABEL) as CrmActivityType[]).map((value) => ({ value, label: ACTIVITY_LABEL[value] }));

export const CREDIT_STATUS_OPTIONS: SelectOption<CreditStatus>[] = [
  { value: 'UP_TO_DATE', label: 'Al día' },
  { value: 'OVERDUE', label: 'Vencido' },
  { value: 'CASH', label: 'Contado' },
];

/** The terms a list can be filtered by: cash, the days the company offers, and "Fecha personalizada". */
export function termOptions(days: readonly number[]): SelectOption<string>[] {
  return [{ value: 'CASH', label: 'Contado' }, ...days.map((value) => ({ value: String(value), label: `${value} días` })), { value: 'UNTIL', label: 'Fecha personalizada' }];
}

export function parseTerm(raw: string | null): string | null {
  return raw && /^(CASH|UNTIL|\d{1,3})$/.test(raw) ? raw : null;
}

export function parseCreditStatus(raw: string | null): CreditStatus | null {
  return raw === 'CASH' || raw === 'UP_TO_DATE' || raw === 'OVERDUE' ? raw : null;
}

/** The rules of a segment as the list shows them: "Sector Minería · Sin compra hace más de 60 días". */
export function describeRules(rules: SegmentRules, names: { sector: (id: string) => string; seller: (id: string) => string }): string {
  return segmentRuleTexts(rules, names).join(' · ') || 'Sin reglas';
}

export function segmentRuleTexts(rules: SegmentRules, names: { sector: (id: string) => string; seller: (id: string) => string }): string[] {
  const items: SegmentRuleDescription[] = [];
  if (rules.sectorId) items.push({ kind: 'SECTOR', sectorId: rules.sectorId });
  if (rules.lastPurchaseOverDays) items.push({ kind: 'LAST_PURCHASE_OVER_DAYS', days: rules.lastPurchaseOverDays });
  if (rules.minDiscountPercent) items.push({ kind: 'MIN_DISCOUNT', percent: rules.minDiscountPercent });
  if (rules.creditTerm) items.push({ kind: 'CREDIT_TERM', term: rules.creditTerm });
  if (rules.assignedUserId) items.push({ kind: 'SELLER', userId: rules.assignedUserId });
  return items.map((item) => {
    switch (item.kind) {
      case 'SECTOR':
        return `Sector ${names.sector(item.sectorId)}`;
      case 'LAST_PURCHASE_OVER_DAYS':
        return `Sin compra hace más de ${item.days} días`;
      case 'MIN_DISCOUNT':
        return `Descuento desde ${Number(item.percent).toLocaleString('es-BO')} %`;
      case 'CREDIT_TERM':
        return item.term.mode === 'CASH' ? 'Plazo contado' : item.term.mode === 'UNTIL' ? 'Plazo fecha personalizada' : `Plazo ${item.term.days} días`;
      case 'SELLER':
        return `Vendedor ${names.seller(item.userId)}`;
    }
  });
}

/** The `ISO 8601` instant of a La Paz day and time. */
export function laPazIso(day: string, time: string): string {
  return new Date(new Date(`${day}T${time}:00.000Z`).getTime() + 4 * 3_600_000).toISOString();
}

/** Today in La Paz as `YYYY-MM-DD`. */
export function todayLaPaz(): string {
  return new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
