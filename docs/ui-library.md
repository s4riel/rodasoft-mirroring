# UI library (`libs/ui`, `@rodasoft/ui`)

> **Since 7 Dec 2026 Figma is no longer used.** `libs/ui` and its tokens are the source of truth for the design: new
> components are designed here, reuse the existing tokens and patterns, and are shown in `/design-system`. Do not read,
> update or compare against Figma; the Figma references below are history (where each component came from), and
> "not in Figma" / "re-check vs Figma" / "add to the Design System" notes no longer mean pending work.

Angular implementation of the Design System, originally built from Figma. Rule: one component per Figma-era
component set or new need, tokens only, variant properties as inputs.

- Figma file: https://www.figma.com/design/O7gJBRq4bMcWBGP1DMUKkw (`fileKey` **O7gJBRq4bMcWBGP1DMUKkw**, "Design System").
  A copy of the structure also exists at `8ij8DrrSzzPeXDDfa1o4uE`; the library above is the source of truth.
- Pages: `01 Foundations` (0:1), `02 Base Components` (16:214), `03 ERP Components` (16:215),
  `04 Store & Web` (16:216), `05 Patterns` (16:217), `06 Docs & QA` (16:218).
- Component masters live in the frame **"BaseLibrary · Native masters"** (node `23:82`) of page 02. Each child frame is a
  component set (e.g. `Button` 23:465); its children are the variants (`Variant=Primary, State=Hover`).
- Tokens: `src/styles/_tokens.scss` mirrors the Figma variables (Primitives, Color Light/Dark, Brand Company 1/2,
  Spacing, Radius, Typography, Effects). Figma `group/name` becomes CSS `--group-name`. Typography has one utility
  class per text style: `label/md` -> `.rs-text-label-md`.

## Modes

`<html data-theme="light|dark">` and `<html data-brand="rodalaser|company2">` are independent (2 x 2 matrix).
Components must look right in all four combinations **without any mode-specific code**: only semantic tokens.
Brand colors are accents (price, badges, brand focus, logo); the main action is monochrome (`--action-primary`).

## Mapping Figma -> Angular

| Figma | Angular |
|---|---|
| Component set `Foo` | `FooComponent`, selector `rs-foo` (attribute selector on native elements: `button[rsButton]`) |
| Variant property `Variant=Primary` | `variant = input<'primary' | ...>('primary')` (property camelCase, values lower-kebab) |
| `Size=SM/MD/LG` | `size = input<'sm' | 'md' | 'lg'>('md')` (heights from `--size-control-*`) |
| `State=Default/Hover/Pressed/Focus` | **CSS only**: `:hover`, `:active`, `:focus-visible`. Never an input |
| `State=Disabled` | `disabled` input / native attribute + `:disabled`/`[aria-disabled]` styles |
| `State=Error` | `invalid` input mirrored to `aria-invalid="true"` |
| `Checked=On/Off`, `Selected`, `Open`, `Active`, `Current`, `Levels` | `checked`/`selected`/`open`/`active`/`current`/`levels` inputs or `model()` |
| Boolean/instance-swap properties (`ShowMedia`, `Icon`) | boolean inputs or projected content (`<rs-icon>`) |
| Text properties (`Label`, `Title`, `Description`) | inputs or `<ng-content>`; **never hardcode Spanish text inside a component**; Spanish copy lives in the app/showcase |

## Coding rules

- Standalone, `ChangeDetectionStrategy.OnPush`, signal inputs (`input()`, `model()`, `output()`), `@if/@for`, no NgModule.
- Form controls (Input, Select, Textarea, Checkbox, Radio, Switch, QtyStepper, Chip groups) implement `ControlValueAccessor`.
- Logic, template and styles in **separate files** (`templateUrl` / `styleUrl`; no inline `template`/`styles` in the decorator), **tokens only** (`var(--...)`). No hex values, no loose px other than
  geometry that Figma specifies and has no token (comment it).
- Focus ring: `outline: var(--stroke-focus) solid var(--focus-control); outline-offset: var(--focus-offset)`; on dark
  surfaces brand-aware focus uses `--brand-focus-on-dark`.
- Accessibility: correct roles/ARIA, keyboard support, visible focus, contrast pairs from the Figma "Política de contraste".
- Files: `src/lib/<name>/<name>.component.ts` + `<name>.component.html` + `<name>.component.scss` + `<name>.component.spec.ts`. If a file holds several components, name each one's html/scss after its selector (`radio-group.component.html`). Public API through `src/index.ts`.
- Code is English; visible default text is Spanish only in the showcase / apps.
- A showcase page (`/design-system` in the ERP, dev only) renders every component with all its variants and states in the
  same layout as the Figma frames, so visual review is a side-by-side comparison.

## Status

Written without a compiler and partly without Figma access (the Figma MCP quota ran out on 2026-10-22). Anything marked
"estimated" below must be re-checked against the Figma frames side by side in `/design-system` once the quota resets.

| Group | Components | Source | Status |
|---|---|---|---|
| Foundations | tokens (Primitives, Color Light/Dark, Brand 1/2, Spacing, Radius, Typography, Effects), `.rs-text-*` | Figma variables (read) | done |
| Icons | 62 IconGlyph + `info` + chevron aliases | Figma export (read) | done |
| Actions & forms | Button, IconButton, Input, Select, Textarea, Field, Checkbox, Radio, Switch | Figma (most states read; hover/pressed/focus of Radio, Switch, Textarea, Checkbox-off inferred) | review |
| Selection & feedback | FilterChip, ChipMedia, FieldMedia, Flag | Figma (read) | review |
| | RadioCard, StatusPill, Note, Toast, Tooltip, Modal, EmptyState (+Illustrated, 14 illustrations), Skeleton, Avatar, Badge | **estimated** (existing code + design-system.md + tokens) | re-check vs Figma |
| Navigation & content | Sidebar, ContextBar, PageHeader (List), SubNav (Inventory), Stepper | Figma page 03 (read) | review |
| | Tabs, Steps, Breadcrumb, Pagination, QtyStepper, Accordion, PriceRange | **estimated** (only frame sizes read) | re-check vs Figma |
| ERP components | ProductTable, FilterBarProducts, RowMenu, ProductThumb | implemented (HU-INV-01) | re-check vs Figma |
| | Checklist (`rs-checklist`, HU-CON-06: independent checks with severity, `items` with `state` ok / blocker / warning / na, optional detail and link; the state also travels as text for screen readers; shared by the monthly close and F2's year-end wizard) | implemented, **not in Figma**: estimated | add to the Design System |
| | KpiCard, StockFlag (extracted from ProductTable) | implemented (HU-INV-03), names from the Figma plan; `rs-kpi-card variant="stat"` is the small Figma "Stat" card of the invoicing screens FS-23…FS-39 (12 px label, 14 px semibold value, no shadow; HU-FAC-11…20) | re-check vs Figma |
| | TaskList | implemented (HU-BC-05, HU-BC-08): `rs-task-list`, linked rows with icon, label, count pill by severity and "Todo al día" empty text; used by the Home, the alerts drawer and the accounting summary | n/a (no Figma) |
| | SubNav `exact` item flag: the tab is active only on exactly its route (the invoicing "Facturas" tab `/invoicing`, HU-FAC-11) | implemented | re-check vs Figma |
| | ImageViewer (gallery lightbox, product sheet photos) | implemented (HU-INV-03), **not in Figma**: estimated | add to the Design System |
| | BearingDiagram (`rs-bearing-diagram`: the d/D section drawing, extracted from the inventory sheet and used by the POS sheet, HU-VEN-04) | implemented, **not in Figma as a component**: estimated | add to the Design System |
| | DataField (`2198:4942`), BranchStockTable (`2200:5023`, with Row Current) | Figma page 03 (read, HU-INV-03) | review |
| | DocTable (`2086:4176`, as `rs-doc-table`: generic columns, typed cells, custom cell templates, total row and footer slot; also used for the IN-02b equivalents table at 52 px rows; optional checkbox column with `selectable`, `selectedIds`, `maxSelected`, `maxSelectedLabel`, `selectionHeader` and `DocTableRow.label`, used by the HU-INV-12 comparator) | Figma page 03 (read, HU-INV-04) | review |
| | CategoryCard | implemented (HU-INV-06): Selected and Disabled as inputs, Hover in CSS; checked against Figma 2132:4801 | re-check vs Figma in `/design-system` |
| | PosResultRow (`385:36146`, Stock=Default/Low/None; Equivalentes and the eye button behind `showEquivalents` / `showDetail`), PosCartLine (`80:4553`, State=Default/Discount; its second text is cut with an ellipsis and carries the full text as its title, HU-VEN-36) | Figma VP-03 instances (read, HU-VEN-02); the component sets themselves were not opened | re-check vs Figma in `/design-system` |
| | DragHandle (`rs-drag-handle`, Figma "Arrastrar ítem" `372:22949`, 14 × 30, six dots; Figma draws it outside PosCartLine, so it is its own component: a button with `label` and `disabled`, ArrowUp/ArrowDown emit `moveUp`/`moveDown`; the screen makes the line draggable with the CDK's `cdkDragHandle`, first use of `@angular/cdk/drag-drop`, HU-VEN-33) | Figma frame `372:22949` (read, HU-VEN-33); the component set itself was not opened | re-check vs Figma in `/design-system` |
| | PosCreditPanel (`rs-pos-credit-panel`, an ERP screen part in `apps/erp/.../sales/pos`, not a `libs/ui` component: the VP-04d body with the term chips, due date, balance and the customer card); the chip "Otro" with a typed number of days is not drawn in Figma (which shows 5/15/30/45): estimated | **estimated** (VP-04d read, HU-VEN-34) | add "Otro" to the Figma frame |
| | Receipt `note` (an optional line under an item's description, used for the measures on the customer's copy of a quote, HU-VEN-36) | **not in Figma** (see Receipt above) | add to the Design System |
| | PosCustomer (`385:36271`, Type=Final/Identified; the action opens the customer search of VP-03c) | Figma VP-03 and VP-03c instances (read, HU-VEN-05); the Identified variant (`2089:4359` in the Design System) was read too: same 72 px layout as Final, with the action 'Cambiar'. The VP-03c dialog adds a "Consumidor final" button to the footer (not in the frame) so the cashier can go back to a final consumer; confirm it with design | re-check vs Figma in `/design-system` |
| | Modal sizes `medium` (600) and `large` (800): the POS dialogs of Figma VP-16a and VP-04, with 32 px padding, 24 px between sections and no divider above the actions (HU-VEN-07, 11) | Figma VP-04 and VP-16a frames (read) | re-check vs Figma in `/design-system` |
| | Numpad (`385:36309`, Type=Amount; the `Type=Qty` variant, a clear-all key instead of the comma, is estimated: Figma only draws Amount) | Figma VP-04 instance (read, HU-VEN-07): display with caption, 12 keys of 96 × 56, `,` and `⌫` on surface-2 | re-check vs Figma in `/design-system` |
| | StatusTimeline (`rs-status-timeline`: read-only horizontal timeline, dot + label + date per step with Done/Current/Warning/Pending; used by the quote detail, HU-VEN-18) | Figma VP-17 and VP-17b "Estados" frames (plain frames, not a component): estimated | add to the Design System |
| | QrCode (`rs-qr-code`, a QR drawn as one SVG path with the `qrcode-generator` encoder; always black on white in every theme so scanners read it; takes `payload`, `label` and `level`, fills the square its parent gives it; used by the QR payment of the POS, HU-VEN-08) | **not in Figma** (HU-VEN-08): estimated | add to the Design System |
| | Receipt (`rs-receipt`, the printed sale receipt on an 80 mm roll or a letter page) | **not in Figma** (HU-VEN-11): the Figma `Ticket` component is the POS sale panel, not a printed receipt. Monospaced, dashed separators, estimated | add to the Design System and review against the client's template (decision #9) |
| | RequestCard (`rs-request-card`: a request that waits for a decision in the approvals inbox, VP-25, HU-VEN-29: kicker with the kind of request, title, description and what the requester wrote, the amount with `tone` `neutral` or `negative`, and the deciding actions projected with `slot="actions"`) | **not in Figma as a component**: VP-25 draws plain frames; layout estimated | add to the Design System and re-check vs Figma `103:18898` |
| | Kanban (`rs-kanban-board` + `rs-kanban-column`: the opportunities board of the CRM, HU-CRM-02; the board connects the drop lists of its columns, each column is itself a `cdkDropList` (a host directive) so the cards the screen projects, each a `cdkDrag` with its id as data, belong to it; dropping in another column emits `moved` with `{ id, from, to, index }`; the label, the count and its accessible name come from the screen; the keyboard alternative to dragging is the "Mover a…" menu of each card, which the screen owns) | **not in Figma**: the CRM frames draw a board but there is no component; `request-card` is a card only and `drag-handle` serves a single-list reorder, so neither covers it; estimated | add to the Design System and re-check against the CRM frames |
| | TreeTable (`rs-tree-table`: `rs-doc-table` columns and cell types for a hierarchy; rows carry `id` / `parentId`, the `expanded` model holds the open parents, the first (or `treeColumn`) cell indents by depth and carries the toggle; `role="treegrid"` with `aria-level` / `aria-expanded` / `aria-setsize` / `aria-posinset` per row and a roving `tabindex` over the rows: ArrowDown / ArrowUp move, ArrowRight opens or goes to the first child, ArrowLeft closes or goes to the parent, Home / End jump, Enter emits `rowActivated`; `rsTreeCell` templates for custom cells; used by the chart of accounts, HU-CON-01 / 07) | **not in Figma**: estimated from DocTable + the CN-02 frame | add to the Design System and re-check against CN-02 |
| | AccountPicker (`rs-account-picker`: a ControlValueAccessor that chooses a chart account by typing its code or part of its name; each option reads `code · name`; `postableOnly` offers only active leaf accounts; the field is a real text input with `role="combobox"` (`aria-expanded`, `aria-controls`, `aria-activedescendant`) over a `listbox`, ArrowDown / ArrowUp / Home / End move, Enter chooses, Escape and Tab close and the focus stays in the input; the menu is fixed to the viewport and follows its field; used by the account mappings, HU-CON-09, and by the vouchers later) | **not in Figma**: `rs-select` has no search nor code column; estimated | add to the Design System and re-check against CN-06 |
| | MoneyInput (`rs-money-input`: a ControlValueAccessor for an amount in Bs; the value is a decimal text (`"1234.50"`, never a number) and the field shows it as Bolivia writes it, `1.234,50`; typing accepts `,` or `.` as the decimal mark and at most two decimals; the amount is parsed in bigint cents so nothing is rounded by floating point; `=` asks the grid to balance the line; used by every amount of the vouchers) | **not in Figma**: the Design System has no money field; estimated from `rs-input` | add to the Design System |
| | EntryGrid (`rs-entry-grid`: the lines of a voucher, one row per line with account (`rs-account-picker`), customer or supplier, cost center, gloss, Debe and Haber, and a sticky footer with Debe, Haber and Diferencia that turns green when it balances; Enter on the last row adds a line, `=` fills the missing amount, Ctrl+Enter emits `saveRequested`; `lines` is a model, `invalidLines` marks the rows the API rejected; used by the voucher editor and the opening entry, HU-CON-10 / 13; with `bankAccounts` it adds a "Cuenta bancaria" column whose select offers the bank accounts of the ledger account of each line, HU-CON-04) | **not in Figma**: CN-09 draws the table, there is no component; estimated | add to the Design System and re-check against CN-09 |
| | SplitPane (`rs-split-pane`: two panes side by side, each with a heading, an optional count and its own scroll; the content goes in `slot="start"` / `slot="end"`, and below 900 px the panes stack; used by the bank reconciliation, statement against books, HU-CON-04) | `libs/ui` is the source of truth (CN-19 draws two lists) | implemented |
| | Drawer (`rs-drawer`: a side panel for a quick look at a record without leaving the screen, `[(open)]` two-way, `size` `default` (480) or `wide` (720), `heading`, `closeLabel`; slides in from the right over a backdrop, focus moves in and is restored, Tab is trapped, Escape, the close button and a click on the backdrop close it, `aria-modal`; body projected, actions with `slot="footer"`; used by the voucher quick view of the ledger, HU-CON-05) | **not in Figma**: modelled on `rs-modal`; widths have no token; estimated | add to the Design System |
| | Reports kit (block A of the reports plan, `/design-system` → Reportes): **ReportLayout** (`rs-report-layout`: the frame of every report, slots `actions`, `filters`, `kpis`, `chart`, `table`; `state` `loading` / `ready` / `empty` / `error` draws skeletons, `rs-empty-state` or the error with "Reintentar" (`retry` output); footer "Datos al dd/mm/aaaa hh:mm · Montos en Bs" in La Paz time from `generatedAt`; KPIs in 1 column on phones, 2 from `md`, 4 from `lg`), **BarChart** (`rs-bar-chart`: `horizontal` ranking as rows or `vertical` series in SVG, optional `compare` per item, `color` 1-6, `valueFormat`), **LineChart** (`rs-line-chart`: one 2 px line, the previous period dashed in `--chart-compare`, hover marker with a `<title>` per point), **ShareBar** (`rs-share-bar`: stacked proportion bar with a 2 px gap between segments and a legend that names every segment with its value and share), **ExportMenu** (`rs-export-menu`: "Exportar" button + `rs-row-menu` with Excel, PDF and optional Imprimir; emits `chosen`; `loading` and `disabled`). Own SVG, no chart library; the figures come as numbers only to place marks and the text shown is `display`/`valueFormat`, so money is formatted by the caller from its Decimal. Every chart is `role="img"` with a summary `ariaLabel` (built from the first items when none is given); the table under the chart is the text alternative. Colors are the new tokens `--chart-1…6` (blue, orange, aqua, yellow, magenta, green: the dataviz categorical slots in fixed order, never cycled; light and dark stepped separately and validated: worst adjacent CVD ΔE 11.8 / 10.1, normal vision 20.5 / 21.1), `--chart-grid`, `--chart-axis` and `--chart-compare`. In light mode slots 2-5 sit under 3:1 on white: the legend, the direct value and the table are the relief the dataviz rule asks for | **not in Figma**: `libs/ui` is the source of truth | implemented |
| | Glass panel (store block S0, `rs-glass-panel`: the liquid-glass surface of the online store; inputs `elevation` 1-3, `padding` `none`/`sm`/`md`/`lg`, `interactive` (lift + accent glow on hover and focus-within, CSS only); content projected. Translucent `--glass-bg` with blur and a specular `::before` highlight; without `backdrop-filter` (`@supports`) or with `prefers-reduced-transparency` it is the opaque `--glass-fallback-bg`) | **not in Figma**: `libs/ui` is the source of truth | implemented |
| | Search bar (store Home, `rs-search-bar`: pill field with a small label above, leading icon and a round accent submit button; inputs `label`, `placeholder`, `submitLabel`, `value` (model); output `submitted` emits the trimmed, non-empty text; `maxLength`, and `listboxId` / `expanded` / `activeId` turn the field into an ARIA combobox for a list owned by the parent; `focus()`; red focus glow, CSS only) | **not in Figma**: `libs/ui` is the source of truth | implemented |
| | Search command (store block S2, `rs-search-command`: `rs-search-bar` with a grouped suggestion list, ARIA combobox/listbox; inputs `label`, `placeholder`, `submitLabel`, `maxLength`, `listLabel` (required), `groups`, `message`, `announcement`; `value` (model); outputs `submitted` and `picked`; options show photo or icon, title, subtitle, meta and stock. Keyboard: up and down arrows (the field is one of the stops), Enter picks or submits, Escape closes. It does not fetch: `apps/web` wraps it in `rs-site-search`, which asks the API) | **not in Figma**: `libs/ui` is the source of truth | implemented |
| | Store state (`rs-store-state`): the empty, error and not-ready states of the online store. A steel bearing engraved RODALASER whose red part tells what is wrong: `scene` `missing` (a ball is gone: no results, not found, empty cart), `broken` (open ring: loading failed) or `assembly` (section not ready); inputs `eyebrow`, `heading`, `description`; default slot = actions, the first one primary. Every empty state of `apps/web` uses it inside an `rs-glass-panel`; the ERP keeps `rs-empty-state` | **not in Figma**: `libs/ui` is the source of truth | implemented |
| | Proposal card (store Home, `rs-proposal-card`: glass sector card over a full-bleed photo: the `title` (the `h3`) as a small red uppercase label, the `subtitle` as a large value statement, and one compact glass secondary `rsButton` with a trailing arrow that turns red on card hover/focus. The whole card is the link (stretched `::after` on the button, one accessible name, no nested interactives, visible focus ring); inputs `title`, `subtitle`, `ctaLabel`, `ctaAriaLabel`, `ctaLink`, `ctaQueryParams` (optional query params for the link, so a filtered catalog URL is not encoded into the path), `image` (base path without extension: lazy `<picture>` avif/webp, cover; left scrim dark for AA text, right side light; falls back to the plain gradient if it fails to load), `imagePosition` (CSS `object-position`, default right centre). Text is limited to the left 52%. Flat at rest: it tilts (`rsTilt`) only while a mouse hovers it, never with `prefers-reduced-motion`) | **not in Figma**: `libs/ui` is the source of truth | implemented |
| | Feature item (store Home, `rs-feature-item`: icon in a glass tile, short title and one-line benefit, left-aligned, for equal grid cells; inputs `icon`, `title`, `description`, `href`, `external` (new tab + screen-reader note); without `href` it is plain text) | **not in Figma**: `libs/ui` is the source of truth | implemented |
| | Brand tile (store Home, `rs-brand-tile`: link tile to `/marcas/<slug>` drawn as a monochrome text wordmark, muted at rest and brighter on hover/focus; optional `logo` path replaces the wordmark and is flattened to one colour. The repo ships NO third-party logo files: the client must supply official SVGs they are authorised to use, saved as `apps/web/public/images/brands/<slug>.svg` and listed in `HOME_BRANDS`) | **not in Figma**: `libs/ui` is the source of truth | implemented |
| | Logo marquee (store Home, `rs-logo-marquee`: infinite auto-scrolling strip of brand tiles; the track holds the list twice and slides one copy with a CSS `translateX` (compositor only, no timers; `duration` input, default 36 s); the second copy is `aria-hidden` with links out of the tab order; pauses on hover and `focus-within`; edges fade with a mask; with `prefers-reduced-motion` it is a static, scrollable single row. Inputs `items` (`{name, slug, logo?}`), `linkBase` (default `/marcas`), `label`, `duration`. Items are `rs-brand-tile`s: `<img>` of the brand logo at a fixed height (2rem, 2.5rem from md), one flat muted colour (`brightness(0) invert(1)`, opacity 0.6, full on hover/focus), `object-fit: contain` inside a fixed-size tile (max height and max width), lazy loading, or the text wordmark when there is no logo. Logo files live in `apps/web/public/images/brands/` (`skf`, `nsk`, `fag`, `ina`, `ntn`, `gates` as `.svg`, `fersa` as `.png`), taken from Wikimedia Commons: they are trademarks, so the client must confirm Rodalaser may use them or swap in the official files (same names). Per brand, `HOME_BRANDS` carries `logo`, the file's intrinsic `logoWidth` / `logoHeight` (exact box, aspect ratio, no layout shift) and an optional `logoScale` to balance visual weight) | **not in Figma**: `libs/ui` is the source of truth | implemented |
| | Tilt (`rsTilt` directive: writes `--tilt-x`, `--tilt-y`, `--glow-x`, `--glow-y` on the host from `pointermove`; no inputs; ignores touch and `prefers-reduced-motion`; the component stylesheet decides what to do with the variables) | **not in Figma**: `libs/ui` is the source of truth | implemented |
| | Branch map (supporting pages, `rs-branch-map`: self-made SVG with the approximate outline of Bolivia and a marker on Cochabamba, plus a sketch of the branches' relative positions when they have coordinates; inputs `places` (`MapPlace[]`), `city`, `cityLatitude`, `cityLongitude`, `selected` (model). No map service, no key; not to scale) | **not in Figma**: `libs/ui` is the source of truth | implemented |
| | Reveal (supporting pages, `rs-reveal`: fades and lifts its content when it enters the viewport; the content is visible without JavaScript and with `prefers-reduced-motion`) | **not in Figma**: `libs/ui` is the source of truth | implemented |
| | Content blocks (supporting pages, `rs-content-blocks`: renders the `parseContent` blocks of a plain-text body (`## ` headings, `- ` lists, paragraphs) with no `innerHTML`; input `blocks`) | **not in Figma**: `libs/ui` is the source of truth | implemented |
| | Photo error (`rsPhotoError` directive on an `<img>`: output of the same name when the photo does not load, also when it failed in the server-rendered page before Angular was listening; used by the product card, the product gallery and the search suggestions to fall back to the bearing) | **not in Figma**: `libs/ui` is the source of truth | implemented |
| | Stock badge (store S1, `rs-stock-badge`: small status pill with a dot; inputs `level` (`in`/`low`/`out`, from `storeStockLevel` in `@rodasoft/domain`) and `label` (Spanish text from the caller); colours from the semantic tokens) | **not in Figma**: `libs/ui` is the source of truth | implemented |
| | Product card (store S1, `rs-product-card`: `rs-glass-panel` card with photo (bearing icon placeholder when there is none), code, brand, name as the stretched link, measures, price, `rs-stock-badge` and an "Agregar" button; inputs `name`, `code`, `brand`, `link`, `photo`, `measures`, `price`, `stockLevel`, `stockLabel`, `featured`, `featuredLabel`, `addLabel`, `addAriaLabel`, `addDisabled`; output `add`; fills the height of its grid cell) | **not in Figma**: `libs/ui` is the source of truth | implemented |
| | Product gallery (store S3, `rs-product-gallery`: the photos of a product on a lit stage, thumbnails, `rs-image-viewer` on click and a steel bearing with a caption when there is no photo or it fails; inputs `images`, `alt`, `placeholderLabel`, `openLabel`, `thumbLabel`, `closeLabel`, `previousLabel`, `nextLabel`). Do not put it inside a sticky or z-indexed column: the viewer would be trapped under the page | **not in Figma**: `libs/ui` is the source of truth | implemented |
| | Store S3 additions: `rs-bearing-diagram` takes an optional `width` and then also draws the side view labelled `B`; `rs-branch-stock-table` takes `showWarehouse` and `showMin` (both `false` in the store) and the availability `ask` (no number, "Consultar"), and tightens its padding on phones | **not in Figma** | implemented |
| | Spec list (store S3b, `rs-spec-list`: datasheet rows with a plain explanation under each; inputs `essential`, `advanced` (rows `{ key, label, value, help }`), `advancedLabel`; the advanced rows sit in a `<details>`, so they are in the server HTML) | **not in Figma** | implemented |
| | Measure check (store S3b, `rs-measure-check`: "¿Es este tu rodamiento?", d/D/B typed in mm with comma or dot; inputs `product` (`StoreDimensions`), `whatsappHref`, `noun`; on a mismatch it links to `/productos` filtered by the typed sizes) | **not in Figma** | implemented |
| | Bearing guide (store S3b, `rs-bearing-guide`: "Encuentra tu rodamiento" with three paths; radios switched by CSS and GET forms, so it works without JavaScript; inputs `whatsappHref`, `compact` (a button that opens a dialog), `triggerLabel`, `heading`) | **not in Figma** | implemented |
| | Workshop scene (store S3b, `rs-workshop-scene`: decorative absolute background, `variant` `shelves`/`bench`; the photo comes from `--scene-photo-shelves` / `--scene-photo-bench` and `-position`, set by the app; the parent must be positioned and its content above; `shelves` fades out at the bottom, so it has no visible edge. `rs-product-gallery` takes its stage height cap from `--gallery-stage-max`) | **not in Figma** | implemented |
| | Store S3b additions: `rs-bearing-diagram` takes `interactive` (dimension lines that draw themselves and can be pointed at; off by default, so the ERP is unchanged), `highlight`, `balls` and the output `pointed`; hover/press motion on `rs-product-card`, `rs-qty-stepper` and `rs-stock-badge`. Store S5: `rs-stepper` takes `collapse` (on phones only the current step shows its label) and `rs-status-timeline` takes `stack` (steps one under another on phones); both off by default | **not in Figma** | implemented |
| | Cart line and mini cart (store S4): `rs-cart-line` is a line of the store cart (photo or part drawing, code, unit price, `rs-qty-stepper`, total, remove; `compact` is the small read-only line; projected content = notices of the line); `rs-mini-cart` is the "added to the cart" `rs-drawer` with the projected line, subtotal, "see the cart" and "keep buying". Texts and formatted amounts come from the screen | **not in Figma** | implemented |
| | Part glyph (store S3b, `rs-part-glyph`: decorative line drawing of a family of parts for a product without a photo; input `kind`: bearing (default), seal, belt, chain, lubricant, tool, coupling, box, chosen with `storePartGlyph` from `@rodasoft/domain`). `rs-product-card` and `rs-product-gallery` take it as `glyph`, and a `rs-search-command` option as `glyph`; all default to the bearing. The gallery stage frame can be turned off with `--gallery-stage-border`, `-background` and `-shadow` | **not in Figma** | implemented |
| | Order summary and copy field (store S5): `rs-order-summary` shows the lines, rows and total of a store order (inputs `heading`, `lines`, `rows`, `totalLabel`, `total`, `toggleLabel`; folds behind a button below `lg`; projected content under the total); `rs-copy-field` is a label and value with a "copy" button (inputs `label`, `value`, `copyValue`, `copyLabel`, `copiedLabel`; selects the value when the page may not copy) | `libs/ui` is the source of truth | implemented |
| Store & Web | header, footer, search command, cart… | partial (Home, catalog card done) | next |

Known gaps: dark values of `action/primary-hover|pressed` are assumed (`TODO(figma)` in `_tokens.scss`); illustrations and
flags are redrawn (the Figma asset host is not reachable from the build sandbox) and should be replaced by the exported SVGs.

## Store tokens (liquid glass, 3D, motion)

Defined in `_tokens.scss` for both themes (the light value in `:root`, the dark one in `[data-theme='dark']`). The store is dark only (`data-theme="dark"` fixed in `apps/web/src/index.html`), but every token has a light equivalent, which the ERP uses.

| Token | Use |
|---|---|
| `--glass-bg`, `--glass-bg-strong` | translucent panel fill (strong: a panel over busy content, such as a sticky bar) |
| `--glass-fallback-bg` | opaque fill when `backdrop-filter` is unsupported or transparency is reduced |
| `--glass-border`, `--glass-edge` | inner light border and the outer hairline |
| `--glass-blur`, `--glass-saturate` | `backdrop-filter: blur() saturate()` |
| `--glass-highlight` | specular gradient painted on the top-left of the panel |
| `--glass-shadow` | drop shadow of floating glass (header, drawers) |
| `--glow-accent`, `--glow-accent-soft` | brand-red halo on focus / hover of interactive glass; soft one for idle emphasis |
| `--elevation-3d-1/2/3` | stacked shadows that give depth (resting, raised, floating) |
| `--perspective-3d` | `perspective` of containers that tilt their children in 3D (bearing, cards) |
| `--motion-fast/base/slow`, `--ease-out`, `--ease-in-out`, `--motion-spring`, `--motion-press-scale` | durations and curves; under `prefers-reduced-motion` the durations become 0.01 ms |

Use them through `rs-glass-panel`; a component that needs glass on its own element copies the same four lines (`background`, `backdrop-filter` inside `@supports`, `border`, `box-shadow`) and nothing else.

## Date range presets

`rs-date-range-picker` takes a `presets` input with the quick ranges it offers (then "Personalizado" always closes the list). The default is unchanged (`last-week`, `last-month`, `last-year`); the reports use `today`, `this-week`, `this-month`, `previous-month` and `this-year`. `presetRange(preset, today)` computes them; weeks start on Monday.

## Row actions and the inline filter bar (HU-INV-18)

- `rs-row-action` — Figma RowAction (`39:4451`) with its RowMenu: the round ⋯ button at the end of a table row. It takes `items` (`RowMenuItem[]`) and an accessible `label`, opens the menu, and emits the chosen item's key with `(selected)`. Escape and a click outside close it. `rs-doc-table` has no built-in row menu; the screen puts this in an `actions` custom cell.
- `rs-filter-bar-products [inline]` — the Figma FilterBar of the list screens: search, the projected filters and "clear" in one row. Without `inline` the filters stay on a second row, as the product list draws them.

## File upload (ERP components)

- `rs-file-dropzone` — dashed drop area (icon tile, title, formats, limit, button). Reports the picked or dropped files with `(filesSelected)`; it does not upload. Icon projected, texts as inputs.
- `rs-file-item` — one row of an upload list: icon or thumbnail (projected), name, detail line, remove button and, while `status="uploading"`, a progress bar with its percentage. `status` is `uploading | done | error`.

Pending in Figma: both were designed from a reference screenshot and still need their component sets in `03 ERP Components`.

## Responsive

The ERP and the website work on desktop, tablet and phone. Plan and phase history: `docs/plans/ui/responsive.md`.

**Scale** (one source: `libs/ui/src/styles/_breakpoints.scss` and `libs/ui/src/lib/layout/breakpoints.ts`, keep them equal):

| Name | min-width | Target |
|---|---|---|
| `sm` | 640 | large phone / landscape |
| `md` | 768 | portrait tablet |
| `lg` | 1024 | landscape tablet / small laptop |
| `xl` | 1280 | desktop |
| `2xl` | 1536 | wide desktop |

**Mixins.** `@use 'breakpoints' as bp;` then `@include bp.up(lg) { … }`, `bp.down(md)`, `bp.between(md, lg)`, `bp.touch`, `bp.container-up(md)`. Never `@use 'rodasoft-ui'` in a component sheet (it re-emits the tokens). No `@media` with literal widths (only `print`, `prefers-reduced-motion` and `pointer: coarse`). Write mobile-first: the base styles serve phones and `up()` adds the larger layouts; `down()` is tolerated in legacy code.

**Tokens.** `--header-height` (56 → 72 from `lg`), `--sidebar-width` (248) / `--sidebar-width-rail` (72), `--space-page` (16 → 24 `md` → 32 `xl`), `--size-touch` (44), `--size-date` / `--size-filter-fluid` (`min(100%, 180px)`), `--z-sticky`, `--z-nav-scrim`, `--z-nav-drawer`. `display-hero`, `stat-xl`, `display-xl`, `h1` and `h2` are fluid `clamp()` values that equal the desktop size from 1280 px up.

**Utilities** (`_base.scss`): `.rs-page`, `.rs-grid-auto` (`--rs-grid-min`, `--rs-grid-gap`), `.rs-form-grid` (`data-cols="2|3"`: 1 column, 2 from `md`, 3 from `xl`) and `.rs-span-all`. `.rs-scroll-x` + `rsScrollX` for strips (tabs, sub-nav). `styles/_scroll.scss` has `shadow` / `sticky` mixins for tables that scroll in a card.

**`BreakpointService`** (`@rodasoft/ui`): signals `isMobile` (< md), `isTablet` (md–lg), `isDesktop` (≥ lg) and `up(bp)`. SSR-safe (desktop on the server). Use it only when behavior (not style) depends on the width.

**Patterns by component**
- Shell: sidebar `expanded` (≥ xl) / `rail` (lg–xl) / `overlay` (< lg, with the header hamburger); from `lg` the hamburger collapses it and the choice is remembered. Overlay: scrim, Esc, focus trap, closes on navigation and returns focus.
- Lists: `rs-doc-table` shows cards below `md` (`mobileLayout="cards"`); column metadata `primary`, `secondary`, `action` (row actions, top right of the card) and `hideBelow: 'md' | 'lg'`. `mobileLayout="scroll"` keeps the table with a sticky first column. `rowClickable` + `(rowClick)` make the whole row/card clickable. Filters: `rs-filter-bar-products` with `filtersLabel` (or `rs-filter-panel` alone) collapses into a "Filtros (n)" drawer below `md`.
- Forms: `rs-form-layout` (main + sticky aside; collapsible summary below `lg`) and `.rs-form-grid`. The primary action stays reachable: `rs-page-header type="form"` turns its actions into a fixed bottom bar below `md`, or use `rs-action-bar`.
- Page header: secondary actions go in `[rsActionsMore]` and collapse behind a ⋯ button below `md` (`moreLabel`).
- Modals are full screen below `md` (`100dvh`, sticky header/footer, stacked buttons, safe area). Drawers respect the safe area. `rs-date-range-picker` is a bottom sheet below `md`.
- Tabs / sub-nav scroll with snap, edge fade and the active item brought into view. Pagination is `‹ 3 de 12 ›` below `md`. `rs-split-pane` shows one pane at a time below `lg` with a switch. Kanban columns are 85 vw with snap on phones. `rs-kpi-card` shrinks its value in narrow containers (container query). `rs-product-table` is cards on phones and scrolls below `xl`.
- POS: from `lg` the sale panel is `clamp(360px, 36vw, 460px)`; on phones the catalog fills the screen and a bottom bar "N ítems · Bs X · Ver venta" opens the sale as a full-screen sheet.
- Website: below `lg` a hamburger opens the links in a drawer; below `md` a bottom bar (Inicio, Productos, Buscar, Carrito, Contacto) is fixed.
- Tooltips open on tap on touch devices; nothing may depend on hover alone.

**Checklist per screen** at 360, 768, 1024 and 1440 px: no horizontal page scroll (only inside tables and kanban), primary action visible, touch targets ≥ 44 px, no illegible truncation, modals usable with the virtual keyboard. Guard: `pnpm nx e2e erp-e2e --grep @responsive` (`tablet` and `mobile` projects, `apps/erp-e2e/src/responsive.spec.ts`).

The `/design-system` page has a **Responsive** section that demos each pattern.

### Hero scene tokens (store Home)

`--scene-bg`, `--scene-streak`, `--scene-vignette` (workshop background fallback and its overhead light streaks), `--glass-specular-tl` and `--glass-curve-tr` (top-left specular edge and top-right curved highlight of the frame), `--glass-frame-bg`, `--pedestal-ring` and `--pedestal-light` (glowing pedestal under the bearing), `--tilt-max` and `--panel-tilt` (pointer tilt of cards; the side panels are flat at rest and turn by this angle only on hover), `--scene-width` (max 1600px, shared by the glass frame and the header bar), `--text-muted-on-glass` (secondary text on translucent glass, AA), and the `--glass-backdrop` override (set `none` on an ancestor so nested glass panels skip their own backdrop blur). The Home hero sets `data-theme="dark"` on its section, so it is dark in both site themes.
