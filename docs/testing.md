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

The E2E tests run the real API, worker and ERP against the demo data of the seed, in a database of their own. The suite **refuses to start** unless `DATABASE_URL` names `rodasoft_e2e` or `rodasoft_e2e_<name>` (`apps/erp-e2e/src/support/global-setup.ts`): the specs delete data of the demo company, and without the variable Prisma would fall back to the development database of `.env`.

```powershell
pnpm e2e:db --reset          # drops and recreates rodasoft_e2e, regenerates the Prisma client, migrates, seeds, empties Redis /7
# start the apps with the variables it prints (Playwright never starts the worker):
$env:DATABASE_URL = "postgresql://rodasoft:rodasoft@localhost:5432/rodasoft_e2e"; $env:REDIS_URL = "redis://localhost:6379/7"
pnpm nx run-many -t serve -p api worker erp --parallel=3
# in another terminal
pnpm e2e                                  # desktop, tablet and mobile
pnpm e2e --project=chromium               # desktop only
pnpm e2e --grep @HU-CRM-08                # one story
pnpm e2e:coverage                         # apps/erp-e2e/COVERAGE.md: implemented stories × viewport
```

`pnpm e2e` runs Playwright from the repo root (`-c apps/erp-e2e/playwright.config.ts`); from `apps/erp-e2e` it finds no projects. Use `E2E_DB_NAME` and `E2E_REDIS_DB` to run a second suite next to this one (for example in a worktree: `E2E_DB_NAME=rodasoft_e2e_wt E2E_REDIS_DB=8`). Worktrees have no `.env`: start the API and the worker from the main checkout with those variables, and the ERP from the worktree.

- **Stories.** Every test is tagged with the stories it covers (`{ tag: ['@HU-VEN-08'] }`), taken from the spec's header `HU-… · …` and from the doc comment in front of the test. A new spec starts with that header. `pnpm e2e:coverage` fails when a story named in a commit subject (and not retired in `docs/backlog`) has no desktop test.
- **Viewports.** `chromium` (desktop 1440×1080) runs every spec but those tagged `@responsive`; `tablet` (820×1180) and `mobile` (390×844) run only the `@responsive` ones.
- **Responsive sweep.** `responsive-<module>.spec.ts` opens every route of the module (`support/routes.ts`; ids of the detail routes from `support/routes-data.ts`, which reads the seed or creates `E2E-RESP…` documents and removes them afterwards) on tablet and mobile and checks: no sideways scroll, an `h1`, the primary action inside the viewport (`without: […]` lists the screens that have none) and no console error or failed API response. The test "every route of the ERP is swept" in `responsive.spec.ts` compares `routes.ts` with the route and tab files of `apps/erp`: a new route fails it until it is added (or listed in `OMITTED` with a reason). `support/layout.ts` has the helpers that work on touch (`rowOf`/`openRow` find a table row or the card that replaces it below `md`; `choose` and `chip` for `rs-select` and `rs-filter-chip`); do not look for `tbody tr` in a spec that runs on mobile.
- **Idempotent specs.** A spec sets up the data it needs in `beforeAll` (stock, customers, settings) and puts back what it changed: the suite must pass twice in a row on the same database.
- **Prisma client.** A client generated on another branch queries columns this schema lacks ("The column `…` does not exist"). `pnpm e2e:db` regenerates it; stop the API and the worker first, Windows locks the query engine.
- **Redis of its own.** Use a Redis index nobody else uses (`/7` above) and empty it (`docker exec rodasoft-redis redis-cli -n 7 flushdb`) when you recreate the database. The worker keeps finished BullMQ jobs for 7 days, and a new database numbers its outbox events from 1 again. Since the job id now carries the database name (`outbox-<database>-<id>`, `apps/worker/src/outbox/outbox-job-id.ts`) two different databases no longer collide, but a database dropped and created again with the same name still would, and its events would be dropped silently as duplicates.
- **One worker per Redis index.** Stop the apps with Ctrl+C in their terminal, or kill the whole process tree (`taskkill /T /F /PID <pid>` on Windows): ending only the shell that ran `nx` leaves the API and the worker running. A forgotten worker on the same Redis index takes jobs with its old variables; the backup spec, for one, then fails at random because that worker has no `BACKUP_PG_DUMP_CMD`.
- **Backups (HU-CFG-07).** `pnpm e2e:db` prints `BACKUP_STORAGE=local`, an absolute `BACKUP_LOCAL_DIR` and `BACKUP_PG_DUMP_CMD=docker exec rodasoft-postgres pg_dump`: start the API and the worker with them so the backup spec runs without a PostgreSQL client installed.
- **Sign-in.** `POST /auth/login` allows 8 attempts per minute, fewer than the tests need. `support/auth.ts` signs in through the form once and then reuses the session: it saves the browser cookies (the refresh token, which rotates on every page load) in the OS temp folder after each `/auth/login` or `/auth/refresh`, keyed by ERP URL, database and user, and falls back to the form when that session is gone (another database, a test that signed out).
- **Ports.** The config reuses whatever already answers on 3000 and 4200: make sure those are your own servers, started with your `DATABASE_URL`.
