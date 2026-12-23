# Store · Block S2 · Smart search

Stories: HU-WEB-18 (site search) and HU-WEB-05 (equivalences search). Master plan: `docs/plans/store/00-master-plan.md`. Builds on S1 (`docs/plans/store/S1-catalog.md`).

## Acceptance criteria → checks
| Criterion | Check |
|---|---|
| Understands SKU, manufacturer code, name, brand and size (`6205`, `6205-2RS`, `25x52x15`, `25 52 15`, `25*52*15`, decimal point or comma) | domain spec of `parseStoreSearch` + integration variants |
| Codes match with or without dashes and spaces; accents and case ignored | domain spec + integration |
| Results by type: products, equivalents, categories, brands, news and pages | integration + web page spec |
| Autocomplete with photo, code, brand, price, stock; debounced, stale requests cancelled, keyboard, ARIA combobox/listbox; Enter goes to `/buscar?q=` | `rs-search-command` spec, `rs-site-search` spec, preview |
| `/buscar?q=` with SSR, query and page in the URL, `noindex`, loading / empty / error states | web spec + server HTML in preview |
| Empty state helps the buyer continue (WhatsApp prefilled, catalog) | web spec |
| Equivalences of a searched code with their differences (dimensions and brand); with stock first | integration |
| Only published ACTIVE products of the tenant; never cost, supplier, tariff, notes; only approved links | integration (key whitelist, JSON scan, tenant isolation) |
| Unpublished source code: nothing of it is revealed, its published equivalents are shown | integration |
| Parameterised SQL, length limit on `q`, throttled suggest | integration (injection) + DTO |

## API (`apps/api/src/modules/store/search`)
- `GET /store/search?q&page` → `StoreSearchResponse` (products paginated; equivalents, categories, brands and news only on page 1).
- `GET /store/search/suggest?q` → `StoreSuggestResponse` (up to 6 products, 3 equivalents, 3 categories, 3 brands). Throttled tighter than the catalog.
- Visible stock, cap and card mapping are the ones of `StoreProductsService`.
- `q` is at most 80 characters.

## Matching rules
- Text is lowercased and stripped of accents on both sides. Codes are compared without separators.
- A product matches when every word is in its name, brand, category or codes, or its code contains the whole query, or its d × D × B match the typed size (0.05 mm) together with the remaining words.
- `25 52 15` (three numbers alone) is only a size.
- Order: exact code, code prefix, code contains, the rest; then with stock, featured, name.

## Equivalences
- Source codes: exact manufacturer code or SKU; published products also by prefix (`6205` finds `6205-2RS`). Unpublished or inactive sources only by exact code, and only their code as typed is echoed, with no differences.
- Only approved links (`approvedAt`). `substitute` links are labelled "Sustituto". A link that is not a substitute but whose measures differ is not shown (same rule as the point of sale).
- Differences: brand, d, D, B, from public data.

## Web and UI
- `libs/ui`: `rs-search-bar` gains the combobox ARIA attributes; new `rs-search-command` composes it with a listbox.
- `apps/web`: `layout/site-search` (debounce, cancel, navigation) used by the Home hero and `/buscar`; `pages/search`; the header search icons open `/buscar`.
- `SeoService` gains `noindex`.

## Data
Migration `20261223100000_store_search`: three trigram GIN indexes on the normalised product name, manufacturer code and SKU. The expressions must stay identical to those in `store-search.sql.ts`, or Postgres stops using them.

Measured with 20,000 extra products on the development machine (shared, so timings are noisy): the text lookup went from about 330 ms to a few ms. Whole suggest requests: `skf 6205` 202 ms, `6205-2rs` 227 ms, `6205` 507 ms, `rodamiento` 626 ms, `25x52x15` 684 ms, and `62` (two characters, no trigram possible) 1.6 s, so suggestions start at three characters.

## Out of scope
Product page (S3), cart (S4), AI assistant (phase 2), vehicle search.
