# Backlog · Website and online store (HU-WEB, HU-TIE)

Source: Google Sheets "Rodalaser Product Backlog v2" (Backlog sheet, rows HU-WEB-01…20 and HU-TIE-01…05), read on 19 Dec 2026. The Sheet is authoritative for story text, role, priority and wave; if it changes, re-export this file.
Story text is translated to English; UI strings quoted in "…" stay in Spanish.

The Sheet has short acceptance criteria for HU-WEB and none for HU-TIE ("Se detallan al diseñar el módulo"). Every criterion marked **(proposed)** below comes from the store plan of 19 Dec 2026 and still needs client confirmation; copy it to the Sheet once confirmed.

## How to use it

- Plan each block with `/story-plan HU-WEB-xx …`, build with `/story-build`. Block plans go to `docs/plans/store/`.
- HU-WEB stories are the public site (`apps/web`); HU-TIE stories are store management in the ERP (`apps/erp`) and the API behind both (`apps/api/src/modules/store`).
- No Figma: `libs/ui` is the design source of truth. The W-xx screen codes of the Sheet are kept only as references.
- The site sells first: every page is one click from search and two clicks from "Agregar al carrito".

## Decisions (19 Dec 2026, user)

| # | Topic | Decision |
| - | ----- | -------- |
| S-1 | Payment in v1 | Order + bank QR or transfer with uploaded receipt; Sales confirms the payment in the ERP and invoices with the existing SIAT flow. Card payment waits for the gateway contract (HU-WEB-10 pending "Pasarela de pago") |
| S-2 | Visual style | Dark "liquid glass" by default with a light-mode toggle; 3D bearing in the hero; Rodalaser red as accent; micro-interactions in CSS that respect `prefers-reduced-motion` |
| S-3 | Search bar | Smart product search (code, size `25x52x15`, brand, equivalences) with autocomplete showing price and stock. An AI assistant is phase 2 |
| S-4 | Prices and stock | Public, no login needed |
| S-5 | Web orders model | Reuse `SalesOrder` with a new `WEB` value in `SaleOrigin`; guest checkout creates or links a `Customer` by document or phone; no store accounts in v1 |
| S-6 | Framework | Angular SSR (already in `apps/web`); Three.js + GSAP ScrollTrigger for the 3D bearing, browser-only with `@defer` |
| S-7 | Orders larger than one branch's stock (23 Dec 2026) | A web order picked up at a branch is gathered **at that branch**, whoever holds the stock. A web order that no single branch holds is **accepted**: stock is reserved in several warehouses and the company gathers it with transfers before dispatching. The buyer is told delivery may take a little longer, without promising days. There is no unit limit per web order; only the payment deadline |

## Status summary (24 Dec 2026)

| Status | Stories |
| ------ | ------- |
| Implemented (18) | HU-WEB-02…05, HU-WEB-09, HU-WEB-10, 11, HU-WEB-13…18, HU-WEB-20, HU-TIE-01, HU-TIE-02, HU-TIE-04, HU-TIE-05 (the texts and branch data of S8a are drafts until the client supplies them) |
| Pending (7) | HU-WEB-01, HU-WEB-06…08, HU-WEB-12, HU-WEB-19, HU-TIE-03 |

## Build order

| Block | Stories | Delivers |
| ----- | ------- | -------- |
| S0 · Foundations | — | Dark/glass tokens in `_tokens.scss`, dark-only store (`data-theme="dark"` fixed in `index.html`), `SeoService` (meta, canonical, Open Graph, JSON-LD), API client with `TransferState`, `store` API module skeleton with `@Public()` + throttling, `Product` migration (`slug`, `seoTitle`, `seoDescription`, `isPublished`, `featured`), trigram indexes |
| S1 · Catalog | HU-WEB-02, HU-WEB-03, HU-TIE-02 | Public catalog API, `/productos` and `/productos/:categoria` with filters in the URL, `rs-product-card`, ERP screen to publish, hide and feature products |
| S2 · Search | HU-WEB-18, HU-WEB-05 | `rs-search-command` in header and hero, size parser, equivalences, `/buscar` |
| S3 · Product page | HU-WEB-04 | `/p/:slug` with gallery, specs, stock per branch, quantity, sticky "Agregar al carrito", JSON-LD `Product`/`Offer` |
| S4 · Cart | HU-WEB-09 | Persisted SignalStore, mini-cart drawer, `/carrito`, price and stock revalidation |
| S5 · Checkout and orders | HU-WEB-10, HU-WEB-11, HU-WEB-20, HU-TIE-01, HU-TIE-05 | 3-step checkout, idempotent `POST /store/orders`, QR / transfer receipt, confirmation page, web orders inbox in the ERP, pickup points and shipping zones |
| S5b · B2B quote | HU-WEB-08 | 3-step quote request that lands as a draft quote in the ERP |
| S6 · Sales home + 3D | HU-WEB-01 | Glass hero with 3D bearing and search, sector proposal cards, best sellers, brands strip, "Busca por medida", trust strip |
| S7 · SEO and performance | HU-WEB-19 | `sitemap.xml`, `robots.txt`, structured data, `NgOptimizedImage`, Core Web Vitals budget, useful 404 |
| S8 · Supporting pages | HU-WEB-06, HU-WEB-07, HU-WEB-13, HU-WEB-14, HU-WEB-15, HU-WEB-16, HU-WEB-17, HU-TIE-04 | Brands, sectors, about, branches map, contact + WhatsApp, news, policies, ERP content editor |
| S9 · Payments reconciliation | HU-TIE-03 | Match store collections and refunds |
| Phase 2 | HU-WEB-12 | Customer account; also card gateway, vehicle fitment, AI assistant, 2nd company site |

Global order: S0 → S1 → (S2, S3 in parallel) → S4 → S5 → S6 → (S5b, S7, S8, S9 in parallel). Home (S6) goes after the catalog so it shows real products.

## Stories

### HU-WEB-01 · Home

- **Status:** Pending · **Block:** S6 · **Role:** Visitor · **Priority:** Must · **Screens:** W-00, W-01

**Story:** As a visitor, I want a home page with the 3D bearing and shortcuts to products, brands and sectors, so that I get to know Rodalaser and find what I am looking for.

**Acceptance criteria:**

• Entry screen
• 3D bearing that comes apart on scroll
• Shortcuts to the catalog
• (proposed) The hero has the search bar ("Describe lo que necesitas…") and quick chips (a code, a size, a sector)
• (proposed) Sector proposal cards, best sellers with "Agregar", brands strip, "Busca por medida" (d/D/B) and a trust strip (branches, shipping, SIAT invoice)
• (proposed) The 3D scene loads only in the browser; SSR and `prefers-reduced-motion` show the static bearing; LCP < 2.5 s

**Partly built (S1, S3b):** the Home hero shows a real featured product from the API during SSR (or a clean state), no internal texts, and the guide "Encuentra tu rodamiento". The story stays pending (S6).

### HU-WEB-02 · Catalog with filters

- **Status:** Implemented (S1) · **Block:** S1 · **Role:** Visitor · **Priority:** Must · **Screens:** W-02

**Story:** As a visitor, I want to explore the catalog with filters, so that I find products by family, brand, size or sector.

**Acceptance criteria:**

• Combinable filters
• Cards with stock
• Filter panel on mobile
• (proposed) Filters live in the URL (shareable, indexable) and include "Solo con stock"
• (proposed) Each card shows price in Bs, stock badge and an "Agregar" button; only published products appear; costs are never sent

### HU-WEB-03 · Category page

- **Status:** Implemented (S1) · **Block:** S1 · **Role:** Visitor · **Priority:** Must · **Screens:** W-03

**Story:** As a visitor, I want to browse by category, so that I only see one product family.

**Acceptance criteria:**

• Category page with its products
• (proposed) Breadcrumb, sub-categories and a unique title and description for SEO

### HU-WEB-04 · Product page

- **Status:** Implemented (S3; the cart itself arrives in S4) · **Block:** S3 · **Role:** Visitor · **Priority:** Must · **Screens:** W-04 · **Pending from client:** real photos and datasheets

**Story:** As a visitor, I want to see the datasheet with stock per branch, so that I can decide to buy.

**Acceptance criteria:**

• Sizes, photos, datasheet, stock per branch and price
• Add to cart or request a quote
• (proposed) Equivalences with stock, related products, sticky add-to-cart bar on mobile, WhatsApp with the product prefilled
• (proposed) JSON-LD `Product` + `Offer` with `availability`

**Built (S3, to confirm with the client):** stock per branch shares the visible total among the website's branches, so they never add up past the web stock cap (a branch left at 0 on a capped product reads "Consultar"); approved equivalents only, sellers' notes are never published; "request a quote" is WhatsApp with the product prefilled until the B2B quote (S5b). Plan: `docs/plans/store/S3-product.md`.

**Built (S3b, clarity; to confirm with the client):** "En simple" summary and explained specs with "Ver datos técnicos"; "¿Es este tu rodamiento?" measure check (±0.3 mm); measures highlighted on the drawing; illustrative 3D view on rigid ball bearings; workbench scene; one "Retíralo en nuestra tienda" list with the units of each branch and its address, hours and map when they exist. The 3D model loads by itself only on a wide screen with motion and without data saver; otherwise on "Ver en 3D", lit by the built-in room. Texts to review and photo list: `docs/plans/store/S3b-clarity.md`.

### HU-WEB-05 · Equivalences search

- **Status:** Implemented (S2) · **Block:** S2 · **Role:** Visitor · **Priority:** Must · **Screens:** W-05

**Story:** As a visitor, I want to search equivalences between brands, so that I find a replacement.

**Acceptance criteria:**

• I search by code
• I see the equivalents and their differences
• (proposed) Equivalents with stock come first

### HU-WEB-06 · Brands

- **Status:** Pending · **Block:** S8 · **Role:** Visitor · **Priority:** Must · **Screens:** W-06, W-07 · **Pending from client:** official logos of the 5 brands

**Story:** As a visitor, I want to explore by brand, so that I see the products of the brand I use.

**Acceptance criteria:**

• Brands page
• Page for each brand

### HU-WEB-07 · Sectors

- **Status:** Pending · **Block:** S8 · **Role:** Visitor · **Priority:** Must · **Screens:** W-08 · **Pending from client:** sector images

**Story:** As a visitor, I want to explore by sector (automotive, agricultural, industrial), so that I see what applies to my industry.

**Acceptance criteria:**

• Sectors page
• (proposed) Each sector has its own landing page with its catalog

### HU-WEB-08 · B2B quote

- **Status:** Pending · **Block:** S5b · **Role:** Business customer · **Priority:** Must · **Screens:** W-09a, W-09b, W-09c

**Story:** As a business customer, I want to request a quote in 3 steps, so that I get volume pricing.

**Acceptance criteria:**

• Step 1 products, step 2 details, step 3 confirmation
• (proposed) The request lands in the ERP as a draft quote and notifies Sales

### HU-WEB-09 · Cart

- **Status:** Implemented (S4; until the S5 checkout exists, the order is finished by WhatsApp) · **Block:** S4 · **Role:** Customer · **Priority:** Must · **Screens:** W-10, W-10 Aviso, W-10b

**Story:** As a customer, I want to add products to the cart and review it, so that I can buy several products.

**Acceptance criteria:**

• "Added" notice
• Editable cart
• Empty cart
• (proposed) The cart survives a reload; prices and stock are revalidated against the API before checkout
• A cart that needs several branches says so before paying (decision S-7)
• Quantities are never changed without the buyer asking

### HU-WEB-10 · Checkout and payment

- **Status:** Implemented (S5: QR and transfer; card waits for the gateway) · **Block:** S5 · **Role:** Customer · **Priority:** Must · **Screens:** W-11, W-11d · **Pending from client:** payment gateway, bank account and QR, shipping zones and costs, pickup branch data, WhatsApp number, how shipping is invoiced

**Story:** As a customer, I want to pay with QR, card or transfer, so that I complete the purchase online.

**Acceptance criteria:**

• Checkout with delivery or pickup at a branch
• Clear validation errors
• (proposed) v1 offers QR and transfer with receipt upload (decision S-1); card appears when the gateway exists
• (proposed) Billing data (NIT/CI, business name) is asked for the SIAT invoice; the order is created once per `Idempotency-Key`

### HU-WEB-11 · Order confirmation

- **Status:** Implemented (S5, `/pedido/:code`; no e-mail or automatic notice is sent) · **Block:** S5 · **Role:** Customer · **Priority:** Must · **Screens:** W-12

**Story:** As a customer, I want to see the order confirmation, so that I know when and where I receive it.

**Acceptance criteria:**

• Order number, summary and next step
• (proposed) A tokenized link shows the order status later; WhatsApp button with the order number

### HU-WEB-12 · My account

- **Status:** Pending · **Block:** Phase 2 · **Role:** Customer · **Priority:** Should · **Screens:** W-13

**Story:** As a customer, I want to check my orders and details in My account, so that I can follow my purchases.

**Acceptance criteria:**

• Orders, details and addresses

### HU-WEB-13 · About us

- **Status:** Implemented · **Block:** S8 · **Role:** Visitor · **Priority:** Must · **Screens:** W-14 · **Pending from client:** video, certifications, import steps and image rights of the team

**Story:** As a visitor, I want to get to know Rodalaser in "Nosotros", so that I trust the company.

**Acceptance criteria:**

• Background video
• Mission, vision and team on scroll

### HU-WEB-14 · Branches map

- **Status:** Implemented · **Block:** S8 · **Role:** Visitor · **Priority:** Must · **Screens:** W-15 · **Pending from client:** real branch data and coordinates

**Story:** As a visitor, I want to see the branches on the map of Bolivia, so that I know where to buy or pick up.

**Acceptance criteria:**

• Map with markers
• Details of each branch
• (proposed) JSON-LD `LocalBusiness` per branch

### HU-WEB-15 · Contact

- **Status:** Implemented · **Block:** S8 · **Role:** Visitor · **Priority:** Must · **Screens:** W-16 · **Pending from client:** destination WhatsApp number

**Story:** As a visitor, I want to contact by form or WhatsApp, so that I can ask questions.

**Acceptance criteria:**

• Contact form
• WhatsApp button

### HU-WEB-16 · News

- **Status:** Implemented · **Block:** S8 · **Role:** Visitor · **Priority:** Should · **Screens:** W-17, W-18

**Story:** As a visitor, I want to read news, articles and videos, so that I stay informed.

**Acceptance criteria:**

• News list
• Article or video page

### HU-WEB-17 · Policies

- **Status:** Implemented · **Block:** S8 · **Role:** Visitor · **Priority:** Must · **Screens:** W-19

**Story:** As a visitor, I want to read the purchase, shipping and privacy policies, so that I know the conditions.

**Acceptance criteria:**

• Policies page

### HU-WEB-18 · Site search

- **Status:** Implemented (S2) · **Block:** S2 · **Role:** Visitor · **Priority:** Must · **Screens:** W-20

**Story:** As a visitor, I want to search the whole site, so that I find products or content.

**Acceptance criteria:**

• Results by type
• (proposed) Understands code, manufacturer code, brand and size (`6205`, `25x52x15`, `25 52 15`); autocomplete with price and stock; keyboard navigation

**Built (S3b):** when the exact search finds no product it also understands synonyms ("ruleman", "rodaje", "balinera"), seal words, one measure ("25 mm") and typos ("rodamineto"), saying "Mostrando resultados para …". The guide "Encuentra tu rodamiento" appears on the Home, the catalog and the empty search. No search by vehicle or machine.

### HU-WEB-19 · 404 page

- **Status:** Pending · **Block:** S7 · **Role:** Visitor · **Priority:** Should · **Screens:** W-21

**Story:** As a visitor, I want a useful error page if the link does not exist, so that I can keep browsing.

**Acceptance criteria:**

• 404 page with shortcuts
• (proposed) Returns HTTP 404 from SSR and includes the search bar

### HU-WEB-20 · Rejected payment

- **Status:** Implemented (S5) · **Block:** S5 · **Role:** Customer · **Priority:** Must

**Story:** As a customer, I want to know that my payment was rejected and retry it, so that I do not lose the purchase.

**Acceptance criteria:**

• Rejection message and option to retry
• (proposed) In v1, a receipt rejected by Sales lets the customer upload a new one from the order link

### HU-TIE-01 · Web orders

- **Status:** Implemented (S5a; orders gathered from several branches in S4) · **Block:** S5 · **Role:** Sales · **Priority:** Must · **Wave:** 3

**Story:** As Sales, I want to confirm, prepare, invoice and dispatch store orders, so that online purchases are fulfilled.

**Acceptance criteria (proposed):**

• "Pedidos web" filter in the sales orders list (`origin = WEB`)
• "Confirmar pago" after checking the QR or transfer receipt, or "Rechazar comprobante" with a reason
• Stock is reserved when the order is created and released if it is cancelled or expires
• Invoicing and dispatch use the existing order flow; every state change goes through the state machine and is audited
• Sales is notified of each new order (outbox)
• An order gathered from several branches shows what must come from each one and creates the transfers; it cannot be dispatched until the goods are in its warehouse (decision S-7)

### HU-TIE-02 · Web catalog

- **Status:** Implemented (S1) · **Block:** S1 · **Role:** Management · **Priority:** Must · **Wave:** 3

**Story:** As Management, I want to publish, hide and feature products and define the visible stock, so that I control what is sold online.

**Acceptance criteria (proposed):**

• "Publicado en la tienda" and "Destacado" switches, slug and SEO title and description on the product form
• Visible stock = available stock of the warehouses enabled for the store, optionally capped
• Bulk publish and hide from the products list

### HU-TIE-03 · Payments reconciliation

- **Status:** Pending · **Block:** S9 · **Role:** Accounting · **Priority:** Must · **Wave:** 3

**Story:** As Accounting, I want to reconcile store collections and refunds, so that online payments balance.

**Acceptance criteria:** To be detailed when the block is planned (depends on the QR provider and the gateway).

### HU-TIE-04 · Site content

- **Status:** Implemented · **Block:** S8 · **Role:** Management · **Priority:** Must · **Wave:** 3

**Story:** As Management, I want to edit the site's banners, news and branches, so that the web is updated without a developer.

**Acceptance criteria:**

• With `store.content.manage`, banners, news and the web details of the branches are edited in the ERP (`/store/content`); without it, screen and API answer 403
• Banners: image, link, placement, order, published switch and optional date window; only published ones inside the window are public
• News: unique slug, summary, body, image, optional YouTube video; a draft is never public
• Branches: show on the web, address, phone, coordinates, WhatsApp and opening hours
• Every change is audited; the body is plain text (no HTML is stored or rendered); contact messages are listed read-only

Plan: `docs/plans/store/S8a-pages.md`.

### HU-TIE-05 · Shipping and pickup

- **Status:** Implemented (S5a) · **Block:** S5 · **Role:** Management · **Priority:** Must · **Wave:** 3 · **Pending from client:** shipping zones and costs

**Story:** As Management, I want to set up zones, costs and pickup points, so that I can offer delivery or pickup.

**Acceptance criteria (proposed):**

• Pickup points are branches enabled for the store
• Shipping zones by city with a cost in Bs (`Decimal`); a zone can be "a coordinar" (no cost shown)
• The checkout only offers enabled options
