# Plan · Block E1 · Ledger (HU-CON-05 + HU-CON-18)

Approved 2 Dec 2026. Builds on Block B (`feat/hu-con-02-10-11-12-13`, MR !58, not merged yet).

- **Branch:** `feat/hu-con-05-18`, cut from the Block B branch. When !58 merges, the E1 MR targets `develop`.
- **Screens:** CN-20 Libro mayor, CN-21 Sumas y saldos.
- **No migration:** the stories only read `journal_entries` / `journal_lines`. The indexes they need already exist: `journal_lines(company_id, account_id)` and `journal_entries(company_id, date)`.

## Accounting rules

- **What counts:** only entries with status `POSTED` or `REVERSED`. A reversed original and its mirror cancel out. `DRAFT` and `VOID` never count.
- **Balance by nature:**
  - Debit-nature accounts: debit − credit.
  - Credit-nature accounts: credit − debit.
- **Ledger opening balance:**
  - Asset, liability and equity accounts accumulate from the beginning.
  - Income, cost and expense accounts start at 0 at the start of the fiscal year that contains `from`, because the year-end closing entry (F2, HU-CON-23) does not exist yet. Once it exists, both methods give the same result.
- **Aggregate (non-postable) account:** its ledger includes all its descendants.

## Acceptance criteria → checks

| Criterion | Test |
|---|---|
| Ledger per account and date range with opening balance, movements (date, voucher, gloss, third party, debit, credit) and running balance | `books.int.spec.ts`: ledger of a balance-sheet account across two fiscal years; ledger of an income account resets at the fiscal year start; running balance continuous across pages |
| Drill-down to the voucher and its source document | ERP spec of the ledger page: the drawer opens with the voucher and its "Origen" chip; E2E |
| Ledger Excel and PDF | Int: the xlsx holds money as decimal text; the PDF has "Folio n" and "BORRADOR" while a month of the range is open; the export is audited |
| Trial balance per period and level: debits, credits, debit and credit balances | Int: totals for levels 1–5 with an opening entry, a manual voucher and automatic entries |
| Trial balance must balance | Int + domain: `isBalanced`; the ERP footer shows "Cuadrado" / "Descuadrado" in words |
| Trial balance Excel and PDF | Int as for the ledger |
| Only posted figures count | Int: a draft and a void entry are excluded; a reversal nets to 0 |
| Tenant and permission | Int: another company's lines are never included; 403 without `accounting.reports.view` |

## Domain: `libs/domain/src/lib/accounting-ledger.ts` (+ spec)

Pure functions using `Decimal`:

- `balanceOf(nature, debit, credit)`
- `runningBalance(opening, lines, nature)`
- `rollupTrialBalance(accounts, sums, level)`: rolls postable leaves up to their parents and cuts at the requested level.
- `isBalanced(totals)`
- `openingFrom(accountType, from, fiscalYearStart)`: returns the start date for the opening balance, following the rule above.

Permission `accounting.reports.view` ('Ver libros y reportes contables') in `permissions.ts`:

- The accountant role gets it by prefix.
- Management and admin already hold all permissions.
- Existing databases need `pnpm db:seed`.

## API: `apps/api/src/modules/accounting/books/`

| Method | Route | Permission |
|---|---|---|
| GET | `/accounting/ledger?accountId&from&to&partyType&partyId&costCenterId&page&pageSize` | `accounting.reports.view` |
| GET | `/accounting/ledger/export?…&format=xlsx\|pdf` | `accounting.reports.view` |
| GET | `/accounting/trial-balance?fromPeriod&toPeriod&level&withoutMovement` | `accounting.reports.view` |
| GET | `/accounting/trial-balance/export?…&format=xlsx\|pdf` | `accounting.reports.view` |

- **Ledger aggregation:** done in Postgres. The running balance is `SUM(debit - credit) OVER (ORDER BY date, number, line_no)`, signed by nature, so it stays correct across pages.
- **Raw SQL is not covered by the tenant extension:** it must filter `company_id` explicitly from CLS. Add a test for this.
- **Trial balance aggregation:** one grouped query per account over the period range, then `rollupTrialBalance`. The trial balance range lies within one fiscal year and starts by default at its first month (opening entry included).
- **Error codes:**
  - `ACCOUNT_NOT_FOUND`
  - `RANGE_INVALID`
  - `PERIOD_RANGE_CROSSES_FISCAL_YEAR`
  - `FORMAT_INVALID`
- **Shared book layout:** extract it from `entries/journal-export.service.ts` into `books/book-pdf.ts`:
  - header with company, NIT and range;
  - "Folio n" footer;
  - the "BORRADOR" mark while any month of the range is open;
  - xlsx helpers.

  The journal, the ledger and the trial balance use it now, and HU-CON-22 will later. Behavior of the journal export must not change (its tests stay green).
- **Audit:** every export is audited, as `accounting.ledger.export` and `accounting.trial-balance.export`.
- **Large ledgers:** the Excel export is built in streaming mode (exceljs `WorkbookWriter`).

## ERP: `apps/erp/src/app/features/accounting/books/`

New tabs in `accounting-tabs.ts`, both with permission `accounting.reports.view`:

- "Libro mayor" (`ledger`)
- "Sumas y saldos" (`trial-balance`)

### CN-20 Libro mayor

- **Filters:**
  - `rs-account-picker` with `postableOnly=false`.
  - Date range with `rs-date-range-picker`.
  - Third party and cost center when they apply.
- **Table:**
  - An opening-balance row.
  - Movements: date, voucher number, gloss, third party, Debe, Haber, Saldo.
  - A footer with totals and the closing balance.
  - Pagination.
- **Drill-down:** the voucher number opens a new `rs-drawer` with the voucher quick view and its "Origen" chip. Source links reuse `entry-sources.service`. "Ver comprobante" opens the full detail page.
- **Export:** "Exportar Excel" and "Exportar PDF".
- **Deep links:** filters are kept in query params, so the trial balance can deep-link here.

### CN-21 Sumas y saldos

- **Filters:**
  - Fiscal year, plus month from and month to (`rs-select`).
  - Level 1–5.
  - `rs-switch` "Mostrar cuentas sin movimiento".
- **Table:** `rs-tree-table` with the columns Sumas Debe / Haber and Saldos Deudor / Acreedor.
- **Footer:** totals and "Cuadrado" / "Descuadrado".
- **Drill-down:** clicking a postable account opens the ledger with that account and range.
- **Export:** Excel / PDF.

### Common to both screens

- Loading, empty, error and no-permission states.
- Tokens only; Spanish (Bolivia) UI text.

### New `libs/ui` component: `rs-drawer` (`libs/ui/src/lib/drawer/`)

- Separate `ts`/`html`/`scss`/`spec` files.
- Behavior: side panel with a title, close button and Escape key, a focus trap, and `aria-modal`.
- Mark it "not in Figma" in `docs/ui-library.md`.
- The modal, `rs-period-picker` and `rs-date-picker` are not needed here; `rs-period-picker` goes to F1.

## Tests

- **Domain unit:** balance by nature, running balance, rollup per level, balance check, opening start date per account type.
- **Integration** (`books.int.spec.ts`, real Postgres on `rodasoft_test`): every check in the criteria table above, plus:
  - an aggregate account includes its children;
  - the party and cost-center filters;
  - tenant isolation of the raw SQL.
- **Journal export:** the existing tests stay green after the refactor.
- **ERP specs:** both pages, the tabs, `rs-drawer`.
- **E2E** `apps/erp-e2e/src/accounting-ledger.spec.ts`:
  1. Post a manual voucher.
  2. Check that Sumas y saldos balances.
  3. Click the account.
  4. Check the ledger running balance.
  5. Open the voucher in the drawer.
  6. Download the Excel.

## Open decisions used with a default

- None new.
- The income/expense opening rule is the standard one. Revisit it in F2 if the accountant wants otherwise.

## Risks

- **POS volume:** with one entry per sale (#66), the Caja/Ventas ledgers can be large. Mitigated by pagination, the SQL window function and streaming Excel.
- **Block B under review:** if !58 changes during review, rebase this branch.

## Files expected to change

- `libs/domain/src/lib/accounting-ledger.ts` (+ spec), `libs/domain/src/lib/permissions.ts`, `libs/domain/src/index.ts`
- `apps/api/src/modules/accounting/books/*` (new), `apps/api/src/modules/accounting/accounting.module.ts`, `apps/api/src/modules/accounting/entries/journal-export.service.ts`
- `apps/erp/src/app/features/accounting/books/*` (new), `accounting-tabs.ts`, `accounting.routes.ts`, `accounting-api.service.ts`
- `libs/ui/src/lib/drawer/*` (new), `libs/ui/src/index.ts`, `docs/ui-library.md`
- `apps/erp-e2e/src/accounting-ledger.spec.ts`
- `docs/backlog/accounting.md`
