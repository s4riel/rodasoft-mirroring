import { Injectable } from '@nestjs/common';
import type { Backup, Prisma } from '@prisma/client';
import { BACKUP_LIST_LIMIT, BACKUP_RUNNING_GIVE_UP_HOURS, backupHealth, type BackupDownload, type BackupsSummary, type BackupView } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { Readable } from 'node:stream';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { OutboxService } from '../../../common/outbox/outbox.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { settingsErrors } from '../settings.errors';
import { BACKUP_LINK_TTL_SECONDS, BackupStorage } from './backup-storage';

const HOUR_MS = 3_600_000;

/**
 * Settings › Datos › Respaldos (HU-CFG-07). A backup is a full `pg_dump` of the shared database, so `backups` is a PLATFORM table: it is
 * read with `prisma` directly, not `prisma.tenant`, because the file covers every company. The worker writes the dumps; this service
 * lists them, asks for a manual one (through the outbox) and hands out the download. `storageKey` never leaves it.
 */
@Injectable()
export class BackupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly storage: BackupStorage,
  ) {}

  async summary(now = new Date()): Promise<BackupsSummary> {
    const [rows, lastSucceeded, lastFinished, running] = await Promise.all([
      this.prisma.backup.findMany({ orderBy: { startedAt: 'desc' }, take: BACKUP_LIST_LIMIT }),
      this.prisma.backup.findFirst({ where: { status: 'SUCCEEDED' }, orderBy: { finishedAt: 'desc' } }),
      this.prisma.backup.findFirst({ where: { status: { in: ['SUCCEEDED', 'FAILED'] } }, orderBy: { finishedAt: 'desc' } }),
      this.prisma.backup.count({ where: { status: 'RUNNING', startedAt: { gt: new Date(now.getTime() - BACKUP_RUNNING_GIVE_UP_HOURS * HOUR_MS) } } }),
    ]);
    const names = await this.requesters([...rows, ...(lastSucceeded ? [lastSucceeded] : [])]);
    return {
      lastSucceeded: lastSucceeded ? this.present(lastSucceeded, names) : null,
      health: backupHealth(lastSucceeded, lastFinished, now),
      running: running > 0,
      items: rows.map((row) => this.present(row, names)),
    };
  }

  /** Creates the `RUNNING` row and queues the job. One at a time: a backup that started less than 2 hours ago and has not ended blocks the next. */
  async run(now = new Date()): Promise<BackupView> {
    const cutoff = new Date(now.getTime() - BACKUP_RUNNING_GIVE_UP_HOURS * HOUR_MS);
    const userId = this.cls.get('userId') ?? null;
    const companyId = this.cls.get('companyId') ?? null;
    const row = await this.prisma.$transaction(
      async (tx) => {
        // serializes two clicks at once: the advisory lock is held until the transaction ends
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('backups.run'))`;
        if ((await tx.backup.count({ where: { status: 'RUNNING', startedAt: { gt: cutoff } } })) > 0) throw settingsErrors.backupRunning();
        const created = await tx.backup.create({ data: { status: 'RUNNING', trigger: 'MANUAL', startedAt: now, requestedById: userId, requestedByCompanyId: companyId } });
        await this.outbox.publish('settings.backup-run', { backupId: created.id }, { tx, companyId });
        await this.audit.log({ action: 'settings.backup.run', entity: 'Backup', entityId: created.id, after: { trigger: 'MANUAL' } }, tx as Prisma.TransactionClient);
        return created;
      },
      { timeout: 15_000 },
    );
    return this.present(row, await this.requesters([row]));
  }

  /** A 5-minute link to the file. Audited: the file holds the data of every company. */
  async download(id: string, now = new Date()): Promise<BackupDownload> {
    const row = await this.available(id);
    const fileName = (row.storageKey as string).split('/').pop() as string;
    const url = this.storage.isLocal ? `settings/backups/${row.id}/file` : await this.storage.presign(row.storageKey as string, fileName);
    // with the local driver the file endpoint is the one that hands the bytes out, and it audits itself
    if (!this.storage.isLocal) await this.audited(row);
    return { url, expiresAt: new Date(now.getTime() + BACKUP_LINK_TTL_SECONDS * 1000).toISOString() };
  }

  /** The file itself, for the local driver (development): the API streams it. */
  async file(id: string): Promise<{ stream: Readable; size: number; fileName: string }> {
    const row = await this.available(id);
    const found = await this.storage.stream(row.storageKey as string);
    if (!found) throw settingsErrors.backupNotAvailable();
    await this.audited(row);
    return { ...found, fileName: (row.storageKey as string).split('/').pop() as string };
  }

  private async audited(row: Backup): Promise<void> {
    await this.audit.log({ action: 'settings.backup.download', entity: 'Backup', entityId: row.id, after: { sizeBytes: row.sizeBytes === null ? null : Number(row.sizeBytes) } });
  }

  private async available(id: string): Promise<Backup> {
    const row = await this.prisma.backup.findUnique({ where: { id } });
    if (!row || row.status !== 'SUCCEEDED' || !row.storageKey) throw settingsErrors.backupNotAvailable();
    return row;
  }

  private async requesters(rows: Backup[]): Promise<Map<string, string>> {
    const ids = [...new Set(rows.map((row) => row.requestedById).filter((id): id is string => !!id))];
    if (ids.length === 0) return new Map();
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
    return new Map(users.map((user) => [user.id, user.name]));
  }

  private present(row: Backup, names: Map<string, string>): BackupView {
    return {
      id: row.id,
      status: row.status,
      trigger: row.trigger,
      startedAt: row.startedAt.toISOString(),
      finishedAt: row.finishedAt?.toISOString() ?? null,
      sizeBytes: row.sizeBytes === null ? null : Number(row.sizeBytes),
      error: row.error,
      requestedBy: row.requestedById ? (names.get(row.requestedById) ?? null) : null,
    };
  }
}
