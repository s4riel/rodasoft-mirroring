import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { BackupDumpError, cleanDatabaseUrl, dumpToStore, redact, splitCommand } from './backup-dump';
import { LocalBackupStore, type BackupStore } from './backup-store';

const dir = mkdtempSync(join(tmpdir(), 'rodasoft-dump-'));
const SECRET_URL = 'postgresql://rodasoft:s3cr3t-pass@db.example.com:5432/rodasoft?schema=public&connection_limit=5&pool_timeout=10&sslmode=require';

/** A fake `pg_dump`: writes 3 MB, then exits with `--exit=N` (printing the text of `--stderr-file=F`) so the runner is tested without Postgres. */
const fake = join(dir, 'fake-pg-dump.js');
writeFileSync(
  fake,
  `const args = process.argv.slice(2);
const opt = (name) => (args.find((a) => a.startsWith('--' + name + '=')) ?? '').split('=').slice(1).join('=');
if (opt('args-file')) require('fs').writeFileSync(opt('args-file'), JSON.stringify(args));
if (opt('stderr-file')) process.stderr.write(require('fs').readFileSync(opt('stderr-file'), 'utf8'));
const chunk = Buffer.alloc(1024 * 1024, 'x');
for (let i = 0; i < 3; i++) process.stdout.write(chunk);
process.stdout.end(() => process.exit(Number(opt('exit') || 0)));`,
);
const command = `node "${fake}"`;

describe('cleanDatabaseUrl', () => {
  it('drops the parameters only Prisma understands and keeps the rest', () => {
    const cleaned = cleanDatabaseUrl(SECRET_URL);
    expect(cleaned).not.toMatch(/schema=|connection_limit|pool_timeout|pgbouncer/);
    expect(cleaned).toContain('sslmode=require');
    expect(cleaned).toContain('s3cr3t-pass@db.example.com:5432/rodasoft');
    expect(cleanDatabaseUrl('postgresql://u:p@h/db?pgbouncer=true&statement_cache_size=0')).toBe('postgresql://u:p@h/db');
  });

  it('returns what is not a URL untouched', () => {
    expect(cleanDatabaseUrl('not a url')).toBe('not a url');
  });
});

describe('splitCommand', () => {
  it('splits on spaces and keeps double-quoted paths together', () => {
    expect(splitCommand('docker compose exec -T postgres pg_dump')).toEqual(['docker', 'compose', 'exec', '-T', 'postgres', 'pg_dump']);
    expect(splitCommand('"C:\\Program Files\\PostgreSQL\\17\\bin\\pg_dump.exe"')).toEqual(['C:\\Program Files\\PostgreSQL\\17\\bin\\pg_dump.exe']);
  });
});

describe('redact', () => {
  it('hides the URL and the password from a message and trims it', () => {
    const text = `pg_dump: error: connection to ${SECRET_URL} failed: password s3cr3t-pass rejected\n${'x'.repeat(1_000)}`;
    const out = redact(text, SECRET_URL);
    expect(out).not.toContain('s3cr3t-pass');
    expect(out).not.toContain('db.example.com:5432/rodasoft?');
    expect(out.length).toBeLessThanOrEqual(400);
  });
});

describe('dumpToStore', () => {
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('streams the dump into the store with its size and sha256, passing the clean URL and the dump flags', async () => {
    const argsFile = join(dir, 'args.json');
    const store = new LocalBackupStore(join(dir, 'ok'));
    const result = await dumpToStore({ command: `${command} "--args-file=${argsFile}"`, databaseUrl: SECRET_URL, store, key: 'backups/a.dump' });

    const written = readFileSync(join(dir, 'ok', 'backups', 'a.dump'));
    expect(result.sizeBytes).toBe(3 * 1024 * 1024);
    expect(written.length).toBe(result.sizeBytes);
    expect(result.sha256).toBe(createHash('sha256').update(written).digest('hex'));
    const args = JSON.parse(readFileSync(argsFile, 'utf8')) as string[];
    expect(args).toEqual(expect.arrayContaining(['--format=custom', '--no-owner', '--no-privileges']));
    const dbname = args.find((a) => a.startsWith('--dbname=')) as string;
    expect(dbname).not.toMatch(/connection_limit|schema=/);
  });

  it('fails when pg_dump exits with a code other than 0, removes the partial file and hides the password', async () => {
    const stderrFile = join(dir, 'stderr.txt');
    writeFileSync(stderrFile, `pg_dump: error: could not connect using ${SECRET_URL}`);
    const store = new LocalBackupStore(join(dir, 'bad'));
    const error = await dumpToStore({ command: `${command} --exit=1 "--stderr-file=${stderrFile}"`, databaseUrl: SECRET_URL, store, key: 'backups/b.dump' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BackupDumpError);
    expect((error as Error).message).toContain('exited with code 1');
    expect((error as Error).message).not.toContain('s3cr3t-pass');
    expect(() => readFileSync(join(dir, 'bad', 'backups', 'b.dump'))).toThrow();
  });

  it('keeps every byte when the store is slow to start reading', async () => {
    const chunks: Buffer[] = [];
    const store: BackupStore = {
      put: async (_key: string, body: Readable) => {
        await new Promise((resolve) => setTimeout(resolve, 300)); // a multipart upload being created
        for await (const chunk of body) chunks.push(chunk as Buffer);
      },
      remove: async () => undefined,
    };
    const result = await dumpToStore({ command, databaseUrl: SECRET_URL, store, key: 'backups/slow.dump' });
    const all = Buffer.concat(chunks);
    expect(all.length).toBe(3 * 1024 * 1024);
    expect(result.sizeBytes).toBe(all.length);
    expect(result.sha256).toBe(createHash('sha256').update(all).digest('hex'));
  });

  it('kills a pg_dump that takes longer than the timeout and fails', async () => {
    const hang = join(dir, 'hang.js');
    writeFileSync(hang, 'setInterval(() => undefined, 1000);');
    const store = new LocalBackupStore(join(dir, 'hang'));
    const error = await dumpToStore({ command: `node "${hang}"`, databaseUrl: SECRET_URL, store, key: 'backups/h.dump', timeoutMs: 300 }).catch((e: unknown) => e);
    expect((error as Error).message).toContain('timed out');
  });

  it('fails when pg_dump is not installed', async () => {
    const store = new LocalBackupStore(join(dir, 'missing'));
    const error = await dumpToStore({ command: 'definitely-not-pg-dump', databaseUrl: SECRET_URL, store, key: 'backups/c.dump' }).catch((e: unknown) => e);
    expect((error as Error).message).toContain('could not start');
  });

  it('fails when the storage fails and removes what it wrote', async () => {
    const removed: string[] = [];
    const store: BackupStore = {
      put: async (_key: string, body: Readable) => {
        for await (const _chunk of body) break; // reads a little, then the bucket goes away
        throw new Error(`bucket unreachable for ${SECRET_URL}`);
      },
      remove: async (key) => void removed.push(key),
    };
    const error = await dumpToStore({ command, databaseUrl: SECRET_URL, store, key: 'backups/d.dump' }).catch((e: unknown) => e);
    expect((error as Error).message).toContain('The storage failed');
    expect((error as Error).message).not.toContain('s3cr3t-pass');
    expect(removed).toEqual(['backups/d.dump']);
  });
});
