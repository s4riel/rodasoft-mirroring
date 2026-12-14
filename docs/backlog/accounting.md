# Backlog · Accounting (HU-CON)

Source: Google Sheets "Rodalaser Product Backlog v2" (Backlog sheet, rows HU-CON-01…35), detailed on 2 Dec 2026. The Sheet is authoritative; if it changes, re-export this file.
Story text is translated to English; UI strings quoted in "…" stay in Spanish.

## How to use it

- Plan with `/story-plan HU-CON-xx`, build with `/story-build HU-CON-xx`. Several IDs can be planned together as one branch (one branch per block below).
- Legal framework, data model, event → entry matrix, permissions, settings, UX rules and the screen map (`CN-xx`): `docs/accounting/design-notes.md`.
- Open client decisions #66–76: `docs/backlog/decisions.md`, section "Accounting". A story that depends on one **parameterizes it in Settings**.
- **Figma:** there are no Contabilidad frames yet; all stories are "Por diseñar". The screen ids `CN-xx` are provisional rows of the Pantallas sheet without links. When frames exist, the frame wins and this file is updated.
- Every tax rate, threshold and payroll percentage named below is a **setting with a default**, to be confirmed by the company's accountant. Nothing legal is hard-coded.
- HU-CON-01…06 keep their original IDs and meaning; HU-CON-07…35 were added on 2 Dec 2026 (taxes, withholdings, fixed assets and payroll were added to the scope by the product owner).

## Status summary (2 Dec 2026)

| Status | Stories |
| ------ | ------- |
| Developed | HU-CON-01, HU-CON-07, HU-CON-08, HU-CON-09 (accounting foundations: model, seeded Bolivian chart, chart of accounts with import/export, fiscal years and periods, account mappings, cost centers, exchange rate; screens CN-02…CN-07), implemented 2 Dec 2026 on `feat/hu-con-01-07-08-09`, not committed yet |
| Developed | HU-CON-02, HU-CON-10, HU-CON-11, HU-CON-12, HU-CON-13 (vouchers: automatic entries by the worker with the "En espera" inbox, manual vouchers with attachments, gap-free numbering, reverse / copy / void, journal book with Excel and PDF export, opening entry; screens CN-08…CN-12), implemented 2 Dec 2026 on `claude/hu-con-02-10-11-12-13-a09c18`; documents that arrive before the opening entry wait as `OPENING_NOT_POSTED` and are retried when it is posted |
| Developed | HU-CON-03, HU-CON-14, HU-CON-15 (receivables: collections `CB-0001` with several payment methods and partial payment, cash into the collector's open shift or "Caja general", cancel with a reason posting a reversal, receipt print; customer list, aging with Excel, statement with PDF and e-mail through the outbox; store credit applied in a collection or refunded `DS-0001`; the customer balance now comes from open documents and equals the ledger of `ar.customers`; new permissions `accounting.receivables.view` and `accounting.receivables.collect`, so existing databases need `pnpm db:seed`; screens CN-13…CN-16), implemented 7 Dec 2026 on `feat/hu-con-03-14-15`, not committed yet |
| Developed | HU-CON-05, HU-CON-18 (general ledger "Libro mayor" and trial balance "Sumas y saldos": balances signed by nature, income/expense accounts reset each fiscal year, aggregate accounts include their children, running balance by window function, drill-down to the voucher drawer, Excel and PDF with folio and BORRADOR mark; new permission `accounting.reports.view`, so existing databases need `pnpm db:seed`; screens CN-20, CN-21), implemented 2 Dec 2026 on `claude/hu-con-05-18-10e103`, not committed yet |
| Developed | HU-CON-06 (monthly close: checklist with blockers and warnings, close and reopen with a reason, audited, parked events republished on reopen; tab "Cierres" CN-26; `rs-checklist`; no migration and no new permission), implemented 8 Dec 2026 on `feat/hu-con-06`, not committed yet; the Sheet row is marked by the lead |
| Developed | HU-CON-19, HU-CON-20, HU-CON-21, HU-CON-22 (financial statements and legal books: Balance General with the computed result of the year and comparative, Estado de Resultados by section and cost center, Evolución del Patrimonio, Flujo de Efectivo (indirect), Excel/PDF with signature block, Libro Diario / Mayor / Inventarios y Balances streamed with continuous folios and export history; tabs "Estados financieros" and "Libros legales"; new permission `accounting.legalBooks.export`, migration `20261210120000_financial_statements`), implemented 10 Dec 2026 on `claude/agitated-banach-77a260` |
| Pending | 03, 04, 14…17, 23…35 (all "Por diseñar") |

## Sprint plan (build order)

**Goal:** sales, purchases and cash post themselves to a Bolivian chart of accounts; the accountant reviews them, records manual vouchers, collects receivables, reconciles banks, gets the legal books and statements, files IVA/IT and closes months and years.

| Prio | Block | Stories | Notes |
| ---- | ----- | ------- | ----- |
| P0 | 0 · Foundations | (part of the first branch) | Prisma models + migrations, `journalEntryMachine` and `accountingPeriodMachine` in `libs/domain/src/lib/state-machine.ts`, `accounting.*` settings and permissions, `accounting` API module, ERP `accounting` routes with tabs; `AccountingPeriodGuard` (copy of `VatPeriodGuard`); gaps: sale stock movements get `unitCost`, IT 3 % helper in `libs/domain` |
| P0 | A · Chart and setup | 01 + 07 + 08 + 09 | Seeded Bolivian chart; needs `rs-tree-table`, `rs-account-picker` |
| P0 | B · Vouchers | 10 + 11 + 12 + 02 + 13 | Worker consumers for the existing outbox events; needs `rs-entry-grid`, `rs-money-input`, `rs-drawer` |
| P0 | E1 · Ledger | 05 + 18 | The minimum the accountant needs to check the entries |
| P0 | C · Receivables | 03 + 14, then 15 | Replaces the derived balance of `libs/domain/src/lib/credit-balance.ts` |
| P0 | F1 · Monthly close | 06 | Needs `rs-checklist`, `rs-period-picker` |
| P1 | D · Banks | 16 + 17 + 04 | Needs `rs-split-pane` |
| P1 | E2 · Statements | 19 + 20 + 21 + 22 | Balance sheet, income statement, equity, cash flow, books for the notary |
| P1 | G · Taxes | 24 + 25 + 26 + 27 + 28 | Builds on the VAT books (HU-FAC-18/19/21) |
| P1 | H · Fixed assets | 29 + 30 | Depreciation rates of DS 24051 |
| P1 | F2 · Year-end close | 23 | Needs B, E and H; UFV adjustment only when the setting is on |
| P1 | J · Dashboard | 35 | Last: reads everything else |
| P2 | I · Payroll | 31 + 32 + 33 + 34 | Biggest scope risk; confirm with the client that it is in the contract (decision #76) |

Risks:
- **Scope:** `docs/implementation-plan.md` gives all of Accounting to S5 (19 Jan–1 Feb). Taxes, fixed assets and above all payroll exceed it; P2 must be agreed with the client.
- **Legal rates change** (payroll contributions, minimum wage, banking threshold): they live in dated settings and the accountant validates them before go-live.
- **Opening balances** (HU-CON-13) depend on the client's current accounting; without them the statements are only movement reports.
- **POS volume:** one entry per sale can be large; decision #66 allows a daily summary per branch.

## Stories

| ID | Feature | Role | Prio | Screen | Story |
| -- | ------- | ---- | ---- | ------ | ----- |
| HU-CON-01 | Chart of accounts | Accounting | Must | CN-02, CN-03 | Chart of accounts as a tree of up to 5 levels (1 Activo, 2 Pasivo, 3 Patrimonio, 4 Ingresos, 5 Costos y gastos) with hierarchical code (`1.1.1.01.001`); create, edit and deactivate accounts; only leaf accounts are postable ("Imputable"); nature Deudora/Acreedora derived from the type; flags "Exige tercero" and "Exige centro de costo"; currency Bs or USD; an account with movements cannot be deleted or change its type, only be deactivated; search by code or name |
| HU-CON-02 | Vouchers | Accounting | Must | CN-08, CN-10, CN-11 | Automatic entries: sales, returns, cancellations, cash shifts and expenses, goods receipts, purchase invoices, supplier payments and import files post themselves from their outbox events (matrix in the design notes); each entry shows "Origen" with a link to the document; an event that cannot post (missing account mapping, closed period) waits in "En espera" with its reason and "Reintentar"; never posted twice |
| HU-CON-03 | Receivables | Accounting | Must | CN-13, CN-14 | Collections: list of open credit sales per customer; "Registrar cobro" for one or several documents, partial allowed, method (Efectivo, Transferencia, Depósito, Cheque, QR) and bank account; receipt `CB-0001` printable; posts Banco/Caja against Cuentas por cobrar; the customer balance comes from the ledger, replacing the derived balance |
| HU-CON-04 | Banks | Accounting | Must | CN-19 | Bank reconciliation in two panes: statement lines left, book movements right; automatic suggestions by amount, date and reference; accept one or in bulk, unmatch; "Crear comprobante" for bank charges, interest or ITF from a statement line; result "Saldo según extracto" vs "Saldo según libros" with the reconciling items; a reconciliation is closed per account and month |
| HU-CON-05 | Books and statements | Accounting / Management | Must | CN-20 | General ledger ("Libro mayor") per account and date range: opening balance, movements with voucher, gloss and third party, running balance; drill-down to the voucher and its source document; Excel and PDF |
| HU-CON-06 | Closings | Accounting | Must | CN-26 | Monthly close with a checklist ("Período IVA cerrado", "Bancos conciliados", "Depreciación del mes", "Planilla contabilizada", "Sin eventos en espera", "Sin borradores"); blockers disable "Cerrar mes", warnings only inform (#69); a closed month refuses any posting (`ACCOUNTING_PERIOD_CLOSED`); reopen with a required reason, audited, only if the next month is open |
| HU-CON-07 | Chart of accounts | Accounting | Must | CN-04 | Each new company starts with the seeded standard Bolivian commercial chart; "Importar" the accountant's own chart from Excel (template, validation of code hierarchy, duplicates, type and nature, summary and error report) while the company has no posted entries; "Exportar" to Excel |
| HU-CON-08 | Setup | Accounting | Must | CN-05 | Fiscal years ("Gestiones") and their 12 monthly periods; the year end is the setting `accounting.fiscalYearEnd` (`12-31`, commercial companies, DS 24051); creating the next year opens its periods; period status Abierto / Cerrado with who and when |
| HU-CON-09 | Setup | Accounting | Must | CN-06, CN-07 | "Configuración contable": the account for each posting role (Ventas, Débito fiscal IVA, Crédito fiscal IVA, IT, IT por pagar, Caja per register, Banco per account, Cuentas por cobrar, Proveedores, Inventario, Costo de ventas, Mercadería recibida no facturada, Importaciones en tránsito, Diferencia de cambio, Faltante/Sobrante de caja, …) with the seeded defaults; cost centers (one per branch by default, #68); exchange rate of the day (default `6.96`) |
| HU-CON-10 | Vouchers | Accounting | Must | CN-09 | Manual voucher: type "Ingreso", "Egreso" or "Traspaso", date, gloss, lines with account (search by code or name, postable only), debit, credit, third party and cost center when the account requires them, USD amount and rate; live footer "Debe / Haber / Diferencia"; "Guardar borrador" anytime, "Contabilizar" only when balanced and the period is open; attachments (PDF/images) |
| HU-CON-11 | Vouchers | Accounting | Must | CN-10 | A posted voucher is read-only (Código de Comercio): "Revertir" creates the mirror voucher with a required reason and links both; "Copiar" opens a new draft; drafts can be voided ("Anular"); numbering per type and fiscal year with no gaps (`I-2026-0001`, `E-…`, `T-…`), assigned when posting |
| HU-CON-12 | Vouchers | Accounting | Must | CN-08 | "Libro diario": vouchers by date range, type, status, origin (manual/automatic), account and third party; totals; open the detail; Excel and PDF in the legal layout |
| HU-CON-13 | Vouchers | Accounting | Must | CN-12 | Opening entry: load the initial balances of every account (typed or from Excel, with customer and supplier detail for receivables and payables) at the go-live date; must balance; only one per company; it is the first voucher of the year |
| HU-CON-14 | Receivables | Accounting / Management | Must | CN-15, CN-16 | Aging report per customer (Por vencer, 1–30, 31–60, 61–90, más de 90 días) with totals and Excel; customer statement ("Estado de cuenta") with documents, collections, returns and running balance, printable and sendable by e-mail |
| HU-CON-15 | Receivables | Accounting | Should | CN-16 | Store credit ("Saldo a favor") from returns refunded as `STORE_CREDIT` becomes a customer liability; it can be applied to a collection or refunded; visible on the customer statement |
| HU-CON-16 | Banks | Accounting | Must | CN-17 | Bank accounts (linked to the existing payment accounts and to a ledger account, Bs or USD); movements: deposits (e.g. the POS cash), transfers between accounts, bank charges and ITF (0.30 % on USD movements, setting); balance per account |
| HU-CON-17 | Banks | Accounting | Must | CN-18 | Import a bank statement (Excel/CSV) with a column template per bank (generic template by default, #73): preview, duplicate lines detected, opening and closing balance checked |
| HU-CON-18 | Books and statements | Accounting / Management | Must | CN-21 | Trial balance ("Balance de comprobación de sumas y saldos") per period and level: debits, credits, debit and credit balances; must balance; Excel and PDF |
| HU-CON-19 | Books and statements | Accounting / Management | Must | CN-22 | Balance sheet ("Balance General") at a date, by level, comparative with the previous year; drill-down to the ledger; Excel and PDF with the signature block (representative and accountant) |
| HU-CON-20 | Books and statements | Accounting / Management | Must | CN-23 | Income statement ("Estado de Resultados") for a range, by branch/cost center or consolidated, comparative; gross margin and net result; drill-down |
| HU-CON-21 | Books and statements | Accounting / Management | Should | CN-24 | "Estado de Evolución del Patrimonio" and "Estado de Flujo de Efectivo" (indirect method, accounts classified by `cash_flow_class`) for the fiscal year |
| HU-CON-22 | Books and statements | Accounting | Should | CN-25 | Legal books for the notary: Libro Diario, Libro Mayor and "Libro de Inventarios y Balances" as a numbered (folio) PDF for a fiscal year; the export is audited |
| HU-CON-23 | Closings | Accounting | Must | CN-27 | Year-end close wizard: all months closed, IUE provision (HU-CON-26), optional UFV restatement with the AITB entry (only when `accounting.inflationAdjustment` is on, #75), closing entry of income and expense accounts to "Resultados de la gestión", transfer to "Resultados acumulados", opening entry of the next year; reversible only by reopening with a reason |
| HU-CON-24 | Taxes | Accounting | Must | CN-28 | Tax calendar: monthly due dates of IVA (F-200), IT (F-400), withholdings (F-570/F-410) and RC-IVA, and the yearly IUE (F-500) by the last digit of the company NIT; status per obligation (Pendiente / Presentado / Pagado); reminder N days before (setting) |
| HU-CON-25 | Taxes | Accounting | Must | CN-29 | Monthly IVA and IT return: figures for F-200 (sales and purchases VAT from the closed VAT books, credit carried from the previous month, net to pay or credit carried) and F-400 (gross income × 3 %, minus the IUE credited, Ley 843 Art. 77); "Generar asiento de liquidación"; record the filing (número de orden, date) and the payment |
| HU-CON-26 | Taxes | Accounting | Should | CN-30 | Yearly IUE: taxable result from the income statement plus manual adjustments (non-deductible expenses), 25 % provision entry, F-500 figures, and the IUE paid registered as a credit against the IT of the following year until used up |
| HU-CON-27 | Taxes | Accounting | Must | CN-31 | Withholdings for purchases without invoice: when paying a supplier without invoice, choose "Bienes" (IUE 5 % + IT 3 %) or "Servicios" (IUE 12.5 % + IT 3 %), with "Asumir retención" (grossing-up); withholding voucher printable; monthly summary for F-570 and F-410; rates are settings |
| HU-CON-28 | Taxes | Accounting | Should | CN-32 | Banking control ("Bancarización"): purchases and payments of Bs 50,000 or more (setting `accounting.bankingThreshold`) without a bank payment are listed as "Crédito fiscal en riesgo"; warning when registering such a payment in cash |
| HU-CON-29 | Fixed assets | Accounting | Must | CN-33 | Fixed asset register: code `AF-0001`, category with useful life and rate seeded from DS 24051 (Edificaciones 2.5 %, Muebles y enseres 10 %, Maquinaria 12.5 %, Vehículos 20 %, Equipos de computación 25 %, Herramientas 25 %, …), acquisition date and value (optionally from a purchase invoice), branch, responsible person, status |
| HU-CON-30 | Fixed assets | Accounting | Must | CN-34 | Monthly depreciation run (straight line, from the month after acquisition) with its entry; asset card with accumulated depreciation and book value; disposal or sale with its gain/loss entry |
| HU-CON-31 | Payroll | Accounting | Could | CN-35 | Employees: name, CI, NUA/CUA, CNS number, hire date, position, branch, base salary, bank account, status; history kept on termination |
| HU-CON-32 | Payroll | Accounting | Could | CN-36, CN-37 | Monthly payroll: base salary, seniority bonus (on the minimum-wage base), overtime and other income; labor contributions (Gestora: vejez, riesgo común, comisión, solidario) and RC-IVA (13 % with the 2 minimum-wage deduction and the F-110 invoices declared); employer contributions (CNS, riesgo profesional, Provivienda, patronal solidario); payslips ("Boletas de pago") PDF; payroll entry; all rates dated settings (#74) |
| HU-CON-33 | Payroll | Accounting | Could | CN-38 | Christmas bonus ("Aguinaldo") calculation and payslip; monthly provisions for severance ("Indemnización") and vacations with their entries |
| HU-CON-34 | Payroll | Accounting | Could | CN-39 | Payroll exports for the Gestora, the CNS and the Ministerio de Trabajo (quarterly payroll / OVT) in their file layouts, to confirm with the accountant |
| HU-CON-35 | Dashboard | Accounting / Management | Should | CN-01 | "Resumen": KPIs Caja y bancos, Cuentas por cobrar (vencido), Cuentas por pagar, IVA estimado del mes, Resultado del mes; upcoming tax due dates (HU-CON-24); "Eventos en espera" and drafts to review; state of the current month close |

Full Spanish acceptance criteria are in the Sheet.
