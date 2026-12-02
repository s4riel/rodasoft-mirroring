# CRM · design notes

Built on 24 Nov 2026 for the HU-CRM stories (`docs/backlog/crm.md`) from the CRM frames of the Figma file `vnKUrIwR1VMYPyqhnFuxC3`, read from screenshots (the connector could not open the file). Where a frame and the first story text differed, the **frame won** and the backlog was updated to match. Plan: `docs/plans/crm/HU-CRM-01-12.md`.

## Scope

- In: customer list and record (codes, sectors, contacts, files, credit conditions, 360° view), the opportunities board and detail, follow-up (agenda, overdue, reminders), segments with export, customer import.
- Out: receivables and collections (HU-CON-03; the 360° only reads the open balance of credit sales), sending campaigns (decision #64), store customers (HU-TIE).
- Customer management lives only in the CRM: "Ventas › Clientes" was removed and `/sales/customers` redirects to `/crm/customers`.

## Data model

All tables carry `company_id`, are registered in `TENANT_MODELS` and use `timestamptz`. Migration `20261124120000_crm_foundations`.

| Model / table | Fields |
| ------------- | ------ |
| `Customer` (extended) | `code` (`CL-001`, unique per company; a `BEFORE INSERT` trigger takes the next one from `document_sequences` when it is empty, so the POS quick-create, seeds and tests are numbered too), `city`, `address`, `sectorId`, `assignedUserId`, `creditTermDays` (1–365), `creditUntil` (a date), `creditChangedAt/By`. `creditEnabled` ⇔ exactly one of `creditTermDays` / `creditUntil` (DB `CHECK`). "Razón social" is `name`; there is no separate business name |
| `CustomerSector` / `customer_sectors` | per-company catalog (decision #63), seeded with 7 sectors |
| `CustomerContact` / `customer_contacts` | `name`, `role`, `phone`, `whatsapp`, `email`, `note`, `isPrimary` (partial unique index: one primary per customer) |
| `CustomerDocument` / `customer_documents` | files of the customer (`UploadKind` `customer-document`) |
| `Opportunity` / `opportunities` | `number` (`OP-0001`), `customerId`, `quoteId?`, `amount`, `expectedCloseDate`, `ownerId`, `stage`, `lastOpenStage`, `lostReason?`, `lostComment?`, `closedAt?`. No name field |
| `CrmActivity` / `crm_activities` | `type` (`CALL`, `VISIT`, `WHATSAPP`, `EMAIL`), `customerId`, `contactId?`, `opportunityId?`, `ownerId`, `scheduledAt`, `completedAt?`, `note`, `result`, `previousActivityId?`, `reminderSentAt?` |
| `CustomerSegment` / `customer_segments` | `code` (`SG-01`), `name`, `rules` (JSON), `status` (`DRAFT`, `ACTIVE`), `ownerId`. A segment is rules only: members are evaluated on read from one parameterized query |

`opportunityMachine` (`libs/domain/src/lib/state-machine.ts`): `PROSPECT`, `QUOTED`, `NEGOTIATION` move freely between them (also backwards) and each can be won or lost; `WON` / `LOST` can only be reopened, to the last open stage they had. `LOST` needs a reason (`PRICE`, `DELIVERY_TIME`, `OTHER_BRAND`, `OTHER`) and an optional comment. Every move runs under the row lock with `expectedUpdatedAt` and is audited (`crm.opportunity.stage` / `.reopen`).

## Permissions and settings

- Permissions: `crm.customers.view`, `.manage`, `.view-all`, `.import`, `crm.credit.approve` (Management), `crm.opportunities.view`, `.manage`, `crm.activities.manage`, `.view-all`, `crm.segments.manage`. New default role `seller` ("Vendedor").
- Settings: `crm.visibility` (`ALL`), `crm.opportunityStages`, `crm.stageProbabilities`, `crm.reminderChannels` (`['IN_APP']`), `crm.opportunitySuggestThreshold` (`1500`), `sales.blockCreditWhenOverdue` (`true`). Credit terms keep using `sales.creditTermDays`. There is no settings screen yet: they change only through the seed or the database until HU-CFG.
- Side effects through `OutboxService.publish(…, { tx })`; the reminder job of the worker writes `crm.activity.reminder` (mail) only when the company has `EMAIL` in `crm.reminderChannels`.

## Rules worth knowing

- **Credit:** Management edits the term (`Contado`, days, "Fecha personalizada") and the discount directly, with a required reason, audited with before and after (`crm.customer.credit`). The POS proposes the term (days, or the days left to the limit date) and refuses credit with `CREDIT_EXPIRED` or, with `sales.blockCreditWhenOverdue`, `CREDIT_OVERDUE`. The balance is computed in one place (`loadCreditBalances`) for the POS, the CRM list and the 360°.
- **Visibility (#62):** one service (`CrmVisibilityService`) narrows customers, opportunities and exports; a seller cannot widen it by asking for another seller.
- **Segments:** rules are sector, days since the last purchase (counting a customer that never bought), minimum discount %, credit term and assigned seller; inactive customers are never members. Exports: Excel, CSV (UTF-8 with BOM, formula-looking text escaped), WhatsApp one by one, mail with BCC.
- **Quote → opportunity:** a quote above `crm.opportunitySuggestThreshold` with no opportunity shows "Crear oportunidad"; linking a quote moves a prospect to "Cotizado".

## Reusable `libs/ui` components

Page and tabs (`page-header`, `sub-nav`, `tabs`), lists (`doc-table`, `pagination`, `filter-chip`, `select`, `row-action`, `empty-state-illustrated`, `skeleton`), forms (`field`, `input`, `textarea`, `switch`, `radio-card`, `modal`, `toast`), 360° (`kpi-card`, `data-field`, `avatar`, `status-pill`, `steps`, `note`), board (`request-card`), import (`file-dropzone`, `file-item`).

New: `rs-kanban-board` + `rs-kanban-column` (`libs/ui/src/lib/kanban/`), logged in `ui-library.md` as needing a Design System component.
