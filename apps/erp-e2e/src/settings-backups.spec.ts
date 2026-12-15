import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { login } from './support/auth';

/**
 * HU-CFG-07 · Configuración › Datos: the administrator presses "Respaldar ahora", waits for the backup to turn "Exitoso" (the worker runs the
 * real `pg_dump` into the local folder), downloads it through the warning dialog and the download lands in the audit log. Needs the whole
 * stack (`pnpm dev:infra`, the demo data from `pnpm db:seed`, the API and the worker running with the default `BACKUP_STORAGE=local`, both
 * from the repository root so they share `./backups-local`) and a `pg_dump` the worker can run: the one in the PATH or the command of
 * `BACKUP_PG_DUMP_CMD` (for example `docker compose exec -T postgres pg_dump`). Without it the spec is skipped with a message.
 */

const prisma = new PrismaClient();
const dumpCommand = (process.env['BACKUP_PG_DUMP_CMD'] ?? 'pg_dump').trim().split(/\s+/);
const dumpAvailable = !spawnSync(dumpCommand[0] as string, [...dumpCommand.slice(1), '--version'], {
  stdio: 'ignore',
  shell: false,
}).error;
const startedAt = new Date();
let companyId = '';

test.skip(
  !dumpAvailable,
  `pg_dump is not available (command: ${dumpCommand.join(' ')}). Install PostgreSQL client 17 or set BACKUP_PG_DUMP_CMD to a wrapper, then run it again.`,
);

test.beforeAll(async () => {
  companyId = (await prisma.company.findFirstOrThrow({ where: { slug: 'rodalaser' }, select: { id: true } }))
    .id;
});

test.afterAll(async () => {
  const created = await prisma.backup.findMany({
    where: { startedAt: { gte: startedAt } },
    select: { id: true, storageKey: true },
  });
  const localDir = resolve(process.env['BACKUP_LOCAL_DIR'] ?? './backups-local');
  for (const row of created) if (row.storageKey) rmSync(resolve(localDir, row.storageKey), { force: true });
  await prisma.auditLog.deleteMany({
    where: {
      companyId,
      action: { in: ['settings.backup.run', 'settings.backup.download'] },
      createdAt: { gte: startedAt },
    },
  });
  await prisma.outboxEvent.deleteMany({
    where: { companyId, type: 'settings.backup-run', createdAt: { gte: startedAt } },
  });
  await prisma.backup.deleteMany({ where: { id: { in: created.map((row) => row.id) } } });
  await prisma.$disconnect();
});

test(
  '"Respaldar ahora" ends "Exitoso" with the dump of the database, and downloading it is audited',
  { tag: ['@HU-CFG-07'] },
  async ({ page }) => {
    test.setTimeout(240_000);
    await login(page);
    await page.goto('/settings/data');
    await expect(page.getByRole('heading', { name: 'Datos', level: 1 })).toBeVisible();
    await expect(page.getByTestId('backup-last')).toBeVisible();

    await page.getByTestId('backup-run').click();
    await expect(page.getByTestId('backup-running')).toBeVisible();

    // the worker takes the job, dumps and writes the row; the page polls every 3 s
    const table = page.getByRole('table', { name: 'Respaldos' });
    await expect(table.getByText('Exitoso').first()).toBeVisible({ timeout: 180_000 });
    await expect(page.getByTestId('backup-running')).toBeHidden();
    await expect(page.getByTestId('backup-last')).toContainText('Exitoso');
    await expect(page.getByTestId('backup-last-size')).not.toHaveText('—');

    const row = await prisma.backup.findFirstOrThrow({
      where: { status: 'SUCCEEDED', startedAt: { gte: startedAt } },
      orderBy: { startedAt: 'desc' },
    });
    expect(row).toMatchObject({ trigger: 'MANUAL' });
    expect(row.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(Number(row.sizeBytes)).toBeGreaterThan(1024);

    // download: the warning first, then the file
    await page.getByTestId(`backup-download-${row.id}`).click();
    const dialog = page.getByRole('dialog', { name: 'Descargar respaldo' });
    await expect(dialog.getByTestId('backup-download-warning')).toContainText(
      'toda la base de datos de las dos empresas',
    );
    const downloading = page.waitForEvent('download');
    await dialog.getByTestId('backup-download-confirm').click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/^rodasoft-\d{8}-\d{4}\.dump$/);
    await expect(dialog.getByTestId('backup-download-started')).toBeVisible();

    expect(
      await prisma.auditLog.count({
        where: { companyId, action: 'settings.backup.download', entityId: row.id },
      }),
    ).toBe(1);
  },
);
