# Store · Block S1 · Catalog

Stories: HU-WEB-02 (catalog with filters), HU-WEB-03 (category page), HU-TIE-02 (ERP: publish, hide, feature, visible stock). Master plan: `docs/plans/store/00-master-plan.md`. Builds on S0 (`docs/plans/store/S0-foundations.md`).

## Acceptance criteria → checks
| Criterion | Check |
|---|---|
| Filters combine (category, brand, sector, d/D/B, in stock, price) | integration: `StoreProductsService.list` |
| Filters live in the URL, SSR-rendered, shareable; canonical is the clean path | web spec + preview (server HTML) |
| Cards show price in Bs, stock badge and "Agregar" | `rs-product-card` spec + preview |
| Only published ACTIVE products; never cost, supplier or tariff | integration: key whitelist + JSON scan |
| Visible stock = available (on hand - reserved) of store-enabled warehouses, under the optional per-product cap | integration |
| Filter panel on mobile | `rs-filter-panel` (drawer below `md`), preview at 375 px |
| Category page: breadcrumb, sub-categories, unique title and description | web spec + `SeoService` |
| ERP: publish / hide / feature, slug, SEO, stock cap, bulk publish and hide | integration: `WebCatalogService`; ERP page spec |
| Changes audited, event queued | integration |
| New permission `store.catalog.manage` | permission catalog spec |

## Data
Migration `20261222120000_store_catalog`: `products.store_stock_cap int null` (CHECK >= 0) and the partial index `products_store_listing_idx (company_id, category_id, brand_id) WHERE is_published`. `Warehouse.visibleInStore` already exists and is the "enabled for the store" switch. Trigram indexes stay for S2 (S1 has no free-text search). Categories and brands have no slug column: their URL key is derived from the name (`uniqueSlugs`, stable order, `-2` on a clash). Sectors are the five of the ERP wizard (`STORE_SECTOR_NAMES`).

## API contract (`apps/api/src/modules/store`)
Public, `@Public()`, throttled, tenant by host (`StoreTenantGuard`), `Cache-Control: public, max-age=60`:
- `GET /store/products?category&brand&sector&d&D&B&inStock&priceMin&priceMax&sort&page&pageSize` → `StoreProductList { items: StoreProductCard[]; total; page; pageSize; pageCount; priceBounds }`. `brand`/`sector` take comma-separated slugs; a category includes its children; measures match within 0.05 mm. Sort: `featured` (default), `price_asc`, `price_desc`, `name`, `newest`. Page size 24 (max 48). Invalid input → 400 `INVALID_FILTER`.
- `GET /store/products/:slug` → `StoreProductDetail` (card + SEO fields, sectors, unit, photos, category path); 404 `PRODUCT_NOT_FOUND` when hidden.
- `GET /store/categories` (now with `slug`), `GET /store/brands`, `GET /store/sectors` (counts of published products).
- `GET /store/files/photo/:file`: photo of a published product only.

The list uses one raw SQL (id, visible stock, order, window count) joined to a lateral stock subquery, then a Prisma `select` for the rows. Prices travel as 2-decimal strings.

ERP (JWT, `store.catalog.manage`), `inventory/web-catalog`:
- `GET` list (search, visibility all/published/hidden/featured, category, brand, page) with tab counts and the stock numbers.
- `PATCH :id` `{ isPublished, featured, slug, seoTitle, seoDescription, storeStockCap }`: publishing needs ACTIVE (422 `PRODUCT_NOT_ACTIVE`), builds a missing slug, 409 `SLUG_TAKEN`.
- `POST bulk` `{ ids (≤200), action: publish|hide|feature|unfeature }` → `{ updated, skipped[] }`.
Each change: `AuditService` entry `store.product.visibility` and outbox `store.product.visibility-changed` in the same transaction.

## DTOs
`libs/domain/src/lib/store.ts`: `StoreProductCard`, `StoreProductList`, `StoreProductDetail`, `StoreProductQuery`, `StoreBrand`, `StoreSector`, `StoreStockLevel` (+ `storeStockLevel`, low = 5 or fewer units), `WebCatalog*` for the ERP.

## Components
- `libs/ui`: new `rs-stock-badge` and `rs-product-card` (glass, stretched link, "Agregar" output stub until S4). Reused: `rs-filter-panel`, `rs-filter-chip`, `rs-price-range`, `rs-pagination`, `rs-empty-state`, `rs-breadcrumb`, `rs-glass-panel`.
- `apps/web`: `pages/catalog/catalog.page` (one component for both routes), a pure `catalog-query.ts` (URL ⇄ filters, canonical), `StoreApiClient` gains `products()`, `brands()`, `sectors()`.
- `apps/erp`: `inventory/web-catalog` page, tab "Catálogo web" shown with the permission.

## Routes
Web: `/productos` and `/productos/:categoria` (SSR; filters in the query: `marca`, `sector`, `d`, `D`, `B`, `stock`, `min`, `max`, `orden`, `pagina`). Canonical: the path, plus `?pagina=N` for N > 1. Filtered views canonical to the unfiltered path. ERP: `/inventory/web-catalog`.

## Home
`HOME_BRANDS` keeps logos and sizes; product counts and the family count come from the API (`/store/brands`, `/store/sectors`, `/store/categories`), the `TODO(S1…)` markers are removed.

## Risks
- Category and brand slugs are derived, so renaming a category changes its URL (no redirect yet; S7).
- The "Industria y agro" Home card sums two sectors, so a product tagged with both counts twice.
- No real product photos yet; cards show the bearing glyph.
- Published products need stock in a store-enabled warehouse to show as available.

## Out of scope
Free-text and smart search (S2), full product page (S3), cart (S4), sitemap (S7), per-field switches inside the product wizard (the dedicated screen covers HU-TIE-02).
