/** Integration test of Settings › Datos › Respaldos (HU-CFG-07) against the real Postgres: the list, the manual run, the download and the Resumen row. */
import { closeSync, mkdirSync, openSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { codeOf, createSettingsFixture } from '../settings.int-fixture';

const fx = createSettingsFixture('cfg7');
const { state } = fx;
const as = () => fx.settings(state.admin);
const HOUR_MS = 3_600_000;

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

/** A finished backup row, with its file in the local folder when it succeeded. */
async function seed(status: 'SUCCEEDED' | 'FAILED' | 'EXPIRED' | 'RUNNING', hoursAgo: number, extra: Record<string, unknown> = {}) {
  const startedAt = new Date(Date.now() - hoursAgo * HOUR_MS);
  const storageKey = status === 'SUCCEEDED' ? `backups/rodasoft-${startedAt.getTime()}.dump` : null;
  if (storageKey) {
    const path = join(fx.backupsDir, storageKey);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, 'PGDMP-test');
  }
  return state.base.backup.create({
    data: { status, trigger: 'SCHEDULED', startedAt, finishedAt: status === 'RUNNING' ? null : startedAt, sizeBytes: status === 'SUCCEEDED' ? 4096n : null, storageKey, sha256: status === 'SUCCEEDED' ? 'a'.repeat(64) : null, error: status === 'FAILED' ? 'pg_dump exited with 1' : null, ...extra },
  });
}

describe('Backups (integration, real Postgres)', () => {
  beforeAll(async () => {
    await takeLock();
    await fx.setup();
  }, 200_000);
  afterAll(async () => {
    await fx.teardown();
    releaseLock();
  }, 60_000);
  beforeEach(() => fx.useCompany(state.companyId));
  afterEach(async () => {
    await fx.clean();
    // platform table: no company owns its rows, so the fixture does not clean it
    await state.base.backup.deleteMany({});
  }, 30_000);

  describe('list', () => {
    it('with no backups says so', async () => {
      expect(await as().backups.summary()).toEqual({ lastSucceeded: null, health: 'NONE', running: false, items: [] });
    });

    it('lists the newest first with size and status, highlights the last successful one and never exposes the storage key', async () => {
      await seed('SUCCEEDED', 30);
      const last = await seed('SUCCEEDED', 2);
      await seed('EXPIRED', 100);
      const summary = await as().backups.summary();
      expect(summary.items.map((i) => i.status)).toEqual(['SUCCEEDED', 'SUCCEEDED', 'EXPIRED']);
      expect(summary.lastSucceeded).toMatchObject({ id: last.id, sizeBytes: 4096, status: 'SUCCEEDED' });
      expect(summary.health).toBe('OK');
      expect(JSON.stringify(summary)).not.toContain('storageKey');
      expect(JSON.stringify(summary)).not.toContain('rodasoft-');
    });

    it('asks for attention when the last successful backup is older than 26 hours, or the last one failed', async () => {
      await seed('SUCCEEDED', 30);
      expect((await as().backups.summary()).health).toBe('ATTENTION');
      await seed('SUCCEEDED', 3);
      expect((await as().backups.summary()).health).toBe('OK');
      await seed('FAILED', 1);
      expect((await as().backups.summary()).health).toBe('ATTENTION');
    });

    it('caps the list at 60 and names who asked for a manual backup', async () => {
      for (let i = 0; i < 62; i++) await seed('FAILED', 100 + i);
      expect((await as().backups.summary()).items).toHaveLength(60);
      await state.base.backup.deleteMany({});
      const view = await as().backups.run();
      expect(view.requestedBy).toContain('admin');
    });

    it('is the same list for the two companies (the dump covers both)', async () => {
      await seed('SUCCEEDED', 1);
      fx.useCompany(state.otherCompanyId);
      expect((await fx.settings(state.admin).backups.summary()).items).toHaveLength(1);
    });
  });

  describe('run now', () => {
    it('creates the RUNNING row, queues settings.backup-run in the same transaction and audits it', async () => {
      const view = await as().backups.run();
      expect(view).toMatchObject({ status: 'RUNNING', trigger: 'MANUAL' });
      const row = await state.base.backup.findUniqueOrThrow({ where: { id: view.id } });
      expect(row).toMatchObject({ requestedById: state.admin.userId, requestedByCompanyId: state.companyId });
      const events = await state.base.outboxEvent.findMany({ where: { companyId: state.companyId, type: 'settings.backup-run' } });
      expect(events).toHaveLength(1);
      expect(events[0]?.payload).toEqual({ backupId: view.id });
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'settings.backup.run', entityId: view.id } })).toBe(1);
      expect((await as().backups.summary()).running).toBe(true);
    });

    it('refuses a second one while one is running, even with two clicks at once', async () => {
      const settled = await Promise.allSettled([as().backups.run(), as().backups.run()]);
      expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const failed = settled.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect((failed.reason as { response?: { code?: string } }).response?.code).toBe('BACKUP_RUNNING');
      expect(await state.base.backup.count()).toBe(1);
      expect(await codeOf(as().backups.run())).toBe('BACKUP_RUNNING');
    });

    it('a run that started over 2 hours ago no longer blocks', async () => {
      await seed('RUNNING', 3);
      const view = await as().backups.run();
      expect(view.status).toBe('RUNNING');
    });
  });

  describe('download', () => {
    it('hands out a link, audits it, and the local driver streams the file', async () => {
      const row = await seed('SUCCEEDED', 1);
      const link = await as().backups.download(row.id);
      expect(link.url).toBe(`settings/backups/${row.id}/file`);
      expect(new Date(link.expiresAt).getTime() - Date.now()).toBeGreaterThan(4 * 60_000);
      expect(new Date(link.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(5 * 60_000);
      // the local driver audits when the bytes leave, not when the link is asked for
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'settings.backup.download' } })).toBe(0);

      const file = await as().backups.file(row.id);
      const audit = await state.base.auditLog.findMany({ where: { companyId: state.companyId, action: 'settings.backup.download' } });
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ entity: 'Backup', entityId: row.id, userId: state.admin.userId });
      const chunks: Buffer[] = [];
      for await (const chunk of file.stream) chunks.push(chunk as Buffer);
      expect(Buffer.concat(chunks).toString()).toBe('PGDMP-test');
      expect(file.fileName).toMatch(/\.dump$/);
    });

    it.each(['FAILED', 'EXPIRED', 'RUNNING'] as const)('a %s backup is not available', async (status) => {
      const row = await seed(status, 1);
      expect(await codeOf(as().backups.download(row.id))).toBe('BACKUP_NOT_AVAILABLE');
      expect(await codeOf(as().backups.file(row.id))).toBe('BACKUP_NOT_AVAILABLE');
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'settings.backup.download' } })).toBe(0);
    });

    it('an unknown backup is not available either', async () => {
      expect(await codeOf(as().backups.download('00000000-0000-4000-8000-000000000000'))).toBe('BACKUP_NOT_AVAILABLE');
    });
  });

  describe('Resumen row', () => {
    const row = async () => (await as().overview.get()).items.find((i) => i.key === 'backups');

    it('is pending until there is a backup, complete with a recent one, and needs attention when it is old or the last one failed', async () => {
      expect(await row()).toMatchObject({ status: 'PENDING', link: '/settings/data' });
      await seed('SUCCEEDED', 30);
      expect((await row())?.status).toBe('ATTENTION');
      await seed('SUCCEEDED', 2);
      expect((await row())?.status).toBe('COMPLETE');
      await seed('FAILED', 1);
      expect((await row())?.status).toBe('ATTENTION');
    });
  });
});
