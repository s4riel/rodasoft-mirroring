#!/usr/bin/env node
/**
 * Prepares the database of the e2e suite, never the development one.
 *
 *   pnpm e2e:db            creates rodasoft_e2e when missing, applies the migrations, seeds it and empties its Redis index
 *   pnpm e2e:db --reset    drops it first, so the suite starts from the seed (do this before a full run)
 *
 * It also regenerates the Prisma client, because a client generated from another branch queries columns this schema does not have
 * (seen as "The column `…` does not exist in the current database"). Stop the API and the worker first: Windows locks the query engine.
 * Needs `pnpm dev:infra` running. Variables: see tools/e2e/env.mjs.
 */
import { spawnSync } from 'node:child_process';
import { DB, POSTGRES_CONTAINER, REDIS_CONTAINER, REDIS_DB, e2eEnv } from './env.mjs';

const reset = process.argv.includes('--reset');
const env = { ...process.env, ...e2eEnv };
const run = (command, args) => spawnSync(command, args, { stdio: 'inherit', shell: true, env });
const psql = (sql) =>
  spawnSync('docker', ['exec', POSTGRES_CONTAINER, 'psql', '-U', 'rodasoft', '-d', 'postgres', '-tAc', sql], {
    encoding: 'utf8',
  });
const fail = (message, status = 1) => {
  console.error(message);
  process.exit(status);
};

if (psql('SELECT 1').status !== 0)
  fail(`Cannot reach Postgres in the container "${POSTGRES_CONTAINER}". Start it with: pnpm dev:infra`);

if (reset) {
  console.log(`Dropping ${DB}…`);
  psql(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
}
if (psql(`SELECT 1 FROM pg_database WHERE datname = '${DB}'`).stdout?.trim() !== '1') {
  console.log(`Creating ${DB}…`);
  const created = psql(`CREATE DATABASE ${DB}`);
  if (created.status !== 0) fail(created.stderr);
}

console.log('Generating the Prisma client…');
if (run('pnpm', ['db:generate']).status !== 0) {
  console.warn(
    'prisma generate failed (is the API or the worker running? they lock the query engine). Continuing with the current client.',
  );
}

console.log(`Applying migrations to ${DB}…`);
const deploy = run('pnpm', ['db:deploy']);
if (deploy.status !== 0)
  fail(`The migrations did not apply. If ${DB} is stale, run: pnpm e2e:db --reset`, deploy.status ?? 1);

console.log(`Seeding ${DB}…`);
const seed = run('pnpm', ['db:seed']);
if (seed.status !== 0) fail('The seed failed.', seed.status ?? 1);

// A recreated database numbers its outbox events from 1 again, and BullMQ keeps finished jobs for days: old job ids would swallow the new events.
spawnSync('docker', ['exec', REDIS_CONTAINER, 'redis-cli', '-n', REDIS_DB, 'flushdb'], { stdio: 'inherit' });

console.log(`\n${DB} is ready. Start the apps with the same variables, then run the suite:`);
for (const [name, value] of Object.entries(e2eEnv)) console.log(`  $env:${name} = "${value}"`);
console.log('  pnpm nx run-many -t serve -p api worker erp --parallel=3');
console.log('  pnpm e2e');
