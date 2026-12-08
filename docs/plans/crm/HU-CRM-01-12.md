# Plan · HU-CRM-01 … HU-CRM-12 (CRM epic, one branch)

## Context
First CRM branch. `Customer` already exists (HU-VEN-00/37: `apps/api/src/modules/sales/customers`, ERP `features/sales/customers`). CRM **extends** it and adds codes, sectors, contacts, documents, credit conditions, a 360° view, the opportunities board and detail, follow-up (Seguimiento), segments with export, and customer import. `/crm` is a `modulePlaceholder` today (`apps/erp/src/app/app.routes.ts:105`); the sidebar entry exists (`apps/erp/src/app/layout/navigation.ts:18`).

**Source of truth: the Figma CRM frames** (screenshots sent on 24 Nov; the Figma connector cannot open file `vnKUrIwR1VMYPyqhnFuxC3`). Where Figma and the story text differ, **Figma wins** and `docs/backlog/crm.md` + `docs/crm/design-notes.md` are updated to match (the Sheet is left to the user).

**Branch:** `feat/hu-crm-01-12` from `develop` (every local branch is merged; no pending conflicts). Migration `20261124120000_crm_foundations` (after `20261122194500_purchasing_imports`).

**Decisions taken in planning (24 Nov):**
1. Figma wins over story text (see "Story → Figma changes").
2. Credit conditions (term + discount) are edited **directly by Management** (`crm.credit.approve`), audited with a required "Motivo del cambio". No request/approval flow: the "Enviar a Gerencia" / "Por aprobar" / "Aprobar plazo y descuento" frames are not built; the button becomes "Guardar".
3. Credit term = `Contado` | N days from `sales.creditTermDays` | **"Fecha personalizada" = a date limit** (`creditUntil`, shown "Hasta dd/mm/aaaa"). POS proposes the days left until that date.
4. POS refuses credit when the customer has an overdue balance (`CREDIT_OVERDUE`), setting `sales.blockCreditWhenOverdue` (default `true`). No per-sale Gerencia override.
5. Reminder (#65): no notification infrastructure — count badge (overdue + today) on the CRM nav item and the Seguimiento tab, a once-a-day toast, and e-mail through the outbox only when `crm.reminderChannels` has `EMAIL`.
6. New default role **`seller`** ("Vendedor"); selectable sellers = active members with `crm.customers.manage`.
7. Stages: open stages move freely (also backwards); `WON`/`LOST` can be **reopened** (Figma: "Puedes reabrir la oportunidad") back to the last open stage. Linking a quote while `PROSPECT` auto-moves to `QUOTED`.
8. Customer management lives only in CRM: Ventas › Clientes tab is removed and `/sales/customers` redirects to `/crm/customers`.

## Story → Figma changes (recorded in `docs/backlog/crm.md`)
- Stages (#61 default): `PROSPECT` "Prospecto", `QUOTED` "Cotizado", `NEGOTIATION` "Negociación", `WON` "Ganada", `LOST` "Perdida" (no "Calificado"). Board header shows count only.
- Customer list: columns Código (`CL-001`), Cliente, Sector, Dto., Saldo por cobrar, Plazo de crédito; filters Sector, Plazo, Vendedor (no segment/status/credit filters, no last purchase/city/NIT columns). Search name, NIT or code.
- Customer form: "Razón social" is `name` (no separate business name); NIT, Sector, Vendedor asignado, Plazo, Descuento, Estado; preview card.
- 360° tabs: Resumen / Compras y documentos / Saldo y crédito / Contactos, plus customer documents. Only "Nueva cotización" is launched from the record (no opportunity/activity creation there).
- Opportunity: no name field; number + customer + linked quote; probability per stage; detail page with quote lines; lost reason is a category + comment.
- Seguimiento: weekly agenda + week summary + "Actividades vencidas" page (instead of Vencidas/Hoy/Próximas groups).
- Segment rules: sector, days since last purchase, minimum discount %, credit term, assigned seller; status Borrador/Activo; code `SG-01`. No city/brand/frequency rules, no manual members. Export formats: Excel, CSV, WhatsApp one by one, Correo.
- New tab **Créditos** (credit list + "Plazo y descuento" form).
- HU-CRM-12 import has no frame: entry point is an "Importar" button next to "Exportar" on the customer list (the empty state text already says "impórtalos desde Excel").

## Acceptance criteria → checks
**HU-CRM-01 Customer list (Clientes)**
- Search name/NIT/code → int `crm-customers.int.spec`: `q` matches `name`, document prefix, `code`.
- Filters Sector, Plazo (Contado/N días/Fecha personalizada), Vendedor → int per filter; visibility `crm.visibility=OWN` without `crm.customers.view-all` → only `assignedUserId = me`.
- Columns + Plazo pill ("30 días", "Hasta 30/11/2026", "Contado", "Vencido" in danger when overdue) → domain unit `creditTermLabel` / `creditStatus` (`UP_TO_DATE|OVERDUE|CASH`); int: `balance` from `creditBalance`.
- Total row "N clientes" + Bs balance sum → int `totals`.
- Export → int `GET crm/customers/export` respects filters + visibility, audited `crm.customer.export`.
- Empty state "Aún no hay clientes" + "Nuevo cliente" → ERP spec.

**HU-CRM-06 Customer form (Nuevo cliente / Editar)**
- Razón social*, NIT* (document type kept for CI/CEX customers created by the POS), sector, seller, city, address, e-mail, phone (as far as the full-res frame shows), Estado Activo/Inactivo → int create/update; `CUSTOMER_SECTOR_NOT_FOUND`, `CUSTOMER_SELLER_INVALID`.
- NIT verified "como en facturación", unique → int: `validateInvoiceDocument` (`INVALID_NIT`); with `sales.nitVerification = SIAT`, `SiatGateway.verifyNit` (simulated `999…` → `CUSTOMER_NIT_NOT_FOUND`; SIAT down → saved with warning); duplicate → `CUSTOMER_DOCUMENT_DUPLICATED`.
- Plazo + Descuento in the form → editable only with `crm.credit.approve` (read-only otherwise); int: without it → `CUSTOMER_CREDIT_FORBIDDEN`. Old `PATCH sales/customers/:id` gets the same guard.
- Inactive keeps history, hidden from POS → int: POS search excludes it, `setCustomer` → `CUSTOMER_INACTIVE`; sales/quotes untouched; audited.
- `CL-xxx` code at creation (also for POS quick-create) → int: parallel creation → distinct consecutive codes; migration backfills existing customers by `created_at`.

**HU-CRM-07 Contacts (Contactos tab)**
- Name, role (Cargo), phone, WhatsApp, e-mail, note → int CRUD.
- One primary ("Principal" pill) → int: setting a primary clears others in the same tx; partial unique index `(customer_id) WHERE is_primary`; first contact is primary; deleting the primary promotes the oldest.
- Open WhatsApp/mail → domain `whatsappLink(phone)` (`https://wa.me/591…`) + ERP spec row menu with `mailto:`.

**HU-CRM-05 Credit (Créditos tab + "Saldo y crédito")**
- Créditos list: Código, Cliente, Plazo, Dto., Saldo por cobrar, Estado (Al día/Vencido/Contado); filters Plazo, Estado, Vendedor; export → int + ERP spec.
- "Definir plazo" → "Plazo y descuento" form: customer, discount %, term chips (`Contado`, `sales.creditTermDays`, "Fecha personalizada" + date), "Motivo del cambio"*, preview actual → nuevo → int `PATCH crm/customers/:id/credit {mode, termDays?, until?, discountType, discountValue, reason}`; `CREDIT_TERM_INVALID`, `CREDIT_UNTIL_PAST`, `CREDIT_REASON_REQUIRED`, `INVALID_DISCOUNT`; DB CHECK: `credit_enabled` ⇔ exactly one of `credit_term_days` (1–365) / `credit_until`.
- No amount limit; only Management; audited `crm.customer.credit` with before/after + reason → controller spec (`crm.credit.approve`), int audit row.
- POS offers "Crédito" only to enabled customers and proposes their term → int `pos-payment`: `credit.defaultTermDays` (days, or days left to `creditUntil`); expired `creditUntil` → `CREDIT_EXPIRED`; overdue balance with `sales.blockCreditWhenOverdue` → `CREDIT_OVERDUE`. ERP: `pos-credit-panel` preselects the term; POS customer search rows show "N días · X % de descuento · crédito al día/VENCIDO" and the overdue note "Puedes vender al contado…". Extend `pos-credit-sale.spec.ts`.

**HU-CRM-08 360° (customer record)**
- Header: name, status pill, "CL-xxx · sector · NIT · cliente desde", "Editar", "Nueva cotización" (→ `/sales/quotes/new?customerId=…`; quote form reads the param like `order-form.page.ts:208`).
- Resumen: KPIs (purchases of the year in Bs, balance, last purchase/next due), Datos fiscales, Condiciones comerciales, balance breakdown, recent documents, Documentos (upload/download), Registro (created/edited by) → int `GET crm/customers/:id/overview` (La Paz year, `COMPLETED` sales minus approved returns; balance via `CustomersService.creditBalance`).
- Compras y documentos: Documento, Tipo (Venta/Factura/Cotización), Fecha, Venc., Total, Estado → int paged `GET :id/documents` unioning sales + quotes.
- Saldo y crédito: KPIs term/discount/balance + the credit editor (Management) → ERP spec.
- Contactos → HU-CRM-07.

**HU-CRM-09 Opportunity form + detail**
- "Nueva oportunidad": Cliente*, Cotización vinculada, Valor estimado (Bs), Cierre estimado, Etapa chips, Vendedor asignado; preview `OP-xxxx · nueva` → int create/update; `OP-0001` numbering with parallel test; quote must belong to the customer (`OPPORTUNITY_QUOTE_MISMATCH`); value defaults to the quote total.
- Note "Nace de una cotización": quote detail shows "Crear oportunidad" when total > `crm.opportunitySuggestThreshold` (Bs 1.500) and no opportunity links it → ERP spec; link `/crm/opportunities/new?quoteId=`.
- Detail OP-xxxx: stage stepper, KPIs Valor / Cliente / Probabilidad (`crm.stageProbabilities`) / Cierre, quote lines with stock + Normal/Bajo mínimo, next pending activity note, actions "Marcar como perdida", "Registrar actividad", "Pasar a <next>"/"Pasar a Ganada" → int `GET crm/opportunities/:id`.
- "Perdida" requires reason (Precio / Plazo de entrega / Eligió otra marca / Otro) + comment → int `OPPORTUNITY_LOST_REASON_REQUIRED`.
- "Ganada" records date and linked quote → int `closedAt`, `quoteId` kept; reopen → `lastOpenStage`, clears `closedAt`/reason, audited.

**HU-CRM-02 Board (Oportunidades)**
- Five columns with count → domain `boardColumns(stagesSetting)`; int `GET crm/opportunities/board`.
- Card: `OP-xxxx · customer`, quote number + status, amount, seller initials, stage pill → ERP spec.
- Drag changes stage, audited → int `POST crm/opportunities/:id/stage {stage, lostReason?, lostComment?, expectedUpdatedAt}`, `FOR UPDATE` + `OPPORTUNITY_MODIFIED`, `INVALID_TRANSITION`; audit `crm.opportunity.stage`. ERP: dropping on Perdida opens the lost modal; cancel reverts.
- Filters Buscar (customer/code), Sector, Etapa, Vendedor; Exportar → int + visibility `OWN`.

**HU-CRM-03 Activities (Registrar actividad)**
- Type chips Llamada/Visita/Correo/WhatsApp (chat individual), result*, customer/contact/opportunity context; WhatsApp warning; WhatsApp type opens `wa.me` → int create; contact/opportunity must belong to the customer (`ACTIVITY_CONTACT_MISMATCH`, `ACTIVITY_OPPORTUNITY_MISMATCH`).
- Scheduling (needed by the agenda; not visible in the modal frame) → modal adds optional "Programar siguiente" (date, time, note). Completing a scheduled one (check in the agenda) opens the same modal → int `POST :id/complete {result, next?}` in one tx; `ACTIVITY_ALREADY_COMPLETED`.
- History newest first on the opportunity detail and customer → int ordering.

**HU-CRM-10 Seguimiento + Vencidas**
- Weekly agenda (prev/next week) with "Hoy" markers, filters Cliente, Tipo, Estado, Vendedor → int `GET crm/activities?weekOf=` in La Paz week boundaries (domain `laPazWeek`).
- Week summary: Programadas, Vencidas, Hechas esta semana, Oportunidades con tarea → int `GET crm/activities/summary`.
- "Actividades vencidas": Venció, Cliente, Actividad, Atraso (días), Oportunidad, Estado; filters Tipo, Antigüedad, Vendedor; "Reprogramar" (selected rows) → int `POST crm/activities/reschedule {ids, scheduledAt}` resets `reminderSentAt`.
- Aviso on the day → int `GET crm/activities/pending-count`; ERP badge + daily toast (per-viewer `localStorage`); worker cron `crm-activity-reminder.service.ts` (hourly, La Paz) publishes `crm.activity.reminder` (mail) only with `EMAIL` in `crm.reminderChannels`, idempotent via `reminder_sent_at`.
- Management sees each seller → `ownerId`/Vendedor filter only with `crm.activities.view-all` (`NO_PERMISSION` otherwise).

**HU-CRM-04 Segments**
- List: Código `SG-01`, Segmento, Regla (summary), Clientes, Compras del año, Estado (Activo/Borrador); filters Regla, Estado, Responsable; total row; Exportar → int.
- Form: Nombre*, Sector, "Última compra hace más de (días)", "Descuento mínimo (%)", Plazo de crédito, Vendedor asignado; preview "Clientes X de Y" + rule list; "Guardar borrador" / "Guardar segmento" → domain `validateSegmentRules` + `describeSegmentRules`; API `segment-query.ts` builds parameterized `Prisma.sql`; int per rule against real Postgres; `POST crm/segments/preview`.
- Customer in several segments → int (segments are rule-only, evaluated on read).

**HU-CRM-11 Segment export**
- Modal: Excel (.xlsx), CSV, "Chats de WhatsApp uno por uno", Correo; fields name, primary contact, phone, WhatsApp, e-mail, term, discount; inactive excluded → int `GET crm/segments/:id/export?format=xlsx|csv` (exceljs, `safeText`), audited; WhatsApp → dialog listing members with "Abrir chat" (`wa.me`), Correo → `mailto:` with BCC of the e-mails (copy-to-clipboard fallback when too long). No sending (#64).

**HU-CRM-12 Import**
- Template download; preview of row errors (invalid NIT, duplicate in file/DB, required fields, unknown sector/seller); imports valid rows; summary → domain `validateCustomerImportRows` unit; int preview/commit (one tx, audited `crm.customer.import`, codes assigned); parallel commits with the same NIT → one wins, the other reported. ERP dialog cloned from `import-products.dialog`.

## Model (migration `20261124120000_crm_foundations`)
- `Customer` (extend): `code` (unique per company, backfilled), `sectorId?` → `customer_sectors`, `city?`, `address?`, `assignedUserId?` → `users` (SET NULL), `creditTermDays Int?`, `creditUntil Date?`, `creditChangedAt?`, `creditChangedById?`; CHECKs above; indexes `(company_id, assigned_user_id)`, `(company_id, sector_id)`.
- `CustomerSector` → `customer_sectors` (`name`, `position`, `status`; unique name per company). Migration inserts the 7 default sectors (#63) for existing companies; `seed-base.ts` too.
- `CustomerContact` → `customer_contacts` (`customerId` CASCADE, `name, role?, phone?, whatsapp?, email?, note?, isPrimary`).
- `CustomerDocument` → `customer_documents` (like `supplier_documents`; `UploadKind` += `'customer-document'`).
- `Opportunity` → `opportunities`: `number`, `customerId` (RESTRICT), `quoteId?` (SET NULL), `amount Decimal(14,2)`, `expectedCloseDate Date`, `ownerId`, `stage`, `lastOpenStage`, `lostReason OpportunityLostReason?`, `lostComment?`, `closedAt?`, `createdById`, `updatedById?`; indexes `(company_id, stage)`, `(company_id, owner_id)`, `(company_id, customer_id)`.
- `CrmActivity` → `crm_activities`: `type`, `customerId`, `contactId?` (SET NULL), `opportunityId?` (SET NULL), `ownerId`, `scheduledAt timestamptz`, `completedAt?`, `note?`, `result?`, `previousActivityId?`, `reminderSentAt?`, `createdById`; index `(company_id, owner_id, completed_at, scheduled_at)`.
- `CustomerSegment` → `customer_segments`: `code`, `name`, `rules Json`, `status SegmentStatus`, `ownerId`, `createdById`, `updatedById?`.
- Enums: `OpportunityStage {PROSPECT QUOTED NEGOTIATION WON LOST}`, `OpportunityLostReason {PRICE DELIVERY_TIME OTHER_BRAND OTHER}`, `CrmActivityType {CALL VISIT WHATSAPP EMAIL}`, `SegmentStatus {DRAFT ACTIVE}`.
- All new models in `TENANT_MODELS`. Sequences `CUSTOMER` (`CL-`, 3), `OPPORTUNITY` (`OP-`, 4), `SEGMENT` (`SG-`, 2).
- Seed `seed-crm.ts`: role `seller`, the 6 demo customers of the frames (CL-001…006 with sectors, terms, one overdue), contacts, opportunities in every stage, activities overdue/today/upcoming, 3 segments.

## Domain (`libs/domain`)
- `state-machine.ts`: `opportunityMachine` — target-stage events; open ↔ open, open → `WON`/`LOST`, `WON`/`LOST` → `reopen`.
- New `crm.ts`: series + `formatCrmNumber`, stage lists, `boardColumns`, `stageProbability`, `validateOpportunityClose`, `creditTermLabel`, `creditStatus`, `proposedTermDays(customer, today)`, `laPazWeek`, `activityDelayDays`, `whatsappLink`, `SegmentRules` + `validateSegmentRules` + `describeSegmentRules`, API response types.
- New `customer-import.ts` (modelled on `product-import.ts`).
- `customer.ts` / `credit-sale.ts`: new fields, `PosCreditInfo.defaultTermDays`, eligibility reasons `CREDIT_EXPIRED`, `CREDIT_OVERDUE`.
- `company-settings.ts`: `crm.visibility` (`ALL`), `crm.opportunityStages` (open stages shown, default all three), `crm.stageProbabilities` (`{PROSPECT:10, QUOTED:30, NEGOTIATION:60}`), `crm.reminderChannels` (`['IN_APP']`), `crm.opportunitySuggestThreshold` (money `1500`), `sales.blockCreditWhenOverdue` (`true`).
- `permissions.ts`: keep `crm.customers.view`, `crm.customers.manage`, `crm.credit.approve`, `crm.opportunities.manage`; add `crm.customers.view-all`, `crm.customers.import`, `crm.opportunities.view`, `crm.activities.manage`, `crm.activities.view-all`, `crm.segments.manage`. New role `seller` (sales POS/quotes + `crm.customers.view|manage`, `crm.opportunities.view|manage`, `crm.activities.manage`); management/admin get all.

## API (`apps/api/src/modules/crm`)
`crm.module.ts` (imports `SalesModule`, which exports `CustomersService`), `crm-visibility.service.ts` (modelled on `sales/sales/sale-visibility.service.ts`), `crm-numbering.ts` (like `purchasing/purchasing-numbering.ts`), `crm.errors.ts`, folders `customers/` (controller, service, overview, export, import, documents), `contacts/`, `credit/`, `opportunities/` (controller, service, lifecycle, export), `activities/`, `segments/` (controller, service, `segment-query.ts`, export), `sectors/`, `crm-settings.controller.ts`.

| Method | Route `/api/v1/crm/...` | Permission | Codes |
|---|---|---|---|
| GET | `customers` · `customers/export` | customers.view | visibility |
| GET | `customers/:id` · `:id/overview` · `:id/documents-history` | customers.view | `CUSTOMER_NOT_FOUND` |
| POST/PATCH | `customers` · `customers/:id` | customers.manage | `INVALID_NIT`, `CUSTOMER_NIT_NOT_FOUND`, `CUSTOMER_DOCUMENT_DUPLICATED`, `CUSTOMER_SECTOR_NOT_FOUND`, `CUSTOMER_SELLER_INVALID`, `CUSTOMER_CREDIT_FORBIDDEN`, `CUSTOMER_MODIFIED` |
| POST | `customers/:id/deactivate` · `/reactivate` | customers.manage | audited |
| POST/DELETE | `customers/:id/files[/:fileId]` | customers.manage | `StorageService.save(…,'customer-document')` |
| GET/POST/PATCH/DELETE | `customers/:id/contacts[/:contactId]`, POST `…/primary` | customers.manage (GET: view) | `CONTACT_NOT_FOUND` |
| GET | `credits` · `credits/export` | customers.view | Créditos list |
| PATCH | `customers/:id/credit` | credit.approve | `CREDIT_TERM_INVALID`, `CREDIT_UNTIL_PAST`, `CREDIT_REASON_REQUIRED`, `INVALID_DISCOUNT` |
| GET/POST | `customers/import/template` · `preview` · `commit` · `error-report` | customers.import | `IMPORT_*` |
| GET | `sellers` · `sectors` · `settings` | customers.view | form options |
| GET | `opportunities/board` · `opportunities/export` · `opportunities/:id` | opportunities.view | visibility |
| POST/PATCH | `opportunities` · `opportunities/:id` | opportunities.manage | `OPPORTUNITY_CLOSED`, `OPPORTUNITY_QUOTE_MISMATCH`, `CUSTOMER_INACTIVE` |
| POST | `opportunities/:id/stage` · `/reopen` | opportunities.manage | `INVALID_TRANSITION`, `OPPORTUNITY_LOST_REASON_REQUIRED`, `OPPORTUNITY_MODIFIED` |
| GET | `activities` · `activities/summary` · `activities/overdue` · `activities/pending-count` | activities.manage | `ownerId` needs activities.view-all |
| POST | `activities` · `activities/:id/complete` · `activities/reschedule` | activities.manage | `ACTIVITY_*` |
| GET/POST/PATCH/DELETE | `segments[/:id]`, POST `segments/preview`, GET `segments/:id/export`, `segments/:id/members` | segments.manage | `SEGMENT_RULES_INVALID`, `SEGMENT_NOT_FOUND` |

Writes run in `prisma.tenant.$transaction` with `AuditService.log(…, tx)` (`crm.customer.*`, `crm.contact.*`, `crm.opportunity.*`, `crm.activity.*`, `crm.segment.*`); row lock + `expectedUpdatedAt` for customers and opportunities. Outbox: `crm.activity.reminder` → `OutboxType`, `OUTBOX_ROUTES` (mail), `mail.processor.ts` template. No `crm.opportunity.won` event (no consumer).
Outside the module: `sales/customers` (new fields, code on quick-create, credit guard, exports), `pos-payment.service.ts` (`creditInfo`, overdue/expired checks), `pos` customer search response (term/discount/overdue), quote detail response (`suggestOpportunity`), `inventory/uploads.controller.ts` (allow `customer-document`), worker `crm/crm-activity-reminder.service.ts` + `worker.module.ts`.

## ERP (`apps/erp/src/app/features/crm`)
- Routing: `app.routes.ts` `crm` → `crm.routes.ts`; `crm-layout.page`, `crm-tabs.ts` (Clientes, Oportunidades, Seguimiento, Segmentos, Créditos), `crm-permission.guard.ts`, `crm-format.ts`. Remove the Ventas › Clientes tab (`sales-tabs.ts`) and redirect `/sales/customers` → `/crm/customers`.
- `customers/`: `customers.page`, `customer-form.page` (+ preview card), `customer-detail.page` (4 tabs), `contact-form.dialog`, `import-customers.dialog`, `crm-customers-api.service.ts`.
- `credits/`: `credits.page`, `credit-form.page` ("Plazo y descuento").
- `opportunities/`: `opportunities-board.page`, `opportunity-form.page`, `opportunity-detail.page`, `lost-opportunity.dialog`.
- `activities/`: `follow-up.page` (agenda + summary), `overdue-activities.page`, `activity.dialog` (log/complete + next), `reschedule.dialog`, `crm-pending-badge.service.ts` (nav + tab badge, daily toast).
- `segments/`: `segments.page`, `segment-form.page` (+ preview), `segment-export.dialog`, `whatsapp-chats.dialog`.
- Sales: `quote-form.page.ts` reads `customerId`; quote detail "Crear oportunidad" note; POS customer search row text + overdue note; `pos-credit-panel.ts` preselects term.
- `core/api-error.ts`: `// crm (HU-CRM-..)` block.
- libs/ui reused: page-header, breadcrumb, sub-nav, tabs, filter-bar-products [inline], select, input, field, textarea, filter-chip (term/stage/type/reason chips as in the frames), radio-card, switch, doc-table (+ total row), pagination, row-action, row-menu, empty-state-illustrated, skeleton, kpi-card, data-field, avatar, status-pill, stepper/steps (stage stepper), stock-flag, note, modal, toast, file-dropzone, file-item, request-card (board card base), drag-handle, `*rsCan`.
- **New libs/ui component:** `rs-kanban-board` + `rs-kanban-column` (`libs/ui/src/lib/kanban/`) on `@angular/cdk` connected drop lists (first `cdkDropListGroup`); header label + count; keyboard alternative "Mover a…" through `rs-row-menu`. Not coverable by `request-card`/`drag-handle` (card only / single-list reorder). Logged in `docs/ui-library.md` and `docs/ui-figma-review.md` as needing a Design System component.
- Week agenda list: built in the feature from tokens + existing components (check button = `rs-icon-button`); no new libs/ui component unless the full-res frame shows a DS component.

## Tests
- Domain unit: machine (all pairs, reopen), probabilities, term label/status, proposed term days (days / until / expired), La Paz week boundaries, delay days, WhatsApp link, segment rules validation/description, import rows.
- API int (real Postgres, fixture modelled on `purchasing/purchasing.int-fixture.ts`): customer codes (parallel + backfill), CRUD/NIT/duplicate/deactivate/POS hiding, credit guard (old sales endpoint too), credit edits + CHECKs, visibility OWN/ALL, exports; contacts primary invariant; files; opportunities numbering (parallel), stage moves with lock + stale, lost reason, won, reopen, quote link + auto-QUOTED; activities log/complete+next, reschedule, week/summary/overdue, view-all; segments per rule + preview + export excluding inactive; import preview/commit + parallel duplicates; POS `CREDIT_OVERDUE`/`CREDIT_EXPIRED`/default term; tenant isolation; permission matrix (seller vs cashier vs management); worker reminder idempotency.
- ERP specs per page/dialog; libs/ui `kanban` spec (drop emits `{id, from, to}`, keyboard move); `app.routes.spec.ts` updated.
- E2E `apps/erp-e2e/src/crm.spec.ts` (+ `support/crm.ts`): create customer (CL-xxx) → contact → set 30-day credit with reason (management) → 360° → new opportunity linked to a quote → drag to Negociación → mark Perdida (reason) → reopen → log activity with next today → badge → overdue page reschedule → segment preview + save + export → import with one bad row. Extend `pos-credit-sale.spec.ts` (proposed term, overdue block).
- Finish with `pnpm nx affected -t lint typecheck test`.

## Open decisions used with a default (configurable)
#61 stages from Figma, `crm.opportunityStages` + `crm.stageProbabilities`; #62 `crm.visibility = ALL`; #63 7 seeded sectors; #64 export only; #65 `crm.reminderChannels = ['IN_APP']`; #53 flag + term (days from `sales.creditTermDays` or a date limit); new `sales.blockCreditWhenOverdue = true`; new `crm.opportunitySuggestThreshold = 1500`. Recorded in `docs/backlog/decisions.md`.

## Risks and doubts
- Screenshots are low resolution for the customer form/360° and opportunity form: the build session must open each frame at full size (or get Figma access) and follow exact labels/fields; fields above are best-read.
- Very large branch: build in order 0 (model, domain, layout) → Clientes/Contactos/Créditos/POS → 360° → Oportunidades → Seguimiento → Segmentos → Import, green at each step.
- The Figma frames show `sales.creditTermDays` as 15/30/45; the setting default stays `[5, 15, 30]` (#53) — change the seed value if the client confirms the Figma terms.
- Scheduling a future activity is not visible in the "Registrar actividad" frame; added as an optional "Programar siguiente" section.
- No settings editor exists: `crm.*` settings change only through seed/DB until HU-CFG.
- `rs-kanban-*` has no Design System component yet.

## Files expected to change
`apps/api/prisma/schema.prisma`, `apps/api/prisma/migrations/20261124120000_crm_foundations/`, `apps/api/prisma/seed-base.ts`, new `apps/api/prisma/seed-crm.ts`, `apps/api/src/common/prisma/tenant.extension.ts`, `apps/api/src/common/outbox/outbox.service.ts`, `apps/api/src/app/app.module.ts`, `apps/api/src/modules/crm/**`, `apps/api/src/modules/sales/{sales.module.ts,customers/**,pos/**,quotes/**}`, `apps/api/src/modules/inventory/uploads.controller.ts`, `apps/worker/src/{worker.module.ts,common/queues.ts,processors/mail.processor.ts,crm/**}`, `libs/domain/src/lib/{state-machine,permissions,company-settings,customer,credit-sale,uploads}.ts`, new `libs/domain/src/lib/{crm,customer-import}.ts` (+specs), `libs/domain/src/index.ts`, `libs/ui/src/lib/kanban/**`, `libs/ui/src/index.ts`, `apps/erp/src/app/app.routes.ts` (+spec), `apps/erp/src/app/layout/navigation.ts`, `apps/erp/src/app/core/api-error.ts`, `apps/erp/src/app/features/crm/**`, `apps/erp/src/app/features/sales/{sales-tabs.ts,sales.routes.ts,customers/**,quotes/**,pos/**}`, `apps/erp-e2e/src/{crm.spec.ts,support/crm.ts,pos-credit-sale.spec.ts}`, `docs/backlog/{crm.md,decisions.md}`, `docs/crm/design-notes.md`, `docs/ui-library.md`, `docs/ui-figma-review.md`.

## After approval
Save to `docs/plans/crm/HU-CRM-01-12.md` (uncommitted) and run `/story-build HU-CRM-01 HU-CRM-02 HU-CRM-03 HU-CRM-04 HU-CRM-05 HU-CRM-06 HU-CRM-07 HU-CRM-08 HU-CRM-09 HU-CRM-10 HU-CRM-11 HU-CRM-12` in a fresh session.
