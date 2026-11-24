# Backlog · CRM (HU-CRM)

Source: Google Sheets "Rodalaser Product Backlog v2" (Backlog sheet, rows HU-CRM-01…12), written on 24 Nov 2026. The Sheet is authoritative; if it changes, re-export this file.
Story text is translated to English; UI strings quoted in "…" stay in Spanish.

## How to use it

- Plan with `/story-plan HU-CRM-xx`, build with `/story-build HU-CRM-xx`. Several IDs can be planned together as one branch.
- Data model, permissions, settings and reusable components: `docs/crm/design-notes.md`.
- Open client decisions #61–65 (and #53 for credit): `docs/backlog/decisions.md`, section "CRM". A story that depends on one **parameterizes it in Settings**.
- **No Figma design yet.** `CR-xx` are provisional screen ids (Pantallas sheet). Before `/story-plan`, check whether the CRM frames exist in Figma (file `vnKUrIwR1VMYPyqhnFuxC3`) and link them; until then, build screens only from existing `libs/ui` components.
- `Customer` already exists (HU-VEN-00/37, `apps/api/prisma/schema.prisma`). CRM **extends** it; it does not create a second customer table. Receivables (HU-CON-03) stay out of scope; the 360° only reads the open balance of credit sales.

## Status summary (24 Nov 2026)

| Status | Stories |
| ------ | ------- |
| To be designed, detailed (12) | 01…12 |
| Developed (0) | — |

## Sprint plan (build order)

**Goal:** a seller can register a customer with contacts, see its 360° view and follow opportunities on the board.

| Prio | Block | Stories | Notes |
| ---- | ----- | ------- | ----- |
| P0 | 0 · Foundations | (part of the first branch) | Prisma models + migrations, `opportunityMachine` in `libs/domain/src/lib/state-machine.ts`, `crm.*` settings and permissions, `crm` API module, ERP `crm` route with tabs Clientes / Oportunidades / Actividades / Segmentos |
| P0 | A · Customers | 01 + 06 + 07, then 12 | 06 extends `Customer`; 12 reuses the inventory import pattern |
| P0 | B · 360° and credit | 08 + 05 | 08 reads sales, quotes and credit sales; 05 changes the POS credit option |
| P0 | C · Opportunities | 02 + 09 | Needs a new Kanban board component in `libs/ui` |
| P1 | D · Follow-up | 03 + 10 | Reminders through the outbox |
| P2 | E · Segments (stretch) | 04 + 11 | Export only (decision #64) |

Risks: building without Figma means UI rework when the frames arrive (mitigation: link frames before planning each block); decision #62 (visibility) touches every list query, so implement the `crm.visibility` filter in block 0.

## Stories

| ID | Feature | Role | Prio | Screen | Story |
| -- | ------- | ---- | ---- | ------ | ----- |
| HU-CRM-01 | Customers | Sales / Management | Must | CR-01 | Customer list: search by name, business name or NIT; filter by segment, assigned seller, credit and status; export to Excel; empty state with "Nuevo cliente" |
| HU-CRM-02 | Opportunities | Sales | Must | CR-05 | Board by stage ("Nuevo", "Calificado", "Cotizado", "Negociación", "Ganado", "Perdido"); card shows customer, amount, expected close, seller; drag to change stage (audited); count and Bs total per column; filter by seller and close date |
| HU-CRM-03 | Follow-up | Sales | Must | CR-07 | Log and schedule activities ("Llamada", "Visita", "WhatsApp", "Correo") with customer, contact, date, note, optional opportunity; completing one records the result and can schedule the next; history on customer and opportunity |
| HU-CRM-04 | Segments | Management | Should | CR-09 | Segment by rules (sector, city, brand bought, frequency, days since last purchase) or manually; preview member count; a customer can be in several segments |
| HU-CRM-05 | Credit | Management | Must | CR-03 | Credit conditions: "Venta a crédito" flag (no limit, #53), default term from `sales.creditTermDays` or "Otro" 1–365; only Management, audited; POS offers "Crédito" only to those customers and proposes the term |
| HU-CRM-06 | Customers | Sales | Must | CR-02 | Create/edit customer: name, business name, document, sector, city, address, e-mail, phone, assigned seller; NIT check and uniqueness; customer discount (HU-VEN-37); deactivate keeps history and hides it from the POS |
| HU-CRM-07 | Contacts | Sales | Must | CR-04 | Contacts: name, role, phone, WhatsApp, e-mail, note; one primary; open WhatsApp / mail; edit and delete |
| HU-CRM-08 | Customers | Sales / Management | Must | CR-03 | 360° view: KPIs (12-month purchases in Bs, last purchase, open quotes, credit-sale balance); tabs Compras / Cotizaciones / Oportunidades / Actividades / Contactos; create quote, opportunity or activity from it; shows discount and credit |
| HU-CRM-09 | Opportunities | Sales | Must | CR-06 | Create/edit opportunity: customer, name, estimated amount in Bs, expected close, seller, stage, note; link or create a quote (HU-VEN-16); "Perdido" requires a reason; "Ganado" records date and quote |
| HU-CRM-10 | Follow-up | Sales | Should | CR-08 | "Mis pendientes": Vencidas / Hoy / Próximas; complete or reschedule inline; reminder on the day; Management sees each seller's list |
| HU-CRM-11 | Segments | Management | Could | CR-09 | Export a segment to Excel with primary contact, phone, WhatsApp, e-mail; inactive customers excluded; no sending in v1 |
| HU-CRM-12 | Customers | Sales / Management | Should | CR-10 | Import customers from Excel: template download, row validation (invalid NIT, duplicate, required fields), imports valid rows, summary |

Full Spanish acceptance criteria are in the Sheet.
