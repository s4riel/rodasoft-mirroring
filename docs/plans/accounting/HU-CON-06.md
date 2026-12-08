# Plan · Block F1 · Monthly close (HU-CON-06)

## Context

The accounting periods already exist (Block A):
- **Model and machine.** `AccountingPeriod` stores the status (`OPEN`/`CLOSED`), `closed_*`, `reopened_*` and `reopen_reason`. `accountingPeriodMachine` is in `libs/domain/src/lib/state-machine.ts`.
- **Writes are already guarded.** `AccountingPeriodGuard` (`apps/api/src/common/accounting/accounting-period.guard.ts`) refuses postings and reversals in a closed month (`ACCOUNTING_PERIOD_CLOSED`). The worker parks events dated in a closed month in "En espera" with the reason `ACCOUNTING_PERIOD_CLOSED` (decision #70).
- **What is missing:** the screen and the API to close and reopen a month (CN-26), with its checklist.

Year-end close is HU-CON-23 (Block F2). Here only the monthly close is built.

- **Base:** `develop` at `623a23a`, which has Blocks 0, A, B, E1, C and HU-CFG-05.
- **Branch:** `feat/hu-con-06`.
- **Migration:** none expected. The period already has every column the close needs. The checklist result at close time goes in the audit record.

## Acceptance criteria → checks

| Criterion | Check |
|---|---|
| The checklist shows "Período IVA cerrado", "Bancos conciliados", "Depreciación del mes", "Planilla contabilizada", "Sin eventos en espera" and "Sin borradores" | Domain spec on `monthCloseChecklist`; ERP spec on the page |
| Blockers disable "Cerrar mes" and warnings only inform | Domain spec on severities; ERP spec (button disabled, pill colours); API int: close with a blocker → 409 `CLOSE_BLOCKED` with the blocker list |
| A closed month accepts no vouchers | API int: posting, reversing, copying-and-posting into a closed month → 409 `ACCOUNTING_PERIOD_CLOSED`. Worker int: an event dated in the closed month is parked `ACCOUNTING_PERIOD_CLOSED` |
| Reopen needs a reason, is audited, and only works if the next month is open | API int: no or short reason → 400; next month closed → 409 `NEXT_PERIOD_CLOSED`; audit row with the reason |
| Closing and posting never interleave | API int with concurrency: a posting and a close of the same month in parallel. Either the entry lands before the close or it is refused. A close never leaves an entry posted after `closed_at` |

## Decisions (defaults; settings where it matters)

**Checklist items.** Pure in `libs/domain`; each item is `OK | BLOCKER | WARNING | NOT_APPLICABLE`.

| Item | Rule | Severity when not met |
|---|---|---|
| Mes terminado | today (La Paz) is after the last day of the month | Blocker |
| Mes anterior cerrado | the previous period is `CLOSED`, or it does not exist, or it ends before `accounting.startDate` | Blocker (months close in order, the mirror of "reopen only if the next is open") |
| Sin eventos en espera | no `pending_postings` `WAITING` with `source_date` in the month | Blocker (the books of the month would be incomplete) |
| Sin borradores | no `DRAFT` entries dated in the month | **Warning**: a draft is not in the books; it can no longer be posted into that month once closed |
| Período IVA cerrado | the VAT period of the month is `CLOSED` or `FILED`, or the month has no invoices or purchases | Warning; Blocker when `accounting.closeRequiresVatPeriod` = `true` (decision #69) |
| Bancos conciliados | — | `NOT_APPLICABLE` ("Disponible con el módulo de Bancos") until Block D |
| Depreciación del mes | — | `NOT_APPLICABLE` until Block H |
| Planilla contabilizada | — | `NOT_APPLICABLE` until Block I |

Each item carries a count and a link: "En espera" filtered by the month, "Libro diario" filtered by drafts and month, and "Períodos IVA" in Facturación. The three `NOT_APPLICABLE` items are registered so that D, H and I only plug in their check.

**Close.**
1. Take the company-wide close lock, then the period lock. The period lock is the same `acct-period:` advisory lock the guard and the worker use.
2. Re-evaluate the checklist under the locks; any blocker → 409 `CLOSE_BLOCKED` with the blockers.
3. Run the `close` transition, set `closed_at` / `closed_by`, and audit `accounting.period.close` with the checklist snapshot.
4. Optimistic concurrency via `expectedUpdatedAt`.

**Reopen.**
- Needs a reason of 10–500 characters.
- Refused with 409 `NEXT_PERIOD_CLOSED` if the next month is closed, and with `FISCAL_YEAR_CLOSED` if the fiscal year is closed (ready for F2).
- Audited as `accounting.period.reopen`.
- In the same transaction it publishes `entry.generate` for each `WAITING` item with the reason `ACCOUNTING_PERIOD_CLOSED` dated in that month. This is the pattern of the opening entry with `OPENING_NOT_POSTED`, so the parked events post by themselves.

**Permission.** Use the existing `accounting.closings.manage` ("Cerrar períodos contables") for close and reopen; viewing needs `accounting.entries.view`. No new permission, so no `db:seed` is needed.

## Domain (`libs/domain/src/lib/accounting-close.ts` + spec)

- `MONTH_CLOSE_ITEMS`: the keys, Spanish labels, help text and link target of each item.
- `monthCloseChecklist(facts, settings, today)`:
  - `facts` holds the period, the previous period's status and dates, the start date, the pending count, the draft count, and the VAT status and VAT document count.
  - Returns the items with their severity, plus `canClose`.
- `canReopenPeriod(status, nextStatus, fiscalYearStatus)` and `validateCloseReason` (reuse the VAT min and max).
- `accountingPeriodActions(status, permissions)`.
- Contracts:
  - `MonthCloseListResponse`, `MonthCloseDetail`, `MonthCloseItem`;
  - `CloseRequest { expectedUpdatedAt }`, `ReopenRequest { reason, expectedUpdatedAt }`.

## API (`apps/api/src/modules/accounting/closings/`)

| Method | Route | Permission | Notes |
|---|---|---|---|
| GET | `accounting/closings?fiscalYearId=` | `accounting.entries.view` | 12 rows: period, status, closed by/at, reopened by/at with reason, blocker and warning counts (grouped queries, not 12 round trips), waiting events of a closed month |
| GET | `accounting/closings/:period` | `accounting.entries.view` | The checklist with counts and links |
| POST | `accounting/closings/:period/close` | `accounting.closings.manage` | 409 `CLOSE_BLOCKED` with the blocker keys, `ACCOUNTING_PERIOD_ALREADY_CLOSED`, `PERIOD_MODIFIED`; 404 `FISCAL_YEAR_NOT_FOUND` |
| POST | `accounting/closings/:period/reopen` | `accounting.closings.manage` | 400 `REASON_REQUIRED` / `REASON_TOO_SHORT` / `REASON_TOO_LONG`; 409 `ACCOUNTING_PERIOD_NOT_CLOSED`, `NEXT_PERIOD_CLOSED`, `FISCAL_YEAR_CLOSED`, `PERIOD_MODIFIED` |

- Queries go through `prisma.tenant`.
- Lock order: company close lock, then the period lock. The guard and the worker take only the period lock, as in `vat-periods.service.ts`.
- The `fiscal-years.service.ts` comment that points to HU-CON-06 is updated.

## ERP (`apps/erp/src/app/features/accounting/closings/`)

**New tab "Cierres"** (path `closings`) for `accounting.entries.view` or `accounting.closings.manage`.

**CN-26 · Cierre mensual:**
- **Header:** a fiscal year picker (`rs-select`).
- **Month list:** 12 months in `rs-doc-table` with:
  - status in `rs-status-pill` ("Abierto", "Cerrado");
  - "Cerrado por / el";
  - a count of blockers and warnings for open months;
  - for a closed month with events waiting: "N eventos esperan este mes".
- **Month detail** (`rs-drawer`):
  - The checklist built with a new **`rs-checklist`** (see below).
  - Each item has an icon, its label, its detail ("3 eventos en espera") and a link.
  - "Cerrar mes" is a primary button, disabled while blockers remain, and confirms with `rs-modal`.
  - "Reabrir" opens an `rs-modal` with a required reason and explains that waiting events will be retried.
  - A closed month shows who closed it and when, and the last reopen reason.
- States: loading, empty (no fiscal year), error and no permission. UI text in Spanish (Bolivia).
- `api-error.ts` gets the new codes.

**New `libs/ui` component `rs-checklist`.** It was planned in the design notes and also serves F2's year-end wizard. It sits in `libs/ui/src/lib/checklist/`, split into `.ts`, `.html`, `.scss` and `.spec.ts`:
- Inputs: `items: { key, label, detail?, state: 'ok' | 'blocker' | 'warning' | 'na', link? }[]`.
- Tokens only; states in CSS.
- Nothing in `libs/ui` does this today: `rs-steps` and `rs-status-timeline` are ordered flows, not checks with severity.

`rs-period-picker` from the design notes is not needed here: the fiscal year select plus the month list cover it.

## Tests

- **Domain:**
  - every item at its edges: last day of the month, previous period before the start date, VAT with no documents, the VAT setting on and off;
  - `canClose`, `canReopenPeriod` and the actions by permission.
- **ui:** `rs-checklist` spec.
- **API integration** (real Postgres, own `TEST_DB_NAME`):
  - The list and the checklist counts.
  - Close blocked by each blocker; close OK.
  - Posting, reversing and copying-then-posting into a closed month are refused.
  - Reopen: reason rules, next month closed, audit, and the waiting events republished as `entry.generate`.
  - A posting racing a close; 403s; tenant isolation.
- **Worker integration:** an event in a closed month parks `ACCOUNTING_PERIOD_CLOSED`. After reopen, `entry.generate` posts it, idempotent.
- **ERP specs:** the page and the drawer, with the button state, the reopen modal and the errors.
- **E2E** (`apps/erp-e2e/src/accounting-closings.spec.ts`):
  1. Leave a draft in a past month and check the warning.
  2. Close the month.
  3. Try to post a voucher in it: refused with the message.
  4. Reopen with a reason.
  5. Post the voucher.

## Risks and doubts

- **Severity of "Sin borradores".** It is a warning by default. Say so if the accountant wants it to block.
- **Months before go-live.** With "Mes anterior cerrado" as a blocker, the months before `accounting.startDate` do not need to be closed one by one; the rule skips them.
- **Concurrency with the worker.** It parks an event when the month is closed and posts it when the month is open, always under the same advisory lock. The race test covers the API; the worker side is already covered by Block B's lock.

## Files expected to change

- **Domain:** `libs/domain/src/lib/accounting-close.ts` (new, + spec), `index.ts`.
- **API:**
  - `apps/api/src/modules/accounting/closings/*` (new)
  - `accounting.module.ts`, `accounting.errors.ts`
  - `fiscal-years/fiscal-years.service.ts` (comment only)
- **ui:** `libs/ui/src/lib/checklist/*` (new), `libs/ui/src/index.ts`, `docs/ui-library.md`.
- **ERP:**
  - `apps/erp/src/app/features/accounting/closings/*` (new)
  - `accounting-tabs.ts`, `accounting.routes.ts`
  - `apps/erp/src/app/core/api-error.ts`
- **E2E:** `apps/erp-e2e/src/accounting-closings.spec.ts`.
- **Docs:** `docs/accounting/design-notes.md` (the close rules) and `docs/backlog/accounting.md` (status).

## Verification

- `pnpm nx affected -t lint typecheck test` passes.
- `TEST_DB_NAME=rodasoft_test_f1 pnpm test:int api accounting` and `pnpm test:int worker` pass.
- The `reviewer` and `ui-checker` agents run and their findings are fixed.
- The E2E passes.
- Dev run: close a past month, see the lock in "Libro diario" when posting, reopen, and see the waiting events post.

## Execution after approval

1. This plan stays in `docs/plans/accounting/HU-CON-06.md` in the main checkout, uncommitted.
2. A new session in its own worktree from `develop`, with Sonnet 5.5 in auto mode, copies the plan by its absolute path and runs `/story-build HU-CON-06`.
3. The session does not commit, and stops its servers.
