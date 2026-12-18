# Reports · Blocks D and F1

**Status: APPROVED by the user on 17 Dec 2026** (cash flow from documents, decision 1 confirmed; D and F1 built in two parallel sessions). Master plan: `docs/plans/reports/00-master-plan.md` (§1.7, §2.3, §2.4, §3, §4). Backlog: `docs/backlog/reports.md` (HU-REP-03, HU-REP-04), Sheet (HU-BC-05, HU-BC-08). Built on blocks A, B, C, E and F2 (merged into `develop`, `b4adeee`).

| Block | Stories | Permission |
|---|---|---|
| D · Purchasing and finance reports | HU-REP-03, HU-REP-04 | `reports.purchasing.view`, `reports.finance.view` (+ `inventory.costs.view` for gross profit) |
| F1 · Home and alerts | HU-BC-05, HU-BC-08 | none new: each widget and task follows the permission of its source screen |

No new permissions. **No migration planned** (read-only). If an `EXPLAIN` on realistic data asks for an index, one index-only migration `reports_d_indexes` is added. The two blocks touch separate folders (`modules/reports/{purchasing,finance}` vs `modules/dashboard`, `features/reports` vs `features/home` + `layout`); they share only `app.module.ts` and the `exports` of some owner modules.

## What exists today (checked in `develop`)
- Reports kit: `ReportScopeService`, `ReportReader`, `ReportExportService`, `ReportTableExporter`, `report-sql.ts` (`ofCompany`, `inBranches`, `inRange`), the generic ERP `ReportTablePage` driven by `ReportDef` (`report-areas.ts`), KPI cards with icon, accent and delta (`kpiView`). The ERP areas **Compras** and **Finanzas** still show "Disponible próximamente" (`BUILT_AREAS` in `reports.routes.ts`).
- Cost of sales: block B/C rule = `unit_cost` of the `SALE`, `SALE_CANCELLATION` and `RETURN` stock movements, fallback `Product.cost` (`sales-report.sql.ts`, `inventory-report.service.ts` turnover). Gross profit reuses that SQL, it does not write a third version.
- Purchasing: `PurchaseInvoice` (supplier, date, currency, exchange rate, total), `PurchaseOrder` + items with `quantity` / `received_quantity`, `expected_at`, `warehouse_id` (already used by the stock-outs report).
- Aging: `ReceivablesService.aging()` (accounting, HU-CON-14) and the pure `payablesAging()` in `libs/domain/src/lib/purchasing-payables.ts` (HU-COM-20, converts USD with each document's rate). ERP screens: `/accounting/aging` and the payables screen.
- Money in and out: `SalePayment` (non-credit methods), `Collection` (receivables), `SupplierPayment`, `CashMovement`, `BankMovement` (bank statements, HU-CON reconciliation).
- F1 sources (all exist): `cash-shifts.service.ts`, `cash-shift-review.service.ts`, `stock-queries.service.ts` + `StockThreshold`, `Transfer` (`IN_TRANSIT`, `PARTIALLY_RECEIVED`), `invoice-queries.service.ts` (`PENDING`, `REJECTED`), `siat-system-status.service.ts`, `approvals-inbox.service.ts`, `SalesOrder`, `ReceivablesService`, `PayablesService`, and block B's `SalesReportService`.
- Home today: `features/home/home.page.ts`, inline template with four "—" placeholders. The topbar bell calls `comingSoon('Las alertas')` in `layout/shell.component.ts`. `rs-drawer` exists in `libs/ui`.

## Acceptance criteria → concrete checks
### HU-REP-03 · Purchasing (block D)
| Criterion | Test |
|---|---|
| Purchases by supplier and period, from purchase invoices, in Bs (USD at each invoice's rate), with change vs the previous period | int: Bs and USD invoices, a cancelled one excluded; `compare=true` gives previous and delta |
| KPIs: total purchased, invoices, suppliers; bar chart top 10 | int + ERP spec |
| Goods to be received = ordered − received per PO and product, with expected date; only open orders (not cancelled / fully received) | int: partial receipt, cancelled PO, received PO |
| KPIs to receive: pending items, pending value (value only with `inventory.costs.view`) | int: value column absent without the permission |
| Exports Excel and PDF, audited | int: xlsx total = API total; `reports.exported` in `AuditLog` |
| Branch scope (warehouse's branch / invoice's branch) and tenant isolation | int: two companies, branch-limited user |

### HU-REP-04 · Finance (block D)
| Criterion | Test |
|---|---|
| Receivables and payables by age bucket, **reusing** `ReceivablesService.aging()` and `payablesAging()` | int: report buckets = owner service buckets (reconciliation) |
| Cash flow by week or month: inflows, outflows, net, per concept | int: one fixture of each source → expected rows; no movement counted twice (see open question 1) |
| Gross profit = net sales − cost of sales, margin %, by month, branch and category | int: equals block B net sales and the cost of sales of block C for the same range |
| Gross profit only with `inventory.costs.view` (inside `reports.finance.view`) | int: without it the endpoint answers 403 `REPORT_COSTS_REQUIRED` and the ERP hides the tab |
| Only with `reports.finance.view` | int: 403 without it |

### HU-BC-05 · Home (block F1)
| Criterion | Test |
|---|---|
| Indicators and tasks of the day by role: sales, cash, low stock, pending invoices; web orders hidden until the store exists | ERP spec per role (cashier, warehouse, management, nothing visible) |
| Each widget appears only if the user has its source permission | int: per provider, permission absent → widget absent |
| Works with one or several branches, follows the active branch (HU-BC-06) | int: branch scope; ERP spec reloads on branch change |
| Each figure equals its report or source screen | int: "Ventas de hoy" = sales report net sales for today |
| A failing widget does not take the others down | int: a provider that throws → the others answer, the failure is logged |
| No visible widget → a note with quick links | ERP spec |

### HU-BC-08 · Alerts and tasks (block F1)
| Criterion | Test |
|---|---|
| Panel with approvals, transfers to receive, rejected invoices, receivables and payables due in 7 days (+ pending invoices, cash shifts to review, orders to dispatch) | int: one task per provider with its count and link |
| Only counts what the user can resolve | int: per provider permission |
| Nothing pending → "Todo al día" | ERP spec |
| Badge with the total on the bell; refresh on navigation and every 60 s while the tab is visible | ERP spec with fake timers and `visibilitychange` |
| A failing provider is skipped and logged | int |

## Model
No change. Optional index-only migration `reports_d_indexes` if `EXPLAIN` asks for it (`purchase_invoices (company_id, invoice_date)` is the likely one).

## Domain (`libs/domain`, unit-tested, `Decimal`)
- `reports.ts`: `cashFlowBuckets(rows, granularity, from, to)` (weeks Monday-based in La Paz, months), `grossProfit(net, cost)` → profit and margin % (zero net → no margin).
- New `dashboard.ts`: the contract of master plan §1.7 (`DashboardWidget`, `PendingTask`, `DashboardHome`, `DashboardTasks`) and `DASHBOARD_TASK_ORDER` (danger first, then by count).

## API
Reports (in `ReportsModule`, `ReportController` pattern of block B, export through `ReportTableExporter`):
| Method · route | Permission | Notes |
|---|---|---|
| `GET /reports/purchasing/by-supplier` (+ `/export`) | `reports.purchasing.view` | `compare` supported |
| `GET /reports/purchasing/to-receive` (+ `/export`) | `reports.purchasing.view` | value columns only with `inventory.costs.view` |
| `GET /reports/finance/aging` (+ `/export`) | `reports.finance.view` | `side=receivables|payables`; delegates to the owners (owner modules export the services) |
| `GET /reports/finance/cash-flow` (+ `/export`) | `reports.finance.view` | `granularity=week|month` |
| `GET /reports/finance/gross-profit` (+ `/export`) | `reports.finance.view` + `inventory.costs.view` | `groupBy=month|branch|category`; error `REPORT_COSTS_REQUIRED` |

Dashboard (new `modules/dashboard`):
- `GET /dashboard/home` → `DashboardHome { widgets, generatedAt }`; `GET /dashboard/tasks` → `DashboardTasks { tasks, total }`. Authenticated, no `@RequirePermissions`: each provider checks its own permission and branch scope.
- Providers registered through the `DASHBOARD_PROVIDERS` token; each owner module provides its own (`SalesDashboardProvider`, `CashDashboardProvider`, `InventoryDashboardProvider`, `InvoicingDashboardProvider`, `ApprovalsDashboardProvider`, `OrdersDashboardProvider`, `ReceivablesDashboardProvider`, `PayablesDashboardProvider`), so `dashboard` never reads their tables.
- `Promise.allSettled`, each provider with a 1 s timeout; a rejected one is skipped and logged with its key. No cache in v1.
- Read-only: no audit, no outbox.

## ERP screens (anatomy of master plan §2.2; libs/ui is the design source)
- **Reportes › Compras**: tabs "Por proveedor" and "Por recibir", both `ReportDef` entries on the generic `ReportTablePage` (no new page).
- **Reportes › Finanzas**: "Antigüedad CxC / CxP" (`side` filter, bar chart by bucket, link to `/accounting/aging` and payables), "Flujo de caja" (`rs-line-chart` net per period + table concept × period), "Utilidad bruta" (bar chart per month/branch/category; tab hidden without `inventory.costs.view`).
- **Inicio** (`features/home/home.page.{ts,html,scss}`, split out of the inline template): greeting + branch, a row of `rs-kpi-card` (icon, accent, delta vs yesterday), "Tareas de hoy" list, "Ventas últimos 14 días" `rs-line-chart` only for who sees sales, `rs-note` with quick links when nothing is visible. Skeleton and per-widget error with "Reintentar".
- **Alerts drawer**: the bell opens `rs-drawer` with the tasks of `/dashboard/tasks`; badge with the total on the bell (header input); "Todo al día" empty state; refresh on navigation end and every 60 s while `document.visibilityState === 'visible'`.
- New `libs/ui` component **`rs-task-list`** (item: icon, label, count pill by severity, link), used by Home and the drawer, because no current component is a linked list with a count. The accounting summary's "Por hacer" list moves onto it.

## Tests
- Unit (domain): cash flow buckets (week edges, empty periods), gross profit (zero net, negative margin), task ordering.
- Integration (Postgres, `TEST_DB_NAME=rodasoft_test_reports_df1`): per report and per provider, two companies and two branches, permission absent, reconciliation with the owner, a throwing provider.
- ERP specs: Home by role, drawer with fake timers, report defs of the new areas, cost-gated tab.
- `libs/ui`: `rs-task-list` spec; header bell badge.
- E2E (if the Playwright setup in the main checkout allows): log in as management, Home shows the cards, the bell opens the drawer.

## Open decisions used with a default
1. **Confirmed by the user.** Cash flow sources must not double count: inflows = non-credit `SalePayment` + `Collection`; outflows = `SupplierPayment` + `CashMovement` of type expense/withdrawal; `BankMovement` only when it is not linked to a collection, a supplier payment or a cash deposit (bank fees, interest, other). Concepts: "Ventas al contado", "Cobranzas", "Pagos a proveedores", "Gastos de caja", "Otros movimientos bancarios".
2. Home deltas: today vs yesterday (same hours not trimmed); month figures vs the previous month.
3. Receivables/payables "due soon" = due within 7 days, overdue included in its own task.
4. Bell refresh every 60 s, paused while the tab is hidden.
5. Web orders: hidden until HU-TIE (no `WEB` origin today).

## Risks and doubts
- Cash flow is the only report that combines four sources; the double-count rule above is a default to confirm.
- Dashboard providers run on every Home load: each must stay ≤ 300 ms on realistic data (no cache in v1).
- The ERP initial budget: Home is in the initial route, so its new imports (line chart, task list) are measured with `nx build erp --configuration=production`.

## Files expected to change
- New: `apps/api/src/modules/reports/{purchasing,finance}/**`, `apps/api/src/modules/dashboard/**`, per-module `*-dashboard.provider.ts`, `libs/domain/src/lib/dashboard.ts`, `libs/ui/src/lib/task-list/**`, `apps/erp/src/app/features/home/home.page.{html,scss,spec.ts}`, `apps/erp/src/app/layout/alerts-drawer.*`, `apps/erp/src/app/core/dashboard-api.service.ts`.
- Modified: `reports.module.ts`, `app.module.ts`, owner modules (`exports`/`providers`), `libs/domain/src/lib/reports.ts` + `index.ts`, `report-areas.ts`, `reports.routes.ts`, `home.page.ts`, `layout/shell.component.ts`, `libs/ui` header (bell badge input) and barrels, `features/accounting/summary/summary.page.*` (to `rs-task-list`), `docs/backlog/reports.md` (status).

## Before finishing
`pnpm nx affected -t lint typecheck test` with no errors, integration tests with the isolated runner, `nx build erp --configuration=production` under budget, and a browser pass over Compras, Finanzas, Inicio and the drawer.
