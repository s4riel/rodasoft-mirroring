/**
 * Shared settings of the e2e tools: the database and the Redis index of the e2e suite, never the development ones.
 * Variables: E2E_DB_NAME (default rodasoft_e2e, must match rodasoft_e2e or rodasoft_e2e_<name>), E2E_REDIS_DB (default 7),
 * POSTGRES_CONTAINER (default rodasoft-postgres), REDIS_CONTAINER (default rodasoft-redis).
 */
export const DB = process.env.E2E_DB_NAME ?? 'rodasoft_e2e';
export const REDIS_DB = process.env.E2E_REDIS_DB ?? '7';
export const POSTGRES_CONTAINER = process.env.POSTGRES_CONTAINER ?? 'rodasoft-postgres';
export const REDIS_CONTAINER = process.env.REDIS_CONTAINER ?? 'rodasoft-redis';

if (!/^rodasoft_e2e(_[a-z0-9_]+)?$/.test(DB)) {
  console.error(`E2E_DB_NAME must be rodasoft_e2e or rodasoft_e2e_<name> (got "${DB}").`);
  process.exit(1);
}

/** The variables the API, the worker, the seed and the Playwright specs need to use the e2e database and Redis index. */
export const e2eEnv = {
  DATABASE_URL: `postgresql://rodasoft:rodasoft@localhost:5432/${DB}`,
  REDIS_URL: `redis://localhost:6379/${REDIS_DB}`,
};
