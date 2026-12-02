#!/usr/bin/env node
/**
 * Integration tests against their own database, never the development one.
 *
 * The integration specs write to a real Postgres. The development database may carry a migration that was edited after it was applied (Prisma
 * then asks to reset it, which wipes the data), and a pile of suites in parallel can overload one small server (5 s `beforeAll` timeouts).
 * This script creates `rodasoft_test` next to the development database (from the same server of `docker-compose.yml`), applies every migration to
 * it from scratch when it is new or out of date, and runs jest on the given projects with few workers.
 *
 *   pnpm test:int                      all the API and worker integration specs
 *   pnpm test:int api crm              the API specs whose path contains "crm"
 *   pnpm test:int worker               the worker specs
 *   pnpm test:int --reset              drops and rebuilds the test database first
 *
 * Needs `pnpm dev:infra` (the Postgres container) running. Variables: TEST_DB_NAME (default rodasoft_test), TEST_DB_WORKERS (default 3),
 * POSTGRES_CONTAINER (default rodasoft-postgres).
 */
import { spawnSync } from 'node:child_process';

const DB = process.env.TEST_DB_NAME ?? 'rodasoft_test';
const CONTAINER = process.env.POSTGRES_CONTAINER ?? 'rodasoft-postgres';
const WORKERS = process.env.TEST_DB_WORKERS ?? '3';
const URL = `postgresql://rodasoft:rodasoft@localhost:5432/${DB}`;

const args = process.argv.slice(2);
const reset = args.includes('--reset');
const rest = args.filter((arg) => arg !== '--reset');
const project = ['api', 'worker'].includes(rest[0] ?? '') ? rest.shift() : null;
const pattern = rest;

const run = (command, commandArgs, options = {}) => spawnSync(command, commandArgs, { stdio: 'inherit', shell: true, ...options });
const psql = (database, sql) =>
  spawnSync('docker', ['exec', CONTAINER, 'psql', '-U', 'rodasoft', '-d', database, '-tAc', sql], { encoding: 'utf8' });

const up = psql('postgres', 'SELECT 1');
if (up.status !== 0) {
  console.error(`Cannot reach Postgres in the container "${CONTAINER}". Start it with: pnpm dev:infra\n${up.stderr ?? ''}`);
  process.exit(1);
}

if (reset) psql('postgres', `DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
const exists = psql('postgres', `SELECT 1 FROM pg_database WHERE datname = '${DB}'`).stdout?.trim() === '1';
if (!exists) {
  console.log(`Creating ${DB}…`);
  const created = psql('postgres', `CREATE DATABASE ${DB}`);
  if (created.status !== 0) {
    console.error(created.stderr);
    process.exit(1);
  }
}

console.log(`Applying migrations to ${DB}…`);
const deploy = run('pnpm', ['db:deploy'], { env: { ...process.env, DATABASE_URL: URL } });
if (deploy.status !== 0) {
  console.error(`The migrations did not apply. If ${DB} is stale, run: pnpm test:int --reset`);
  process.exit(deploy.status ?? 1);
}

const projects = project ? [project] : ['api', 'worker'];
let failed = false;
for (const name of projects) {
  const result = run('npx', ['jest', '-c', `apps/${name}/jest.config.ts`, `--maxWorkers=${WORKERS}`, ...pattern], { env: { ...process.env, DATABASE_URL: URL } });
  if (result.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
