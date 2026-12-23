# S3 · Product page (`/p/:slug`)

Story: HU-WEB-04. Master plan: `00-master-plan.md`.

## Design

- API: `GET /store/products/:slug` now answers `StoreProductPage` (`libs/domain/src/lib/store-product-detail.ts`), a superset of the
  `StoreProductDetail` it answered before. Logic in `store-product-detail.service.ts`; the public datasheet is served by
  `GET /store/files/datasheet/:file`.
- Web: `apps/web/src/app/pages/product/`. Gallery in `libs/ui` (`rs-product-gallery`, over `rs-image-viewer`); diagram
  `rs-bearing-diagram` (new optional width, draws the side view); stock `rs-branch-stock-table` (warehouse and minimum columns off).
- Cart (S4): `CartActions.add(product, quantity)` in `apps/web/src/app/core/` is the only place to connect. It only answers that the
  cart is not available yet and that nothing was added. The catalog uses it too.

## Rules

**Stock per branch.** The total is the number the catalog shows (available in store warehouses, under `storeStockCap`). It is shared
among the branches the website lists (S8a: active and visible) one unit at a time in branch-code order, never past a branch's real
availability. So the branches never add up to more than the total, and no branch shows more than it has or than the cap. A branch left
at 0 reads "Sin stock"; on a product with a cap (and stock) it reads "Consultar", which is true whether or not it holds units.

**Public data.** Published ACTIVE products of the tenant only. Specifications: only the keys the category defines, minus
`tariffCode`, `supplierName`, `sectors` and the three measures (shown apart).

**Equivalents.** Only approved links to published products. `notes` is never selected. A technical equivalent is a link not marked
`substitute` whose d, D and B do not contradict the product's (a contradicting one is hidden, as the POS does). A `substitute` link is
shown as "Sustituto". Differences: brand, d, D, B and seal/clearance/tolerance/cage/load. With stock first.

**Related.** Same category, without the product and its equivalents, at most 4, featured and with stock first.

## Criteria → checks

| Criterion | Check |
|---|---|
| Gallery with placeholder, name, codes, brand, country flag, price | component test; browser with and without photo |
| d/D/B with diagram, other specifications | component test; integration (no internal keys) |
| Public datasheet only | integration: published → served, draft/other company → 404 |
| Stock per branch + total | unit (allocation), integration with and without cap |
| Stepper, add to cart, sticky bar, WhatsApp; out of stock | component test; browser 375 px |
| Equivalents and related | integration: unapproved, unpublished, notes hidden; order |
| Breadcrumb; cards link here | component test; browser |
| SEO, JSON-LD, real 404 | component test; server HTML and status in the browser check |
