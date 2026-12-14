import type { BackupHealth, BackupStatus, BackupTrigger } from '@rodasoft/domain';
import type { Status } from '@rodasoft/ui';

export const BACKUP_STATUS: Record<BackupStatus, { status: Status; label: string }> = {
  RUNNING: { status: 'info', label: 'En curso' },
  SUCCEEDED: { status: 'success', label: 'Exitoso' },
  FAILED: { status: 'danger', label: 'Falló' },
  EXPIRED: { status: 'idle', label: 'Vencido' },
};

export const BACKUP_TRIGGER: Record<BackupTrigger, string> = { SCHEDULED: 'Automático', MANUAL: 'Manual' };

/** Why the featured card asks for attention. */
export const BACKUP_HEALTH_REASON: Record<BackupHealth, string> = {
  OK: '',
  NONE: 'Todavía no hay ningún respaldo exitoso.',
  ATTENTION: 'El último respaldo exitoso tiene más de 26 horas o el último intento falló. Revisa el estado o respalda ahora.',
};

/** A size in bytes as `4,0 KB`, `12,3 MB`, `1,2 GB`. */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const text = unit === 0 ? String(value) : new Intl.NumberFormat('es-BO', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
  return `${text} ${units[unit]}`;
}

/** "hace 5 min", "hace 3 h", "hace 2 días". */
export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '—';
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return 'hace un momento';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `hace ${hours} h`;
  return `hace ${Math.floor(hours / 24)} días`;
}

/** The name of the file the user saves: `rodasoft-20261209-0305.dump` (La Paz clock). */
export function backupFileName(startedAt: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(startedAt));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
  return `rodasoft-${get('year')}${get('month')}${get('day')}-${get('hour')}${get('minute')}.dump`;
}
