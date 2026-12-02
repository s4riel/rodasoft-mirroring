import type { ApiProblem } from '@rodasoft/domain';
import { messageFor } from '../../core/api-error';

/** The message of an API error for the accounting screens (the shared Spanish messages, or the server's text). */
export function accountingMessage(problem: Pick<ApiProblem, 'code' | 'message'>): string {
  return messageFor(problem.code) ?? problem.message;
}

/** `YYYY-MM-DD` as the Bolivian `dd/mm/aaaa`. */
export function formatDay(day: string | null | undefined): string {
  if (!day) return '—';
  const [year, month, date] = day.slice(0, 10).split('-');
  return `${date}/${month}/${year}`;
}

/** An ISO instant as `dd/mm/aaaa` in the business timezone. */
export function formatInstant(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('es-BO', { timeZone: 'America/La_Paz', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso));
}

const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

/** `2026-03` as "Marzo 2026". */
export function periodLabel(period: string): string {
  const [year, month] = period.split('-');
  return `${MONTHS[Number(month) - 1] ?? month} ${year}`;
}

/** The exchange rate with its decimal comma (`6,9600`). */
export function formatRate(rate: string): string {
  return rate.replace('.', ',');
}

/** Today in the business timezone as `YYYY-MM-DD`. */
export function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date());
}

const IMPORT_ERRORS: Record<string, string> = {
  ACCOUNT_CODE_INVALID: 'El código no respeta la máscara del plan.',
  ACCOUNT_LEVEL_EXCEEDED: 'El código tiene más niveles de los que admite el plan.',
  ACCOUNT_CODE_DUPLICATED_IN_FILE: 'El código está repetido en el archivo.',
  ACCOUNT_PARENT_NOT_FOUND: 'No existe la cuenta superior de este código.',
  ACCOUNT_NAME_REQUIRED: 'Falta el nombre.',
  ACCOUNT_NAME_TOO_LONG: 'El nombre es demasiado largo.',
  ACCOUNT_TYPE_UNKNOWN: 'El tipo no es válido.',
  ACCOUNT_TYPE_MISMATCH: 'El tipo no coincide con el de su cuenta superior.',
  ACCOUNT_NATURE_INVALID: 'La naturaleza debe ser Deudora o Acreedora.',
  ACCOUNT_CURRENCY_INVALID: 'La moneda debe ser BOB o USD.',
  ACCOUNT_FLAG_INVALID: 'Escribe Sí o No.',
  ACCOUNT_CASH_FLOW_INVALID: 'El flujo de efectivo no es válido.',
  ACCOUNT_STATUS_INVALID: 'El estado debe ser Activa o Inactiva.',
  ACCOUNT_PARENT_INACTIVE: 'Una cuenta activa no puede depender de una cuenta inactiva.',
};

/** What a row error of the chart import says, in Spanish. */
export function importErrorText(code: string): string {
  return IMPORT_ERRORS[code] ?? code;
}

const IMPORT_FIELDS: Record<string, string> = {
  code: 'Código',
  name: 'Nombre',
  type: 'Tipo',
  nature: 'Naturaleza',
  currency: 'Moneda',
  requiresParty: 'Exige tercero',
  requiresCostCenter: 'Exige centro de costo',
  cashFlowClass: 'Flujo de efectivo',
  status: 'Estado',
};

/** The column of the file a row error belongs to. */
export function importFieldLabel(field: string): string {
  return IMPORT_FIELDS[field] ?? field;
}
