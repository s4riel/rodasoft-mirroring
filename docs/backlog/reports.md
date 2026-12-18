# Backlog · Reports and dashboard (HU-REP, HU-BC-05, HU-BC-08, HU-CON-35)

Source: Google Sheets "Rodalaser Product Backlog v2" (Backlog sheet, rows HU-REP-01…07, HU-BC-05, HU-BC-08, HU-CON-35), read on 10 Dec 2026. The Sheet is authoritative for story text, role, priority and wave; if it changes, re-export this file.
Story text is translated to English; UI strings quoted in "…" stay in Spanish.

The Sheet only has acceptance criteria for HU-REP-07, HU-BC-05, HU-BC-08 and HU-CON-35. The criteria of HU-REP-01…06 below, and every criterion marked "(proposed)" on the dashboard stories, are **proposed** in the master plan (`docs/plans/reports/00-master-plan.md`, section 3) and still need client confirmation; copy them to the Sheet once confirmed.
The dashboard stories (block F) were pulled into this module by decision of the user: they reuse the report kit (queries, KPIs, charts). HU-BC-05 and HU-BC-08 belong to the base-common area, HU-CON-35 to accounting (`docs/backlog/accounting.md`).

## How to use it

- Master plan (architecture, UX, blocks, defaults): `docs/plans/reports/00-master-plan.md`.
- Plan each block with `/story-plan HU-REP-xx …`, build with `/story-build`. Block plans go to `docs/plans/reports/`.
- Reports is a **hub**: it reuses the services that already exist (VAT books, receivables/payables aging, audit log) and only builds what is missing.
- Exports are synchronous and streamed (pattern of `accounting/books`), with a maximum range of 366 days.
- Costs and margins are visible only with `inventory.costs.view` (decision #54); without it the API omits those columns.
- No Figma: `libs/ui` is the design source of truth. The VP-26/27/28 frames of HU-REP-07 are not mapped in the Sheet; screens follow the report anatomy of the master plan, section 2.

## Status summary (10 Dec 2026)

| Status | Stories |
| ------ | ------- |
| Implemented, pending merge (10) | HU-REP-01, HU-REP-02, HU-REP-03, HU-REP-04, HU-REP-05, HU-REP-06, HU-REP-07, HU-CON-35, HU-BC-05, HU-BC-08 (blocks B, C, D, E, F1, F2) |
| Pending (0) | — |

## Build order

| Block | Stories | Why this order |
| ----- | ------- | -------------- |
| A · Foundations | — | Per-area permissions (`reports.<area>.view`) and sync, shared export kit in `apps/api/src/common/export`, `ReportsModule` skeleton, ERP `reports` layout and report page template, `libs/ui` charts (`rs-bar-chart`, `rs-line-chart`, `rs-share-bar`) and `rs-export-menu` |
| B · Sales | 01 + 07 | Highest value; the daily report is linked from the cash-register close |
| C · Inventory | 02 | Defines cost of sales, reused by gross profit |
| D · Purchasing and finance | 03 + 04 | Gross profit needs C |
| E · Fiscal and audit | 05 + 06 | Mostly delegates to invoicing and the audit log |
| F1 · Home and alerts | HU-BC-05 + HU-BC-08 | Needs A and the sales KPIs of B; `DashboardModule`, role-based Home, topbar alerts drawer |
| F2 · Accounting summary | HU-CON-35 | Needs A only; `GET /accounting/summary` and the "Resumen" tab |

Global order: A → (B, C, E, F2 in parallel) → D, F1. After A, blocks B, C, E and F2 touch separate files and can run in parallel; D goes after C and F1 after B.

## Stories

### HU-REP-01 · Sales

- **Status:** Implemented (17 Dec 2026, pending merge) · **Block:** B
- **Role:** Management / Accounting · **Priority:** Must · **Delivery:** Wave 3
- **Permission:** `reports.sales.view`

**Story:** As Management, I want sales by branch, seller, product, brand, sector and customer, so that I can make commercial decisions.

**Acceptance criteria (proposed):**

• Groups by branch, seller, product, brand, customer sector and customer ("Agrupar por")
• Net sales = confirmed sales − returns and credit notes of the period; cancelled sales are excluded
• Compares with the previous period of the same length (absolute and % change)
• Filters by origin (POS / order, `origin` of HU-VEN-20)
• Margin is shown only with `inventory.costs.view`
• Exports to Excel and PDF; the total matches the sales history for the same filters

### HU-REP-02 · Inventory

- **Status:** Implemented (17 Dec 2026, pending merge) · **Block:** C
- **Role:** Management / Accounting · **Priority:** Must · **Delivery:** Wave 3
- **Permission:** `reports.inventory.view`

**Story:** As Management, I want valued stock, turnover, items with no movement and stock-outs, so that I control inventory.

**Acceptance criteria (proposed):**

• Valued stock at average cost by warehouse, category and brand; its total matches the kardex
• Turnover and days of inventory per product for the period
• Products with no movement in N days (default 90, configurable in the filter)
• Stock-outs: stock ≤ 0 or below `StockThreshold`, with the quantity still to be received
• Values only with `inventory.costs.view`

### HU-REP-03 · Purchasing

- **Status:** Implemented (18 Dec 2026, pending merge) · **Block:** D
- **Role:** Management / Accounting · **Priority:** Must · **Delivery:** Wave 3
- **Permission:** `reports.purchasing.view`

**Story:** As Management, I want purchases by supplier and the goods still to be received.

**Acceptance criteria (proposed):**

• Purchases by supplier and period, from purchase invoices, with change vs the previous period
• Goods to be received = ordered − received, per purchase order and product, with the expected date
• Exports to Excel and PDF

### HU-REP-04 · Finance

- **Status:** Implemented (18 Dec 2026, pending merge) · **Block:** D
- **Role:** Management / Accounting · **Priority:** Must · **Delivery:** Wave 3
- **Permission:** `reports.finance.view`

**Story:** As Management, I want receivables and payables, cash flow and gross profit.

**Acceptance criteria (proposed):**

• Receivables and payables by age bucket, reusing the existing aging (HU-CON-14, HU-COM-20)
• Cash flow by week or month from collections, supplier payments, cash and bank movements
• Gross profit (net sales − cost of sales, margin %) by month, branch and category
• Only with `reports.finance.view`

### HU-REP-05 · Fiscal

- **Status:** Implemented (17 Dec 2026, pending merge) · **Block:** E
- **Role:** Management / Accounting · **Priority:** Must · **Delivery:** Wave 3
- **Permission:** `reports.fiscal.view`

**Story:** As Accounting, I want the VAT books, cancelled invoices and contingencies, so that we comply with the SIN.

**Acceptance criteria (proposed):**

• Access to the purchases and sales VAT books (existing, HU-FAC-19/20); they are not recalculated
• Cancelled invoices with reason, date and user
• Invoices issued in contingency and their regularization status
• Exports to Excel and PDF

### HU-REP-06 · Audit

- **Status:** Implemented (17 Dec 2026, pending merge) · **Block:** E
- **Role:** Management / Accounting · **Priority:** Must · **Delivery:** Wave 3
- **Permission:** `audit.view`

**Story:** As Management, I want to see who changed what and when, so that I can catch errors or abuse.

**Acceptance criteria (proposed):**

• Filters by user, entity, action and date range
• Shows before / after of each change
• Only with `audit.view`; read-only and paginated

### HU-REP-07 · Sales reports

- **Status:** Implemented (17 Dec 2026, pending merge) · **Block:** B
- **Role:** Management · **Priority:** Should · **Delivery:** Wave 2
- **Screens:** VP-26, VP-27, VP-28, VP-11 (not mapped in the Sheet)
- **Permission:** `reports.sales.view`

**Story:** As a manager, I want sales by payment method, by branch and month, and a printable daily report.

**Acceptance criteria:**

• Sales by payment method splits cash, digital and credit
• Sales by branch compares with the previous month
• The daily report prints or saves to PDF and is linked from the cash-register close
• The exported price list has no costs, except for Management/Accounting (decision #54)

## Dashboard stories (block F)

Principle: the dashboard computes no figures of its own. Each widget calls the service that owns the data (or a reports service), uses the permission that already protects the source screen (no new permissions) and respects the active branch (HU-BC-06). Web orders stay hidden until the store exists (HU-TIE). See master plan §1.7 and §2.4.

### HU-BC-05 · Home panel by role

- **Status:** Implemented (17 Dec 2026, pending merge) · **Block:** F1
- **Role:** Any user · **Priority:** Must · **Delivery:** Wave 1
- **Permission:** none of its own; each widget follows the permission of its source screen

**Story:** As a user, I want a Home with the indicators and tasks of my day according to my role, so that I know what needs attention when I sign in.

**Acceptance criteria:**

• Shows indicators and tasks of the day according to the role: sales, cash register, low stock, pending invoices, web orders
• Works with one or several branches

**Acceptance criteria (proposed):**

• Every figure matches its source report or screen (reconciliation test)
• A widget appears only if the user holds the permission of its source; costs only with `inventory.costs.view`
• Respects the active branch of the selector, or all the user's branches
• Each task links to the screen that resolves it
• Web orders are hidden until the store exists
• A widget that fails shows its own error with "Reintentar"; the rest still load

### HU-BC-08 · Alerts and tasks panel

- **Status:** Implemented (17 Dec 2026, pending merge) · **Block:** F1
- **Role:** Any user · **Priority:** Must · **Delivery:** Wave 1
- **Permission:** none of its own; each source follows its own permission

**Story:** As a user, I want one panel of alerts and tasks, so that I do not miss approvals, transfers or invoices that need me.

**Acceptance criteria:**

• Lists pending approvals, transfers to receive, rejected invoices and receivables/payables about to fall due
• With nothing pending it shows «Todo al día»

**Acceptance criteria (proposed):**

• The topbar bell shows a badge with the total of tasks, counting only what the user can act on
• The panel opens as a drawer with the same list as `GET /dashboard/tasks`
• Refreshes on navigation and every 60 s while the tab is visible
• A source that fails is skipped and logged; the panel does not fail as a whole

### HU-CON-35 · Accounting summary

- **Status:** Implemented (17 Dec 2026, pending merge) · **Block:** F2
- **Role:** Accounting / Management · **Priority:** Should
- **Screen:** CN-01
- **Permission:** `accounting.reports.view`

**Story:** As Accounting or Management, I want a "Resumen" tab with the key accounting figures, so that I see the state of the books at a glance. (Row also tracked in `docs/backlog/accounting.md`, block J.)

**Acceptance criteria:**

• KPIs: Caja y bancos, Cuentas por cobrar (vencido), Cuentas por pagar, IVA estimado del mes, Resultado del mes
• Upcoming tax due dates (HU-CON-24)
• "Eventos en espera" and drafts to review
• State of the current month close

**Acceptance criteria (proposed):**

• Each figure matches its book or report (receivables, payables, VAT periods, income statement); nothing is recalculated
• First tab of the accounting section, only with `accounting.reports.view`
• An indicator whose source does not exist yet is omitted, not invented
• Skeleton and retry per widget
