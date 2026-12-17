# Backlog · Settings (HU-CFG)

Source: Google Sheets "Rodalaser Product Backlog v2" (Backlog sheet, rows HU-CFG-01…07), exported on 2 Dec 2026. The Sheet only has the story sentence ("Se detallan al diseñar el módulo"); the acceptance criteria below were written while designing the module and are **proposed to the client**. Story text is in English; UI strings quoted in "…" stay in Spanish.

## How to use it

- Plan with `/story-plan HU-CFG-xx`, build with `/story-build HU-CFG-xx`. Several IDs can be planned together as one branch.
- **No Figma frames.** The screens are built directly from existing `libs/ui` components (same approach as CRM and Accounting). Do **not** add new `libs/ui` components for this epic; module-specific layout lives in `apps/erp/src/app/features/settings/` and uses tokens only.
- **Hub, not a copy.** Settings links to the screens that already own a configuration instead of duplicating them: SIAT, signature, points of sale and catalogs (Facturación › Configuración fiscal, HU-FAC-22…27), warehouses (Inventario › Almacenes, HU-INV-17), account mappings, cost centers and exchange rate (Contabilidad › Configuración, HU-CON-09).
- **Google sign-in:** any verified Google account may ask for access; it waits as PENDING until an administrator enables it (HU-BC-14, replaces the invitation decision of HU-BC-02). Administrators may also use e-mail + password.
- Permissions already in the catalog (`libs/domain/src/lib/permissions.ts`): `settings.company.view|edit`, `settings.users.view|manage`, `settings.roles.manage`, `settings.branches.manage`, `audit.view`. New: `settings.taxes.manage`, `settings.numbering.manage`, `settings.integrations.manage`, `settings.import.run`, `settings.backups.view`, `settings.backups.manage`.

## Status summary (2 Dec 2026)

| Status | Stories |
| ------ | ------- |
| Developed | — |
| Pending | 01…07 |

## Sprint plan (build order)

**Goal:** Management can run the company without touching the database: invite people with the right role and branches, keep company and branch data current, and tune numbering and parameters.

| Prio | Block | Stories | Notes |
| ---- | ----- | ------- | ----- |
| P0 | 0 · Foundations | (first branch) | `settings` API module, ERP `/settings` route with tabs (`rs-sub-nav`) shown per permission, new permissions, shell menu hides items the user cannot open |
| P0 | A · Access | 02 | Access requests approved by an administrator (HU-BC-14, replaces invitations), roles with a permission matrix; unblocks real access control |
| P0 | B · Organization | 01 + 04 + 03 | Company, branches, numbering, taxes and currencies |
| P0 | C · Parameters + overview | (with B) | Generic editor over `CompanySettings`; readiness checklist "Resumen" |
| P1 | D · Integrations | 05 | SIAT and e-mail first; WhatsApp and payment gateway wait for the client's provider choice |
| P2 | E · Data | 06 + 07 | Migration waits for the current system's export format; backups depend on infrastructure |

## Stories

| ID | Feature | Role | Prio | Tab (route) | Acceptance criteria |
| -- | ------- | ---- | ---- | ----------- | ------------------- |
| HU-CFG-01 | Company and branches | Management | Must | "Empresa" (`/settings/company`), "Sucursales" (`/settings/branches`) | Company: read view with "Editar" for Razón social, Nombre comercial, NIT (read-only once SIAT is in production), phone, e-mail, address and logo; brand and slug are read-only (set by the URL). Branches: table with Código SIN, Nombre, Ciudad, Almacenes, Puntos de venta, Estado; create/edit in a modal (code unique per company → `DUPLICATE_BRANCH_CODE`); deactivate with confirmation, blocked with an open cash shift (`BRANCH_HAS_OPEN_CASH`) and for code 0 (casa matriz); warehouse and point-of-sale counts link to their own screens filtered by branch. Every change audited |
| HU-CFG-02 | Users and roles | Management | Must | "Usuarios" (`/settings/users`), "Roles y permisos" (`/settings/roles`) | Users: list with avatar, name, e-mail, role, scope ("Todas" or branch chips), status Activo / Pendiente / Rechazado / Inactivo and last access; filters status, role, branch. **The invitation part ("Invitar usuario", e-mail with expiring link, `/accept-invitation`, `settings.invitationTtlHours`) is replaced by HU-BC-14: people register themselves with Google and an administrator enables them (see `access.md`).** Row actions: edit role and scope, deactivate/reactivate. You cannot deactivate yourself (`CANNOT_DEACTIVATE_SELF`) or leave the company without an admin (`LAST_ADMIN`). Roles: list with user count and "Sistema" badge; permission matrix grouped by module with "select all in module"; create, duplicate, rename; system roles cannot be deleted (`SYSTEM_ROLE_DELETE`), roles with users cannot be deleted (`ROLE_IN_USE`); unsaved-changes bar. Every change audited |
| HU-CFG-03 | Taxes and currencies | Management | Must | "Impuestos y monedas" (`/settings/taxes`) | IVA 13 % and IT 3 % shown read-only (set by law); base currency BOB read-only; USD exchange rate of the day editable with history, reusing `ExchangeRate` (HU-CON-09) as the single source; `purchasing.usdExchangeRate` is replaced by the effective rate |
| HU-CFG-04 | Numbering and series | Management | Must | "Numeración" (`/settings/numbering`) | Series per document type and branch: prefix, padding, next number, example (`NV-HK-000123`) and last used; the next number can never be lower than or equal to the last used (`SEQUENCE_BACKWARDS`), so there are no gaps backwards; SIAT invoices and accounting vouchers are shown read-only with a link (numbered by SIAT and HU-CON-11). Every change audited. One series per branch for sales, orders, dispatches, returns, cash shifts, purchase orders, receipts and import files (the branch's short code goes inside the number, `V-HK-000123`; created on its first number); quotes, suppliers, supplier payments and the CRM records keep one series for the whole company, which also numbers a document with no branch |
| HU-CFG-05 | Integrations | Management | Must | "Integraciones" (`/settings/integrations`) | Status cards: SIAT (environment, signature expiry, connection; links to Configuración fiscal), Correo (provider settings, "Enviar correo de prueba"), WhatsApp and Pasarela de pago (enabled once the client picks providers). Credentials are stored encrypted (`SecretsService`) and never returned by the API. **Built (phase 2):** the permission is `settings.integrations.manage`; SIAT reuses `FiscalSettingsService.summary()`; Correo is configured per company, by SMTP or by the Resend HTTP API (`MailSettings`, secrets encrypted, an empty secret keeps the stored one), with "Enviar correo de prueba" (outbox `settings.mail-test`, the worker writes `lastTest*`; one test at a time, `MAIL_TEST_PENDING`) and the last real delivery (`lastDelivery*`); without a saved or enabled configuration the worker keeps using `SMTP_URL`/`MAIL_FROM` (there is no e-mail from the auth flows any more: HU-BC-14); WhatsApp and Pasarela de pago are read-only "Pendiente de proveedor" cards (QR and card payments keep manual confirmation); "Resumen" gets a "Correo" row. Audited without secret values: `settings.mail.update|disable|test` |
| HU-CFG-06 | Migration | Management | Must | "Datos" (`/settings/data`) | Import products, customers and opening balances from Excel: template per entity, preview with per-row errors, imports the valid rows, summary and error report (same pattern as the homologation and customer imports). Pending: current system and export format |
| HU-CFG-07 | Backups | Management | Must | "Datos" (`/settings/data`) | List of backups with date, size and status, last successful backup highlighted, download link (permission `settings.backups.view`, download audited). Done: full-database `pg_dump` to an S3-compatible bucket (local folder in development); the list is visible to both companies (`settings.backups.view`), running and downloading is admin-only (`settings.backups.manage`). Plan: `docs/plans/HU-CFG-07.md` |

Cross-cutting (part of block 0/C, no own ID):

- "Resumen" (`/settings`): readiness checklist like FS-07; each row has a status pill (Completo / Pendiente / Atención), one status line and a link to the screen that owns it (company data, branches with a main warehouse, active and pending users, SIAT, accounting mappings, today's exchange rate, numbering, e-mail).
- "Parámetros" (`/settings/parameters`): editor generated from `libs/domain/src/lib/company-settings.ts`, one section per prefix, the control follows the type (switch, number, money, select), each parameter shows a Spanish label and help, its default and "Restablecer"; saved per section with `validateSettingValue()` and audited.
