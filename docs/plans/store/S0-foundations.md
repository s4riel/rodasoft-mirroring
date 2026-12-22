# Store · Block S0 · Foundations

> **Update 21 Dec 2026:** the store is dark only. The theme toggle, `ThemeService` and the `theme` cookie were removed; `index.html` fixes `data-theme="dark"`. The theme rows below are kept as history.

Master plan: `docs/plans/store/00-master-plan.md` (Spanish). Backlog: `docs/backlog/store.md` (S0 row). No story ID: it is the base for S1 (catalog) and every later block. No catalog page, search, cart, checkout or 3D here.

## Acceptance criteria → checks
| Criterion | Check |
|---|---|
| Dark is the default theme; a `theme` cookie (`light`/`dark`) wins; an invalid value falls back to dark | unit: `ThemeService` |
| `data-theme` is set on `<html>` on the server and in the browser before first paint (no flash); `index.html` no longer hard-codes it | unit + preview: reload in both themes |
| `toggle()` flips the theme and persists the cookie (`Path=/; Max-Age=1y; SameSite=Lax`) | unit |
| The header has a "Cambiar tema" button (desktop and drawer) | spec + preview |
| Every route sets title, description, canonical and Open Graph through `SeoService`; JSON-LD can be injected and replaced, and is escaped (`<` → `\u003c`) | unit: `SeoService`, route spec |
| `StoreApiClient` sends `X-Company` (brand) on server and browser, and SSR responses are reused by hydration (no second fetch) | unit + preview network |
| `GET /store/ping` and `GET /store/categories` work without a token, are throttled, and resolve the company by host or `X-Company` | integration: `StoreCatalogController` |
| `/store/categories` returns only public fields (id, name, slug-less parent, icon, product count of published products); never costs | integration |
| Unknown company → 404 `COMPANY_NOT_FOUND` (existing behaviour of `CompaniesService`) | integration |
| `Product` has `slug` (unique per company), `seoTitle`, `seoDescription`, `isPublished=false`, `featured=false`; existing rows get a slug | migration applied to a dev DB + integration |
| New products receive a slug on creation; it never collides inside a company | unit: `productSlug`; existing product-commands specs |
| Trigram indexes on `sku`, `manufacturer_code` and `name` exist | already created by `20261214180000_trigram_search_indexes` (checked, nothing to add) |
| Some seed products are published | seed run |
| `rs-glass-panel` renders with tokens only and falls back to an opaque surface without `backdrop-filter` | spec + preview |

## Model
Migration `20261219120000_store_product_publication` on `products`:
- `slug text` (nullable at the type level so ERP drafts need no slug; every created or backfilled product has one), `seo_title text`, `seo_description text`, `is_published boolean not null default false`, `featured boolean not null default false`.
- Backfill: `slug = <slugified name + sku>`. Accents are removed with `translate()` (no `unaccent` extension needed). Repeats inside a company get the last 8 characters of the id appended and an empty slug becomes `producto-<id>`, so the unique index cannot fail. Rows with a slug already are left alone.
- `@@unique([companyId, slug])` (several NULLs are allowed by Postgres) and `@@index([companyId, isPublished, featured])`.
- `pg_trgm` and the three trigram indexes already exist (`products_sku_trgm_idx`, `products_manufacturer_code_trgm_idx`, `products_name_trgm_idx`); the migration repeats `CREATE EXTENSION IF NOT EXISTS pg_trgm` only as a guard.
- Publishing rule (checked in S1, documented here): a product can be published only with `status = ACTIVE` and a slug. The public API also filters `status = ACTIVE`, so deactivating a product hides it at once.

## Domain (`libs/domain`)
- `store.ts`: `slugify(text)`, `productSlug(name, sku)` and the public contracts: `StoreCategory { id; name; parentId; icon; productCount }`, `StorePing { status: 'ok'; company: string; brand: BrandMode }`. Prices and stock DTOs come with S1. Unit-tested.

## API — `apps/api/src/modules/store/`
- `StoreModule` (registered in `app.module.ts`), `StoreCatalogController` (`@Controller('store')`, `@Public()`, `@Throttle` 120/min per IP, tag `store`).
- Tenant: the CLS middleware already sets `companySlug` from `X-Company`, then the host, then `?company=`. For `@Public()` routes `TenantGuard` returns early, so the store has its own `StoreTenantService.resolve()`: reads `companySlug` (default `rodalaser`, like the Google guard), maps it with `CompaniesService.idBySlug` (cached) and sets `companyId` in CLS. Everything after that goes through `prisma.tenant`.
- `GET /store/ping` → `StorePing`.
- `GET /store/categories` → active categories that have at least one published, ACTIVE product (directly or through a child), with that count. Select lists are explicit: no `cost`, no supplier, no tariff/SIN fields.
- `Cache-Control: public, max-age=60` and `Vary: Host, X-Forwarded-Host, X-Company` on both. Throttle 600/min per IP (the SSR of all visitors shares the web server's address). In production a request that names no company is a 404 (the `rodalaser` default is for bare `localhost` in development only).
- Product create paths (`product-commands.service.ts`, two `tx.product.create`) set `slug: productSlug(name, sku)`.

## Web (`apps/web`)
- `core/theme.service.ts`: `theme` signal (`'dark' | 'light'`); resolves from the `theme` cookie of the SSR request (`REQUEST` headers) or `document.cookie`; default `dark`; writes `data-theme` on `<html>` in the constructor (server and browser); `toggle()` / `set()` persist the cookie. Mirrors `BrandService`.
- `core/seo.service.ts`: `set({ title, description, path, image?, type? })` → `Title`, `meta description`, `link[rel=canonical]`, `og:title|description|url|type|site_name|locale|image`, `twitter:card`; `setJsonLd(id, data)` replaces a `<script type="application/ld+json" data-rs="id">` in `<head>`, escaping `<`; `clearJsonLd(id)`. Site origin comes from `SITE_URL` (token, default `https://rodalaser.com`; the SSR request origin is used when available).
- `core/seo.routes.ts`: a `Route.data.seo` entry per route (`description`) and an `initSeo()` router listener (`provideAppInitializer`) that calls `SeoService.set` on every `NavigationEnd` from the deepest route's `title` and `data`. Home also injects `Organization` JSON-LD.
- `data-access/store-api.client.ts`: `StoreApiClient` over `HttpClient`: `get<T>(path, params?)`, base URL from `STORE_API_URL` (token; server: `process.env.API_URL` or `http://localhost:3000/api/v1`; browser: its own origin + `/api/v1`, proxied). The company is chosen by the API from the host: the browser keeps the host through the proxy and the SSR call forwards the request host as `X-Forwarded-Host` (company slugs differ between environments, so the brand is not used). `provideHttpClient(withFetch(), withInterceptors([…]))` + `withHttpTransferCacheOptions({ includeRequestsWithAuthHeaders: false, includePostRequests: false })` so server responses are replayed in the browser. `StoreApiClient.categories()` and `ping()` as the first typed calls.
- `app.config.ts` provides the tokens; `app.config.server.ts` overrides `STORE_API_URL`.
- `index.html`: remove `data-theme="light"`; add `<meta name="color-scheme" content="dark light">`.
- `layout/site-header`: a round icon button (sun/moon) `aria-label="Cambiar tema"`, `aria-pressed` for dark, in the tools area (tablet and up) and in the drawer for phones. Needs `sun` and `moon` icons in `libs/ui` `icons.ts` if missing.
- `styles.scss`: page background/text from tokens already; remove the hard-coded dark hex in `home.page.ts` (`#a1a1a6`) in favour of a token.

## `libs/ui`
- `_tokens.scss`: new tokens, defined in `:root` (light) and `[data-theme='dark']`:
  - Glass: `--glass-bg`, `--glass-bg-strong`, `--glass-border`, `--glass-blur`, `--glass-highlight`, `--glass-shadow`, `--glass-fallback-bg` (opaque, used without `backdrop-filter`).
  - Glow: `--glow-accent`, `--glow-accent-soft`.
  - Depth: `--elevation-3d-1/2/3` (stacked shadows, stronger in dark), `--perspective-3d`.
  - Motion: `--motion-fast/base` already exist; add `--motion-slow`, `--motion-spring` (an `linear()`-free cubic-bezier overshoot), `--ease-in-out`, `--motion-press-scale`. A `prefers-reduced-motion` block sets durations to 0.01 ms.
- `rs-glass-panel` (`libs/ui/src/lib/glass-panel/`): inputs `elevation: 1|2|3` (default 2), `padding: 'none'|'sm'|'md'|'lg'`, `interactive` (hover lift + glow, CSS only), `as`-less (a plain host `div`-like with `display:block`). Content projected. `@supports not (backdrop-filter: blur(1px))` and `@media (prefers-reduced-transparency: reduce)` switch to `--glass-fallback-bg`. Specular highlight is a `::before` gradient with `--glass-highlight`. Exported from `index.ts`; documented in `docs/ui-library.md` (token table + component row); shown in the ERP `/design-system` showcase only if a section exists for "Store" (otherwise not added).

## Verification
- `pnpm nx affected -t lint typecheck test`.
- Migration applied to my own dev DB `rodasoft_store_s0` (`prisma migrate deploy`), seed run, then API booted with the node `--env-file` recipe on port 3100 and `GET /api/v1/store/ping|categories` called with and without `X-Company`.
- Integration spec for the store controller with `TEST_DB_NAME=rodasoft_test_store_s0 pnpm test:int api store`.
- Web in the preview on port 4301: dark by default, toggle, reload with no flash (check the server HTML has `data-theme`), phone at 375 px.
- Agents `ui-checker` and `reviewer` on the diff.

## Out of scope
Catalog pages, product DTOs with prices and stock, search, cart, checkout, 3D bearing, publish toggle in the ERP (S1), `StoreCatalogController` product routes (S1).
