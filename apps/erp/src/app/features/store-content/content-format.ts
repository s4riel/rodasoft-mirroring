import type { ApiProblem } from '@rodasoft/domain';
import { messageFor } from '../../core/api-error';

const MESSAGES: Readonly<Record<string, string>> = {
  DUPLICATE_SLUG: 'Otra novedad ya usa esa dirección. Cambia la dirección de la página.',
  INVALID_SLUG: 'La dirección necesita letras o números.',
  INVALID_DATE_RANGE: 'La fecha final debe ser posterior a la inicial.',
  INCOMPLETE_COORDINATES: 'Escribe la latitud y la longitud, o deja las dos vacías.',
  INVALID_COORDINATES: 'Las coordenadas están fuera de rango.',
  FILE_TOO_LARGE: 'La imagen pesa más de 5 MB.',
  UNSUPPORTED_FILE_TYPE: 'Usa una imagen JPG, PNG o WebP.',
};

export const contentMessage = (problem: Pick<ApiProblem, 'code' | 'message'>): string =>
  MESSAGES[problem.code] ?? messageFor(problem.code) ?? problem.message;

/** `YYYY-MM-DD` of an instant in Bolivia, for a date input. */
export const laPazDay = (instant: string | null): string =>
  instant ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date(instant)) : '';

/** A date input back to an instant: the start or the end of that day in Bolivia (UTC-4, no daylight saving). */
export const dayStart = (day: string): string | null => (day ? `${day}T00:00:00-04:00` : null);
export const dayEnd = (day: string): string | null => (day ? `${day}T23:59:59-04:00` : null);

export const shownDay = (instant: string): string =>
  new Intl.DateTimeFormat('es-BO', {
    timeZone: 'America/La_Paz',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(instant));
