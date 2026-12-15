# Performance: how to measure

Everything here is for local staging (`pnpm staging`) or a staging database. Never run the volume seed on production.

## 1. Slow queries (Postgres)

`docker-compose.yml` starts Postgres with `pg_stat_statements` and `log_min_duration_statement=300` (ms). After recreating the container (`docker compose up -d --force-recreate postgres`; for an existing volume also run `CREATE EXTENSION IF NOT EXISTS pg_stat_statements;`):

```sql
-- top 15 by total time
SELECT calls, round(total_exec_time::numeric) AS total_ms, round(mean_exec_time::numeric, 1) AS mean_ms, rows, left(query, 120) AS query
FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 15;
SELECT pg_stat_statements_reset();
```

Slow statements (>300 ms) also appear in the Postgres log (`docker logs rodasoft-postgres`).

## 2. Slow routes (API)

`TimingInterceptor` (`apps/api/src/common/timing`) adds `Server-Timing: app;dur=<ms>` to every response (browser devtools → Network → Timing) and logs `METHOD /route status Nms`, as a warning from 500 ms.

## 3. Volume data

```powershell
pnpm staging:db:deploy; pnpm staging:db:seed
pnpm perf:seed                      # 50k products, 500k stock movements, 200k journal lines
pnpm perf:seed -- --clean           # remove the synthetic rows
```

The script refuses to run unless `DATABASE_URL` points at a database whose name contains `staging` or `perf`.

## 4. ERP bundle analysis

The local `dist/` is a development build and says nothing about bundle size. Build for production with stats:

```powershell
pnpm nx build erp -c production --stats-json
npx esbuild-visualizer --metadata dist/apps/erp/stats.json --filename dist/apps/erp/stats.html
# or: npx source-map-explorer "dist/apps/erp/browser/*.js"   (needs sourceMap enabled)
```

Look for large lazy chunks and for libraries pulled into the initial bundle; those are the `@defer` / lazy-route candidates.
