import type { BackupHealth, BackupStatus } from './settings-contracts';

/** A successful backup older than this is stale: the daily one is missing. */
export const BACKUP_STALE_HOURS = 26;
/** A backup still `RUNNING` after this long is considered dead. */
export const BACKUP_RUNNING_GIVE_UP_HOURS = 2;
/** The most recent successful backups that retention never expires. */
export const BACKUP_KEEP_MIN = 7;
export const BACKUP_LIST_LIMIT = 60;

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/**
 * `ATTENTION` when the last successful backup is older than 26 h or the last finished one failed; `NONE` when there is no successful
 * one and nothing failed; `OK` otherwise. `lastFinished` is the most recent backup that is not running.
 */
export function backupHealth(lastSucceeded: { finishedAt: Date | null } | null, lastFinished: { status: BackupStatus } | null, now: Date): BackupHealth {
  if (lastFinished?.status === 'FAILED') return 'ATTENTION';
  if (!lastSucceeded?.finishedAt) return 'NONE';
  return now.getTime() - lastSucceeded.finishedAt.getTime() > BACKUP_STALE_HOURS * HOUR_MS ? 'ATTENTION' : 'OK';
}

export interface ExpirableBackup {
  id: string;
  status: BackupStatus;
  startedAt: Date;
}

/** The successful backups retention expires: older than `retentionDays`, never the `keepMin` most recent successful ones. */
export function backupsToExpire<T extends ExpirableBackup>(rows: readonly T[], now: Date, retentionDays: number, keepMin = BACKUP_KEEP_MIN): T[] {
  const succeeded = rows.filter((row) => row.status === 'SUCCEEDED').sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  const cutoff = now.getTime() - retentionDays * DAY_MS;
  return succeeded.slice(keepMin).filter((row) => row.startedAt.getTime() < cutoff);
}
