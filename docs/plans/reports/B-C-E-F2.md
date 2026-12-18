# Reports · Blocks B, C, E and F2 (one branch)

**Status: DRAFT, waiting for user approval.** Master plan: `docs/plans/reports/00-master-plan.md` (§1–§4, §1.7 and §2.4 for F2). Backlog: `docs/backlog/reports.md`, `docs/backlog/accounting.md` (HU-CON-35). Foundations: `docs/plans/reports/A-foundations.md` (merged, commit `137a60a`).

| Block | Stories | Permission |
|---|---|---|
| B · Sales | HU-REP-01, HU-REP-07 | `reports.sales.view` |
| C · Inventory | HU-REP-02 | `reports.inventory.view` |
| E · Fiscal and audit | HU-REP-05, HU-REP-06 | `reports.fiscal.view`, `audit.view` |
| F2 · Accounting summary | HU-CON-35 | `accounting.reports.view` |

No new permissions. **No migration planned** (the reports are read-only). If an `EXPLAIN` on realistic data asks for an index, one index-only migration `reports_bce_indexes` is added (raw SQL, no model change). The four blocks touch separate folders; they share only `reports.module.ts`, `reports.routes.ts`, `reports-tabs.ts`, `app.module.ts`.

## What exists today (checked)
- Block A is in: `ReportScopeService`, `ReportReader` (read-only tx, 15 s, company id from CLS), `ReportExportService` (audits `reports.exported`), `common/export` kit, ERP reports shell with `ReportPage`, `rs-report-layout`, `rs-bar-chart`, `rs-line-chart`, `rs-share-bar`, `rs-export-menu`. `reports.module.ts` has no controllers yet; the ERP areas show "Disponible próximamente".
- `SaleItem` has **no cost snapshot**. The cost of each sale is in `stock_movements.unit_cost` (type `SALE`, `ref_type` of the sale, `ref_id` = sale id; `pos-payment.service.ts:801` writes `product.cost`); cancellations (`SALE_CANCELLATION`) and returns (`RETURN`, `ref_type SALE_RETURN`) are movements too. Order dispatches (`sales-order-dispatch.service.ts`) also create sales.
- Average cost is **one number per product** (`Product.cost`), not per warehouse. `StockLevel.quantity` is per warehouse; `StockMovement.balance_after` is the running balance (the kardex).
- Net sales inputs: `Sale` (`status` `COMPLETED | CANCELLATION_PENDING | CANCELLED`, `origin` `POS | ORDER`, `branch_id`, `created_by_id`, `customer_id` → `CustomerSector`), `SaleItem`, `SalePayment` (`method` `CASH | QR | CARD | TRANSFER | CREDIT`, `due_date` only for CREDIT), `SaleReturn` (`status`, `approved_at`, `total`) and `CreditNote` (`return_id` null = price adjustment).
- `SalesHistoryService` filters with `SaleVisibilityService`; the reports must use the same branch scope (`ReportScope.branchIds`).
- Invoices: `Invoice.status` `PENDING | SENDING | VALID | REJECTED | CANCELLATION_PENDING | CANCELLED`, `cancelled_at`, `cancellation_reason_code`, `last_error`. The user who cancelled is only in `AuditLog` (`sales.cancellation.approve`).
- **Contingency is retired** (client rule 12 Nov 2026, HU-FAC-14…17 retired): there is no contingency model.
- VAT books: `VatBooksService.sales()/purchases()` and `VatBookExportService.export()` in `invoicing`.
- There is **no price-list export** today: `PricesController` only has list, bulk preview/apply and one product.
- `AuditLog` has `before/after` JSON, `ip`, `user_agent`; indexed by `(company_id, created_at desc)` and `(entity, entity_id)`; no `audit.view` endpoint yet.
- F2 owners: `ReceivablesService.aging`, `PayablesService`, `VatPeriodsService.list`, `StatementsService.incomeStatement`, `TaxCalendarService.pending`, `PendingPostingsService.list('WAITING')`, `EntriesService` (drafts), `ClosingsService.list/detail`, `BankAccountsService`, `AccountBalances`.

## Acceptance criteria → concrete checks
### HU-REP-01 · Sales summary (block B)
| Criterion | Test |
|---|---|
| Groups by branch, seller, product, brand, sector, customer | int: one fixture sale set, each `groupBy` returns the expected rows and the same total |
| Net sales = completed sales − approved returns (− price-adjustment credit notes) of the period; cancelled excluded; `CANCELLATION_PENDING` still counts | int: sale, cancelled sale, return, pending cancellation |
| Compares with the previous period of equal length (delta and %) | unit `periodDelta` (A) + int with `compare=true` |
| Filters by origin POS / ORDER | int |
| Margin only with `inventory.costs.view` | int: without the permission the cost, margin columns and KPI are absent from the JSON and from the export |
| Excel and PDF; total equals the sales history for the same filter | int: reconciliation `SalesHistoryService.list` total = report gross; xlsx total = API total; export audited |
| Branch scope and tenant isolation | int: two companies, two branches, a branch-limited user |

### HU-REP-07 · Payment methods, branch vs month, daily report, price list (block B)
| Criterion | Test |
|---|---|
| Splits cash / digital (QR, card, transfer) / credit (`groupPaymentMethods`) | unit (domain) + int; amounts net of cash `change` |
| Branch report compares each branch with the previous month | int: month and previous month fixture |
| Daily report = one La Paz business day; prints / saves PDF; linked from the cash-register close | int PDF smoke; ERP spec: link on `cash-closing.page` and `/reports/sales/daily/print` renders without the shell |
| Exported price list has no costs except with `inventory.costs.view` (decision #54) | int: export with and without the permission; the cost column is absent without it |

### HU-REP-02 · Inventory (block C)
| Criterion | Test |
|---|---|
| Valued stock = `quantity × Product.cost` per warehouse / category / brand; total reconciles with the kardex | int: Σ `StockLevel` = Σ last `balance_after` per product and warehouse from the kardex, and value = Σ qty × cost; also against `StockQueriesService` |
| Turnover and days of inventory per product | unit `inventoryTurnover` + int |
| No-movement products in N days (default 90, filter) | int |
| Stock-outs: stock ≤ 0 or below `StockThreshold`, with quantity still to be received (open purchase-order lines) | int |
| Values only with `inventory.costs.view` | int: columns/KPIs absent without it; quantities stay |
| Tenant isolation, warehouse/branch scope | int |

### HU-REP-05 · Fiscal (block E)
| Criterion | Test |
|---|---|
| VAT books reachable and **not recalculated** | int: `/reports/fiscal/vat-books/*` equals `VatBooksService` output and export (same file bytes) for the same period |
| Cancelled invoices with reason, date and user | int: invoice cancelled through the real flow; user from the approval audit entry |
| Contingency (**see decision 1**): invoices not issued in SIAT with their state | int |
| Excel and PDF | int + audit |

### HU-REP-06 · Audit (block E)
| Criterion | Test |
|---|---|
| Filters by user, entity, action, date range | int |
| Shows before / after | int + ERP spec of the drawer |
| Only `audit.view`; read-only; paginated | int: 403 without it; no write route exists; page size cap |
| Sensitive keys are redacted in `before/after` | unit + int |
| Tenant isolation | int: company A never sees B's rows |

### HU-CON-35 · Accounting summary (block F2)
| Criterion | Test |
|---|---|
| KPIs Caja y bancos, CxC vencido, CxP, IVA estimado del mes, Resultado del mes; each equals its owner | int reconciliation per KPI vs `ReceivablesService.aging`, `PayablesService`, `VatPeriodsService`, `StatementsService.incomeStatement`, account balances |
| Upcoming tax due dates, "Eventos en espera", drafts, month-close state | int vs `TaxCalendarService.pending`, `PendingPostingsService`, entries, `ClosingsService` |
| First tab, only with `accounting.reports.view` | int 403 + ERP spec of `accounting-tabs` |
| Indicator without source is omitted; a failing widget does not tumble the rest; skeleton and retry per widget | int (provider throws → others answer, failed one reported) + ERP spec |
| Tenant isolation | int |

## Model
No Prisma change, no new table, nothing in `TENANT_MODELS`. Raw SQL always uses `ofCompany(...)` from `report-sql.ts`. Possible index-only migration `reports_bce_indexes` (see top).

## Domain (`libs/domain/src/lib/reports.ts`, unit-tested, `Decimal`)
- `groupPaymentMethods(rows)` → `{ cash, digital, credit }` (REP-07 AC1; cash net of change).
- `inventoryTurnover({ costOfSales, averageInventory, days })` → `{ turnover, daysOfInventory }`; zero inventory → `null`.
- `netSales({ gross, returns, adjustments })` and `marginPercent(sales, cost)` (zero sales → `null`).
- `isDigitalMethod(method)`.
- Types: `SalesGroupBy`, `SalesSummaryRow`, `PaymentMethodRow`, `BranchMonthRow`, `DailyReport`, `InventoryValuationRow`, `TurnoverRow`, `NoMovementRow`, `StockoutRow`, `CancelledInvoiceRow`, `UnissuedInvoiceRow`, `AuditLogRow`, `AccountingSummary` (`libs/domain/src/lib/accounting-summary.ts`) with its widget union.
- No state machine (read-only).

## API
All under `apps/api/src/modules/reports/`; `GET` + `/export?format=xlsx|pdf` where noted. Errors reuse A's `REPORT_RANGE_TOO_LARGE`, `REPORT_INVALID_RANGE`, `REPORT_BRANCH_FORBIDDEN`, `REPORT_TIMEOUT`; new: `REPORT_UNKNOWN_GROUP` (bad `groupBy`). Audit: every export logs `reports.exported`; reading the audit log itself is not audited. No outbox.

### B · `sales/`
| Route | Permission | Notes |
|---|---|---|
| `GET /reports/sales/summary` (+`/export`) | `reports.sales.view` | `groupBy`, `origin`, `compare`; cost/margin only with `inventory.costs.view` (server omits the fields) |
| `GET /reports/sales/payment-methods` (+`/export`) | same | |
| `GET /reports/sales/branch-month` (+`/export`) | same | `month` = YYYY-MM vs previous month |
| `GET /reports/sales/daily` (+`/export`) | same | one day `date`, branch; sales, count, collected per method |
| `GET /sales/prices/export?format=xlsx` | the existing prices-list permission | **new in `PricesController`**; cost and margin columns only with `inventory.costs.view` |

Services: `SalesReportService` (raw SQL: sales + returns + movements for cost), `PaymentMethodReportService`, `DailyReportService`, `SalesReportExportService`. `SalesModule` exports what the price export needs; `ReportsModule` imports `SalesModule` only if it reuses `SaleVisibilityService`, otherwise it relies on `ReportScope`.

### C · `inventory/`
`GET /reports/inventory/valuation`, `/turnover`, `/no-movement` (`days`, default 90), `/stockouts`, each with `/export`; `reports.inventory.view`. `InventoryReportService`. Warehouse filter limited to the user's branches' warehouses.

### E · `fiscal/` and `audit/`
- `GET /reports/fiscal/vat-books/sales|purchases` (+`/export`) → delegates to `VatBooksService` / `VatBookExportService` (exported from `InvoicingModule`); `reports.fiscal.view`.
- `GET /reports/fiscal/cancelled` (+`/export`): `cancelled_at` in range, reason label from `SiatCatalogsService`, user from audit.
- `GET /reports/fiscal/unissued` (+`/export`): see decision 1.
- `GET /reports/audit/log` (keyset pagination, `userId`, `entity`, `action`, `from`, `to`) and `GET /reports/audit/log/:id`; `audit.view`; `AuditLogReportService` reads `prisma.tenant`-scoped `AuditLog` (company filter explicit), redacts keys matching password/token/secret/hash. Filter option lists: `GET /reports/audit/filters` (actions, entities seen).

### F2 · `accounting/summary/`
`GET /accounting/summary` (`accounting.reports.view`): `AccountingSummaryService` builds each indicator through a small provider and `Promise.allSettled`; a failed one comes back as `{ key, error: true }` and is logged; the response never fails as a whole. Needs `AccountingModule` to import `InvoicingModule` (VAT periods) and `PurchasingModule` (payables) services; export them there (check for circular imports at build). Cash and banks: balance of the cash and bank ledger accounts (`AccountBalances` / `BankAccountsService`); omitted if the account mapping does not exist.

## ERP screens (no `IN-xx/VE-xx` screen code; anatomy of master plan §2.2)
- `features/reports/sales/`: `sales-summary.page`, `payment-methods.page`, `branch-month.page`, `daily.page` + `daily-print.page` (route `/reports/sales/daily/print`, outside the shell) using `rs-tabs` inside the Ventas area. Link "Reporte diario" in `cash-closing.page`.
- `features/reports/inventory/`: `valuation.page`, `turnover.page`, `no-movement.page`, `stockouts.page`.
- `features/reports/fiscal/`: `vat-books.page` (links to the existing books), `cancelled.page`, `unissued.page`.
- `features/reports/audit/`: `audit-log.page` with `rs-drawer` for before/after.
- `features/accounting/summary/`: `summary.page` first tab in `accounting-tabs.ts`; per-widget skeleton and "Reintentar"; two columns for "Próximos vencimientos" and "Eventos en espera"; month-close card linking to Cierres.
- Components reused: `rs-report-layout`, `rs-kpi-card`, `rs-doc-table`, `rs-filter-bar`, `rs-date-range-picker` (A presets), `rs-select`, `rs-bar-chart`, `rs-line-chart`, `rs-share-bar`, `rs-export-menu`, `rs-drawer`, `rs-note`, `rs-empty-state`, `rs-skeleton`. **No new `libs/ui` component.**
- Cost columns disappear (not "—") without `inventory.costs.view`; `Bs 1.234,56`; es-BO texts; filters in the URL (`ReportPage`).
- Print layout styles for the daily report in its own `.scss`.

## Tests
- **Unit:** domain functions; export-header helpers; audit redaction; `canSee…` of the new tabs; each ERP page (states, URL filters, cost hiding, forbidden).
- **Integration** (real Postgres, `TEST_DB_NAME=rodasoft_test_reports_bcef2`, `SECRETS_KEY` generated): per report: totals, tenant isolation (2 companies), branch scope, 403 without permission, `REPORT_RANGE_TOO_LARGE`, costs absent without `inventory.costs.view`, **reconciliation** (net sales = sales history; valued stock = kardex; VAT books = `VatBooksService`; summary KPIs = owners), export total = API total and audited, export streams within the 366-day cap. `stock-auditor` reviews the inventory SQL.
- **E2E:** a smoke flow in `apps/erp-e2e` (open Reportes → Ventas → export; open Contabilidad → Resumen) if the local e2e environment allows; otherwise listed as not run.
- **Review agents:** `reviewer`, `ui-checker`, `stock-auditor`.

## Open decisions used with a default (configurable where it is a business rule)
1. **Contingency (REP-05 AC3):** retired → report "Facturas no emitidas en SIAT": invoices `PENDING`, `SENDING`, `REJECTED` with state, last attempt and error. Proposed replacement for the criterion; needs your OK.
2. **Cost of sales (master §5.2):** the `unit_cost` snapshot of the `SALE`, `SALE_CANCELLATION` and `RETURN` stock movements of each sale; fallback `Product.cost` when the movement has none. No new table.
3. **Net sales:** `COMPLETED` + `CANCELLATION_PENDING` sales by `created_at` − `APPROVED` returns by `approved_at` − price-adjustment credit notes (return-less) by `issued_at`; credit notes born from a return are **not** subtracted twice. KPIs show gross, returns and net.
4. **Digital** = QR, card, transfer; **credit** = `CREDIT` (master §5.3).
5. **Valued stock** uses the single `Product.cost` (no per-warehouse cost exists); the kardex reconciliation is on quantity per warehouse plus value = Σ qty × cost.
6. **Turnover:** cost of sales of the range / average of opening and closing valued stock (closing = current stock, opening rebuilt from movements).
7. **No-movement default 90 days**; range max 366 days; no cache.
8. **Price list export** (missing today) is built in block B: xlsx only, same filters as the list.
9. Audit **redaction** of sensitive keys, 100 rows per page, keyset pagination.

## Risks and doubts
- No cost snapshot on `SaleItem`: margin depends on the stock movement lookup; sales without a movement fall back to the current cost (documented in the export footer).
- Raw SQL over `sales`/`sale_items`/`stock_movements`: validate with `EXPLAIN`; index migration only if needed.
- The cash/bank accounts for "Caja y bancos" may not be tagged in the chart; if no source exists the KPI is omitted (per criterion).
- Possible circular imports when `AccountingModule` imports `InvoicingModule`/`PurchasingModule`.
- Other local branches (`feat-hu-con-24-28`, `feat-hu-con-29-30`, `feat-hu-con-06`) may also edit `accounting-tabs.ts`; the conflict is a one-line array entry.
- The user who cancelled an invoice comes from `AuditLog`; older cancellations without an audit row show "—".

## Questions for you before I build
1. Decision 1 (contingency → "no emitidas en SIAT") OK?
2. Decision 3 (net sales formula) and decision 2 (cost snapshot) OK?
3. Is it OK to add the price-list **export** endpoint (HU-VEN-26 only has the list)?
4. Do you want one MR for the four blocks, as planned?

## Files expected to change
- New: `libs/domain/src/lib/{reports (extend),accounting-summary}.ts`; `apps/api/src/modules/reports/{sales,inventory,fiscal,audit}/**`; `apps/api/src/modules/accounting/summary/**`; `apps/erp/src/app/features/reports/{sales,inventory,fiscal,audit}/**`; `apps/erp/src/app/features/accounting/summary/**`.
- Modified: `apps/api/src/modules/reports/reports.module.ts` and `reports.errors.ts`; `apps/api/src/modules/sales/pricing/{prices.controller,prices.service}.ts`; `apps/api/src/modules/invoicing/invoicing.module.ts`; `apps/api/src/modules/purchasing/purchasing.module.ts` (and payables module); `apps/api/src/modules/accounting/accounting.module.ts`; `apps/erp/src/app/features/reports/{reports.routes,reports-tabs}.ts`; `apps/erp/src/app/features/accounting/{accounting-tabs,accounting.routes}.ts`; `apps/erp/src/app/features/sales/cash/cash-closing.page.{ts,html}`; `libs/domain` barrel; `docs/backlog/reports.md`, `docs/backlog/accounting.md` (status).
- Optional: `apps/api/prisma/migrations/<ts>_reports_bce_indexes/`.

## Before finishing
`NX_DAEMON=false pnpm nx affected -t lint typecheck test` with no errors; integration specs through `tools/test-db/run.mjs`. No commit, push or MR from this session (the parent session does it).
