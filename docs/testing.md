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
