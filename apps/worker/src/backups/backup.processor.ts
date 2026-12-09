import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job, Queue } from 'bullmq';
import { QUEUE } from '../common/queues';
import type { WorkerEnv } from '../config/env';
import { BackupRunner } from './backup-runner';

interface BackupJob {
  outboxId?: string;
  companyId: string | null;
  payload?: { backupId?: string };
}

/**
 * Backups (HU-CFG-07), one at a time. The daily one is a BullMQ job scheduler (`BACKUP_CRON`, La Paz time; none when
 * `BACKUP_ENABLED=false`); a manual one arrives from the outbox with the id of the row the API created. A failure is written into the
 * row and, when `BACKUP_ALERT_EMAIL` is set, sent by e-mail through the system transport. The job itself completes: no retries.
 */
@Processor(QUEUE.backups, { concurrency: 1 })
export class BackupProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(BackupProcessor.name);

  constructor(
    @InjectQueue(QUEUE.backups) private readonly queue: Queue,
    @InjectQueue(QUEUE.mail) private readonly mail: Queue,
    private readonly runner: BackupRunner,
    private readonly config: ConfigService<WorkerEnv, true>,
  ) {
    super();
  }

  async onModuleInit() {
    const interrupted = await this.runner.failInterrupted();
    if (interrupted > 0) this.logger.warn(`${interrupted} interrupted backup(s) marked as failed`);
    if (!this.config.get('BACKUP_ENABLED')) {
      // a scheduler left by an earlier run must not keep firing
      await this.queue.removeJobScheduler('backup-daily');
      this.logger.log('Scheduled backups are disabled (BACKUP_ENABLED=false)');
      return;
    }
    await this.queue.upsertJobScheduler('backup-daily', { pattern: this.config.get('BACKUP_CRON'), tz: 'America/La_Paz' }, { name: 'backup.scheduled', opts: { attempts: 1 } });
  }

  async process(job: Job<BackupJob>) {
    if (job.name !== 'backup.scheduled' && job.name !== 'settings.backup-run') {
      this.logger.warn(`Unknown backup job: ${job.name}`);
      return undefined;
    }
    const outcome = await this.runner.run(job.name === 'settings.backup-run' ? (job.data.payload?.backupId ?? null) : null);
    if (outcome.status === 'FAILED') await this.alert(outcome.error);
    return outcome.status;
  }

  private async alert(error: string) {
    const to = this.config.get('BACKUP_ALERT_EMAIL');
    if (!to) return;
    try {
      await this.mail.add('backup.failed', { outboxId: null, companyId: null, payload: { email: to, error } }, { attempts: 3, backoff: { type: 'exponential', delay: 30_000 }, removeOnComplete: true });
    } catch (err) {
      this.logger.warn(`Could not queue the backup alert: ${(err as Error).message}`);
    }
  }
}
