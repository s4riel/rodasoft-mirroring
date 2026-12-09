/**
 * Integration test of the backups of the worker (HU-CFG-07) against the real Postgres, with a fake `pg_dump` and a local folder: the daily
 * schedule, a manual run, a failure with its alert, the recovery of an interrupted run and the retention.
 */
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { PrismaService } from '../common/prisma.service';
import { BackupRunner, backupKey } from './backup-runner';
import { BackupProcessor } from './backup.processor';
import { LocalBackupStore } from './backup-store';

const prisma = new PrismaClient();

/**
 * `backups` is one table for the whole platform and the specs of the API and the worker both empty it: they take turns through a lock file
 * (jest runs them in parallel processes against the same database).
 */
const LOCK_FILE = join(tmpdir(), 'rodasoft-backups-spec.lock');
async function takeLock(): Promise<void> {
  for (let waited = 0; ; waited += 100) {
    try {
      closeSync(openSync(LOCK_FILE, 'wx'));
      return;
    } catch {
      // a lock left by a crashed run goes stale after 3 minutes
      try {
        if (Date.now() - statSync(LOCK_FILE).mtimeMs > 180_000) rmSync(LOCK_FILE, { force: true });
      } catch {
        // released meanwhile
      }
      if (waited > 120_000) throw new Error('The backups spec lock was never released');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}
const releaseLock = () => rmSync(LOCK_FILE, { force: true });
const dir = mkdtempSync(join(tmpdir(), 'rodasoft-backup-int-'));
const fake = join(dir, 'fake-pg-dump.js');
writeFileSync(fake, `const exit = (process.argv.find((a) => a.startsWith('--exit=')) ?? '--exit=0').slice(7); process.stdout.write('PGDMP-' + 'x'.repeat(2000)); process.stdout.end(() => process.exit(Number(exit)));`);
const dumpCommand = (exit = 0) => 'node "' + fake + '" --exit=' + exit;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

const settings: Record<string, unknown> = {};
const config = { get: (key: string) => settings[key] } as unknown as ConfigService<never, true>;
const runner = () => new BackupRunner(prisma as unknown as PrismaService, config as never).useStore(new LocalBackupStore(join(dir, 'bucket')));

function fakeQueue() {
  const calls = { schedulers: [] as { id: string; repeat: unknown; template: unknown }[], removed: [] as string[], added: [] as { name: string; data: unknown }[] };
  const queue = {
    upsertJobScheduler: async (id: string, repeat: unknown, template: unknown) => void calls.schedulers.push({ id, repeat, template }),
    removeJobScheduler: async (id: string) => void calls.removed.push(id),
    add: async (name: string, data: unknown) => void calls.added.push({ name, data }),
  };
  return { queue, calls };
}

function processor(over: Record<string, unknown> = {}) {
  Object.assign(settings, over);
  const backups = fakeQueue();
  const mail = fakeQueue();
  const instance = new BackupProcessor(backups.queue as never, mail.queue as never, runner(), config as never);
  return { instance, backups, mail };
}

/** A backup row that already exists, with its file in the bucket when it succeeded. */
async function seed(status: 'SUCCEEDED' | 'RUNNING' | 'FAILED', daysAgo: number, hoursAgo = 0) {
  const startedAt = new Date(Date.now() - daysAgo * DAY_MS - hoursAgo * HOUR_MS);
  const storageKey = status === 'SUCCEEDED' ? `backups/seed-${startedAt.getTime()}.dump` : null;
  if (storageKey) {
    const path = join(dir, 'bucket', storageKey);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, 'old');
  }
  return prisma.backup.create({ data: { status, trigger: 'SCHEDULED', startedAt, finishedAt: status === 'RUNNING' ? null : startedAt, storageKey, sizeBytes: storageKey ? 3n : null } });
}

describe('Backups in the worker (integration, real Postgres)', () => {
  beforeAll(async () => {
    await takeLock();
    // the test database may hold backups of another spec: this one starts from none
    await prisma.backup.deleteMany({});
  }, 200_000);
  beforeEach(() => {
    for (const key of Object.keys(settings)) delete settings[key];
    Object.assign(settings, { BACKUP_PG_DUMP_CMD: dumpCommand(), DATABASE_URL: 'postgresql://u:p@localhost:5432/x?schema=public', BACKUP_DATABASE_URL: '', BACKUP_RETENTION_DAYS: 30, BACKUP_ENABLED: true, BACKUP_CRON: '0 3 * * *', BACKUP_ALERT_EMAIL: '' });
  });
  afterEach(async () => {
    await prisma.backup.deleteMany({});
  });
  afterAll(async () => {
    rmSync(dir, { recursive: true, force: true });
    releaseLock();
    await prisma.$disconnect();
  });

  it('names the file with the clock of La Paz', () => {
    expect(backupKey(new Date('2026-12-09T07:05:00Z'), '01a255f0-f660-70f3-b8ce-20c09d2f3e9d')).toBe('backups/rodasoft-20261209-0305-9d2f3e9d.dump');
    // two backups of the same minute never share a file
    expect(backupKey(new Date('2026-12-09T07:05:00Z'), 'aaaaaaaa-0000-0000-0000-000000000001')).not.toBe(backupKey(new Date('2026-12-09T07:05:30Z'), 'aaaaaaaa-0000-0000-0000-000000000002'));
  });

  it('schedules the daily backup at BACKUP_CRON in La Paz time', async () => {
    const { instance, backups } = processor({ BACKUP_CRON: '30 2 * * *' });
    await instance.onModuleInit();
    expect(backups.calls.schedulers).toEqual([{ id: 'backup-daily', repeat: { pattern: '30 2 * * *', tz: 'America/La_Paz' }, template: { name: 'backup.scheduled', opts: { attempts: 1 } } }]);
  });

  it('with BACKUP_ENABLED=false schedules nothing and removes a scheduler left behind', async () => {
    const { instance, backups } = processor({ BACKUP_ENABLED: false });
    await instance.onModuleInit();
    expect(backups.calls.schedulers).toEqual([]);
    expect(backups.calls.removed).toEqual(['backup-daily']);
  });

  it('a scheduled run writes its own SUCCEEDED row with size and sha256, and the file in the bucket', async () => {
    const { instance } = processor();
    await expect(instance.process({ name: 'backup.scheduled', data: { companyId: null } } as never)).resolves.toBe('SUCCEEDED');
    const rows = await prisma.backup.findMany();
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row).toMatchObject({ status: 'SUCCEEDED', trigger: 'SCHEDULED', error: null });
    const file = readFileSync(join(dir, 'bucket', row.storageKey as string));
    expect(Number(row.sizeBytes)).toBe(file.length);
    expect(row.sha256).toBe(createHash('sha256').update(file).digest('hex'));
    expect(row.finishedAt).not.toBeNull();
  });

  it('a manual job fills the row the API created instead of making another', async () => {
    const created = await prisma.backup.create({ data: { status: 'RUNNING', trigger: 'MANUAL' } });
    const { instance } = processor();
    await instance.process({ name: 'settings.backup-run', data: { companyId: 'c', payload: { backupId: created.id } } } as never);
    const rows = await prisma.backup.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: created.id, status: 'SUCCEEDED', trigger: 'MANUAL' });
  });

  it('a failed dump writes FAILED with the message, keeps no file and alerts BACKUP_ALERT_EMAIL through the system mail transport', async () => {
    const { instance, mail } = processor({ BACKUP_ALERT_EMAIL: 'ops@rodalaser.test', BACKUP_PG_DUMP_CMD: dumpCommand(2) });
    await expect(instance.process({ name: 'backup.scheduled', data: { companyId: null } } as never)).resolves.toBe('FAILED');
    const row = (await prisma.backup.findMany())[0]!;
    expect(row).toMatchObject({ status: 'FAILED', storageKey: null, sha256: null });
    expect(row.error).toContain('exited with code 2');
    expect(mail.calls.added).toEqual([{ name: 'backup.failed', data: { outboxId: null, companyId: null, payload: { email: 'ops@rodalaser.test', error: row.error } } }]);
  });

  it('a failed dump sends no e-mail when BACKUP_ALERT_EMAIL is empty', async () => {
    const { instance, mail } = processor({ BACKUP_PG_DUMP_CMD: dumpCommand(2) });
    await instance.process({ name: 'backup.scheduled', data: { companyId: null } } as never);
    expect(mail.calls.added).toEqual([]);
  });

  it('at start marks as failed the backups left RUNNING for over 2 hours, and only those', async () => {
    const stale = await seed('RUNNING', 0, 3);
    const fresh = await seed('RUNNING', 0, 1);
    const { instance } = processor();
    await instance.onModuleInit();
    expect(await prisma.backup.findUniqueOrThrow({ where: { id: stale.id } })).toMatchObject({ status: 'FAILED', error: 'Interrumpido' });
    expect((await prisma.backup.findUniqueOrThrow({ where: { id: fresh.id } })).status).toBe('RUNNING');
  });

  describe('retention', () => {
    it('expires the successful backups older than the retention and deletes their file, but always keeps the latest 7', async () => {
      const old = [];
      for (let i = 0; i < 10; i++) old.push(await seed('SUCCEEDED', 40 + i));
      const expiring = await runner().applyRetention(new Date());
      expect(expiring).toBe(3);
      const rows = await prisma.backup.findMany({ orderBy: { startedAt: 'desc' } });
      expect(rows.filter((r) => r.status === 'SUCCEEDED')).toHaveLength(7);
      const expired = rows.filter((r) => r.status === 'EXPIRED');
      expect(expired).toHaveLength(3);
      for (const row of expired) expect(existsSync(join(dir, 'bucket', row.storageKey as string))).toBe(false);
      for (const row of rows.filter((r) => r.status === 'SUCCEEDED')) expect(existsSync(join(dir, 'bucket', row.storageKey as string))).toBe(true);
    });

    it('a recent backup is never expired, and a new successful run applies the retention', async () => {
      for (let i = 0; i < 9; i++) await seed('SUCCEEDED', 45 + i);
      const { instance } = processor();
      await instance.process({ name: 'backup.scheduled', data: { companyId: null } } as never);
      const rows = await prisma.backup.findMany();
      // the new one plus the 6 newest old ones stay: 7 successful; the 3 oldest expire
      expect(rows.filter((r) => r.status === 'SUCCEEDED')).toHaveLength(7);
      expect(rows.filter((r) => r.status === 'EXPIRED')).toHaveLength(3);
    });
  });
});
