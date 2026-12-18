# Reports · Block A · Foundations

Master plan: `docs/plans/reports/00-master-plan.md` (§1, §4). Backlog: `docs/backlog/reports.md`. No story of its own: it is the base for HU-REP-01…07, HU-BC-05, HU-BC-08 and HU-CON-35. No report figure is computed here; blocks B–F add them. No database migration.

## Acceptance criteria → checks
| Criterion | Test |
|---|---|
| 5 per-area permissions exist (`reports.sales.view`, `reports.inventory.view`, `reports.purchasing.view`, `reports.finance.view`, `reports.fiscal.view`); `reports.view` is gone | unit: catalog and `DEFAULT_ROLES` in `libs/domain` |
| Sync gives the 5 keys to every role that held `reports.view` (custom roles included), then deletes `reports.view`; running it twice changes nothing | integration: extend `apps/api/src/common/access/permission-sync.int.spec.ts` |
| The "Reportes" menu item shows with any `reports.*` permission or with `audit.view` | spec: `apps/erp/src/app/layout/navigation.ts` |
| Accounting book exports produce the same files after the export kit moves | existing books tests + a smoke test of the exported xlsx/pdf |
| Range > 366 days → `REPORT_RANGE_TOO_LARGE`; `to < from` → `REPORT_INVALID_RANGE` | unit: report query validation |
| A branch-limited user cannot ask for another branch (`REPORT_BRANCH_FORBIDDEN`); no branch given → their operable branches | integration: `ReportScopeService` |
| Raw SQL always carries the company filter and stops at 15 s | integration: `ReportReader` with two companies |
| Every export is audited as `reports.exported` | integration |
| `/reports` opens the first allowed area; an area without permission goes home with a toast | specs: reports layout and guard |
| Filters live in the URL and reload with debounce; states loading, empty, error, forbidden | spec: `report-page` |
| Charts are accessible (`role="img"` + summary `aria-label`) and work in light and dark | specs of each `libs/ui` component |

## Model
No migration. Permissions are data loaded by the seed and by `pnpm db:sync-permissions`.

## Domain
- `libs/domain/src/lib/permissions.ts`:
  - Add the 5 keys with labels "Ver reportes de ventas", "Ver reportes de inventario", "Ver reportes de compras", "Ver reportes financieros", "Ver reportes fiscales". Remove `reports.view`.
  - `accountant` gets the 5 keys; `warehouse` gets `reports.inventory.view` (add it explicitly: `byPrefix('inventory.')` does not cover it). `admin` and `management` get them through `ALL_PERMISSIONS`.
  - New `PERMISSION_REPLACEMENTS: Readonly<Record<string, readonly Permission[]>> = { 'reports.view': [the 5 keys] }`.
  - Update the `can.directive.ts` doc example that cites `reports.view`.
- New `libs/domain/src/lib/reports.ts` (exported from the barrel):
  - Types: `ReportResult<Row>` (`range`, `comparison?`, `kpis: ReportKpi[]`, `series?: ReportSeries[]`, `rows`, `totals?`, `page?`, `generatedAt`), `ReportKpi` (`key`, `value` as Decimal string, `previous?`, `unit: 'BOB' | 'count' | 'percent' | 'days'`), `ReportSeries` (`key`, `label`, `points: { x: string; y: string }[]`, `compare?`), `ReportRange`, `ReportFormat = 'xlsx' | 'pdf'`.
  - `REPORT_MAX_DAYS = 366`.
  - Pure functions with unit tests: `reportRangeDays(from, to)`; `previousRange(from, to, mode: 'period' | 'month')` (same length immediately before, or the previous calendar month); `periodDelta(current, previous)` → `{ delta, pct }` with `Decimal`, `pct = null` when previous is 0.
  - Payment grouping, turnover and gross profit belong to blocks B–D.

## API
### Shared export kit — `apps/api/src/common/export/`
- `file-types.ts`: `XLSX_TYPE`, `PDF_TYPE`, `ExportFile { filename; contentType; content: Buffer }`.
- `safe-text.ts`: `safeText(value: string | null | undefined)` — the CRM version (null-safe, also escapes `\t` and `\r`).
- `xlsx.ts`: `createStreamingWorkbook`, `addStreamedRow`, `addXlsxTitle(sheet, heading, header: ExportHeader, streaming?)` where `ExportHeader = { company; nit; range }`.
- `pdf.ts`: `createReportPdf({ heading, infoTitle, header }, body)` — letter page, company/NIT/range heading, "Página n de m" footer, buffered pages.
- `filename.ts`: `dmy(day)`, `reportFilename(base, from, to, format)` → `ventas-resumen-2026-12-01-2026-12-31.xlsx`.
- `send-file.ts`: `sendFile(res, file)` → sets `Content-Type` and `Content-Disposition` and returns `StreamableFile` (replaces the private `file()` of `BooksController`, which now calls it).
- `apps/api/src/modules/accounting/books/book-pdf.ts` keeps only what is specific to legal books (folios, `BORRADOR`, signatures, `createBookPdf`, `createStreamingBookPdf`, `bookFilename`) and imports/re-exports the generic helpers, so its callers do not change. No change in output.
- Replace the 8 local `XLSX_TYPE` constants (`accounting-validation.ts`, `crm-format.ts`, `crm-customers.controller.ts`, `kardex.controller.ts`, `product-import.controller.ts`, `invoices-export.service.ts`, `payables-export.service.ts`, `suppliers-export.service.ts`) and the 3 `safeText` copies (`accounting-validation.ts`, `crm-format.ts`, `kardex.service.ts`) with imports from the kit.

### ReportsModule skeleton — `apps/api/src/modules/reports/`, registered in `app.module.ts`
- `reports.errors.ts`: `REPORT_RANGE_TOO_LARGE`, `REPORT_INVALID_RANGE`, `REPORT_BRANCH_FORBIDDEN` (problem format of `common/filters/problem.filter.ts`, Spanish messages).
- `common/report-query.dto.ts`: `ReportQueryDto { from: string (YYYY-MM-DD); to: string; branchId?: uuid; compare?: boolean }` and `ReportExportQueryDto` adding `format: ReportFormat`; validation pipe.
- `common/report-scope.service.ts`: `resolve(query)` → `ReportScope { from, to, fromAt, toAt /* dayStart, nextDayStart of apps/api/src/modules/inventory/business-days.ts */, previous?, branchIds: string[] | null }`, using `MembershipService.operableBranchIds` and the CLS membership.
- `common/report-sql.ts`: `Prisma.sql` helpers `inRange(column, scope)`, `inBranches(column, scope)`, `ofCompany(column, companyId)`.
- `common/report-reader.service.ts`: `read(fn)` opens a read transaction with `SET LOCAL statement_timeout = '15s'` and passes the company id from CLS (throws if missing). Raw queries never rely on `prisma.tenant`.
- `common/report-export.service.ts`: `export(res, key, scope, build)` → builds the file, audits `AuditService.log({ action: 'reports.exported', … })` with report key, range and format, then `sendFile`.
- No routes yet; each block adds `GET /reports/<area>/<report>` and `/export` with `@RequirePermissions('reports.<area>.view')`.

### Permission sync — `apps/api/src/common/access/permission-sync.ts`
After adding new keys: for each `PERMISSION_REPLACEMENTS` entry whose old key exists, grant the replacement keys to every role (system or custom, every company) that holds the old key (`skipDuplicates`), then delete the old key's `RolePermission` rows and its `Permission` row. Same transaction. Update the header comment: replacements are the one case where a key is removed. Return the replaced keys in `PermissionSyncResult`, and print them in `apps/api/prisma/sync-permissions.ts`. Check that the seed does not recreate `reports.view`.

## ERP screens
- `apps/erp/src/app/features/reports/` (pattern of `features/accounting/`):
  - `reports-tabs.ts`: areas Ventas (`sales`), Inventario, Compras, Finanzas, Fiscal, Auditoría (`audit.view`), each with its permission; `canSeeReportsArea`.
  - `reports-permission.guard.ts`: `requiresReportsArea(area)`, `reportsHomeGuard` (a child guard, not a `redirectTo`: redirects resolve before the shell guard loads the context).
  - `reports.routes.ts`, `reports-layout.page.ts/.html/.scss` (`rs-sub-nav` + `router-outlet`).
  - `reports-api.service.ts`: `get<T>(path, filters)`, `export(path, filters, format)` → `saveBlob` (`core/file-download.ts`).
  - `shared/report-page.ts`: logic only — signals state `idle | loading | ready | empty | error | forbidden`, filters synced with query params (like `accounting/books/ledger.page.ts`), 300 ms debounce, `problemOf()` from `core/api-error.ts`, exporting flag. Default range: current month; default branch: the active one from `ContextStore`.
  - Each area shows `rs-empty-state` "Disponible próximamente" until its block lands.
- `app.routes.ts`: the `reports` placeholder → `loadChildren: () => import('./features/reports/reports.routes')`.
- `layout/navigation.ts`: `NAV_MODULE_PERMISSIONS` values become `string | readonly string[]`; `reports: ['reports.', 'audit.view']`.

### `libs/ui` (separate `.ts/.html/.scss/.spec.ts`, OnPush, `input()`, exported from barrels, shown in the design-system section)
- `rs-report-layout`: report frame with slots `[actions]`, `[filters]`, `[kpis]`, `[chart]`, `[table]`; input `state: 'loading' | 'ready' | 'empty' | 'error'`, `generatedAt`, `emptyTitle`, output `retry`; draws skeletons (`rs-skeleton`), `rs-empty-state` and the error with "Reintentar"; footer "Datos al dd/mm/aaaa hh:mm · Montos en Bs". Responsive: KPIs 2 columns on tablet, 1 on mobile.
- `rs-bar-chart`: `orientation: 'horizontal' | 'vertical'`, `series`, optional comparison series, value formatter, `ariaLabel`.
- `rs-line-chart`: time series with the previous period dashed.
- `rs-share-bar`: stacked proportion bar with legend.
- `rs-export-menu`: "Exportar" button + menu built on `rs-row-menu` (Excel, PDF, optional Imprimir); outputs the chosen format; `loading` input.
- Own SVG, no chart library. Follow the `dataviz` skill for palette and marks.
- Tokens in `libs/ui/src/styles/_tokens.scss`: `--chart-1…6`, `--chart-grid`, `--chart-axis`, `--chart-compare`, light and dark, contrast checked.
- `rs-date-range-picker`: optional `presets` input; new presets `today`, `this-week`, `this-month`, `previous-month`, `this-year` in `presetRange`. Default unchanged.
- Document the new components in `docs/ui-library.md`.

## Tests
- Unit: `reports.ts`, report query validation, default permissions and replacements, navigation, guard/redirect, `report-page`, the 5 `libs/ui` components, new date presets.
- Integration (Postgres via `tools/test-db/run.mjs`, `TEST_DB_NAME=rodasoft_test_reports_a`): permission sync replacement (system and custom roles, idempotent), `ReportScopeService`, `ReportReader` tenant isolation and timeout, export audit, accounting books after the kit move.
- E2E: none yet (no report exists).
- Review: `reviewer` and `ui-checker` agents.

## Open decisions used with a default
1. `warehouse` gets `reports.inventory.view`.
2. `safeText` = the CRM version (strictest).
3. Date presets Hoy, Esta semana, Este mes, Mes anterior, Este año.
4. Areas without reports show "Disponible próximamente".

## Risks
- A system role from which an admin removed `reports.view` gets none of the new keys: intended, only holders of the old key inherit.
- Blocks B–F all touch `reports.module.ts`, `reports.routes.ts` and `reports-tabs.ts`: merge A before opening them in parallel.
- No open branch touches these files.

## Files expected to change
- New: `libs/domain/src/lib/reports.ts`; `apps/api/src/common/export/**`; `apps/api/src/modules/reports/**`; `apps/erp/src/app/features/reports/**`; `libs/ui/src/lib/{report-layout,bar-chart,line-chart,share-bar,export-menu}/**`.
- Modified: `libs/domain/src/lib/permissions.ts` and barrel; `apps/api/src/common/access/permission-sync.ts` (+ int spec); `apps/api/prisma/sync-permissions.ts`; `apps/api/src/app.module.ts`; `apps/api/src/modules/accounting/books/book-pdf.ts`, `books.controller.ts`, `accounting-validation.ts`; `apps/api/src/modules/crm/crm-format.ts`; `apps/api/src/modules/inventory/kardex.service.ts`; the 8 files with a local `XLSX_TYPE`; `apps/erp/src/app/app.routes.ts`; `apps/erp/src/app/layout/navigation.ts`; ERP design-system section; `libs/ui/src/styles/_tokens.scss`; `libs/ui/src/lib/date-range-picker/**`; `libs/ui/src/lib/can/can.directive.ts`; `libs/ui` barrels; `docs/ui-library.md`.

## Before finishing
`pnpm nx affected -t lint typecheck test` with no errors. Existing databases need `pnpm db:sync-permissions` after the merge.
