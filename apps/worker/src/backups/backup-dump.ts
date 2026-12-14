import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { Transform, type Readable } from 'node:stream';
import type { BackupStore } from './backup-store';

/** Connection-string parameters that only Prisma understands: `pg_dump` (libpq) rejects the URL when it finds one. */
const PRISMA_ONLY_PARAMS = ['schema', 'connection_limit', 'pool_timeout', 'pgbouncer', 'statement_cache_size', 'socket_timeout', 'max_connection_lifetime', 'max_idle_connection_lifetime', 'sslaccept'];

/** Longest piece of `pg_dump` stderr kept in the failed row. */
const STDERR_MAX = 400;

/** The database URL without the Prisma-only parameters. A value that is not a URL is returned as it is. */
export function cleanDatabaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }
  for (const name of PRISMA_ONLY_PARAMS) url.searchParams.delete(name);
  return url.toString();
}

/** `pg_dump` command text into program and arguments: spaces split, double quotes group (a Windows path with spaces). */
export function splitCommand(command: string): string[] {
  return [...command.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2] ?? '');
}

/** Removes the connection URL and its password from a message, so a failed row never stores a secret. */
export function redact(text: string, databaseUrl: string): string {
  let out = text;
  const secrets = new Set<string>([databaseUrl, cleanDatabaseUrl(databaseUrl)]);
  try {
    const url = new URL(databaseUrl);
    if (url.password) secrets.add(url.password).add(decodeURIComponent(url.password));
  } catch {
    // not a URL: nothing more to hide
  }
  for (const secret of [...secrets].filter(Boolean).sort((a, b) => b.length - a.length)) out = out.split(secret).join('***');
  return out.replace(/postgres(?:ql)?:\/\/\S+/gi, 'postgresql://***').replace(/\s+/g, ' ').trim().slice(0, STDERR_MAX);
}

export class BackupDumpError extends Error {
  override readonly name = 'BackupDumpError';
}

export interface DumpOptions {
  /** `pg_dump` command, e.g. `pg_dump` or a wrapper such as `docker compose exec -T postgres pg_dump`. */
  command: string;
  databaseUrl: string;
  store: BackupStore;
  key: string;
  /** A dump that takes longer is killed and fails (a stalled connection or upload would hold the queue). Default 90 minutes. */
  timeoutMs?: number;
}

export interface DumpResult {
  sizeBytes: number;
  sha256: string;
}

/**
 * Runs `pg_dump --format=custom`, hashes and counts its output on the way and hands the stream to the store (multipart upload or a local
 * file): the dump never sits in memory or on the worker's disk. On any failure the half-written object is removed and a
 * `BackupDumpError` with a message free of secrets is thrown.
 */
export async function dumpToStore({ command, databaseUrl, store, key, timeoutMs = 90 * 60_000 }: DumpOptions): Promise<DumpResult> {
  const [program, ...baseArgs] = splitCommand(command);
  if (!program) throw new BackupDumpError('BACKUP_PG_DUMP_CMD is empty');
  const hash = createHash('sha256');
  let sizeBytes = 0;
  // hashing in a Transform (not a `data` listener) keeps the stream paused until the store reads it: no chunk is lost while the store is still setting up
  const body = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk);
      sizeBytes += chunk.length;
      callback(null, chunk);
    },
  });
  // the error reaches the caller through `store.put` (the stream is destroyed with it); this only keeps it from being uncaught before the store listens
  body.on('error', () => undefined);

  const child = spawn(program, [...baseArgs, '--format=custom', '--no-owner', '--no-privileges', `--dbname=${cleanDatabaseUrl(databaseUrl)}`], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    if (stderr.length < 4_000) stderr += chunk.toString();
  });
  child.stdout.pipe(body);
  let timedOut = false;
  const deadline = setTimeout(() => {
    timedOut = true;
    child.kill();
  }, timeoutMs);

  const exited = new Promise<{ code: number | null; spawnError: Error | null }>((resolve) => {
    child.once('error', (error) => {
      body.destroy(error);
      resolve({ code: null, spawnError: error });
    });
    child.once('close', (code) => resolve({ code, spawnError: null }));
  });

  const stored = store.put(key, body as Readable).then(
    () => null,
    (error: unknown) => {
      // nobody reads the dump any more: stop `pg_dump` instead of leaving it blocked on a full pipe
      child.kill();
      body.resume();
      return error instanceof Error ? error : new Error(String(error));
    },
  );
  const [{ code, spawnError }, storeError] = await Promise.all([exited, stored]).finally(() => clearTimeout(deadline));

  if (spawnError || timedOut || code !== 0 || storeError) {
    await store.remove(key).catch(() => undefined);
    if (timedOut) throw new BackupDumpError(`pg_dump timed out after ${Math.round(timeoutMs / 60_000)} minutes`);
    if (spawnError) throw new BackupDumpError(`pg_dump could not start: ${redact(spawnError.message, databaseUrl)}`);
    if (storeError) throw new BackupDumpError(`The storage failed: ${redact(storeError.message, databaseUrl)}`);
    throw new BackupDumpError(`pg_dump exited with code ${code}: ${redact(stderr, databaseUrl)}`);
  }
  return { sizeBytes, sha256: hash.digest('hex') };
}
