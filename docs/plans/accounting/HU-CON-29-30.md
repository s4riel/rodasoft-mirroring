# Plan · Block H · Fixed assets (HU-CON-29 + HU-CON-30)

## Context

The accountant needs to register the fixed assets, depreciate them every month with their entry, and post a disposal or sale with its gain or loss. The monthly close shows "Depreciación del mes" as `NOT_APPLICABLE` until this block plugs it in.

**What exists:**
- **Seeded chart** (`libs/domain/src/lib/accounting-seed.ts`):
  - 1.2.1.01–07 Activo fijo (Terrenos, Edificaciones, Muebles y enseres, Equipos de computación, Vehículos, Maquinaria, Herramientas);
  - 1.2.2.02–07 Depreciación acumulada, one per category; land has none;
  - 5.2.3.01 Depreciación de activos fijos, with role `depreciation.expense`.
- **Missing:**
  - accounts for the gain or loss on a disposal;
  - roles per asset category;
  - any asset model, series or permission.
- **Patterns to copy from Block D:**
  - outbox → worker entries (`bank-movements.service.ts` → `accounting-events.ts` / `accounting-facts.ts`);
  - numbering with `nextSeriesNumber` + `NUMBERING_SERIES`;
  - the close item `BANKS_RECONCILED` (`accounting-close.ts`, `closings.service.ts` `factsFor`);
  - the bank pages (list, modal, detail page `banks/:id`).
- **Purchase invoices** have no lines, and a no-PO invoice is posted to `expenses.default`; with a PO or goods receipt it goes to `grni`.

**Base and naming:**
- Base: `develop` (9249327 or later). It runs in parallel with E2 and G.
- Branch: `feat/hu-con-29-30`.
- Migration: `20261210130000_fixed_assets`.

## Decisions (defaults; settings where it matters)

1. **Categories** (`asset_categories`), seeded from the DS 24051 annex.

   | Category | Useful life | Rate | Accounts |
   |---|---|---|---|
   | Edificaciones | 40 years | 2.5 % | 1.2.1.02 / 1.2.2.02 |
   | Muebles y enseres | 10 years | 10 % | |
   | Maquinaria | 8 years | 12.5 % | |
   | Vehículos | 5 years | 20 % | |
   | Equipos de computación | 4 years | 25 % | |
   | Herramientas | 4 years | 25 % | |
   | Terrenos | not depreciable | | |

   - Each category stores its asset account, accumulated-depreciation account and expense account (default `depreciation.expense`).
   - The worker resolves these account ids directly, through a dynamic role `asset-category:<id>:<asset|accumulated|expense>` handled like `bank:<id>`.
   - Categories are editable: rate, life and accounts. A category that has assets cannot change its accounts.
2. **Asset** (`fixed_assets`, number `AF-0001`, company series `FIXED_ASSET` in `NUMBERING_SERIES`).
   - Fields: name, description, category, branch, cost center (defaults to the branch's), responsible person, acquisition date, acquisition value in Bs, residual value (default 0), status `ACTIVE | FULLY_DEPRECIATED | DISPOSED | SOLD`.
   - **Responsible person:** a company user (`responsibleUserId`) or a free-text name, until payroll adds employees.
   - **Acquisition source:**
     - `PURCHASE_INVOICE`: optional link to a registered purchase invoice. Its net value (total − VAT credit, in Bs) prefills the value. Registering posts a **reclassification** entry: debit the asset account, credit the role the invoice used (`expenses.default` or `grni`).
     - `EXISTING`: assets already in the opening balance. No entry; it asks for the accumulated depreciation at start and the date it covers.
     - `OTHER`: debit the asset account against a counter account the user picks.
3. **Monthly depreciation** (`depreciation_runs`, one per period).
   - **Method:** straight line from the month **after** acquisition. Monthly amount = (value − residual) × rate / 12, capped at the remaining depreciable base; the last month takes the rounding rest, after which the asset is `FULLY_DEPRECIATED`.
   - **"Depreciar mes"** shows a preview per asset, then posts.
   - **Order:** runs go in order. A run is refused if the previous month has depreciable assets and no run (`PREVIOUS_RUN_MISSING`), and if the month is closed (`ACCOUNTING_PERIOD_CLOSED`, via `AccountingPeriodGuard.assertOpen`).
   - **Entry:** one entry per run, dated the last day of the month. Lines are grouped by category and cost center: debit expense, credit accumulated depreciation. The event is `depreciation-run.posted` with source type `DEPRECIATION_RUN`.
   - **Cancel:** only the latest run of an open month, with a reason; the reversal goes through `depreciation-run.cancelled`.
   - The run stores its per-asset lines (`depreciation_run_lines`), so the card shows the history.
4. **Disposal or sale** (HU-CON-30).
   - "Dar de baja" or "Vender" needs a date and a reason; a sale also needs the price (net of VAT) and a counter account (bank, cash or receivable).
   - Depreciation must be posted up to the month before the disposal (`DEPRECIATION_PENDING`). The disposal month is not depreciated.
   - **Entry:** debit accumulated depreciation, debit the counter account for the price, credit the asset cost. The difference goes to new roles `assets.disposal-gain` (new account 4.3.1.03 "Ganancia en venta de activos fijos") or `assets.disposal-loss` (new account 5.2.2.07 "Pérdida en baja de activos fijos"). The event is `fixed-asset.disposed`.
   - Invoicing the sale itself stays in Sales; this is noted in the design notes.
5. **Monthly close:**
   - `DEPRECIATION_POSTED` gets facts `{ depreciableAssets, posted }`: NOT_APPLICABLE without depreciable assets, OK when the month's run is posted.
   - Otherwise it is a WARNING, or a BLOCKER when the new setting `accounting.closeRequiresDepreciation` (default `false`) is on.
   - Link target `FIXED_ASSETS`.
6. **Permissions:** `accounting.assets.view` and `accounting.assets.manage` (new). Existing databases need `pnpm db:seed`.
7. **Provisioning:** existing companies get the categories and the two new accounts and roles, as with the bank roles in Block D.

## Model (Prisma; `company_id`, `@map`, `Decimal(14,2)`, registered in `TENANT_MODELS`)

- **`asset_categories`:** `code`, `name`, `usefulLifeYears`, `ratePercent` (Decimal 5,2), `depreciable`, `assetAccountId`, `accumulatedAccountId?`, `expenseAccountId?`, `status`.
- **`fixed_assets`:**
  - Fields: `number`, `name`, `description?`, `categoryId`, `branchId`, `costCenterId?`, `responsibleUserId?`, `responsibleName?`, `acquisitionSource`, `acquisitionDate`, `acquisitionValue`, `residualValue`, `purchaseInvoiceId?`, `counterAccountId?`, `accumulatedAtStart`, `depreciationStartPeriod`, `status`, disposal fields (`disposedAt`, `disposalKind`, `salePrice?`, `disposalCounterAccountId?`, `disposalReason`, `disposedById`), `createdById`.
  - CHECKs: value > 0; residual ≥ 0 and < value.
- **`depreciation_runs`:** `period`, `status` (`POSTED | CANCELLED`), `total`, `assetCount`, cancel fields, `createdById`. Unique on `(company_id, period)` among POSTED runs (a partial index).
- **`depreciation_run_lines`:** `runId`, `assetId`, `amount`, `accumulatedAfter`, `bookValueAfter`.
- **Seed:** the categories, accounts 4.3.1.03 and 5.2.2.07, roles `assets.disposal-gain` / `assets.disposal-loss` (group `ASSETS`), the setting and the permissions.

## Domain (`libs/domain/src/lib/fixed-assets.ts` + spec; pure, `Decimal`)

- `FIXED_ASSET_SERIES` and `DS24051_CATEGORIES`.
- `monthlyDepreciation(asset, period)`: start month, cap, last-month rest, zero for non-depreciable categories.
- `depreciationPreview(assets, period)`.
- `assetCard(asset, runLines)`: accumulated depreciation, book value and the schedule to the end of its life.
- Entry builders: `acquisitionEntry`, `depreciationRunEntry` (grouped by category and cost center) and `disposalEntry` (gain or loss).
- `fixedAssetMachine` (ACTIVE → FULLY_DEPRECIATED; ACTIVE or FULLY_DEPRECIATED → DISPOSED or SOLD) and `depreciationRunMachine`, in `state-machine.ts`.
- The close item `DEPRECIATION_POSTED` in `accounting-close.ts`.

## API (`apps/api/src/modules/accounting/fixed-assets/`)

| Method | Route | Permission |
|---|---|---|
| GET/POST/PATCH | `accounting/asset-categories` (+ `/:id`) | assets.view / assets.manage |
| GET/POST/PATCH | `accounting/fixed-assets` (+ `/:id`, the card with its history) | view / manage |
| POST | `accounting/fixed-assets/:id/dispose` | manage |
| GET | `accounting/depreciation-runs`, `…/preview?period` | view |
| POST | `accounting/depreciation-runs` (+ `/:id/cancel`) | manage |

- **Writes:** `AccountingPeriodGuard.assertOpen`, then `nextSeriesNumber`, then `OutboxService.publish(…, { tx })`, then `AuditService`. A run takes the advisory lock `depreciation:<company>` so two runs cannot race.
- **Worker:**
  - `accounting-events.ts` and `accounting-facts.ts` cover source types `FIXED_ASSET` (acquisition, disposal) and `DEPRECIATION_RUN`, with the mirror on cancel.
  - `ENTRY_SOURCE_ROUTES` / `ENTRY_SOURCE_LABELS` (the "Origen" chip) and `entry-sources.service.ts` learn the new types.
- **Closings:** `closings.service.ts` `factsFor` adds the depreciation facts, and `closeSettings` reads the new setting.
- **Error codes:**
  - `ASSET_NOT_FOUND`, `ASSET_CATEGORY_NOT_FOUND`, `CATEGORY_HAS_ASSETS`
  - `ASSET_ALREADY_DISPOSED`
  - `PREVIOUS_RUN_MISSING`, `RUN_ALREADY_POSTED`, `RUN_NOT_LATEST`
  - `DEPRECIATION_PENDING`, `PURCHASE_INVOICE_NOT_REGISTERED`

## ERP (`apps/erp/src/app/features/accounting/fixed-assets/`; tab "Activos fijos")

- **CN-33 · Activos fijos:**
  - list with filters for category, branch and status; columns `AF-`, name, category, branch, value, accumulated depreciation, book value and status (`rs-status-pill`);
  - "Nuevo activo" opens a modal, where a purchase invoice can be picked to prefill the value.
  - "Categorías" opens a modal list to edit rates and accounts, using `rs-account-picker`.
- **Asset card** (`fixed-assets/:id`): data, a summary with value, accumulated depreciation and book value, the depreciation history from the runs, the future schedule, and "Dar de baja" / "Vender".
- **CN-34 · Depreciación:**
  - month picker, preview table with totals, "Depreciar mes" with a confirmation;
  - the list of runs, with a link to each entry and "Anular" on the latest one.
- **Cierres:** the item links to Depreciación.
- **Shared requirements:**
  - Loading, empty, error and no-permission states; UI text in Spanish (Bolivia).
  - `api-error.ts` gets the new codes.
  - No new `libs/ui` component is expected.

## Tests

- **Domain:**
  - monthly amount and start month, including an acquisition on the last day of the month;
  - the cap and the last-month rest; residual value;
  - land is not depreciated;
  - existing assets with accumulated depreciation at start;
  - the run entry grouped and balanced;
  - disposal gain, loss and zero;
  - the machines; the close item.
- **API integration** (real Postgres, `TEST_DB_NAME=rodasoft_test_h`):
  - create from a purchase invoice (reclassification entry), existing (no entry) and other;
  - preview equals the post;
  - two concurrent runs of the same month: only one wins;
  - a run with the previous month missing is refused;
  - a closed month is refused;
  - cancelling the latest run posts a reversal; cancelling an older one is refused;
  - disposal before depreciation is up to date is refused;
  - sale with gain and with loss;
  - the close item OK, WARNING and BLOCKER with the setting;
  - 403s and tenant isolation.
- **Worker integration:**
  - each source type books balanced lines on the category accounts and cost center;
  - idempotency; parking when the mapping is missing.
- **ERP specs:** the list, the modal, the card, the depreciation page.
- **E2E** `apps/erp-e2e/src/accounting-fixed-assets.spec.ts`:
  1. Create a computer bought last month.
  2. Run "Depreciar mes" and check the entry.
  3. Check that the card shows the accumulated depreciation and book value.
  4. Sell it with a gain.
  5. Check that the close checklist shows "Depreciación del mes" OK.

## Risks

- **Existing assets at go-live:** their accumulated depreciation must match the opening entry. The modal says so, and the design notes say the accountant checks it against the trial balance.
- **Purchase invoices without lines:** one invoice registers one asset, or the accountant splits it into several assets with values that add up. The link is informational after the first reclassification; a second asset from the same invoice reclassifies only its own value.
- **Shared files** with E2 and G running in parallel: `company-settings*.ts`, `permissions.ts`, `accounting-seed.ts`, `accounting-mappings.ts`, `accounting-close.ts`, `closings.service.ts`, `accounting-tabs.ts`, `accounting.routes.ts`, `api-error.ts`, `state-machine.ts`, `numbering-series.ts`, `outbox.service.ts`, the worker accounting files, `schema.prisma`. The migration timestamp is unique to this block. Rebase on `develop` before the MR.

## Verification

- `pnpm nx affected -t lint typecheck test` passes.
- `TEST_DB_NAME=rodasoft_test_h pnpm test:int api accounting` and `… worker` pass, one at a time.
- The `reviewer` and `ui-checker` agents run and their findings are fixed.
- The E2E passes on `rodasoft_e2e_h`.
- Dev run: create an asset, depreciate a month, see the entry and the card, sell it, close the month.

## Execution

1. Build in a session with its own worktree from `develop`, with Sonnet 5.5. It copies this plan by its absolute path and runs `/story-build HU-CON-29 HU-CON-30`.
2. No commit, its own databases, all servers stopped at the end.
3. Commit, MR, pipeline and the Sheet rows here (HU-CON-29 = Q184, HU-CON-30 = Q185).
