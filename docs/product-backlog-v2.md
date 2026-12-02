# Product Backlog for client review (v2, 22 Oct 2026)

> English translation of the v2 backlog hand-off notes. Story titles and UI text in the sheet itself stay in Spanish
> (client-facing content). Story IDs keep the sheet's prefixes (`HU-INV-01`, …) because they are referenced in commits.

- Presentation document (Claude Docs): https://claude.ai/code/artifact/f79de589-5e93-43bf-bc31-8f0b36623d35 (still describes v1).
- v2 as a native, editable Google Sheet: https://docs.google.com/spreadsheets/d/1aDzJgoLNqkcZFkraw6mfv9fegVflNkAo7gsso56mxRs/edit — "Rodalaser Product Backlog v2". Sheets: How to review, Summary, Backlog, Decisions, Screens, Config. Yellow columns are for the client: "Client decision" (Approved / With comments / Rejected, dropdown) and "Client comments".
- The v1 Excel (`Rodalaser_Product_Backlog_v1.xlsx`) and the original Google Drive file (id `1BqAcRUhqH6ajZmBKhwOuAmJu-wMx0Dqm`) are left untouched. A stray xlsx copy exists in Drive (id `1K70irJBgYrCi3vp3sqfniGxBVXoKauYX`) and can be deleted.
- v2 links use the Config sheet (base URL + parameters) with `HYPERLINK` formulas: to change the scaling mode or the file, edit Config only.

## Changes in v2 (Inventory epic)

- **HU-INV-01:** brand logos and industry flags (country of origin); filters with icons (Industry, Category, Subcategory, Brand, Status; no branch filter); chips with flag/logo/icon; Import/Export/New product buttons with distinct icons; empty states with illustration. New screen IN-01e.
- **HU-INV-02 / 08:** Duplicate lets the user choose the industry. **HU-INV-03:** fields with icons. **HU-INV-10:** Import button next to Export. **HU-INV-11 and HU-INV-18:** empty states with illustration.
- **HU-INV-06 (New product):** step 1 shows only categories (8 examples); the subcategory is chosen in step 1 and determines the fields of the next step. Bearings have 6 steps, everything else 4 steps. New screens: IN-03 Categories, IN-03c/d (Seals), IN-03e–j (step 1) and IN-03e2–j2 (step 2).
- **Withdrawn** (the Stock/Counts/Catalogue tabs no longer exist): HU-INV-14, 15, 25 and 26 (status "Withdrawn", no links; their screens IN-04, 04c, 12, 10, 29a–d, 11, 31a–c move to "Inventory (withdrawn)"). Summary: Inventory has 23 active stories + 4 withdrawn; 152 active in total.
- The v1 Inventory links pointed to `71:*` nodes that no longer exist; they were re-mapped to the current nodes of page 08 (ids `262-`, `292-`, `297-`, `318-`).
- **Decisions:** new row 52 "Real list of categories and subcategories (currently examples) and which technical fields each one requires" (HU-INV-01, HU-INV-06); the brand-logos row also depends on them.
- Links of the other epics (Common base, Sales, Invoicing, Web) were copied as-is from v1 and not re-verified.

## Changes (Compras epic, 19 Nov 2026)

- The 6 placeholder stories HU-COM-01…06 were rewritten from the Figma design (page `11 Compras`) and HU-COM-07…20 were added right after them: 20 stories, all "Diseñado", Wave 2. Repo copy: [`backlog/purchasing.md`](backlog/purchasing.md); design notes: [`purchasing/design-notes.md`](purchasing/design-notes.md).
- Config row 10, "Enlace 9", points to the prototype page `14 Prototipo · Compras` (172:5587); prototype links start at "Índice · Compras" (172:13725). Design links use "Enlace 2".
- Pantallas: 26 rows CO-01…CO-24, CO-03b, CO-04b. Decisiones: #55–60 (apportionment, approval amount, partial receipt, exchange rate, partial payments, "Por vencer" threshold).
- Summary after the change: 167 stories, 128 designed, 39 to be designed.

## Changes (CRM epic, 24 Nov 2026)

- The 5 placeholder stories HU-CRM-01…05 were detailed and HU-CRM-06…12 were added right after them (Backlog rows 144–155): 12 stories, Wave 2, all still "Por diseñar". The Figma CRM frames were not reachable from the connector, so the stories were written from the current `Customer` model, decision #53 and the reusable `libs/ui` components. Repo copy: [`backlog/crm.md`](backlog/crm.md); design notes: [`crm/design-notes.md`](crm/design-notes.md).
- HU-CRM-01 is now the customer list and the 360° view moved to HU-CRM-08. HU-CRM-05 is "credit conditions" (flag + default term, decision #53), not credit limits.
- Pantallas: 10 provisional rows CR-01…CR-10 with no prototype or design links; link them when the Figma frames are available. Decisiones: #61–65.
- Summary after the change: 174 stories, 128 designed, 46 to be designed.

## Changes (Contabilidad epic, 2 Dec 2026)

- The 6 placeholder stories HU-CON-01…06 were detailed (same IDs and meaning) and HU-CON-07…35 were added right after them: 35 stories, all "Por diseñar". The product owner added taxes (IVA/IT/IUE), withholdings, fixed assets and payroll to the scope. Repo copy: [`backlog/accounting.md`](backlog/accounting.md); design notes with the Bolivian legal framework, data model and event → entry matrix: [`accounting/design-notes.md`](accounting/design-notes.md).
- Pantallas: 39 provisional rows CN-01…CN-39 with no prototype or design links. Decisiones: #66–76.
- Payroll (HU-CON-31…34) is P2 / "Por acordar": confirm with the client that it is in the contract (decision #76).
- Summary after the change: 203 stories, 128 designed, 75 to be designed.

## Contents (v2)

- 154 stories in 12 epics as of 3 Nov 2026 (Summary total), of which 7 are withdrawn (Inventory: HU-INV-14, 15, 19, 20, 23, 25, 26). 109 designed and 45 to be designed.
- ID prefixes: `HU-BC`, `HU-VEN`, `HU-FAC`, `HU-INV`, `HU-WEB`, `HU-COM`, `HU-CRM`, `HU-CON`, `HU-TIE`, `HU-REP`, `HU-CFG`, `HU-TRV`.
- 238 rows in the "Screens" sheet (each screen with its story, prototype and design).

## Development status (since 3 Nov 2026)

- Backlog sheet, column Q «Estado de desarrollo» (gray, not for the client): `Pendiente`, `En desarrollo`, `Desarrollado`, `En staging`, `Retirada`. The Summary sheet has a «Desarrolladas» column that counts `Desarrollado` per epic.
- Rule: mark a story `Desarrollado` when its commit (which names the HU id) lands on `main`; `En staging` once deployed there.
- Status on 3 Nov: Inventory 19 developed (all active stories but HU-INV-27, which is not designed); Common base 5 (HU-BC-01, 02, 03, 06, 10); everything else pending. Total 24.
- Per-epic detail lives in `docs/backlog/inventory.md` and `docs/backlog/sales.md`.

## Links

- ERP (`JYULL6jvXiwNP8UVvEF7tl`): stories link to prototype pages 08 Inventory, 09 Sales and 10 Invoicing, and page 03 for Common base. The restart point is the Index of each page.
- Website (`aqXKfm4UE3LC1eHiqWMQoS`): pages 03 Desktop and 04 Mobile.
- Format: `figma.com/proto/<key>/<name>?page-id=..&node-id=..&starting-point-node-id=..&scaling=scale-down-width`

## Rules since sending

- Before sending: both Figma files must have "anyone with the link can view" access.
- Do not copy screens again in the prototype pages: the node id changes and the link already sent breaks. Edit directly on the prototype screen.
- Client answers update the "Pending decisions" column and the screens marked "to confirm".
- Pending: publish the library (FilterSidebar with media chips) and accept the update in the web file.

## Out of scope

- AI analysis and AI agents (per contract).
- Consolidated reports across companies.
- Barcode readers.
