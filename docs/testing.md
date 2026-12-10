# Testing

| Layer | Command | Notes |
| --- | --- | --- |
| Unit and component (domain, ui, erp, web, siat) | `pnpm nx run-many -t test` | No database |
| Integration (API and worker, real Postgres) | `pnpm test:int [api\|worker] [path filter] [--reset]` | Own database `rodasoft_test` |
| End to end (Playwright) | see below | Own database `rodasoft_e2e` |

## Integration tests: `pnpm test:int`

The integration specs write to a real Postgres. Two things made them unreliable on the development database:

- Prisma refuses to `migrate dev` when a migration that is already applied was edited later, and asks to reset the database (all data lost).
- All the suites at once overload one small Postgres: `beforeAll` hooks time out after 5 s and the failures cascade, also in suites nobody touched.

`tools/test-db/run.mjs` therefore creates `rodasoft_test` in the Postgres of `docker-compose.yml` (`pnpm dev:infra`), applies every migration from scratch, and runs jest with 3 workers (`TEST_DB_WORKERS`). The development database is never touched. If the test database falls behind a changed migration, `pnpm test:int --reset` rebuilds it.

## End to end

The E2E tests run the real API and ERP and need the demo data of the seed. Use a database of their own as well:

```powershell
docker exec rodasoft-postgres psql -U rodasoft -d postgres -c "CREATE DATABASE rodasoft_e2e"
$env:DATABASE_URL = "postgresql://rodasoft:rodasoft@localhost:5432/rodasoft_e2e"
pnpm db:deploy; pnpm db:seed
cd apps/erp-e2e; npx playwright test -c playwright.config.ts src/crm.spec.ts
```

The Playwright config starts `nx serve api` and `nx serve erp` itself (and reuses them when they already run), and they inherit `DATABASE_URL`.

For the whole suite, start the three apps yourself with the same variables, because several specs wait for work of the worker (accounting entries, e-mails in Mailpit, SIAT jobs) and Playwright does not start it:

```powershell
$env:DATABASE_URL = "postgresql://rodasoft:rodasoft@localhost:5432/rodasoft_e2e"
$env:REDIS_URL = "redis://localhost:6379/7"
pnpm nx run-many -t serve -p api worker erp --parallel=3
# in another terminal, with the same two variables
cd apps/erp-e2e; npx playwright test -c playwright.config.ts
```

- **Redis of its own.** Use a Redis index nobody else uses (`/7` above) and empty it (`docker exec rodasoft-redis redis-cli -n 7 flushdb`) when you recreate the database. The worker keeps finished BullMQ jobs for 7 days, and a new database numbers its outbox events from 1 again. Since the job id now carries the database name (`outbox-<database>-<id>`, `apps/worker/src/outbox/outbox-job-id.ts`) two different databases no longer collide, but a database dropped and created again with the same name still would, and its events would be dropped silently as duplicates.
- **Sign-in.** `POST /auth/login` allows 8 attempts per minute, fewer than the tests need. `support/auth.ts` signs in through the form once and then reuses the session: it saves the browser cookies (the refresh token, which rotates on every page load) in the OS temp folder after each `/auth/login` or `/auth/refresh`, keyed by ERP URL, database and user, and falls back to the form when that session is gone (another database, a test that signed out).
- **Ports.** The config reuses whatever already answers on 3000 and 4200: make sure those are your own servers, started with your `DATABASE_URL`.
