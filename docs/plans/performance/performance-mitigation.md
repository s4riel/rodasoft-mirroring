# Performance mitigation: report

Scope: the static performance review (no production metrics). Done in the worktree `perf-mitigation-533c13`, not committed.
Measurement data: scratch DB `rodasoft_perf` seeded with `pnpm perf:seed` (50k products, 500k stock movements, 200k journal lines).

## Done

### Phase 0: measure
- Postgres starts with `pg_stat_statements` and `log_min_duration_statement=300` (`docker-compose.yml`; prod compose uses 500 ms); extension in `infra/postgres/init/01-extensions.sql`.
- `TimingInterceptor` (`apps/api/src/common/timing`): `Server-Timing` header and a per-route duration log (warn from 500 ms).
- `tools/perf-seed/seed.ts` + `pnpm perf:seed` (`--clean` removes it; refuses a database not named staging/perf).
- `docs/performance.md`: slow-query SQL, route timing, volume seed, production ERP build with stats for bundle analysis.

### Phase 1: quick wins
- `compression` middleware in `main.ts` (`shouldCompress` skips zip, images, pdf, xlsx, octet-stream and `x-no-compression`).
- Migration `20261214180000_trigram_search_indexes`: 19 GIN `gin_trgm_ops` indexes (products sku/manufacturer_code/name, brands, categories, customers name/code/document_number, suppliers name, sales/quotes/purchase orders/returns/transfers number, purchase invoice number, invoices customer name/document, accounts code/name) and the matching `@@index(type: Gin)` in `schema.prisma` (`prisma migrate diff` shows no trigram drift).
  It is a plain `CREATE INDEX IF NOT EXISTS`, not `CONCURRENTLY`: Prisma runs a migration file in one transaction, where CONCURRENTLY is not allowed. For a big production table, create each index by hand with CONCURRENTLY before deploying; `IF NOT EXISTS` then makes the migration a no-op.
- `connection_limit`/`pool_timeout` in all `infra/env.*.example`; `docs/deployment.md` §3.4.1 (pool sizing, compression, the Vercel rewrite hop documented as an option, `vercel.json` untouched).
- Set-based writes: POS cart reorder is one `UPDATE … FROM unnest(…) WITH ORDINALITY`; `ParametersService.update` is one DELETE plus one `INSERT … ON CONFLICT`.

#### EXPLAIN ANALYZE before/after (50k products)
| Query | Before | After |
|---|---|---|
| `name ILIKE '%a1b2c3d4%'` (no match) | Seq Scan, 54.5 ms | Bitmap Index Scan `products_name_trgm_idx`, 1.0 ms |
| `sku ILIKE '%0049999%'` | Seq Scan, 25.4 ms | Bitmap Index Scan `products_sku_trgm_idx`, 0.46 ms |
| POS OR of sku/manufacturer_code/name with a very common term | Seq Scan, 7.7 ms (LIMIT 25 stops early) | unchanged (planner prefers the scan for non-selective terms; correct) |
| `accounts.name ILIKE '%caja%'` (282 rows) | Seq Scan 0.6 ms | unchanged (table too small) |

### Phase 2: data scale (partial)
- `libs/domain/src/lib/keyset.ts` (+spec): opaque cursor, `keysetAfter`, `toCursorPage`, `clampKeysetLimit`.
- Opt-in cursor pagination (`?keyset=true` or `?cursor=…`, `limit`) on sales history, invoices, product stock movements and journal entries. Without those params the response is the old `page/total` shape, so the ERP is unchanged. Cursor mode skips `count(*)`, OFFSET, KPIs and totals. Invalid cursor: 400 `INVALID_CURSOR`. Integration test added for sales history.
- Two-layer cache (`common/cache`: bounded LRU in the process + Redis, pub/sub invalidation, falls back to local on Redis errors; a Redis read waits at most 150 ms, L2 writes are not awaited and Redis is skipped for 5 s after a failure or timeout, so a slow or down Redis never slows the permission check) used by `MembershipService.permissions` and `CompaniesService.idBySlug`; `CompaniesService.invalidateSlug` added. Unit tests included.

### Phase 3: frontend (partial)
- `catalogCacheInterceptor` + `CatalogCache` (ERP `core/catalog`): 5-minute, per-company-and-user cache with in-flight sharing for the catalog GETs (filter options, branches, warehouses, accounts, supplier countries, import branches, POS categories); writes under the related prefixes invalidate it; cleared on logout. Specs included.

## Deferred (not implemented)
- **Async/streamed Excel exports** (kardex, books, journal, receivables) via outbox + BullMQ + `WorkbookWriter`: needs an export-job table/migration, a worker processor, storage + download link endpoint and ERP polling UI. Kardex is already capped at 20k rows and rejects larger ranges with `EXPORT_TOO_LARGE`.
- **Bounding the 46 `findMany` without `take`** on transactional tables: audited (mostly `id IN (…)` lookups, which are naturally bounded; the real candidates are `bank-movements`, `statement.service`, `vat-books`, `invoices-export`, `payable-balances`, `cash-shift-summary`); each needs a per-case decision.
- **Virtual scroll** in `libs/ui` table/entry-grid and **`@defer`**: needs the production bundle stats first (`docs/performance.md` §4).
- **ERP using cursor pagination**: endpoints are ready; screens still use page/total.

## Verification
- Typecheck api/domain/erp, lint (0 errors), unit tests (domain 1226 passing, ERP catalog cache, API cache/timing).
- `node tools/test-db/run.mjs api` on pos-checkout, parameters, sales-history, entries, invoicing, kardex, membership specs: passing.
