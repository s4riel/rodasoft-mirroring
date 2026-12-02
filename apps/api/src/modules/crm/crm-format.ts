import type { CreditStatus, CreditTermDescription } from '@rodasoft/domain';

/** `YYYY-MM-DD` as the Bolivian `dd/mm/aaaa`. */
export const dayLabel = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;

/** The term as the exported files and the e-mails print it: "Contado", "30 días" or "Hasta 30/11/2026". */
export function termText(term: CreditTermDescription): string {
  if (term.kind === 'CASH') return 'Contado';
  if (term.kind === 'DAYS') return `${term.days} días`;
  return `Hasta ${dayLabel(term.day)}`;
}

export const CREDIT_STATUS_TEXT: Record<CreditStatus, string> = { CASH: 'Contado', UP_TO_DATE: 'Al día', OVERDUE: 'Vencido' };

/** A cell that would start a formula in a spreadsheet is written as text (names and notes are free text). */
export const safeText = (value: string | null | undefined): string => {
  const text = value ?? '';
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
};

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const CSV_TYPE = 'text/csv; charset=utf-8';

/** One CSV field: quoted when it holds a comma, a quote or a line break. */
export const csvField = (value: string): string => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** The day of a `@db.Date` column. */
export const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

/** The stage names as the exported files print them. */
export const STAGE_TEXT = { PROSPECT: 'Prospecto', QUOTED: 'Cotizado', NEGOTIATION: 'Negociación', WON: 'Ganada', LOST: 'Perdida' } as const;

export const ACTIVITY_TYPE_TEXT = { CALL: 'Llamada', VISIT: 'Visita', WHATSAPP: 'WhatsApp', EMAIL: 'Correo' } as const;
