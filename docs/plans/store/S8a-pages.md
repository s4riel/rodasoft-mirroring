# Store · Block S8a · Supporting pages and site content

Stories: HU-WEB-13 (Nosotros), HU-WEB-14 (branches map), HU-WEB-15 (Contacto), HU-WEB-16 (Novedades), HU-WEB-17 (policies) and HU-TIE-04 (ERP content editor). Brands (HU-WEB-06) and sectors (HU-WEB-07) need the catalog and are a later block.

## HU-TIE-04 · Acceptance criteria (defined here, to confirm with the client)

- A user with `store.content.manage` manages, from the ERP (`/store/content`), banners, news and the web details of the branches; without the permission the screen and the API are refused (403).
- **Banners:** title, subtitle, image (JPG/PNG/WebP, 5 MB), internal or `https` link with its label, placement (Inicio, Novedades, Nosotros), order, published switch and optional start/end date. Only published banners inside their date window are public.
- **News:** title, URL slug (from the title, unique per company), summary, body, image, optional YouTube video, published switch. A draft is never public; the first publication sets the publication date.
- **Branches:** show on the web, address, phone, coordinates (both or none), WhatsApp and opening hours. Name, SIN code and status stay in Configuración → Sucursales.
- Every create, change and delete is audited.
- The body is plain text with `## ` headings and `- ` lists. No HTML is stored or rendered, so nothing needs sanitizing at render time.
- Contact messages of the web are listed (read only), so one is not lost if the e-mail fails.

## Web acceptance → design

| Story     | Page                             | Notes                                                                                                                                                                                                                                                         |
| --------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HU-WEB-13 | `/nosotros`                      | Scroll story (who we are, mission, vision, how we import, team, branches). Optional background video (none yet: CSS scene). Reveal motion off with `prefers-reduced-motion`; the content is visible without JavaScript                                        |
| HU-WEB-14 | `/contacto#sucursales`           | Self-made map (`rs-branch-map`): Bolivia silhouette with Cochabamba, plus the branches' relative positions when they have coordinates. No map service, no key. "Cómo llegar" opens Google Maps directions as a plain link. `LocalBusiness` JSON-LD per branch |
| HU-WEB-15 | `/contacto`                      | Form + WhatsApp button                                                                                                                                                                                                                                        |
| HU-WEB-16 | `/novedades`, `/novedades/:slug` | List, article, video (loads only on click, `youtube-nocookie`), 404 status for an unknown slug                                                                                                                                                                |
| HU-WEB-17 | `/politicas`                     | Purchase, shipping and privacy drafts with anchors, marked as pending client review                                                                                                                                                                           |

The master plan puts branches and contact on the same page, so there is no separate `/sucursales`.

## Data model (migration `20261222130000_store_site_content`)

- `store_banners`: `placement` (`HOME`/`NEWS`/`ABOUT`), `title`, `subtitle?`, `image_file?`, `link_url?`, `link_label?`, `sort_order`, `is_published`, `starts_at?`, `ends_at?`.
- `store_news_posts`: `slug` (unique per company), `title`, `summary`, `body`, `image_file?`, `video_url?`, `is_published`, `published_at?`.
- `store_branch_profiles` (1:1 with `branches`): `is_visible` (default true), `whatsapp?`, `opening_hours?`. A branch without a profile is visible. Address, phone and coordinates stay on `branches`.
- `store_contact_messages`: `name`, `email?`, `phone?`, `message`, `created_at`.

All four are tenant models. A separate profile table keeps `branches` untouched for the other store blocks.

## API — new module `apps/api/src/modules/site-content`

Public (`@Public()` + `StoreTenantGuard`, own throttle):

- `GET /store/content/branches` — active and visible branches.
- `GET /store/content/banners?placement=`
- `GET /store/content/news` (latest 50, no body) and `/news/:slug`.
- `GET /store/content/images/:file` — only files this module uploaded (`web-…`).
- `POST /store/contact` → 202. 5 per minute per IP. Honeypot field `website`: when filled, answers 202 and stores nothing. Needs name, message and an e-mail or a phone. Saves the message and publishes `store.contact-message` in the same transaction; the worker mails it to the company's e-mail (Configuración → Empresa). Without one it only logs a warning.

ERP (`store.content.manage`, audited): `/web-content/{banners,news}` CRUD, `/web-content/images` upload, `/web-content/branches` (list, `PUT :branchId`), `/web-content/messages`.

Contracts and pure rules (`parseContent`, `youtubeId`, `isSafeLink`) live in `libs/domain/src/lib/site-content.ts`.

## Web

- `data-access/site-content.api.ts`, pages `about`, `contact`, `news` (list and article), `policies`.
- `core/site-placeholders.ts`: every unconfirmed text and number in one place.
- `libs/ui`: `rs-branch-map`, `rsReveal` (scroll reveal), `rs-content-blocks` (renders the parsed body). Reused: `rs-glass-panel`, `rs-button`, `rs-field`, `rsInput`, `rs-icon`, `rs-empty-state`.

## ERP

`features/store-content`: one page with tabs Banners, Novedades, Sucursales and Mensajes, at `/store/content`, guarded by the permission.

## Tests

Domain unit (parser, video id, link rule); API integration (tenant isolation, drafts hidden, date window, honeypot, outbox row, image name rule, audit); web specs (pages, JSON-LD, form); UI specs; ERP page specs; worker mail case.

## Risks

- The Prisma client lives in the `node_modules` shared by all worktrees. This block uses its own copy in the worktree (`node_modules/@prisma/client`, not committed).
- Shared files (`schema.prisma`, `app.module.ts`, outbox types, `queues.ts`, ERP routes) are also touched by S1/S5a: only additive lines.
- The throttle counts the proxy's forwarded IP; production needs `trust proxy` behind Caddy (already set).
- Real branch data, WhatsApp number, video, team, import steps and policy texts are pending from the client.
