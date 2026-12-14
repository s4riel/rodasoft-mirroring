import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BACKUP_KEEP_MIN, BACKUP_RUNNING_GIVE_UP_HOURS, backupsToExpire } from '@rodasoft/domain';
import { PrismaService } from '../common/prisma.service';
import type { WorkerEnv } from '../config/env';
import { BackupDumpError, dumpToStore, redact } from './backup-dump';
import { LocalBackupStore, S3BackupStore, type BackupStore } from './backup-store';

const HOUR_MS = 3_600_000;

/** `backups/rodasoft-YYYYMMDD-HHmm-<id>.dump`, with the clock of La Paz (UTC-4, no daylight saving). The id keeps two backups of the same minute apart. */
export function backupKey(now: Date, id: string): string {
  const local = new Date(now.getTime() - 4 * HOUR_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `backups/rodasoft-${local.getUTCFullYear()}${pad(local.getUTCMonth() + 1)}${pad(local.getUTCDate())}-${pad(local.getUTCHours())}${pad(local.getUTCMinutes())}-${id.replace(/-/g, '').slice(-8)}.dump`;
}

export type BackupOutcome = { status: 'SUCCEEDED'; backupId: string } | { status: 'FAILED'; backupId: string; error: string };

/**
 * Takes one backup (HU-CFG-07): `pg_dump` of the whole shared database streamed to the bucket, the row of `backups` updated with size and
 * sha256, then the retention of the old ones. `backups` is a platform table (one dump covers every company), read with no tenant filter.
 */
@Injectable()
export class BackupRunner {
  private readonly logger = new Logger(BackupRunner.name);
  private store?: BackupStore;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<WorkerEnv, true>,
  ) {}

  /** Tests write into a store of their own. */
  useStore(store: BackupStore): this {
    this.store = store;
    return this;
  }

  /** A scheduled backup makes its own row; a manual one (`backupId`) uses the row the API created. */
  async run(backupId: string | null, now = new Date()): Promise<BackupOutcome> {
    const id = backupId ?? (await this.prisma.backup.create({ data: { status: 'RUNNING', trigger: 'SCHEDULED', startedAt: now } })).id;
    const key = backupKey(now, id);
    let stored = false;
    const url = this.config.get('BACKUP_DATABASE_URL') || this.config.get('DATABASE_URL');
    try {
      const { sizeBytes, sha256 } = await dumpToStore({ command: this.config.get('BACKUP_PG_DUMP_CMD'), databaseUrl: url, store: this.storage(), key });
      stored = true;
      await this.prisma.backup.update({ where: { id }, data: { status: 'SUCCEEDED', finishedAt: new Date(), sizeBytes: BigInt(sizeBytes), sha256, storageKey: key, error: null } });
      this.logger.log(`Backup ${id} done: ${sizeBytes} bytes`);
      await this.applyRetention(now).catch((error: unknown) => this.logger.warn(`Retention failed: ${(error as Error).message}`));
      return { status: 'SUCCEEDED', backupId: id };
    } catch (error) {
      const message = error instanceof BackupDumpError ? error.message : redact((error as Error).message, url);
      // the file exists but the row could not say so: nothing would ever point to it
      if (stored) await this.storage().remove(key).catch(() => undefined);
      await this.prisma.backup.update({ where: { id }, data: { status: 'FAILED', finishedAt: new Date(), error: message } }).catch((err: unknown) => this.logger.error(`Could not mark backup ${id} as failed: ${(err as Error).message}`));
      this.logger.error(`Backup ${id} failed: ${message}`);
      return { status: 'FAILED', backupId: id, error: message };
    }
  }

  /** Successful backups older than `BACKUP_RETENTION_DAYS` lose their file and become `EXPIRED`; the latest 7 successful ones always stay. */
  async applyRetention(now = new Date()): Promise<number> {
    const rows = await this.prisma.backup.findMany({ where: { status: 'SUCCEEDED' }, select: { id: true, status: true, startedAt: true, storageKey: true } });
    const expiring = backupsToExpire(rows, now, this.config.get('BACKUP_RETENTION_DAYS'), BACKUP_KEEP_MIN);
    for (const row of expiring) {
      if (row.storageKey) await this.storage().remove(row.storageKey);
      await this.prisma.backup.update({ where: { id: row.id }, data: { status: 'EXPIRED' } });
    }
    return expiring.length;
  }

  /** At start: a backup left `RUNNING` for over 2 hours died with its process. */
  async failInterrupted(now = new Date()): Promise<number> {
    const result = await this.prisma.backup.updateMany({ where: { status: 'RUNNING', startedAt: { lt: new Date(now.getTime() - BACKUP_RUNNING_GIVE_UP_HOURS * HOUR_MS) } }, data: { status: 'FAILED', finishedAt: now, error: 'Interrumpido' } });
    return result.count;
  }

  private storage(): BackupStore {
    this.store ??=
      this.config.get('BACKUP_STORAGE') === 's3'
        ? new S3BackupStore({
            endpoint: this.config.get('BACKUP_S3_ENDPOINT'),
            region: this.config.get('BACKUP_S3_REGION'),
            bucket: this.config.get('BACKUP_S3_BUCKET'),
            accessKeyId: this.config.get('BACKUP_S3_ACCESS_KEY_ID'),
            secretAccessKey: this.config.get('BACKUP_S3_SECRET_ACCESS_KEY'),
          })
        : new LocalBackupStore(this.config.get('BACKUP_LOCAL_DIR'));
    return this.store;
  }
}
