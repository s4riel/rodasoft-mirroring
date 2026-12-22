# Plan: Tienda web Rodalaser — sitio enfocado en vender

## Context
`apps/web` es hoy un esqueleto: Angular 20 SSR (zoneless, hidratación incremental, multi-marca por host). Solo la Home tiene contenido (un rodamiento SVG de relleno). Las otras 7 rutas muestran "En construcción" (`pages/section/section.page.ts`). No hay API pública: todo el API exige JWT y solo auth, health y tenancy son `@Public()`. No hay catálogo público, carrito, pedidos web ni SEO técnico. Tampoco hay historias HU-TIE / HU-WEB escritas.

El objetivo es una **tienda real de repuestos** (rodamientos, automotriz, minería, industria) que lleve al cliente directo a comprar, no un sitio informativo. Estilo del mockup: **dark "liquid glass"**, rodamiento 3D, microinteracciones y rojo Rodalaser como acento.

**Decisiones tomadas con el usuario:**
- Checkout v1: pedido con pago por **QR bancario o transferencia con comprobante**. El pedido entra al ERP, donde se confirma y factura. La tarjeta queda para después.
- Estilo: **dark liquid glass**, solo modo oscuro (decisión del 21 dic 2026: sin interruptor a modo claro).
- La barra "Describe tu misión técnica" será una **búsqueda inteligente**: código, medida (`6205`, `25x52x15`), marca, equivalencias. Un asistente con IA queda para una fase posterior.
- **Precios y stock públicos**, sin iniciar sesión.

## 1. Arquitectura de información y navegación
Principio: cualquier página está a **un clic de buscar** y a **dos clics de "Agregar al carrito"**.

```
/                         Home de venta
/productos                Catálogo (filtros: categoría, marca, sector, medida d/D/B, stock)
/productos/:categoria     Catálogo filtrado (URL indexable)
/p/:slug                  Ficha de producto
/buscar?q=                Resultados de búsqueda
/marcas, /marcas/:slug    Marca → su catálogo
/sectores/:slug           Minería, Automotriz, Agro, Industria → catálogo + propuesta
/carrito                  Carrito (CSR)
/checkout                 Checkout en una página, 3 pasos (CSR)
/pedido/:code             Confirmación y estado del pedido (enlace con token)
/contacto                 Sucursales con mapa, WhatsApp
/nosotros, /novedades     Pasan al footer (no compiten con la venta)
```

- **Header (glass, fijo):** logo · buscador central (la barra del mockup) · Catálogo (mega menú por categoría y sector) · Marcas · Sectores · Ofertas · ícono de carrito con contador y mini-carrito en drawer · selector de tema.
- **Móvil, barra inferior:** Inicio · Buscar · Catálogo · Carrito · WhatsApp. Un botón flotante de WhatsApp lleva un mensaje prellenado con el producto que se está viendo.
- **Embudo:** Búsqueda / Sector / Home → Catálogo → Ficha → Carrito → Checkout → Confirmación (con número PED y WhatsApp). En cada paso hay un botón principal en rojo.

## 2. Sistema visual: dark liquid glass + 3D
- **Tokens** (`libs/ui/src/styles/_tokens.scss`, completar el bloque `[data-theme='dark']` de la línea ~293): `--glass-bg`, `--glass-border`, `--glass-blur`, `--glass-highlight`, `--glow-accent`, `--elevation-3d-*`, `--motion-*` (duraciones y curvas). Sin valores hex sueltos.
- **Tema:** solo oscuro. `index.html` fija `data-theme="dark"` en `<html>`, sin cookie ni interruptor (el `ThemeService` inicial se retiró el 21 dic 2026).
- **Componentes nuevos en `libs/ui`** (archivos `.ts`/`.html`/`.scss`/`.spec.ts` separados, prefijo `rs-`):
  - `glass-panel`
  - `search-command`: barra con autocompletado, resultados con precio y stock, navegable con teclado
  - `product-card`: tarjeta con inclinación 3D al pasar el cursor, más "Agregar"
  - `proposal-card`: tarjeta de sector del mockup
  - `mini-cart`
  - `checkout-stepper`
  - `stock-badge`

  Antes de crear, reutilizar lo que ya existe: `product-thumb`, `category-card`, `filter-panel`, `filter-chip`, `price-range`, `qty-stepper`, `image-viewer`, `bearing-diagram`, `branch-stock-table`, `breadcrumb`, `pagination`, `drawer`, `empty-state`, `qr-code`, `button`, `icon`.
- **3D:**
  - `three` (the scroll explode uses a plain scroll listener; GSAP was dropped, its ScrollTrigger keeps a permanent rAF loop). El rodamiento es un `.glb` comprimido con Draco (<300 KB) que se despieza al hacer scroll.
  - Se carga solo en el navegador con `@defer (on viewport)` y `afterNextRender`. El SVG actual (`pages/home/bearing-hero.component.ts`) queda como respaldo en SSR y con `prefers-reduced-motion`.
  - Mientras carga, el LCP lo pone el texto del hero, no el canvas.
- **Microinteracciones** (todas en CSS, sin inputs de estado):
  - inclinación con variables CSS ligadas al puntero
  - "volar al carrito" con View Transitions API
  - rebote del contador del carrito
  - brillo en el foco del buscador
  - skeletons al cargar

  Todo respeta `prefers-reduced-motion`.

## 3. Arquitectura técnica
**Frontend (`apps/web/src/app`), carpetas por feature:**
```
core/        brand.service, seo.service (Meta, canonical, OG, JSON-LD), api config
data-access/ store-api.client.ts (HttpClient + TransferState para no repetir llamadas al hidratar)
features/
  home/ catalog/ product/ search/ cart/ checkout/ order-status/ brands/ sectors/ contact/
  cart/cart.store.ts      NgRx SignalStore, persistido en localStorage, con precios revalidados contra el API
layout/      site-header (mega menú + buscador), site-footer, mobile-bar
```
- Las páginas son contenedores delgados. La presentación va en `libs/ui` y la lógica en stores o servicios.
- Los DTO públicos se comparten en `libs/domain` (o en un subpath `store`) y los usan el API y la web.
- `app.routes.server.ts`: catálogo, ficha, marcas y sectores en SSR; carrito, checkout y pedido en CSR.

**Backend: nuevo módulo `apps/api/src/modules/store`:**
- `StoreCatalogController` (`@Public()`): `GET /store/products`, `/store/products/:slug`, `/store/categories`, `/store/brands`, `/store/sectors`, `/store/search/suggest`.
  - DTO de solo lectura con campos públicos: nunca costos ni datos internos.
  - El tenant se resuelve por el host o la marca.
  - Rate limiting con throttler.
- **Búsqueda:**
  - `pg_trgm` + full-text sobre `sku`, `manufacturerCode`, nombre y marca.
  - Un parser de medidas (`25x52x15` → `ProductDimension` d/D/B).
  - Coincidencia por `Equivalence`, que muestra el sustituto con stock.
- `StoreOrdersController` (`@Public()` + `Idempotency-Key`): `POST /store/orders`, `GET /store/orders/:code?token=`, `POST /store/orders/:code/payment-proof`. El comprobante usa el módulo de uploads existente.
  - **Reusar `SalesOrder`**: agregar `WEB` al enum `SaleOrigin`. El pedido queda pendiente de pago y la reserva de stock pasa por `stock-reservation.service.ts`.
  - El cliente invitado se crea o enlaza en `Customer` por documento o teléfono.
  - Los cambios de estado van solo por `libs/domain/src/lib/state-machine.ts` con `AuditService`. Se notifica a ventas con `OutboxService.publish(…, { tx })`.
  - Dinero con `Decimal`.
- **Prisma (migración):** en `Product` agregar `slug` (único por tenant), `seoTitle`, `seoDescription`, `isPublished` y `featured`. Índices trigram.
- **ERP:**
  - Filtro "Pedidos web" en la lista de pedidos de venta, con la acción "Confirmar pago", que pasa al flujo actual de factura SIAT.
  - Mostrar el widget de pedidos web del dashboard de reportes, que hoy está oculto hasta HU-TIE.

## 4. Plan por secciones (cada una = 1 o más historias HU-TIE, en este orden)
Primero se escribe `docs/backlog/store.md` con las historias y sus criterios de aceptación. Cada bloque sigue el flujo de siempre: `/story-plan` aquí, construcción en una sesión en worktree, commit y MR aquí.

| # | Sección | Entrega |
|---|---|---|
| S0 | Fundaciones | Tokens dark/glass, tema oscuro fijo, SeoService, cliente del API, esqueleto del módulo `store`, migración de `Product` (slug, SEO, publicado) |
| S1 | Catálogo | API pública de catálogo, página `/productos` con filtros en la URL, `product-card`, paginación, estados (cargando / vacío / error) |
| S2 | Búsqueda inteligente | `search-command` en el header y el hero, autocompletado, parser de medidas, equivalencias, página `/buscar` |
| S3 | Ficha de producto | Galería, precio, stock por sucursal, cantidad, botón fijo "Agregar al carrito", especificaciones, equivalencias, ficha técnica, relacionados, JSON-LD `Product`/`Offer` |
| S4 | Carrito | SignalStore persistido, mini-carrito en drawer, página `/carrito`, revalidación de precio y stock, animación "volar al carrito" |
| S5 | Checkout y pedido | Checkout en 3 pasos (datos y NIT/CI → retiro en sucursal o envío → QR o transferencia con comprobante), `POST /store/orders` idempotente, confirmación con número PED, WhatsApp, bandeja de pedidos web en el ERP |
| S6 | Home de venta + 3D | Hero glass con rodamiento 3D y buscador, chips rápidos, tarjetas de propuesta por sector, más vendidos y ofertas, franja de marcas, widget "Busca por medida", confianza (sucursales, envíos, factura SIAT) |
| S7 | SEO y rendimiento | `sitemap.xml` dinámico desde el API, `robots.txt`, canonical, Open Graph, JSON-LD `Organization`/`LocalBusiness`/`BreadcrumbList`, imágenes AVIF/WebP con `NgOptimizedImage`, presupuesto de Core Web Vitals |
| S8 | Páginas de apoyo | Marcas, Sectores (aterrizajes SEO con catálogo), Contacto con mapa de sucursales, Nosotros y Novedades en el footer |
| Luego | Fase 2 | Cuenta de cliente con historial, seguimiento de pedido, pasarela con tarjeta, compatibilidad vehicular (marca, modelo, año), asistente con IA en la barra, web de la 2.ª empresa (`data-brand`) |

## 5. SEO (resumen)
- SSR con contenido real. URLs limpias con slug y una sola URL canónica por filtro principal.
- `title` y `description` únicos por producto, categoría y marca, en español de Bolivia, con palabras clave del tipo "rodamiento 6205 SKF precio Bolivia".
- Datos estructurados (Product, Offer con `availability`, LocalBusiness por sucursal).
- Enlaces internos entre sector, categoría, producto y equivalencias.

## Archivos críticos
- `apps/web/src/app/app.routes.ts`, `app.routes.server.ts`, `src/index.html`, `layout/site-header.component.*`, `pages/home/*`
- `libs/ui/src/styles/_tokens.scss`, `libs/ui/src/lib/*` (componentes nuevos)
- `apps/api/src/modules/store/*` (nuevo), `apps/api/prisma/schema.prisma` (`Product` y el enum `SaleOrigin`)
- Para reusar: `inventory/stock-reservation.service.ts`, `stock-queries.service.ts`, `sales/orders`, el módulo de uploads, `OutboxService`, `AuditService`, `libs/domain` (Decimal, state-machine)

## Verificación
- En cada sección: `pnpm nx affected -t lint typecheck test` sin errores, más el agente `ui-checker` (y `stock-auditor` en S4 y S5).
- E2E con Playwright, flujo "store checkout": buscar `6205` → ficha → agregar → checkout con QR → pedido `PED-…` visible en el ERP como pedido web → confirmar pago.
- Vista previa en el navegador: modo oscuro y claro, móvil de 375 px, `prefers-reduced-motion`, 3D cargando solo en el navegador.
- Lighthouse en la Home y en una ficha: LCP < 2,5 s, CLS < 0,1, SEO ≥ 95, accesibilidad ≥ 95. Validar el JSON-LD con Rich Results Test.
