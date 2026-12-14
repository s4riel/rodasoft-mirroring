# Plan: Responsive en Rodasoft (libs/ui + ERP + web)

## Contexto
El ERP y `libs/ui` se diseñaron solo para escritorio. Hoy:
- No hay tokens de breakpoints ni mixins. Hay 36 `@media` sueltos en `apps/erp` con valores mezclados (64rem, 48rem, 40rem, 1024px, 1100px, 860px, 760px, 480px) y 3 en `libs/ui` (900px ×2, 640px).
- El shell (`apps/erp/src/app/layout/shell.component.ts:46-49`) es un grid fijo `var(--sidebar-width) minmax(0,1fr)` (248px). El sidebar no tiene modo colapsado ni off-canvas, y no hay hamburguesa.
- `rs-header` mide 72px fijos y la búsqueda nunca colapsa. `rs-product-table` tiene un grid fijo de unos 1100px sin scroll. `rs-tabs`/`rs-sub-nav` usan `nowrap` sin overflow. Los modales se encogen pero no pasan a pantalla completa, y su footer no se apila.
- La tipografía va en px fijos (h1 40, display-xl 56). El padding de contenido es de 32px fijos.
- POS (`features/sales/pos/pos.page.scss`): panel de venta de `width: 460px` y `100vh`, sin `@media`.
- apps/web: un solo breakpoint (960px) que oculta el nav sin dar alternativa.
- Playwright solo corre Desktop Chrome a 1440×1080.

**Objetivo (decidido con el usuario):** ERP usable en **desktop, tablet y móvil**; alcance = **libs/ui + shell ERP + todas las pantallas del ERP + tienda/sitio web**. `libs/ui` sigue siendo la fuente de verdad (sin Figma).

## Principios de diseño
1. **Mobile-first en lo nuevo, sin regresión en desktop.** Los estilos base sirven para móvil y `@include up(...)` añade lo de escritorio. Al migrar el código existente, se permite `down(...)` para no reescribir todo.
2. **Una sola escala de breakpoints** (SCSS + TS con los mismos valores):

   | Nombre | min-width | Dispositivo objetivo |
   |---|---|---|
   | `sm` | 640px | móvil grande / landscape |
   | `md` | 768px | tablet vertical |
   | `lg` | 1024px | tablet horizontal / laptop chica |
   | `xl` | 1280px | desktop |
   | `2xl` | 1536px | desktop ancho |

   Equivalencias al migrar: `40rem`→`sm`, `48rem`/`760px`→`md`, `64rem`/`860px`/`900px`/`1024px`→`lg`, `1100px`→`xl`, `480px`→`sm`.
3. **El contenido manda, no el dispositivo.** Para componentes que viven en contenedores de ancho variable (cards, form-aside, kpi) se usan *container queries* (`container-type: inline-size`). Para el layout de página se usan media queries.
4. **Táctil:** objetivos de al menos 44px con `@media (pointer: coarse)` (`--size-control-md` ya mide 44). Nada depende solo de hover: los tooltips deben tener equivalente.
5. **Sin scroll horizontal de página.** Solo se permite dentro de tablas o kanban, con una sombra o fade que indique que hay más contenido.
6. **Acción primaria siempre alcanzable** en móvil: barra de acciones inferior fija en formularios y POS.
7. Tokens solamente, nada de px sueltos (regla de `docs/ui-library.md`). Los textos visibles en español (Bolivia); el código y los comentarios en inglés.

## Fase 0: Fundaciones (libs/ui/styles + TS)
- **Nuevo `libs/ui/src/styles/_breakpoints.scss`:** mapa `$breakpoints` y mixins `up($bp)`, `down($bp)`, `between($a,$b)`, `touch()` (pointer: coarse) y `container-up($size)`. Se reenvía desde `rodasoft-ui.scss` para que las apps hagan `@use 'rodasoft-ui' as rs;` → `@include rs.up(lg)`. Hay que comprobar cómo resuelven las apps el import de SCSS (`stylePreprocessorOptions.includePaths` en `project.json`) y que los componentes de `libs/ui` lo puedan `@use`.
- **`_tokens.scss`:**
  - nuevos tokens `--header-height` (56 móvil / 72 desde `lg`), `--sidebar-width-rail: 72px`, `--space-page` (16 → 24 en `md` → 32 en `xl`), `--size-touch: 44px` y `--z-*` para el drawer de navegación y el scrim, si no existen;
  - tipografía fluida con `clamp()` para `display-hero`, `stat-xl`, `display-xl`, `h1` y `h2`, manteniendo exactamente el valor actual a ≥1280px. body, label y mono no cambian;
  - `--size-filter` pasa a `min(100%, 180px)` o similar; en móvil los filtros van al panel de filtros (ver Fase 1).
- **Nuevo `BreakpointService`** en `libs/ui/src/lib/layout/breakpoint.service.ts`:
  - expone signals `isMobile` (<md), `isTablet` (md–lg), `isDesktop` (≥lg) y `up(bp)`, usando `matchMedia` con las mismas constantes exportadas en `breakpoints.ts`;
  - es SSR-safe (`isPlatformBrowser`, con desktop por defecto en el servidor) porque apps/web es SSR;
  - se exporta en `libs/ui/src/index.ts` y lleva spec.
- **Utilidades de layout en `_base.scss`:**
  - `.rs-page` (padding `--space-page`);
  - `.rs-grid-auto` (auto-fit con minmax por variable);
  - `.rs-form-grid` con `data-cols="2|3"`: 1 columna en móvil, 2 desde `md` y 3 desde `xl`.

## Fase 1: Componentes de libs/ui
Cada cambio lleva spec y demo en `/design-system`. Componentes, en orden de impacto:

| Componente | Comportamiento responsive |
|---|---|
| `sidebar` | Nuevo input `mode: 'expanded' \| 'rail' \| 'overlay'`. `rail` muestra solo íconos (72px) con tooltip y label en `aria-label`. `overlay` es off-canvas con scrim, focus trap y cierre con Esc, scrim o navegación; usa la misma mecánica que `rs-drawer` si se puede reutilizar. Output `closed`. |
| `header` | Botón hamburguesa (output `menuToggle`, visible por debajo de `lg`). En móvil, la búsqueda colapsa a ícono y abre un overlay de búsqueda a todo el ancho, y el selector de sucursal pasa al menú de usuario. Altura `--header-height`. Se elimina el `@media 900px` actual en favor de los mixins. |
| `doc-table` | Nuevo input `mobileLayout: 'cards' \| 'scroll'` (por defecto `cards`). Metadata de columna: `primary` (título de la card), `secondary` (subtítulo) y `hideBelow: 'md' \| 'lg'`. Por debajo de `md` en modo `cards`, cada fila se muestra como card: título, hasta 3 pares label/valor y estado; `row-action` arriba a la derecha y la fila entera es clickeable. En modo `scroll`, primera columna sticky y sombra al borde. Antes de diseñar el API hay que ver cómo define columnas hoy (`doc-table.component.ts`). |
| `tree-table`, `entry-grid` | Scroll horizontal con primera columna sticky e indicador de overflow. En `entry-grid` (asientos), en móvil se edita cada línea en un `rs-drawer` y la grilla queda en solo lectura. |
| `product-table` | Envolver en `.scroll` y añadir variante card en móvil (thumb + nombre + SKU + stock + precio). |
| `modal` | Por debajo de `md`, pantalla completa (`100dvh`) con header y footer sticky; los botones del footer se apilan al 100% de ancho con la primaria abajo. Respeta `safe-area-inset-bottom`. |
| `drawer` | Ya es `min(100%, …)`. Añadir safe-area y padding con `--space-page`. |
| `page-header` | Por debajo de `md`, la acción primaria queda visible y las secundarias pasan a un menú de overflow (`rs-row-menu` con ícono ⋯). El título usa tipografía fluida. |
| `filter-bar-products` y barras de filtros | En móvil: búsqueda al 100% más un botón «Filtros (n)» que abre un `rs-drawer` con los filtros; los filtros activos se muestran como `rs-filter-chip`. Patrón reutilizable: nuevo `rs-filter-panel` en libs/ui. |
| `tabs`, `sub-nav` | Scroll horizontal con `scroll-snap`, fade en los bordes y la pestaña activa llevada a la vista con `scrollIntoView` al cambiar de ruta. |
| `pagination` | Modo compacto por debajo de `md`: ‹ «3 de 12» ›. |
| `context-bar` | Campo al 100% de ancho en móvil, en lugar de 320px fijos. |
| `split-pane` | Por debajo de `lg`, patrón lista → detalle: un panel a la vez, con botón «Volver». Se elimina el 900px. |
| `kanban` | Columnas al 85vw con `scroll-snap` en móvil. |
| `kpi-card` | Container query: en contenedor chico se reduce el tamaño del valor (`stat`). |
| `date-range-picker` | En móvil, se muestra como bottom sheet o pantalla completa. |
| `row-menu`, `tooltip` | `row-menu` con `max-width: calc(100vw - …)`; en touch, el tooltip se abre al tocar. |
| `category-card`, `request-card` | Ancho fluido en lugar de 264px fijos. |

**Componentes nuevos** (con ts/html/scss/spec separados, como manda CLAUDE.md):
- `rs-action-bar`: barra inferior sticky para la acción primaria en formularios móviles (con safe-area).
- `rs-form-layout`: main + aside. En desktop el aside es sticky a la derecha (`--size-form-aside`). En móvil el aside se convierte en un resumen colapsable arriba y la acción va a `rs-action-bar`. Reemplaza los grids ad-hoc tipo `order-form.page.scss:5-15` y `product-wizard.page.scss:7`.
- `rs-filter-panel` (ver arriba).

## Fase 2: Shell del ERP
`apps/erp/src/app/layout/shell.component.ts`:

| Ancho | Sidebar | Notas |
|---|---|---|
| ≥ `xl` | `expanded` (248) | Toggle para colapsar a rail, persistido en `localStorage`. |
| `lg`–`xl` | `rail` (72) | Se expande al pedirlo. |
| < `lg` | `overlay` | Hamburguesa en el header. |

- El grid usa `--sidebar-width` o `--sidebar-width-rail` según el modo, y `.content` usa `--space-page`.
- Usar `100dvh` en lugar de `100vh` y respetar las safe-areas.
- Al cambiar de ruta en modo `overlay` se cierra el menú y el foco vuelve al botón.
- Auth layout (`features/auth/auth-layout.component.ts:25,38`): migrar a mixins; en móvil, una columna con la ilustración oculta.

## Fase 3: Pantallas del ERP, módulo por módulo
Orden: **ventas (incluye POS) → inventario → CRM → facturación → compras → contabilidad → configuración → home**. 139 páginas, 98 modales.

Pasos por módulo:
1. Reemplazar los `@media` ad-hoc por `rs.up/down` con las equivalencias de la Fase 0.
2. Los listados usan `rs-doc-table` con `primary`/`hideBelow` y filtros con `rs-filter-panel`. Quitar los anchos fijos de fecha (`width: 11.25rem`, repetido en unos 15 listados, p. ej. `invoicing/invoices.page.scss:20`) en favor de un token o de `min()`.
3. Los formularios con aside pasan a `rs-form-layout` + `rs-action-bar`; los grids de campos, a `.rs-form-grid`.
4. Los detalles con KPIs usan `.rs-grid-auto`, y las tabs pasan a scroll.
5. Revisar los modales del módulo: footers largos y grids internos de 2+ columnas.
6. Checklist a **360, 768, 1024 y 1440 px**:
   - sin scroll horizontal de página;
   - acción primaria visible;
   - objetivos táctiles de al menos 44px;
   - textos sin cortes ilegibles;
   - modales usables con teclado virtual.

**POS** (`features/sales/pos/*`), caso especial. Prioridad: tablet horizontal.

| Ancho | Diseño |
|---|---|
| ≥ `lg` | Layout actual, con el panel de venta en `clamp(360px, 36vw, 460px)`. |
| `md`–`lg` | Catálogo arriba y carrito como panel lateral más angosto. |
| < `md` | Catálogo a pantalla completa y barra inferior fija «N ítems · Bs X · Cobrar» que abre el carrito como bottom sheet. Pagos y crédito pasan a pantalla completa. |

Además: header de 100px → `--header-height`, y `100vh` → `100dvh`.

Las páginas de impresión no se tocan (`@media print`).

## Fase 4: Tienda / sitio web (apps/web, SSR)
- `site-header.component.ts`:
  - por debajo de `lg`, hamburguesa con drawer de navegación, en lugar de solo ocultar el nav;
  - en móvil, **bottom bar** fija (Inicio, Productos, Buscar, Carrito, WhatsApp/Contacto), que ya estaba prevista en un comentario de S3;
  - safe-area en ambos.
- Home y section: tipografía con los tokens fluidos (quitar `clamp()` locales) y stats/grids con `.rs-grid-auto`.
- Usar `BreakpointService` solo donde el CSS no alcance (es SSR-safe).
- Las rutas placeholder heredan el layout. Cuando se construyan productos y carrito, aplicar el patrón card/filtros de libs/ui.

## Fase 5: Calidad, documentación y guardas
- **Playwright** (`apps/erp-e2e/playwright.config.ts`): añadir proyectos `tablet` (iPad 820×1180) y `mobile` (390×844, touch) que solo corran specs con tag `@responsive`. Nuevo `src/responsive.spec.ts`:
  - recorre unas 15 rutas clave (home, listados de cada módulo, un formulario por módulo, POS, configuración);
  - comprueba `scrollWidth <= innerWidth`;
  - abre y cierra el menú hamburguesa y verifica el foco;
  - comprueba que un modal ocupa `100dvh` en móvil y que la barra de cobro del POS es visible.

  Los 60 specs existentes siguen solo en desktop.
- **`/design-system`:** nueva sección «Responsive» con breakpoints, utilidades y demos de sidebar/table/modal/action-bar/filter-panel.
- **`docs/ui-library.md`:** sección Responsive con la escala, los mixins, el `BreakpointService`, los patrones por tipo de página y la checklist.
- **`.claude/agents/ui-checker.md`:** añadir reglas: prohibido `@media` con valores literales (solo mixins), sin anchos fijos >320px sin `min()`/`max-width`, y la checklist responsive.
- **`.claude/launch.json`:** añadir la entrada `web` (`pnpm nx serve web`, puerto 4300).

## Archivos críticos
- `libs/ui/src/styles/_tokens.scss`, `_base.scss`, `rodasoft-ui.scss`, nuevo `_breakpoints.scss`
- `libs/ui/src/lib/{sidebar,header,doc-table,tree-table,entry-grid,product-table,modal,drawer,page-header,filter-bar-products,tabs,sub-nav,pagination,context-bar,split-pane,kanban,kpi-card,date-range-picker}/`
- Nuevos `libs/ui/src/lib/{layout/breakpoint.service.ts,action-bar,form-layout,filter-panel}/`, más exportaciones en `libs/ui/src/index.ts`
- `apps/erp/src/app/layout/shell.component.ts`, `features/auth/auth-layout.component.ts`, `features/sales/pos/*`
- `apps/erp/src/app/features/**/*.scss` (migración de `@media`)
- `apps/web/src/app/layout/site-header.component.ts`, `pages/home/home.page.ts`, `apps/web/src/styles.scss`
- `apps/erp-e2e/playwright.config.ts`, nuevo `apps/erp-e2e/src/responsive.spec.ts`
- `docs/ui-library.md`, `.claude/agents/ui-checker.md`, `.claude/launch.json`

## Ejecución
- Sesión nueva con **Sonnet 5.5**, en **worktree** y modo de permisos auto. Primer paso: copiar este plan a `docs/plans/ui/responsive.md`.
- Trabajar fase por fase, en orden. Al final de cada fase, correr `pnpm nx affected -t lint typecheck test` y revisar con el agente `ui-checker`.
- **No hacer commit** (flujo del proyecto): el commit, el push y el MR se hacen desde la sesión de planificación. Al terminar cada fase, la sesión reporta lo hecho para que se pueda commitear por fase.
- No se usa Figma.

## Verificación
1. `pnpm nx affected -t lint typecheck test` sin errores.
2. Panel del navegador (`preview_start erp`, y `web` tras añadirlo) con `resize_window` en mobile (375×812), tablet (768×1024) y desktop. Capturas de: shell (menú abierto y cerrado), un listado en cards, un formulario con action-bar, un modal en móvil, el POS en tablet y en móvil, y el header y la bottom bar de la web.
3. `pnpm nx e2e erp-e2e --grep @responsive` en los proyectos tablet y mobile, más la suite desktop completa sin regresiones.
4. Grep final: ningún `@media (max-width: <literal>)` en `apps/` ni en `libs/ui` (excepto `print` y `prefers-reduced-motion`).
