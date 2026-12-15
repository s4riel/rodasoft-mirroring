# E2E stability plan (Playwright, chromium project)

Baseline: `main` @ ed4ed83, fresh database (`rodasoft_e2e_triage`: `db:deploy` + `db:seed`), Redis index 8, API + worker + ERP running.
Result: **115 passed, 0 real failures, 2 skipped** (one suite run of 13.8 min plus a rerun of one spec).

`main` has **no functional regression** in the e2e suite. Everything that failed in earlier runs came from the environment, not the code.

## What failed, and why

| Symptom | Real cause | Where it is a problem |
|---|---|---|
| 18 failures (run 1) | Run against the dev DB `rodasoft` (taken from `.env`) and without the worker | Env: nothing in the suite stops it from running on a non-e2e database |
| `Unique constraint (company_id, code)` on customers | The `CUSTOMER` row of `document_sequences` was missing while customers up to `CL-030` existed; the trigger restarts at `CL-001` | Dirty DB, not code |
| `document_kind does not exist` on `POST /purchasing/invoices` | The generated Prisma client contained a column that is in no committed schema (client regenerated from another branch/uncommitted work). Fixed with `prisma generate` | Shared `node_modules` generated from another checkout |
| `stock-adjustment` needs >= 3 units, finds 0 | Earlier specs leave stock of `RL-000003` (6205-2RS, Huayna Kapac/Principal) at 0 on a reused DB | Specs are not idempotent across runs |

## Fix plan (in priority order)

1. **Refuse to run on the wrong database.** In `apps/erp-e2e/src/support` (global setup or the Prisma helper) fail fast unless `DATABASE_URL` points to a database whose name matches `*_e2e*`. Message in English, with the command from `docs/testing.md`. Prevents a repeat of run 1, which wrote test data into the dev DB.
2. **One command that does the whole setup.** Add `pnpm e2e:db` (create DB if missing, `db:deploy`, `db:seed`, flush the Redis index) and a short `pnpm e2e` that sets `DATABASE_URL`/`REDIS_URL` for e2e, checks API/worker/ERP health and then runs Playwright from the repo root (`-c apps/erp-e2e/playwright.config.ts`; running it from `apps/erp-e2e` does not find the project). Document in `docs/testing.md`.
3. **Make the stock specs self-contained.** `stock-adjustment.spec.ts` (and any spec that reads the seed's 6205-2RS stock) should set the stock it needs in `beforeAll` through Prisma, instead of assuming the seed value. Same review for `pos-cash-sale` (see 5).
4. **Reset the customer counter safely.** Either make the trigger `assign_customer_code` take `max(code)+1` when the counter row is missing, or have the reset helpers recreate the `CUSTOMER` row after deleting. The first option also protects production. Needs its own migration and an integration test.
5. **Remove the two skips.**
   - `pos-cash-sale.spec.ts:266` (rounding): the seed has no product priced with cents in the register warehouse. Add one demo product with a price such as `Bs 12,50` and stock in that warehouse to `seed.ts`, or create it in the spec.
   - `settings-backups.spec.ts`: needs `pg_dump` 17 on the machine. Either install the client or document `BACKUP_PG_DUMP_CMD` (for example a wrapper that runs `docker exec rodasoft-postgres pg_dump`). Decide whether CI runs it.
6. **Prisma client hygiene.** Add a check to the e2e setup (or `postinstall`) that runs `prisma generate` and warns if the generated client differs from `schema.prisma`. In worktrees run `pnpm install --child-concurrency=1` (default concurrency fails with `EPERM` on Windows).
7. **Known noise from older notes, now gone.** The login throttle (8/min), the duplicate toast outlet and `sales-layout` sub-nav were fixed in `6e26e30` and did not reappear. Keep an eye on the throttle if more specs sign in through the form.

## Order and size

- 1 and 2: small, no product code, do first (one MR).
- 3 and 5: small spec/seed changes (second MR).
- 4: touches a migration and the API, so a separate MR with integration tests.
- 6: tooling only, can ride with MR 1.

## How to reproduce the clean run

```powershell
docker exec rodasoft-postgres psql -U rodasoft -d postgres -c "CREATE DATABASE rodasoft_e2e_triage"
$env:DATABASE_URL = "postgresql://rodasoft:rodasoft@localhost:5432/rodasoft_e2e_triage"
$env:REDIS_URL = "redis://localhost:6379/8"
pnpm db:deploy; pnpm db:seed
pnpm nx run-many -t serve -p api worker erp --parallel=3   # separate terminal, same variables
pnpm exec playwright test -c apps/erp-e2e/playwright.config.ts --project=chromium
```
