# Backlog · CRM (HU-CRM)

Source: Google Sheets "Rodalaser Product Backlog v2" (Backlog sheet, rows HU-CRM-01…12), written on 24 Nov 2026. The Sheet is authoritative; if it changes, re-export this file.
Story text is translated to English; UI strings quoted in "…" stay in Spanish.

## How to use it

- Plan with `/story-plan HU-CRM-xx`, build with `/story-build HU-CRM-xx`. Several IDs can be planned together as one branch.
- Data model, permissions, settings and reusable components: `docs/crm/design-notes.md`.
- Open client decisions #61–65 (and #53 for credit): `docs/backlog/decisions.md`, section "CRM". A story that depends on one **parameterizes it in Settings**.
- **Figma:** the CRM frames are in file `vnKUrIwR1VMYPyqhnFuxC3` (`CR-xx` are the screen ids of the Pantallas sheet). Where a frame and the first story text differed, **the frame won** and the text below was updated; the Sheet is left to the client (see "Story → Figma changes").
- `Customer` already exists (HU-VEN-00/37, `apps/api/prisma/schema.prisma`). CRM **extends** it; it does not create a second customer table. Receivables (HU-CON-03) stay out of scope; the 360° only reads the open balance of credit sales.

## Status summary (24 Nov 2026)

| Status | Stories |
| ------ | ------- |
| Developed (12) | 01…12 (branch `feat/hu-crm-01-12`, uncommitted until reviewed) |
| Pending | — |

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

Risks: the frames were read from screenshots, so the forms need a full-size check against Figma; decision #62 (visibility) touches every list query, so implement the `crm.visibility` filter in block 0.

## Stories

| ID | Feature | Role | Prio | Screen | Story |
| -- | ------- | ---- | ---- | ------ | ----- |
| HU-CRM-01 | Customers | Sales / Management | Must | CR-01 | Customer list: columns Código (`CL-001`), Cliente, Sector, Dto., Saldo por cobrar and Plazo de crédito; search by name, NIT or code; filters Sector, Plazo and Vendedor; total row; export to Excel; empty state with "Nuevo cliente" |
| HU-CRM-02 | Opportunities | Sales | Must | CR-05 | Board with the columns "Prospecto", "Cotizado", "Negociación", "Ganada" and "Perdida" and the count of each; card with number, customer, quote, amount, seller and probability; drag to change stage (audited, under a row lock); filters Buscar, Sector, Etapa and Vendedor; export |
| HU-CRM-03 | Follow-up | Sales | Must | CR-07 | "Registrar actividad": Llamada, Visita, Correo or WhatsApp (an individual chat, never mass), customer, contact, opportunity and result; it can be scheduled, and completing one records the result and can schedule the next ("Programar siguiente"); history on the customer and the opportunity |
| HU-CRM-04 | Segments | Management | Should | CR-09 | Segments by rules on sector, days since the last purchase, minimum discount %, credit term and assigned seller; status Borrador/Activo; code `SG-01`; "Clientes X de Y" preview; a customer can be in several segments |
| HU-CRM-05 | Credit | Management | Must | CR-03 | Credit conditions: term `Contado`, days of `sales.creditTermDays` or "Fecha personalizada" (a limit date), plus the discount, edited directly by Management with a required "Motivo del cambio" and audited; no amount limit (#53); the POS proposes the term and refuses credit when the limit date passed or the balance is overdue |
| HU-CRM-06 | Customers | Sales | Must | CR-02 | Create/edit customer: Razón social, NIT (checked as in invoicing, unique), sector, assigned seller, city, address, e-mail, phone, Estado; term and discount read-only unless Management; deactivating keeps the history and hides the customer from the POS; `CL-xxx` code at creation |
| HU-CRM-07 | Contacts | Sales | Must | CR-04 | Contacts: name, role (Cargo), phone, WhatsApp, e-mail, note; one primary ("Principal"); open WhatsApp / mail; edit and delete |
| HU-CRM-08 | Customers | Sales / Management | Must | CR-03 | 360° view: tabs Resumen / Compras y documentos / Saldo y crédito / Contactos; KPIs (purchases of the year in Bs, balance, last purchase and next due), tax data, conditions, recent documents, files, who created and edited it; "Nueva cotización" from the record |
| HU-CRM-09 | Opportunities | Sales | Must | CR-06 | Create/edit opportunity: customer, linked quote (its total is the value), estimated value in Bs, expected close, stage, seller; `OP-0001`; detail with the stage stepper, quote lines with stock and the next activity; "Perdida" requires a reason and a comment; "Ganada" records the date and the quote; reopen |
| HU-CRM-10 | Follow-up | Sales | Should | CR-08 | "Seguimiento": weekly agenda (Monday to Sunday, La Paz) with week summary and filters; "Actividades vencidas" with "Reprogramar"; badge on the menu and a daily toast; e-mail reminder only with `EMAIL` in `crm.reminderChannels`; Management sees each seller's agenda |
| HU-CRM-11 | Segments | Management | Could | CR-09 | Export a segment: Excel, CSV, "Chats de WhatsApp uno por uno" or Correo (BCC); name, primary contact, phone, WhatsApp, e-mail, term and discount; inactive customers excluded; nothing is sent from the system |
| HU-CRM-12 | Customers | Sales / Management | Should | CR-10 | Import customers from Excel ("Importar" next to "Exportar" on the list): template, row validation (invalid NIT, duplicate in the file or the company, required fields, unknown sector or seller), imports the valid rows, summary and error report |

## Story → Figma changes

The first text of the stories (24 Nov, before the frames) said: stages "Nuevo / Calificado / Cotizado / Negociación / Ganado / Perdido", a business-name field and a segment filter on the customer list, a "Venta a crédito" flag with a default term, an opportunity name, a "Mis pendientes" list grouped Vencidas / Hoy / Próximas, segment rules on city, brand and frequency with manual members, and no import screen. The frames replaced them with what is in the table above; the credit approval frames ("Enviar a Gerencia", "Por aprobar") were not built because Management edits directly.

Full Spanish acceptance criteria are in the Sheet.
