# Plan · Block F2 · Year-end close (HU-CON-23, CN-27)

## Context

The accountant can close months (F1, HU-CON-06) but not the fiscal year ("gestión").

**Story HU-CON-23 asks for:**
- A wizard that checks:
  - every month is closed;
  - the IUE provision (HU-CON-26) is done;
  - the UFV adjustment, only when it is enabled.
- A closing entry that moves income and expenses to "Resultados de la gestión", and a transfer to "Resultados acumulados".
- The opening of the next year.
- It can only be undone by reopening with a reason.

**Already in place:**
- `FiscalYear` OPEN/CLOSED and `fiscalYearMachine` (close/reopen) in `libs/domain/src/lib/state-machine.ts`.
- `JournalEntryType.CLOSING`.
- The mapping roles `results.year` (3.2.2.01) and `results.accumulated` (3.2.1.01) in `accounting-mappings.ts` and `accounting-seed.ts`.
- The setting `accounting.inflationAdjustment` (default `false`), and the AITB account 4.3.3.01.
- F1 already refuses to reopen a month of a closed year (`FISCAL_YEAR_CLOSED`).
- E2 statements were built for F2:
  - The balance sheet sums every entry, closing entries included. Its computed lines "Resultado de la gestión" and "Resultados de gestiones anteriores" therefore drop to zero on their own once closing entries exist.
  - The income statement excludes CLOSING entries (`excludeClosing` in `books/account-balances.ts`).
- G: the F-500 provision (`tax-returns.service.ts` `provision`) is dated the last day of the year and needs December open. So the order is Jan–Nov closed → provision → close December → close the year.

**Decisions taken by the user:**
1. **The opening of the next year is a document, not a posted entry.**
   - Balances of assets, liabilities and equity already carry from year to year: ledger, statements, banks and receivables all read cumulatively.
   - We post only the result closing and the transfer.
   - The "Asiento de apertura de la gestión N+1" is generated from the closing balances. It is printable and appears in the legal books of the new year.
2. **UFV is a control step.** When `accounting.inflationAdjustment` is on, the wizard checks that the accountant posted the AITB adjustment as a manual voucher. It does not compute the restatement.

**Base and naming:**
- Base: `develop` (eaf601d, Block G merged).
- Branch: `feat/hu-con-23`.
- Migration: `20261214120000_year_close`.

## Rules

### Year-close checklist

Pure function `yearCloseChecklist` in `libs/domain/src/lib/accounting-year-close.ts`. Items are `OK | BLOCKER | WARNING | NOT_APPLICABLE`, like F1.

| Item | Result |
|---|---|
| `MONTHS_CLOSED` | BLOCKER while any of the 12 months is open. The list says which ones. |
| `PREVIOUS_YEAR_CLOSED` | BLOCKER when an earlier fiscal year inside the books (on or after `accounting.startDate`) is still open. |
| `IUE_PROVISION` | OK when the year's F-500 has its provision entry POSTED. NOT_APPLICABLE when the year's taxable result is zero or a loss (no IUE). Otherwise BLOCKER, with a link to `taxes/F500/<year>`. |
| `INFLATION_ADJUSTMENT` | NOT_APPLICABLE when the setting is off. When on: OK if a POSTED `ADJUSTMENT` entry dated in the year moves the AITB role account; otherwise WARNING, and closing then needs `confirmInflationAdjustment: true`. |
| `NEXT_YEAR_FIRST_MONTH_OPEN` | BLOCKER when the next fiscal year exists and its first month is closed, because the transfer entry is dated there. |
| `DRAFTS` | WARNING when draft vouchers are dated in the year. |

New mapping role `inflation.aitb` maps to 4.3.3.01. It is added to the standard chart and to existing companies by the provisioning, as Blocks G and H did.

### Closing entries

Pure builder `yearClosingEntries(accounts, sums)` over `Decimal`.

1. **"Cierre de cuentas de resultado"**
   - `type CLOSING`, dated the last day of the year.
   - One line per leaf income or expense account with a non-zero balance for the year, mirroring that balance. Sums come from the year's POSTED and REVERSED entries; CLOSING entries are excluded so that a re-close after a reopen works.
   - The balancing line goes to `results.year`: a credit for a profit, a debit for a loss.
   - No cost center and no party on the lines. The income statement by cost center ignores CLOSING entries anyway.
   - Skipped when the year has no income or expense movements.
2. **"Traspaso a Resultados acumulados"**
   - `type CLOSING`, dated the **first day of the next fiscal year**, so the balance sheet at December 31 still shows "Resultado de la gestión" on its own line.
   - Moves the whole balance of `results.year` (after entry 1) to `results.accumulated`.
   - Skipped when that balance is zero.
3. **Next fiscal year.** Created if it is missing, with the existing `insertFiscalYear` in `fiscal-years.service.ts`.

### Opening of the next year (document)

`yearOpeningInventory(accounts, sumsToYearEnd)` returns the balances of every asset, liability and equity account at the end of the year, after the closing entries, with debit and credit totals. It is the content of the "Asiento de apertura de la gestión N+1".

### Close and reopen

- **Close** runs in one transaction.
  - **Locks**, in order:
    - the year lock `acct-year:<company>` / year;
    - the company-wide period lock `acct-period:<company>` / `*`;
    - the December lock;
    - the lock of the next year's first month.
  - **Concurrency:** optimistic check on `fiscalYear.updatedAt`, returning `FISCAL_YEAR_MODIFIED`.
  - **Steps:**
    1. Re-evaluate the checklist and refuse with 409 `YEAR_CLOSE_BLOCKED` and the blocker keys.
    2. Build and post both entries.
    3. Run `fiscalYearMachine.close`, set `closed_at` and `closed_by`, and increment `close_cycle`.
    4. Audit `accounting.fiscal-year.close` with the checklist and the result.
  - **Posting into December:** December is already closed, so entry 1 goes through a new privileged method in `entries/entry-posting.service.ts`.
    - Name: `postYearEndInTx(tx, companyId, draft, { requireClosed: true })`.
    - It takes the period lock and requires the period to be CLOSED, instead of `assertOpen`.
    - Only `YearCloseService` calls it.
  - **Entry tracking:**
    - Entries carry `sourceType 'YEAR_CLOSE'`, `sourceId` = fiscal year id and `sourceEvent` = `year-close:<cycle>:results` or `year-close:<cycle>:transfer`.
    - They are numbered by the existing per-type, per-year series.
- **Reopen**:
  - Needs a reason of 10–500 characters, validated with the F1 validator `validateCloseReason`.
  - Refused when the next fiscal year is CLOSED (`NEXT_FISCAL_YEAR_CLOSED`).
  - Refused when the first month of the next year is closed and a transfer entry exists (`NEXT_YEAR_FIRST_MONTH_CLOSED`).
  - Reverses the transfer through the normal path, since its month is open, and reverses entry 1 through the privileged path, into closed December.
  - Runs `fiscalYearMachine.reopen` and sets `reopened_at`, `reopened_by_id` and `reopen_reason`.
  - Audited as `accounting.fiscal-year.reopen`.
  - The months stay closed: the user reopens December through F1 if needed. That is now allowed because the year is open.
- **Permissions:**
  - Close and reopen use the existing `accounting.closings.manage`.
  - Viewing uses `accounting.entries.view`.
  - No new permission.

## Model

**Prisma changes, migration `20261214120000_year_close`:** `fiscal_years` gains
- `close_cycle Int @default(0)`
- `reopened_at timestamptz?`
- `reopened_by_id uuid?`
- `reopen_reason text?`

There are no new tables: the closing entries are found by source type, fiscal year and cycle.

## API

New files in `apps/api/src/modules/accounting/closings/`: `year-close.service.ts`, `year-close.controller.ts` and the DTO.

| Method | Route | Permission |
|---|---|---|
| GET | `accounting/year-closings/:fiscalYearId` (checklist, preview of both entries with net result, status, cycle, the closing entries once closed) | entries.view or closings.manage |
| POST | `accounting/year-closings/:fiscalYearId/close` `{ expectedUpdatedAt, confirmInflationAdjustment? }` | closings.manage |
| POST | `accounting/year-closings/:fiscalYearId/reopen` `{ reason, expectedUpdatedAt }` | closings.manage |
| GET | `accounting/year-closings/:fiscalYearId/opening` (opening document of year N+1; 409 `FISCAL_YEAR_NOT_CLOSED` if the year is open) | entries.view |
| GET | `accounting/year-closings/:fiscalYearId/opening/export?format=pdf\|xlsx` (with the `accounting.signatures.*` block; audited `accounting.year-opening.export`) | entries.view |

**Error codes** (in `accounting.errors.ts` and the ERP `core/api-error.ts`):
- `YEAR_CLOSE_BLOCKED`
- `FISCAL_YEAR_MODIFIED`
- `FISCAL_YEAR_NOT_CLOSED`
- `FISCAL_YEAR_ALREADY_CLOSED`
- `NEXT_FISCAL_YEAR_CLOSED`
- `NEXT_YEAR_FIRST_MONTH_CLOSED`
- `INFLATION_ADJUSTMENT_UNCONFIRMED`

**Touches to E2 and the legal books:**
- `legal-books.service.ts` `writeInventory`: when the previous year is CLOSED, the "Inventario inicial" uses `yearOpeningInventory` of the previous year instead of the OPENING entry.
- The Libro Diario of such a year starts with an "Asiento de apertura (saldos al cierre de la gestión N)" page built from the same data. It is not numbered as a voucher.
- `statements.service.ts`:
  - No change to the formulas. Add a test that after the close the computed result lines are zero and the sheet still balances at December 31 and at January 1.
  - Fix `equityChanges` only if the transfer does not land in `RESULT_TRANSFER`. Check in a test: CLOSING entries that touch only equity are the transfer.
- The doc comments that say "until F2" in `financial-statements.ts` and the design notes are updated.

## ERP

**CN-27 "Cierre de gestión"**, route `accounting/closings/year/:fiscalYearId`, reached from the "Cierres" tab with a "Cierre de gestión" button on the fiscal year picker.

**Wizard:** `rs-steps` with three steps.
1. **Verificación:** `rs-checklist` with links to Cierres, `taxes/F500/<year>`, the vouchers and the drafts. When the UFV item is a warning it shows an `rs-checkbox`: "Confirmo que el ajuste por inflación está registrado".
2. **Asientos de cierre:** a preview of both entries as `rs-doc-table` (account, debe, haber), the net result highlighted (Utilidad or Pérdida) and the dates of both entries.
3. **Confirmar:** an `rs-note` saying it can only be undone by reopening with a reason, and "Cerrar gestión" with a confirm `rs-modal`.

**Closed state:**
- `rs-status-pill` "Cerrada", who closed it and when.
- Links to the two posted entries.
- "Descargar apertura N+1" (PDF and Excel).
- "Reabrir gestión" (modal with an `rs-textarea` for the reason).

**Other screens:**
- The fiscal years page shows the year status and links to CN-27.
- `accounting-api.service.ts` gets the new calls.

**Conventions:** `libs/ui` components only (steps, checklist, doc-table, note, modal, status-pill, page-header, skeleton, empty-state); no new component expected. Spanish (Bolivia) texts.

## Tests

- **Domain** (`accounting-year-close.spec.ts`):
  - Checklist combinations, including loss with no IUE, UFV off, on and confirmed, and the previous year open.
  - Closing builder with profit, loss, zero result, a contra account and cents.
  - Re-close after a reopen ignores the earlier CLOSING entries.
  - Opening inventory balances (debit = credit).
- **API integration**, `closings/year-close.int.spec.ts` on a real Postgres with its own `TEST_DB_NAME`:
  - Close a year with sales, expenses and IUE provision:
    - income and expense accounts end at zero;
    - `results.accumulated` holds the result from January 1 of the next year;
    - the balance sheet balances at 12-31 and 01-01, with its computed lines at zero;
    - the income statement of the closed year still shows the real figures.
  - Blockers:
    - a month open;
    - no provision with a profit;
    - the next year's first month closed;
    - UFV on without confirmation.
  - Reopen with a reason reverses both entries, and a re-close creates cycle 2.
  - Concurrency: two simultaneous closes leave one closed and one `FISCAL_YEAR_MODIFIED` or `ALREADY_CLOSED`.
  - Posting into a closed month is still refused for normal vouchers.
  - Next fiscal year auto-created.
  - Legal books: the inventory and the diario of N+1 use the opening document.
  - 403 without the permission, and tenant isolation.
- **ERP specs** for the wizard (the steps, the disabled close while blockers remain, the UFV checkbox) and the closed state (reopen modal, downloads).
- **E2E** `apps/erp-e2e/src/accounting-year-close.spec.ts`:
  - **Setup:** a past fiscal year written by the test, with a posted sale-like voucher and an expense, all 12 months closed and no IUE because of a loss, or a provision row.
  - **Steps:**
    1. Open CN-27, see the checklist OK and the preview result.
    2. Close the year and see "Cerrada" and the two entries.
    3. Download the opening PDF.
    4. Reopen with a reason.
  - **Cleanup:** wipe everything afterwards. The spec sets `accounting.startDate` itself when it is missing, as in G.

## Risks

- **Privileged posting into a closed month.** It is limited to `YearCloseService`, and a test checks normal vouchers are still refused.
- **Dating the transfer on January 1.** The traditional alternative is December 31. The plan keeps the year-end balance sheet showing the year's result, and the accountant can confirm.
- **Readers that assume one OPENING entry per company** (the legal-book inventory) are switched to the computed opening for years after a closed one. The `opening/` service keeps its "one go-live opening" rule untouched.
- **Shared files:** `entry-posting.service.ts`, `accounting.errors.ts`, `api-error.ts`, `accounting-mappings.ts`, `accounting-seed.ts`, the provisioning, `legal-books.service.ts`, `closings.page.*`, `accounting.routes.ts`. Rebase before the MR.

## Files expected to change

- **Domain:** `accounting-year-close.ts` (+ spec, new), `accounting-mappings.ts`, `accounting-seed.ts`, `financial-statements.ts` (doc comment), `index.ts`.
- **Database:** `schema.prisma`, migration `20261214120000_year_close`.
- **API:**
  - `closings/year-close.*` (new)
  - `entries/entry-posting.service.ts`, `fiscal-years/fiscal-years.service.ts` (reuse `insertFiscalYear`)
  - `legal-books/legal-books.service.ts`, `provisioning/provision-accounting.ts`
  - `accounting.module.ts`, `accounting.errors.ts`
- **ERP:**
  - `closings/year-close.page.*` (new), `closings/closings.page.*`
  - `fiscal-years/fiscal-years.page.*`, `accounting.routes.ts`, `accounting-api.service.ts`, `core/api-error.ts`
- **E2E:** `accounting-year-close.spec.ts`.
- **Docs:** `docs/accounting/design-notes.md` (Block F2 section; remove the "until F2" notes), `docs/backlog/accounting.md`.

## Verification

- `pnpm nx affected -t lint typecheck test` passes.
- `TEST_DB_NAME=rodasoft_test_f2 pnpm test:int api accounting` passes (closings, statements, legal books).
- The worker suite still passes.
- The `reviewer` and `ui-checker` agents run and their findings are fixed.
- **E2E:** the new spec, then the full Playwright suite (chromium, tablet, mobile) on a fresh `rodasoft_e2e_f2`.
  - Redis index `/5`.
  - Use other ports if the user's servers hold 3000/4200: API `API_PORT`, ERP `--port`, temporary proxy target, and `E2E_ERP_URL`/`E2E_API_URL`. That proxy edit is never committed.
- **Dev check:** close a demo year end to end and confirm the balance sheet, the income statement and the opening PDF.

## Execution after approval

1. Save this plan as `docs/plans/accounting/HU-CON-23.md` in the main checkout, uncommitted.
2. Start a Sonnet 5.5 session in its own worktree from `develop`, with `/story-build HU-CON-23`, its own databases (`rodasoft_test_f2`, `rodasoft_e2e_f2`) and no commits.
   - If `pnpm install` fails with EPERM in the worktree, the session reports it instead of working around it.
3. Back here: review, commit, MR, merge on request, and mark Sheet row Q178 "Desarrollado".
