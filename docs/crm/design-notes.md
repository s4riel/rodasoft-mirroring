# CRM · design notes

Proposed on 24 Nov 2026 for the HU-CRM stories (`docs/backlog/crm.md`). There is no Figma design yet; update this file when the frames are linked.

## Scope

- In: customer list and record, contacts, 360° view, credit conditions, opportunities board, activities and reminders, segments and export, customer import.
- Out: receivables and collections (HU-CON-03), sending campaigns (decision #64), store customers (HU-TIE).

## Data model (proposal)

All tables carry `company_id`, are registered in `TENANT_MODELS` and use `created_at/updated_at` as `timestamptz`.

| Model / table | Fields |
| ------------- | ------ |
| `Customer` (exists, extend) | add `businessName`, `sectorId`, `city`, `address`, `assignedUserId`, `creditTermDays` (Int?, used when `creditEnabled`). Keep `creditEnabled`, `discountType/discountValue` |
| `CustomerSector` / `customer_sectors` | per-company catalog (decision #63) |
| `CustomerContact` / `customer_contacts` | `customerId`, `name`, `role`, `phone`, `whatsapp`, `email`, `note`, `isPrimary` (one per customer) |
| `Opportunity` / `opportunities` | `number` (`OP-xxxx`), `customerId`, `name`, `amount` (`Decimal`, Bs), `expectedCloseDate`, `ownerId`, `stage`, `quoteId?`, `lostReason?`, `closedAt?` |
| `CrmActivity` / `crm_activities` | `type` (`CALL`, `VISIT`, `WHATSAPP`, `EMAIL`), `customerId`, `contactId?`, `opportunityId?`, `ownerId`, `scheduledAt`, `completedAt?`, `note`, `result?` |
| `CustomerSegment` / `customer_segments` + `customer_segment_members` | `name`, `rules` (JSON), manual members with `included` true/false |

`opportunityMachine` in `libs/domain/src/lib/state-machine.ts`: `NEW → QUALIFIED → QUOTED → NEGOTIATION`, any open stage → `WON` / `LOST`; `LOST` requires `lostReason`. Every transition audited with `AuditService`. Stage moves on the board call the same transition.

## Permissions and settings

- Permissions: `crm.customers.view`, `crm.customers.manage`, `crm.customers.viewAll`, `crm.customers.credit` (Management, HU-CRM-05), `crm.customers.import`, `crm.opportunities.view`, `crm.opportunities.manage`, `crm.activities.manage`, `crm.activities.viewAll`, `crm.segments.manage`.
- Settings (`libs/domain/src/lib/company-settings.ts`): `crm.visibility` (`ALL`), `crm.opportunityStages`, `crm.reminderChannels` (`['IN_APP']`). Credit terms keep using `sales.creditTermDays`.
- Side effects through `OutboxService.publish(…, { tx })`: `crm.activity.reminder`, `crm.opportunity.won`.

## Reusable `libs/ui` components

| Need | Component |
| ---- | --------- |
| Page and tabs | `page-header`, `sub-nav`, `tabs`, `breadcrumb` |
| Lists | `doc-table`, `pagination`, `filter-chip`, `select`, `input`, `date-range-picker`, `row-menu`, `row-action`, `empty-state`, `skeleton` |
| Forms | `field`, `input`, `select`, `textarea`, `switch`, `radio-card`, `checkbox`, `modal`, `toast` |
| 360° | `kpi-card`, `data-field`, `avatar`, `badge`, `status-pill`, `status-timeline` (activity history), `note` |
| Board | `request-card` as card base, `drag-handle` |
| Import | `file-dropzone`, `file-item`, `steps` |
| Permissions | `can` |

New `libs/ui` work: a Kanban board/column component (HU-CRM-02). An agenda/calendar view is not needed; "Mis pendientes" is a grouped list.
