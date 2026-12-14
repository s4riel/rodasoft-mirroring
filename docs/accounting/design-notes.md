# Accounting (HU-CON) · design notes

Written on 2 Dec 2026 while detailing the epic. There are no Figma frames yet (all stories "Por diseñar"); the screen ids `CN-xx` are provisional. Backlog: [`../backlog/accounting.md`](../backlog/accounting.md). Decisions: [`../backlog/decisions.md`](../backlog/decisions.md), section "Accounting".

Everything legal below is to be **confirmed by the company's accountant**. Rates, thresholds and payroll percentages are settings with a default, never constants in code.

## Scope

- In: chart of accounts (seeded + import), fiscal years and periods, account mappings, manual and automatic vouchers, opening entry, receivables and collections, store credit, banks and reconciliation, legal books and financial statements, monthly and year-end close, tax calendar and IVA/IT/IUE returns, withholdings, banking control, fixed assets and depreciation, payroll (P2), dashboard.
- Out: payables (already in Purchasing, HU-COM-06/20 — Accounting only posts their events), filing to the SIN (the system prepares the figures; the person files in the SIN portal and records the order number), consolidated statements across companies (out of contract), budgets, AI analysis.

## Bolivian legal framework → system rules

| Source | Requirement | Rule in the system |
| --- | --- | --- |
| Código de Comercio (DL 14379), Art. 36–52 | Accounting in Spanish and national currency; mandatory Libro Diario, Libro Mayor and Libro de Inventarios y Balances; no blanks, erasures or altered date order; keep books 5 years | Functional currency Bs (USD as secondary currency with its rate). A **posted voucher is immutable**: corrected only by a reversing voucher. Gap-free numbering per type and fiscal year, assigned at posting. Books exported as a numbered PDF for the notary (HU-CON-22). Nothing is hard-deleted |
| Ley 843 + DS 24051 (IUE) | Commercial/industrial year end 31 Dec; depreciation rates of the annex of Art. 22; IUE 25 % | `accounting.fiscalYearEnd` = `12-31`; asset categories seeded with the annex rates; IUE provision at year end |
| Ley 843 (IVA 13 %, IT 3 %) | Monthly IVA (F-200) debit − credit with carry-forward; IT on gross income (F-400); IUE paid is credited against IT (Art. 77) | Return figures from the closed VAT books (HU-FAC-18/19/21) and the ledger |
| Withholdings (Ley 843 and SIN regulations) | Purchases without invoice: goods 5 % IUE + 3 % IT; services 12.5 % IUE + 3 % IT (F-570 / F-410) | Calculated when paying a supplier without invoice; grossing-up option; monthly summary |
| Banking control ("Bancarización", SIN RND) | Transactions ≥ Bs 50,000 need a bank document to keep the tax credit and deductibility | `accounting.bankingThreshold` = `50000`; report "Crédito fiscal en riesgo" |
| ITF | 0.30 % on foreign currency movements | Suggested bank charge on USD accounts (`accounting.itfRate` = `0.30`) |
| CTNAC accounting standards (NIIF as supplementary) | Balance General, Estado de Resultados, Evolución del Patrimonio, Flujo de Efectivo, notes; filed with the yearly return within 120 days | HU-CON-05, 18–22 |
| CTNAC Resolution 03/2020 | Inflation adjustment (UFV) suspended | `accounting.inflationAdjustment` = `false`; when on, the year-end close restates non-monetary items by UFV and posts the AITB entry |
| Labor law and social security | Labor contributions to the Gestora, employer contributions (CNS 10 %, riesgo profesional 1.71 %, Provivienda 2 %, patronal solidario 3 %), RC-IVA 13 % with the 2 minimum-wage deduction, seniority bonus, Christmas bonus, severance | Dated `payroll.*` settings per fiscal year, validated by the accountant |

## UX architecture

Route `/accounting`, module tabs (`rs-sub-nav`, one tab per permission, same pattern as `purchasing-tabs.ts` + its guard):

`Resumen · Comprobantes · Plan de cuentas · Cobranzas · Bancos · Activos fijos · Impuestos · Planillas · Reportes · Cierres`, and a gear action in the page header to "Configuración contable".

Principles:

1. **Origin always visible.** Every automatic entry carries a chip "Origen: Venta V-0012" (or the purchase invoice, payment, shift…) that opens the source document. Balance → Mayor → Comprobante → Documento is always one click per step; quick views open in a drawer to keep context.
2. **Period always visible.** The header shows the fiscal year and month with a lock icon when closed. Writing into a closed month is never silent: the server refuses it and the UI explains why.
3. **Keyboard-first voucher editor.** Tab/Enter adds a line; account search by code or name (postable only); "=" balances the last line; sticky footer with Debe / Haber / Diferencia in Bs; "Contabilizar" disabled until the difference is 0; party and cost center asked only when the account requires them; USD column with the rate.
4. **Draft → Posted → Reversed.** Posted vouchers are read-only with "Revertir" (required reason) and "Copiar"; drafts can be "Anular".
5. **Exceptions inbox.** An event that cannot post waits in "En espera" with its reason ("Falta la cuenta de Crédito fiscal IVA en Configuración contable", "El período 2026-11 está cerrado") and "Reintentar". Nothing is lost and nothing is silently moved to another month.
6. **Two-pane reconciliation.** Statement left, books right, suggested matches with a confidence pill, bulk accept, "Crear comprobante" inline for charges/ITF/interest.
7. **Guided close.** Checklist of blockers and warnings; the action is enabled only when no blocker remains.
8. **Tax calendar on the dashboard**, by the last digit of the company NIT.
9. Loading, empty, error and no-permission states with `rs-skeleton` and `rs-empty-state-illustrated`; amounts in monospaced right-aligned cells; all visible text in Spanish (Bolivia).

## Screens (provisional, Pantallas sheet)

| ID | Screen | Stories |
| --- | --- | --- |
| CN-01 | Resumen (dashboard) | 35 |
| CN-02 | Plan de cuentas (tree) | 01 |
| CN-03 | Cuenta contable · crear / editar (modal) | 01 |
| CN-04 | Importar plan de cuentas | 07 |
| CN-05 | Gestiones y períodos | 08 |
| CN-06 | Configuración contable · cuentas por evento | 09 |
| CN-07 | Centros de costo y tipo de cambio | 09 |
| CN-08 | Comprobantes / Libro diario | 02, 12 |
| CN-09 | Editor de comprobante | 10, 11 |
| CN-10 | Detalle de comprobante (origen, revertir, copiar) | 02, 11 |
| CN-11 | Eventos en espera | 02 |
| CN-12 | Asiento de apertura | 13 |
| CN-13 | Cobranzas · cuentas por cobrar | 03 |
| CN-14 | Registrar cobro | 03 |
| CN-15 | Antigüedad de saldos | 14 |
| CN-16 | Estado de cuenta del cliente | 14, 15 |
| CN-17 | Cuentas bancarias y movimientos | 16 |
| CN-18 | Importar extracto | 17 |
| CN-19 | Conciliación bancaria | 04 |
| CN-20 | Libro mayor | 05 |
| CN-21 | Sumas y saldos | 18 |
| CN-22 | Balance General | 19 |
| CN-23 | Estado de Resultados | 20 |
| CN-24 | Evolución del Patrimonio / Flujo de Efectivo | 21 |
| CN-25 | Libros para notariar | 22 |
| CN-26 | Cierre mensual | 06 |
| CN-27 | Cierre de gestión (wizard) | 23 |
| CN-28 | Calendario tributario | 24 |
| CN-29 | Liquidación IVA / IT | 25 |
| CN-30 | IUE anual | 26 |
| CN-31 | Retenciones | 27 |
| CN-32 | Bancarización | 28 |
| CN-33 | Activos fijos · lista y ficha | 29 |
| CN-34 | Depreciación | 30 |
| CN-35 | Empleados | 31 |
| CN-36 | Planilla mensual | 32 |
| CN-37 | Boleta de pago | 32 |
| CN-38 | Aguinaldo y provisiones | 33 |
| CN-39 | Exportables de planilla | 34 |

## Seeded chart of accounts (standard Bolivian commercial, levels 1–4; leaves at level 5)

| Code | Name |
| --- | --- |
| 1 | ACTIVO |
| 1.1 | Activo corriente — 1.1.1 Disponible (Caja, Caja chica, Bancos M/N, Bancos M/E) · 1.1.2 Exigible (Cuentas por cobrar clientes, Anticipos a proveedores, Crédito fiscal IVA, IUE por compensar, Otras cuentas por cobrar) · 1.1.3 Realizable (Inventario de mercaderías, Importaciones en tránsito) · 1.1.4 Gastos pagados por anticipado |
| 1.2 | Activo no corriente — 1.2.1 Activo fijo (Terrenos, Edificaciones, Muebles y enseres, Equipos de computación, Vehículos, Maquinaria, Herramientas) · 1.2.2 Depreciación acumulada (one per category) · 1.2.3 Intangibles |
| 2 | PASIVO |
| 2.1 | Pasivo corriente — 2.1.1 Proveedores · 2.1.2 Obligaciones fiscales (Débito fiscal IVA, IT por pagar, IUE por pagar, Retenciones por pagar, RC-IVA por pagar) · 2.1.3 Obligaciones sociales (Sueldos por pagar, Aportes Gestora, CNS, Provivienda, Aguinaldo por pagar) · 2.1.4 Anticipos de clientes / Saldo a favor de clientes · 2.1.5 Mercadería recibida no facturada · 2.1.6 Préstamos bancarios corto plazo |
| 2.2 | Pasivo no corriente — Previsión para indemnizaciones · Préstamos bancarios largo plazo |
| 3 | PATRIMONIO — Capital social · Reserva legal · Ajuste de capital · Ajuste de reservas patrimoniales · Resultados acumulados · Resultados de la gestión |
| 4 | INGRESOS — 4.1 Ventas · 4.2 Descuentos y devoluciones sobre ventas · 4.3 Otros ingresos (Diferencia de cambio, Sobrante de caja, Intereses ganados, AITB) |
| 5 | COSTOS Y GASTOS — 5.1 Costo de ventas · 5.2 Gastos de administración (Sueldos, Cargas sociales, Alquileres, Servicios básicos, Depreciación, IT, …) · 5.3 Gastos de comercialización · 5.4 Gastos financieros (Comisiones bancarias, ITF, Intereses, Diferencia de cambio, Faltante de caja) · 5.5 IUE |

The seed lives next to the other seeds (`apps/api/prisma/seed-base.ts` pattern); account mappings (HU-CON-09) point to these leaves by default.

## Data model

Every table has `company_id`, is added to `TENANT_MODELS` (`apps/api/src/common/prisma/tenant.extension.ts`), uses `Decimal(14,2)` for money and `Decimal(14,4)` for rates, `timestamptz` dates and the business timezone `America/La_Paz`.

| Model / table | Fields |
| --- | --- |
| `Account` / `accounts` | code (unique per company), name, level, parent_id, type (`ASSET`, `LIABILITY`, `EQUITY`, `INCOME`, `EXPENSE`), nature (`DEBIT`, `CREDIT`), is_postable, currency, requires_party, requires_cost_center, cash_flow_class, status |
| `FiscalYear` / `fiscal_years` | year, start_date, end_date, status (`OPEN`, `CLOSED`), closing and opening entry ids |
| `AccountingPeriod` / `accounting_periods` | period `YYYY-MM`, status (`OPEN`, `CLOSED`), closed_by/at, reopened_by/at, reopen_reason |
| `CostCenter` / `cost_centers` | code, name, branch_id, status |
| `AccountMapping` / `account_mappings` | role (e.g. `sales.revenue`, `vat.debit`, `vat.credit`, `it.expense`, `it.payable`, `cash.register:<id>`, `bank:<paymentAccountId>`, `ar.customers`, `ap.suppliers`, `inventory`, `cogs`, `grni`, `imports.in-transit`, `fx.gain`, `fx.loss`, `cash.shortage`, `cash.surplus`, `customer.store-credit`), account_id |
| `ExchangeRate` / `exchange_rates` | date, currency, rate (default `purchasing.usdExchangeRate`) |
| `JournalEntry` / `journal_entries` | number, type (`INCOME`, `EXPENSE`, `TRANSFER`, `OPENING`, `ADJUSTMENT`, `CLOSING`), date, period, gloss, status (`DRAFT`, `POSTED`, `REVERSED`, `VOID`), origin (`MANUAL`, `AUTOMATIC`), source_type, source_id, source_event, outbox_id, reversal_of_id, posted_by/at. **Unique `(company_id, source_type, source_id, source_event)`** makes the worker idempotent; unique `(company_id, fiscal_year, type, number)` |
| `JournalLine` / `journal_lines` | entry_id, line_no, account_id, debit, credit, currency, foreign_amount, exchange_rate, party_type (`CUSTOMER`, `SUPPLIER`, `EMPLOYEE`), party_id, cost_center_id, gloss. CHECK: exactly one of debit/credit > 0; posting checks Σdebit = Σcredit |
| `PendingPosting` / `pending_postings` | outbox_id, event, payload, reason code, status (`WAITING`, `RESOLVED`, `DISMISSED`), attempts |
| `Collection` / `collections` | number `CB-0001`, customer, date, total (> 0), status (`REGISTERED`, `CANCELLED`), shift_id (cash goes there; null = Caja general), cancel reason / by / at |
| `CollectionTender` / `collection_tenders` | collection, method (`CASH`, `TRANSFER`, `DEPOSIT`, `CHEQUE`, `QR`, `STORE_CREDIT`), amount, payment_account_id (required for the bank methods, null for cash and store credit), reference |
| `CollectionAllocation` / `collection_allocations` | collection, amount, exactly one of `sale_payment_id` (credit payment of a sale) or `opening_line_id` (receivable line of the opening entry) |
| `StoreCreditRefund` / `store_credit_refunds` | number `DS-0001`, customer, date, amount, method (`CASH`, `TRANSFER`, `QR`), payment_account_id, shift_id, status (`REFUNDED`, `CANCELLED`) |
| `BankStatement` / `bank_statements` + lines | account, period, opening/closing balance, lines (date, description, reference, amount), match state |
| `BankReconciliation` / `bank_reconciliations` | account, period, statement balance, book balance, status |
| `TaxReturn` / `tax_returns` | form (`F200`, `F400`, `F500`, `F570`, `F410`, `F608`), period, figures JSON, status (`DRAFT`, `FILED`, `PAID`), order number, entry id |
| `Withholding` / `withholdings` | supplier payment, kind (`GOODS`, `SERVICES`), base, IUE, IT, grossed_up |
| `AssetCategory`, `FixedAsset`, `DepreciationRun` | category rate/life; asset code `AF-0001`, value, dates, branch, status; run per period with its entry |
| `Employee`, `PayrollRun`, `PayrollLine` | P2, see HU-CON-31…34 |

State machines in `libs/domain/src/lib/state-machine.ts`: `journalEntryMachine` (`DRAFT → POSTED → REVERSED`, `DRAFT → VOID`), `accountingPeriodMachine` (`OPEN → CLOSED`, `CLOSED → OPEN` with reason, like `vatPeriodMachine`), `fiscalYearMachine`, `taxReturnMachine`, `bankReconciliationMachine`. Every change audited with `AuditService`.

## Event → entry matrix (worker `accounting` queue)

The events already exist and are routed to `QUEUE.accounting` (`apps/worker/src/common/queues.ts`); `apps/worker/src/processors/accounting.processor.ts` gets one handler per event. The worker uses a plain Prisma client, so every query filters by `job.data.companyId`.

| Event | Debit | Credit |
| --- | --- | --- |
| `sale.completed` | Caja (per register) / Banco (QR, card, transfer) / Cuentas por cobrar (CREDIT or `origin: ORDER`), from `SalePayment` | Ventas (total − 13 %), Débito fiscal IVA (13 %) |
| ″ (same entry) | IT (3 % of total) | IT por pagar |
| ″ (same entry) | Costo de ventas | Inventario (Σ quantity × unit cost of the sale stock movements) |
| `sales.return.completed` | Devoluciones sobre ventas, Débito fiscal IVA (`vatAdjusted`), Inventario | Caja (`paidOut`) / Saldo a favor (`STORE_CREDIT`) / Cuentas por cobrar (`creditReduction`), Costo de ventas; IT reversed |
| `sales.cancellation.approved` | Reversal of the sale entry (cash refunds and `creditReversal`) | |
| `sales.cash-shift.closed` / `.reviewed` | Faltante de caja (difference < 0) | Sobrante de caja (difference > 0) — posted when reviewed if it needed review |
| `sales.cash-movement.created` (expense approved) / `sales.cash-expense.decided` | Gasto (account by concept, default "Gastos varios") | Caja |
| `goods-receipt.confirmed` | Inventario | Mercadería recibida no facturada |
| `purchase-invoice.registered` | Mercadería recibida no facturada (total − credit), Crédito fiscal IVA (`vatCredit`, 0 when observed or foreign) | Proveedores |
| `supplier-payment.paid` | Proveedores (at the invoice rate) | Banco (at the payment rate); difference to Diferencia de cambio; withholdings to Retenciones por pagar |
| `import-file.confirmed` | Inventario | Importaciones en tránsito (FOB + expenses in Bs) |
| `collection.registered` (HU-CON-03, 15) | Caja (shift register or `cash.default`) / Banco (`bank:<id>`, fallback `bank.bob`) / Saldo a favor (`STORE_CREDIT` tender) | Cuentas por cobrar (party CUSTOMER) |
| `collection.cancelled` | Reversal of the collection entry | |
| `store-credit.refunded` (HU-CON-15) | Saldo a favor | Caja / Banco |
| `store-credit.refund-cancelled` | Reversal of the refund entry | |

Rules: one entry per event (or per day and branch when `accounting.posPostingMode` = `DAILY_SUMMARY`, #66); the entry date is the document date; a closed period or a missing mapping sends the event to `pending_postings` (#70); retries never duplicate thanks to the unique source key.

**Gaps closed (block 0 and block B):** sale stock movements do not store `unitCost` (set it from `Product.cost` at sale time — review with the `stock-auditor` agent); IT 3 % is not calculated anywhere (add a helper next to `fiscalDebit` in `libs/domain/src/lib/invoicing.ts`); `sale.completed` has no per-method split (the consumer reads `SalePayment`).

## Block B implementation notes (vouchers, HU-CON-02, 10, 11, 12, 13)

- **Numbering** is gap-free and done in Postgres: `next_journal_number(company, year, type)` upserts `journal_sequences` and the row lock lives with the posting transaction, so a rollback returns the number. A draft has no number; posting assigns it and the fiscal year (a CHECK refuses a posted entry without them).
- **Automatic entries** are written by the worker (`apps/worker/src/accounting`): pure builders in `libs/domain` (`accounting-postings.ts`) turn the facts of a document into lines; the writer resolves the account mappings, takes the period advisory lock shared with the API (`hashtext('acct-period:<company>')`) and inserts the entry. Idempotency is the unique partial index `journal_entries_company_id_source_key` on `(company, source_type, source_id, source_event)`; two events that must not both post share one source event (cash shift closed / reviewed, cash movement created / decided).
- **"En espera"** (`pending_postings`): an event that cannot post (mapping missing, inactive account, party or cost center required, no fiscal year, closed period, unit cost missing) is parked by its outbox id with the reason and the number of attempts. "Reintentar" publishes `entry.generate { pendingPostingId }` (a second click is a no-op) and the worker builds the entry again; a later successful event resolves the item. "Descartar" needs a reason and is audited.
- **Start date:** `accounting.startDate` is set when the opening entry is posted. While it is null (a company that already has its chart of accounts), a document waits in "En espera" with the reason `OPENING_NOT_POSTED`; posting the opening entry publishes `entry.generate` for each of them. The worker then books the ones dated on or after the start date and closes (`DISMISSED`) the ones before it, because the opening balances already include them. A company with no chart of accounts at all books and parks nothing. Date-only columns (`purchase_invoices.date`, `supplier_payments.date`) are read as their calendar day, not converted to La Paz time. The opening entry is one per company and is reversed, never edited, once posted.
- **Expenses by concept:** each cash expense concept has its own mapping role `cash.expense:<concept>` (default: "Gastos varios"), listed in Configuración › Cuentas de asientos automáticos.
- **New permissions** `accounting.entries.post` and `accounting.entries.reverse` are part of the catalog; existing databases get them on the administrator role by re-running `pnpm db:seed`.
- **Not yet built:** the daily summary of POS sales (`DAILY_SUMMARY` is refused with `POSTING_MODE_NOT_SUPPORTED`), the approval threshold of manual vouchers (#72) and USD lines in the grid.

## Permissions and settings

Existing keys: `accounting.entries.view`, `accounting.entries.create`, `accounting.banks.reconcile`, `accounting.closings.manage`. New keys:
`accounting.accounts.manage`, `accounting.entries.post`, `accounting.entries.reverse`, `accounting.receivables.view`, `accounting.receivables.collect`, `accounting.banks.view`, `accounting.reports.view`, `accounting.periods.reopen`, `accounting.taxes.manage`, `accounting.assets.manage`, `accounting.payroll.view`, `accounting.payroll.manage`, `accounting.settings.manage`.
The "Contador" role gets `accounting.*` by prefix (already); Management gets `accounting.reports.view` and `accounting.receivables.view`; `accounting.payroll.*` is not given to anyone else (salary data).

Settings (`libs/domain/src/lib/company-settings.ts`, `accounting.*` and `payroll.*`):

| Key | Default |
| --- | --- |
| `accounting.fiscalYearEnd` | `12-31` |
| `accounting.posPostingMode` | `PER_DOCUMENT` (`DAILY_SUMMARY`) |
| `accounting.closeRequiresVatPeriod` | `false` (warning only) |
| `accounting.manualEntryApprovalThreshold` | `null` (no approval) |
| `accounting.inflationAdjustment` | `false` |
| `accounting.bankingThreshold` | `50000` |
| `accounting.itfRate` | `0.30` |
| `accounting.itRate` | `3` |
| `accounting.iueRate` | `25` |
| `accounting.withholdingRates` | goods IUE 5 / IT 3; services IUE 12.5 / IT 3 |
| `accounting.taxReminderDays` | `3` |
| `payroll.*` | dated table of rates per fiscal year, minimum wage, seniority scale — validated by the accountant |

## Reusable code

- Period lock: copy `apps/api/src/common/siat/vat-period.guard.ts` as `AccountingPeriodGuard` with its own advisory key (`acct-period:`) and the `assertOpen` pattern; close/reopen like `apps/api/src/modules/invoicing/vat-periods.service.ts`.
- Money: `Decimal`, `sum`, `allocate` from `libs/domain/src/lib/money.ts`; VAT helpers in `libs/domain/src/lib/invoicing.ts` and `purchasing-invoices.ts`.
- Exports: `apps/api/src/modules/invoicing/vat-book-export.service.ts` (exceljs, money as text, `safeText`, draft marker) and the pdfkit services; Excel import through `readListFile` (`apps/api/src/modules/inventory/list-file.ts`).
- ERP lists: `purchasing-list.base.ts` pattern (filters in the URL, states loading/ready/error/forbidden); `saveBlob` from `apps/erp/src/app/core/file-download.ts`.

## libs/ui components

Reused: `rs-page-header`, `rs-sub-nav`, `rs-doc-table` (totals row), `rs-pagination`, `rs-row-action`, `rs-filter-bar-products`, `rs-select`, `rs-date-range-picker`, `rs-kpi-card`, `rs-status-pill`, `rs-modal`, `rs-file-dropzone`, `rs-file-item`, `rs-stepper`, `rs-tabs`, `rs-note`, `rs-data-field`, `rs-empty-state-illustrated`, `rs-skeleton`, `rs-toast`.

New (each one added to the Figma Design System status table as "add to the Design System", like the kanban):

| Component | Used by |
| --- | --- |
| `rs-tree-table` | Chart of accounts, trial balance, balance sheet, income statement |
| `rs-entry-grid` | Voucher editor, opening entry |
| `rs-account-picker` | Voucher lines, mappings, reports filter |
| `rs-money-input` | Every amount field |
| `rs-period-picker` (month / fiscal year) and `rs-date-picker` | Reports, closes, taxes |
| `rs-drawer` | Quick drill-down without leaving the report |
| `rs-split-pane` | Bank reconciliation |
| `rs-checklist` | Monthly and year-end close |

## Block C — receivables (HU-CON-03, 14, 15)

- **Posting is asynchronous.** A collection or a store credit refund is written in one transaction with its outbox event (`collection.registered`, `collection.cancelled`, `store-credit.refunded`, `store-credit.refund-cancelled`); the worker books it through the same `AccountingPostingService` as every other document (idempotent on the source key, parked in "En espera" when the period or a mapping is missing). The collection detail says "En espera de contabilizar" until the entry exists. Cancelling posts the mirror of the original entry; if the original has not been posted yet the cancellation waits as `ORIGINAL_ENTRY_MISSING`.
- **Open items are documents**, not a running number: a credit `SalePayment`, or a receivable line of the POSTED opening entry (account `ar.customers`, party CUSTOMER, debit greater than credit). `owed = amount − creditReduction − active allocations`, zero for a cancelled sale. `creditReduction` is derived (`max(0, Σ approved returns − Σ non-CREDIT payments)`, via `splitSaleReturns`), not stored. `customer-credit-balance.ts` keeps its signatures and delegates to `receivables.ts`, so the POS credit limit and the customer screens read the same figure.
- **Store credit** = Σ `paidOut` of `STORE_CREDIT` returns − `STORE_CREDIT` tenders of active collections − active refunds. An integration test (`receivables.int.spec.ts`) proves that open items equal the ledger balance of `ar.customers` per customer and store credit equals `customer.store-credit`, also after cancelling a collection.
- **Cash.** The cash of a collection goes into the open shift of the collector as an INCOME movement (`refType COLLECTION`), or to `cash.default` ("Caja general") when there is none; a cash refund leaves the shift as a REFUND movement. The worker skips these movements in `cashMovement()` (`BOOKED_BY_RECEIVABLES`) so the cash is never booked twice. Cancelling a cash collection needs its shift still open (`CASH_SHIFT_CLOSED`).
- **Concurrency.** Lock order: cash shift, customer row `FOR UPDATE`, `sale_payments` / `journal_lines` rows sorted by id, document sequence. Cancel uses optimistic concurrency on `updatedAt` (`COLLECTION_MODIFIED`).
- **Statement.** PDF built with `createBookPdf`; "Enviar por correo" queues `customer-statement.email` on the mail queue with the PDF as a base64 attachment; the subject is the setting `accounting.statement.emailSubject`.
- **Permissions and settings.** `accounting.receivables.view` (lists, aging, statement, collection detail) and `accounting.receivables.collect` (register, cancel, refund); setting `accounting.receivables.allowPartial` (default `true`). Existing databases need `pnpm db:seed`.
- Conversion to store credit: what a customer already collected on a credit sale that is then cancelled or returned becomes store credit (`creditConversion` in `libs/domain`: cancelled → everything allocated; returned → max(0, allocated + creditReduction − amount), aggregated per sale). The cancellation entry and the return entry credit `customer.store-credit` for that part instead of `ar.customers`; `sales.return.completed` carries `creditConverted`, and the worker reads the allocations of the cancelled sale when it books the cancellation. A collection whose sale credit was converted cannot be cancelled (`COLLECTION_FUNDS_CONVERTED`). The statement shows a "Pasa a saldo a favor" event. Lock order: shift, then customer row, then sale_payments/journal_lines by id, then the sequence (a return takes the customer after the sale row).
- Known limits: the conversion is computed per sale, so a sale with several CREDIT payments (the POS creates one) may split a reduction differently from the open items; the cancellation reads the collections when the worker books it, so the approval takes the customer row `FOR UPDATE` (after the shift, sale and products) and a concurrent collection either commits first, and is converted, or waits and finds the sale cancelled; the statement dates a conversion at the cancellation's last update or the latest return; the opening entry lines are one item per line (no due date: they fall due on the opening date); the receipt (`rs-receipt`, letter) is not in Figma and follows the quote and order prints.

## Block E1 — general ledger and trial balance (HU-CON-05, HU-CON-18)

- Only POSTED and REVERSED entries count. Balances are signed by the account nature; income and expense accounts open at zero at the start of the fiscal year (the year-end close, HU-CON-23, moves their result to equity), the others carry their balance from the beginning of the books.
- An aggregate account carries its descendants (found by walking `parent_id`). The running balance is a Postgres window function; raw SQL filters `company_id` itself (it does not go through `prisma.tenant`).
- Trial balance sums cover the chosen month range only (no opening balances for balance-sheet accounts when the range starts mid-year). It must balance: sums and balances.
- Permission `accounting.reports.view`; existing databases need `pnpm db:seed`.
- Known limits: third-party names resolve only customers and suppliers (the employee model arrives with payroll); the ledger PDF is built in memory (the Excel streams); an export reads the opening balance, totals and rows in separate statements, so a voucher posted during the export may show in the closing balance but not in the rows.
- `rs-drawer` is not in Figma; its widths are the tokens `--size-drawer` and `--size-drawer-wide`.

## Block F1 — monthly close (HU-CON-06)

- **Checklist** (pure, `libs/domain/src/lib/accounting-close.ts`). Each item is `OK | BLOCKER | WARNING | NOT_APPLICABLE`. Blockers: month not ended (La Paz today after the last day), previous month not closed (skipped when there is none or it ends before `accounting.startDate`), events `WAITING` with `source_date` in the month. Warnings: drafts dated in the month ("a draft is not in the books and cannot be posted into the month once closed"); the VAT period of the month not `CLOSED`/`FILED` (a blocker when `accounting.closeRequiresVatPeriod` is `true`; a month without invoices or purchases needs none). "Bancos conciliados", "Depreciación del mes" and "Planilla contabilizada" are `NOT_APPLICABLE` until Blocks D, H and I plug their checks into `monthCloseChecklist`.
- **Close.** `POST accounting/closings/:period/close` takes the company-wide lock (`acct-period:<company>` / `*`) and then the period lock (`acct-period:<company>` / the month), the same one the guard and the worker use, re-evaluates the checklist under the locks (409 `CLOSE_BLOCKED` with the blocker keys), runs `accountingPeriodMachine`, sets `closed_at` / `closed_by` and audits `accounting.period.close` with a snapshot of the checklist. Optimistic concurrency on `updatedAt` (`PERIOD_MODIFIED`). A posting and a close of the same month therefore never interleave: either the entry lands before `closed_at` or it is refused with `ACCOUNTING_PERIOD_CLOSED`.
- **Reopen.** Needs a reason of 10–500 characters, audited as `accounting.period.reopen`; refused with `NEXT_PERIOD_CLOSED` when the next month is closed and with `FISCAL_YEAR_CLOSED` when the fiscal year is closed (ready for HU-CON-23). In the same transaction it publishes `entry.generate` (idempotency key `entry-generate:<id>:<attempts>`, shared with the "Reintentar" button) for each `WAITING` item with reason `ACCOUNTING_PERIOD_CLOSED` dated in the month, so the parked documents post by themselves.
- **Permissions.** Viewing needs `accounting.entries.view` (or the close permission); closing and reopening need the existing `accounting.closings.manage`. No migration and no new permission.
- **ERP.** Tab "Cierres" (CN-26): fiscal year picker, 12 months with state, who closed and what is pending, and a drawer with `rs-checklist`. "Cerrar mes" is disabled while a blocker remains and asks for a confirmation; "Reabrir" asks for the reason.
- Known limits: outbox events not yet processed by the worker are invisible to the checklist (a sale queued when the month closes parks as `ACCOUNTING_PERIOD_CLOSED` and is republished on reopen); a `WAITING` item with no source date is not counted in any month; the links of the checklist open the destination screen without a filter (the Libro diario and "En espera" have no month filter yet); the month rows count waiting events by their source date, so a document dated in a closed month that waits for another reason is counted when the month reopens.

## Block D — banks (HU-CON-16, HU-CON-17, HU-CON-04)

- **Bank account = `PaymentAccount`.** New columns: `reconcile_from`, `reconcile_opening_balance`, `statement_template` (column mapping, 1-based) and `pos_methods` (QR / CARD / TRANSFER settled into the account, each method in at most one account). Migration `20261209130000_accounting_banks` backfills the tag below from the existing postings.
- **The tag.** `journal_lines.bank_account_id` marks every line that moves a bank account (set by the builders, the worker writer and the reversals). The book balance is `reconcile_opening_balance` plus the tagged POSTED/REVERSED lines since `reconcile_from` (USD: the signed `foreign_amount`). The reconciliation reads the tagged lines, never guesses by ledger account.
- **Bank movements** (`MB-0001`; DEPOSIT, WITHDRAWAL, TRANSFER, CHARGE, ITF, INTEREST) are registered by the API and booked by the worker through the outbox events `bank-movement.registered` / `bank-movement.cancelled`; the cash handler skips `BANK_*` references (`BOOKED_BY_BANKS`). Cancelling needs a reason and is refused while a closed reconciliation matched the movement (`MOVEMENT_RECONCILED`). The ITF (`accounting.itfRate`, default 0.30 %) is a separate `ITF` movement: on a deposit, withdrawal or transfer of a USD account the form offers it (`withItf`) and the API writes both movements in the same transaction (`ITF_NOT_APPLICABLE` otherwise). The ITF is linked to its parent (`parent_movement_id`): cancelling the parent cancels it in the same transaction with the same reason and checks, and a closed reconciliation that matched either one refuses the whole cancel. A cancel needs the movement's entry (and its ITF's) already booked (`MOVEMENT_NOT_POSTED`; the list and the detail expose `booked`, so the UI shows "Contabilizando…" instead of "Anular"), so the closed-reconciliation check never depends on the worker's timing, and it takes the reconciliation lock.
- **Statement import.** CSV / XLSX with a per-account column template; preview, fingerprint de-duplication, opening = the previous closing, closing check, `confirmUnbalanced` to import anyway. One statement per import.
- **Reconciliation** (one per account and month, `bankReconciliationMachine` OPEN → CLOSED, reopen with a reason). Matches live in `bank_matches`, one row per side with a shared `groupId`, kind SUGGESTED | MANUAL, unique per statement line and per journal line. Writes take `pg_advisory_xact_lock('bank-rec', '<account>:<period>')` plus the optimistic `expectedUpdatedAt` (the loser gets `RECONCILIATION_MODIFIED`). Months close in order (`PREVIOUS_RECONCILIATION_OPEN`) and reopen in reverse (`NEXT_RECONCILIATION_CLOSED`). Visible lines of month P: the ones matched in P, the unmatched ones, and those matched only by a later month (they were outstanding in P).
- **Suggestions** (pure, `libs/domain/src/lib/bank-reconciliation.ts`): EXACT one to one (same amount, at most `accounting.banks.matchDays` apart, default 3; a book line quoting the same reference wins over a closer date), then GROUPED one statement line against 2–4 book lines that add up; deterministic. Each suggestion carries a confidence: HIGH ("alta") when the references match (the statement reference against the reference of the bank movement that booked the line, ignoring case and punctuation, at least 3 characters), MEDIUM ("media") otherwise.
- **Summary.** adjustedStatement = statement balance + unmatched book; adjustedBook = book balance + unmatched statement; the difference must be zero to close. In practice it is zero unless the openings disagree, so it mostly detects a wrong opening balance.
- **"Crear comprobante"** from an unmatched statement line registers a CHARGE / ITF (negative line) or INTEREST (positive line) bank movement (`STATEMENT_LINE_DIRECTION` otherwise); the worker books it asynchronously, so the new book line appears a few seconds later. The movement is linked to its statement line (`statement_line_id`, unique among live movements): a second request is refused with `LINE_ALREADY_HAS_VOUCHER` until the first is cancelled, and "Contabilizando…" comes from that link, so it survives a reload.
- **F1.** The checklist item `BANKS_RECONCILED`: NOT_APPLICABLE until an account starts reconciling, OK when every started account has the month closed, otherwise WARNING, or BLOCKER with `accounting.closeRequiresBankReconciliation`.
- **Permissions.** `accounting.banks.view | manage | reconcile` (the accountant and management roles get them by prefix).
- **ERP.** Tab "Bancos": account cards, ledger, movements, statements, import (CN-18) and the two-pane reconciliation (CN-19, `rs-split-pane`). The voucher editor grid gets an optional "Cuenta bancaria" column (shared `rs-entry-grid`).
- Accepted limits:
  - Statement and book lines dated before `reconcile_from` are not listed in any reconciliation.
  - The voucher booking is asynchronous: the statement line reads "Contabilizando…" (from its linked movement) until its book line shows up as a suggestion or a match; reload to refresh.
  - The difference check mostly detects a wrong opening balance: with the openings in agreement the identity holds, so a month can close with unmatched reconciling items (charges, interest) that the bank has and the books do not.
  - An entry dated into an already closed month (a late posting, a back-dated movement) changes that month's book balance; the stored closing balances are not recomputed and nothing flags it.
  - A dormant account that started reconciling is counted by the F1 item every month until its month is closed (or the account is deactivated).
  - POS receipts are tagged to a bank account using `pos_methods` when the worker processes the event, not when the sale happened: changing the mapping re-tags sales retried from the outbox or the pending queue.
  - One currency per account; `ledger()` is not paginated.
  - Statement import into an open month does not bump the reconciliation's `updatedAt`.

## Block E2 — financial statements and legal books (HU-CON-19, 20, 21, 22)

- **Rules in `libs/domain/src/lib/financial-statements.ts`** (pure, over `Decimal`); the API only reads the sums. Statement amounts are signed by type: assets and expenses read debit − credit, everything else credit − debit, so a contra account (accumulated depreciation) comes out negative. Only POSTED and REVERSED entries count. Raw SQL in `AccountBalancesService` filters `company_id` itself (shared with the trial balance).
- **Balance General.** Assets, liabilities and equity at a date, rolled up to a level. It adds two computed equity lines, "Resultado de la gestión" (income − expense of the fiscal year up to the date) and "Resultados de gestiones anteriores" (what no closing entry has moved yet), so the sheet balances. The sheet uses all entries, closing entries included, so once a year is closed (Block F2) those lines net to zero by themselves. Comparative = the same day one year earlier (`sameDayLastYear`, 29 Feb → 28 Feb).
- **Estado de Resultados.** Blocks come from `accounts.statement_section` (SALES, SALES_DEDUCTIONS, COST_OF_SALES, OPERATING_EXPENSE, OTHER_INCOME, FINANCIAL_EXPENSE, OTHER_EXPENSE, INCOME_TAX), inherited from the nearest ancestor that has one; migration `20261210120000_financial_statements` backfills the level-2 groups of the seeded chart. An income or expense account with movements and no section goes to "Otros (sin clasificar)" and the screen lists it. The statement excludes CLOSING entries (`excludeClosing`) so a closed year still shows real figures. A cost center filters the lines tagged with it (a branch's cost center is that branch); `untaggedResult` reports what the lines without one add up to. The range must sit inside one fiscal year.
- **Evolución del Patrimonio.** Matrix: columns are the level-3 equity groups (capital, reserves, retained results, result of the year), rows OPENING, CAPITAL, RESERVES, RESULT_TRANSFER, DISTRIBUTION, OTHER, RESULT and CLOSING. `balanced` checks that the closing row equals the equity of the balance sheet at the end of the year.
- **Flujo de Efectivo** (indirect method). The contribution of a balance-sheet account is −Δ(debit − credit) over the fiscal year; cash accounts (class CASH) are skipped and compared against: `difference = netChange − cashChange` must be zero. Unclassified equity goes to financing; an account without a class that is a contra account is a non-cash adjustment, a non-contra one also goes to adjustments and is listed in `unclassified` for the accountant. Opening cash = before the fiscal year + the OPENING entries of the year.
- **Exports.** Excel and PDF of each statement, with the signature block (`accounting.signatures.*` company settings: legal representative and accountant); audited as `accounting.<statement>.export`. A statement over open months is stamped BORRADOR.
- **Libros legales.** `GET accounting/legal-books` (summary per book and fiscal year) and `GET accounting/legal-books/:book/export?fiscalYearId&firstFolio` stream a pdfkit PDF (`bufferPages: false`), so memory does not grow with the book; the folio is stamped when each page is added. The Libro Diario carries the totals page to page ("Suma y sigue" / "Suma anterior"). The Libro de Inventarios y Balances holds the opening inventory, balance sheet, income statement, trial balance and signatures. Each export is recorded in `legal_book_exports` and audited (`accounting.legal-books.export`); the next folio is last + 1. A draft export (any month of the year still open) is recorded with `draft = true` but does not consume folios. New permission `accounting.legalBooks.export` (roles pick it up by the `accounting.` prefix).
- **ERP.** Tab "Estados financieros" (four tabs, `accounting.reports.view`) and tab "Libros legales" (`accounting.legalBooks.export`); the account modal gets "Sección en Estado de Resultados" for income and expense accounts; the chart import/export gets a 10th column.
- Known limits: the cash flow classification is the accountant's call (an unclassified account is reported, not guessed); the legal book PDF is built inside the request (streamed, but not queued); a draft export is listed but does not consume folios; a cash flow that mixes contra accounts of different classes is not split; an export of a statement fails with a generic message in the ERP (the API error arrives as a blob).

## Block H — fixed assets and depreciation (HU-CON-29, HU-CON-30)

- **Model.** `asset_categories` (the seven DS 24051 ones are created by the provisioning when a company has none: code, yearly rate, useful life and three accounts: asset, accumulated depreciation, optional expense), `fixed_assets` (`AF-0001`, series `FIXED_ASSET`), `depreciation_runs` and `depreciation_run_lines`. A partial unique index allows one POSTED run per company and month. Migration `20261210130000_fixed_assets`.
- **Acquisition sources.** `PURCHASE_INVOICE` (optional link to a registered purchase invoice: the entry moves the net value out of the invoice role it was booked to, `expenses.default`, GRNI or imports-in-transit, into the asset account; without a link it reclassifies from `expenses.default`), `OTHER` (against a chosen account) and `EXISTING` (already in the opening balance: the card is registered without an entry and needs the accumulated depreciation and the day it covers). The value, the category and the dates are part of the entries, so they are not editable afterwards.
- **Depreciation.** Straight line, monthly = (value − residual) × yearly rate ÷ 12, starting the month after the acquisition; the last month absorbs the cents that remain when the next regular month would leave less than half a month. Land never depreciates. `depreciationPreview` is pure (`libs/domain/src/lib/fixed-assets.ts`) and the run posts exactly what the preview shows, under the advisory lock `depreciation:<company>` (taken before the period lock).
- **Run.** `POST /accounting/depreciation-runs` writes the run and its lines and publishes `depreciation-run.posted`; the worker books one entry (source type `DEPRECIATION_RUN`) dated the last day of the month, grouped by category and cost center. The previous month must be depreciated first (`PREVIOUS_RUN_MISSING`); the month may be the current one. Cancelling needs a reason, the entry already booked, an open period, the run to be the latest and none of its assets to have left the books; the worker books the mirrored reversal.
- **Disposal and sale.** `POST /accounting/fixed-assets/:id/dispose` (`DISPOSAL` or `SALE`). It needs the depreciation posted through the previous month (`DEPRECIATION_PENDING`) and no posted line in or after the disposal month. Result = price + accumulated − cost: a gain goes to the role `assets.disposal-gain` (4.3.1.03) and a loss to `assets.disposal-loss` (5.2.2.07), both added to the standard chart and to existing charts by the provisioning. The sale invoice is issued from Sales, not from here; the sale registered here is the accounting side.
- **Close.** The item `DEPRECIATION_POSTED` is NOT_APPLICABLE with no depreciable assets in the month, OK when the run is posted, otherwise WARNING or BLOCKER with `accounting.closeRequiresDepreciation` (default off).
- **Permissions.** `accounting.assets.view | manage`. Existing databases need `pnpm db:seed` (or `db:sync-permissions`) for them.
- **ERP.** Tab "Activos fijos" (CN-33: list with filters, "Nuevo activo", "Categorías"), the card `assets/:id` (data, history, schedule, "Dar de baja o vender") and `assets/depreciation` (CN-34: preview, "Depreciar mes", runs with "Anular").
- Accepted limits:
  - An asset acquired in an already closed month cannot be depreciated for it: register it as `EXISTING`.
  - The category accounts are passed to the entry builders as account ids; only the fallback `depreciation.expense`, the invoice role and the two disposal roles go through the mapping, so the mapping screen lists the new group "Activos fijos" but not per-category roles.
  - GRNI and imports-in-transit reclassification is covered by the pure builder and by worker integration tests.
  - A purchase invoice split across several assets is registered asset by asset; the sum of the assets is capped at the invoice net value (`PURCHASE_INVOICE_VALUE_EXCEEDED`), but it is not required to reach it.
  - The E2E needs the worker running next to the API (it books the run's entry).
  - The worker reads an asset's cost center when it books an entry: an edit between a run's commit and the booking changes that entry's split.
  - A disposal of an `EXISTING` asset must fall in or after the month its opening depreciation starts (the exact `accumulatedAsOf` day is not stored).


## Block G — taxes (HU-CON-24 … 28)

- **Model.** `tax_returns` (one row per company, form and period: DRAFT → FILED → PAID by `taxReturnMachine`; figures frozen at filing, adjustments, order number, payment, `filing_cycle` that numbers re-filings after a reopen), `withholdings` (one row per allocation to a purchase without invoice, voucher `RT-0001` from the gap-free series `WITHHOLDING`) and `tax_reminders` (unique per company, form and period: the reminder cron is idempotent through it). Purchase invoices gain `document_kind` (`INVOICE` | `NO_INVOICE`) and `withholding_kind` (`GOODS` | `SERVICES`); `assumeWithholding` is a request flag and `bankTotal` is computed when the payment is read (no new payment columns). Migration `20261210140000_taxes`.
- **Due dates (HU-CON-24).** Monthly forms fall on day 13 + the last digit of the NIT of the following month (F-200, F-400, F-570, F-410, F-608); the yearly F-500 falls 120 days after the fiscal year ends. A Saturday, a Sunday or a day of the setting `accounting.taxHolidays` (comma-separated `YYYY-MM-DD`) rolls to the next business day. `taxDueState` (PAID, FILED, OVERDUE, DUE_SOON, PENDING) is pure and tested. A company without NIT gets `COMPANY_NIT_MISSING`. The worker cron `TaxReminderService` runs daily at 07:00 La Paz, writes `tax.reminder` outbox events (mail queue) to each user with `accounting.taxes.manage` once per obligation (`accounting.taxReminderDays` before the due date).
- **F-200 (HU-CON-25).** Needs the VAT period CLOSED (or FILED) and, when the previous month has a VAT period, its F-200 filed. toPay = max(0, fiscal debit − purchase credit − carried credit); a negative result carries forward. Filing freezes the figures, files the VAT period (`vatPeriodMachine` event `file`) and publishes `tax-return.filed`. **Reopening** returns the return to DRAFT and the VAT period to CLOSED (new event `unfile`), publishes `tax-return.reopened` and is refused when a later F-200 is filed (`LATER_RETURN_FILED`) or the return is PAID.
- **F-400.** IT = income base × rate (3 %), less the IUE credit (`iue.receivable`) still unused; the compensation is part of the settlement entry.
- **F-500 (HU-CON-26).** Three steps: the accounting result of the fiscal year plus manual adjustments gives the taxable result; "Generar provisión" books 25 % (`iue.provisioned`, dated the last day of the year; adjustments freeze); "Presentar" and "Registrar pago". Paying also moves the IUE paid to `iue.receivable` against `iue.compensation`, which the IT of the next year uses until it is used up. An IUE credit still unused after the next F-500 is due is shown as "no compensado (vencido)".
- **F-570, F-410, F-608.** F-570 and F-410 are the monthly summaries of the withholdings, filed and paid like the others (entry: settle `withholdings.payable`). The F-608 (RC-IVA) keeps only status and a typed amount: there is no payroll yet.
- **Entries (worker, source type `TAX_RETURN`).** F-200 filing: debit `vat.debit` (fiscal debit), credit `vat.credit` (the credit used) and `vat.payable` (IVA por pagar, `2.1.2.06`); the credit not used stays carried in `vat.credit`. F-400 filing: debit `it.payable`, credit `iue.receivable` for the part the IUE credit compensates (the IT itself is accrued with the sales). F-500 provision: debit `iue.expense`, credit `iue.payable`. Payment: debit the payable of the form (`vat.payable`, `it.payable`, `iue.payable`, `withholdings.payable`), credit the bank account chosen (BOB only); the IUE payment also debits `iue.receivable` and credits `iue.compensation`. Reopening mirrors the filed entry of that cycle (`sourceEvent` carries the cycle: `tax-return.filed:<cycle>`). The new accounts of the chart (`2.1.2.06` and `5.2.4.03`) are created by the provisioning on existing companies.
- **Withholdings (HU-CON-27).** A purchase "Sin factura (recibo)" is BOB only, has no authorization code, no VAT credit and writes nothing to the purchase book. The rates are four money settings (`accounting.withholding{Goods,Services}{Iue,It}Rate`, defaults 5/3 and 12.5/3). Paying such an invoice creates one voucher per allocation when the payment is *created* (scheduled ones too); only PAID payments are reported and cancelling the payment cancels the vouchers. With "Asumir retención" the base is grossed up: base = amount ÷ (1 − rate); the supplier gets the whole amount and the withholding the company assumes is booked as expense to `5.2.4.03`. The preview (`POST /purchasing/payments/withholding-preview`) answers what the form shows before paying; the PDF voucher is `GET /accounting/withholdings/:id/pdf`.
- **Banking control (HU-CON-28).** `accounting.bankingThreshold` (default 50000, Bs): purchase invoices and POS cash expenses at or above it that were not paid through a bank are listed as "Crédito fiscal en riesgo" with the VAT credit at stake. A POS cash expense at or above the threshold is never blocked: the response carries `warnings: [{ code: 'BANKING_THRESHOLD', threshold }]` and the dialog shows a warning toast.
- **Locking.** Every state change takes the company-wide advisory lock `lockTaxReturns` and checks the accounting period with `AccountingPeriodGuard.assertOpen` (filing, paying and reopening need their month open).
- **Permissions.** `accounting.taxes.view | manage`. Existing databases need `pnpm db:seed` (or `db:sync-permissions`) and `pnpm accounting:provision`.
- **ERP.** Tab "Impuestos" (CN-28 calendar, "IVA e IT" CN-29, "IUE" CN-30, "Retenciones" CN-31, "Bancarización" CN-32), the return `taxes/:form/:period` (figures, blockers, "Presentar", "Registrar pago", "Reabrir", adjustments and "Generar provisión" on the F-500), the purchase invoice form (document kind and withholding kind), the supplier payment form (per-allocation preview and the "Asumir retención" switch) and the payment card (vouchers).
- Accepted limits:
  - The payment of a return must equal its amount (`TAX_PAYMENT_AMOUNT_MISMATCH`): there are no partial tax payments.
  - The F-500 needs the provision first (`IUE_PROVISION_REQUIRED`), which needs the year's months closed or the warning `FISCAL_YEAR_OPEN_MONTHS` acknowledged on screen.
  - Withholding rates are four money settings instead of one JSON, and the holidays are comma text, so the settings screen keeps its generic inputs.
  - A purchase without invoice is BOB only (`NO_INVOICE_CURRENCY`).
  - The E2E needs the worker running next to the API (it books the filing entry).
  - `iue.compensation` maps to the income-tax expense `5.5.1.01` (below the tax line), so the IUE credit never inflates the base of the next F-500; companies provisioned before this block need that mapping changed on the mappings screen.
  - F-400 compensation reads the `iue.receivable` balance up to the end of its month: file the F-400 returns in month order.

## Block F2 — year-end close (HU-CON-23)

- **Model.** `fiscal_years` gains `close_cycle` (how many times the year was closed), `reopened_at`, `reopened_by_id` and `reopen_reason` (migration `20261214120000_year_close`). New mapping role `inflation.aitb` (account `4.3.3.01`); existing companies get it from `accounting:provision`.
- **Checklist** (`yearCloseChecklist`, pure, in `libs/domain`): `MONTHS_CLOSED`, `PREVIOUS_YEAR_CLOSED` (only years on or after `accounting.startDate`), `IUE_PROVISION` (booked, or not applicable when the computed IUE is zero), `INFLATION_ADJUSTMENT` (a warning that needs `confirmInflationAdjustment`; the UFV restatement itself is a control step, never automatic), `NEXT_YEAR_FIRST_MONTH_OPEN`, `DRAFTS` (warning). A blocker refuses the close with `YEAR_CLOSE_BLOCKED`.
- **Close.** Two `CLOSING` entries, source `YEAR_CLOSE`, source id = the fiscal year, event `year-close:<cycle>:results|transfer`: the results entry zeroes income and expense accounts into `results.year`, dated the last day of the year inside the already-closed December (privileged posting, `postYearEndInTx`); the transfer entry moves `results.year` to `results.accumulated`, dated the first day of the next year. The next fiscal year is created when missing. Locks: tax returns (`lockTaxReturns`, the same first lock the tax-returns service takes, so the IUE provision state read in the close transaction cannot change under it), then the year, then the periods, then the next year's first month; the next year's first day comes from its row when it exists and from `accounting.fiscalYearEnd` (read inside the transaction) otherwise; optimistic check on `fiscal_years.updated_at` (`FISCAL_YEAR_MODIFIED`). Audited as `accounting.fiscal-year.close`.
- **Reopen.** Needs a reason (10–500 characters); posts mirror entries dated like the originals, months stay closed, a new close uses the next cycle. Refused when the next year is already closed. Closing entries cannot be reversed by hand (`CLOSING_ENTRY_LOCKED`). Audited as `accounting.fiscal-year.reopen`.
- **The opening of the next year is a document, not an entry** (decision of the plan): `YearOpeningService` sums everything up to the year end; the PDF/Excel export (`apertura-gestion-<year>`) is audited as `accounting.year-opening.export`, and the legal books of the next year start with it (opening page in the journal, opening inventory).
- **Statements.** The balance sheet needed no change (its computed result lines net to zero); the income statement excludes `CLOSING` entries; the cash flow ending balance excludes them too, otherwise the result was counted twice.
- **ERP.** Screen CN-27 `closings/year/:fiscalYearId` (three steps: checklist, preview of both entries, confirmation) reached from "Cierres" and "Gestiones". `accounting.closings.manage` closes and reopens; `accounting.entries.view` reads.
- Accepted limits: the UFV restatement is not generated (the close only verifies it is registered); the opening of the next year has no entry of its own, so it exists only as the document and as the carried balances.
