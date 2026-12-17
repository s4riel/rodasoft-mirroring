# Plan maestro · Reportes y Dashboard (HU-REP-01…07, HU-BC-05, HU-BC-08, HU-CON-35)

## Contexto
**Actualización (bloque F · Dashboard):** el dashboard entra al módulo como bloque F, sobre el mismo kit de consultas, KPIs y gráficos. F1 = Inicio por rol + drawer de alertas del topbar (HU-BC-05, HU-BC-08); F2 = pestaña "Resumen" de Contabilidad (HU-CON-35). Ver §1.7, §2.4 y el bloque F en §4. Los widgets reutilizan los servicios dueños y sus permisos actuales: **sin permisos nuevos**.


`/reports` es hoy un placeholder (`apps/erp/src/app/app.routes.ts:128`) y no existe `apps/api/src/modules/reports`. El backlog (Google Sheet "Rodalaser Product Backlog v2", filas 196–202) tiene 7 historias de Reportes, todas Must salvo REP-07 (Should). Solo HU-REP-07 tiene criterios de aceptación y diseño; las REP-01…06 dicen "se detallan al diseñar el módulo". Gerencia y Contabilidad necesitan ver en un solo lugar ventas, inventario, compras, finanzas, fiscal y auditoría para decidir y cumplir con el SIN.

Decisiones ya tomadas con el usuario:
- **Alcance**: plan maestro de todo el módulo, con criterios de aceptación redactados para REP-01…06 y entrega por bloques.
- **Solapamiento**: Reportes es un **hub** que reutiliza los servicios existentes (libros IVA, aging de CxC/CxP, AuditService) y solo construye lo que falta.
- **Exportación**: **síncrona con streaming** (patrón de libros contables), con rango de fechas acotado. No se usa cola ni S3.

Este documento es el plan maestro. Cada bloque tendrá después su plan detallado en `docs/plans/reports/` (formato de `docs/plans/accounting/*.md`, vía `/story-plan`), y se construye en una sesión worktree aparte, como el flujo del bloque contable.

---

## 1. Arquitectura (visión de arquitecto)

### 1.1 Principios
1. **Solo lectura**: el módulo no cambia estado de documentos; no usa máquinas de estado ni outbox. Las exportaciones se auditan (`AuditService.log({ action: 'reports.exported', … })`).
2. **Un contrato por reporte**: cada endpoint devuelve la misma forma, así el ERP tiene una sola plantilla de pantalla:
   ```ts
   // libs/domain/src/lib/reports.ts
   interface ReportResult<Row> {
     range: { from: string; to: string };          // días de negocio La Paz
     comparison?: { from: string; to: string };     // período anterior
     kpis: ReportKpi[];                             // { key, value: string(Decimal), previous?, unit }
     series?: ReportSeries[];                       // para el gráfico
     rows: Row[]; totals?: Partial<Row>;
     page?: { page; size; total };
     generatedAt: string;
   }
   ```
3. **Agregación en SQL** (`docs/implementation-plan.md`: reportes con SQL crudo/vistas): `prisma.$queryRaw` con `company_id` **explícito** en cada query (las queries crudas no pasan por `prisma.tenant`), montos `numeric` → `Decimal` de `@rodasoft/domain`, nunca `number`.
4. **Fechas**: filtros `from`/`to` como días de negocio `America/La_Paz` con `dayStart()`/`nextDayStart()` (`apps/api/src/modules/inventory/business-days.ts`) y `laPazToday` (`libs/domain/src/lib/kardex.ts`). Rango máximo 366 días (error `REPORT_RANGE_TOO_LARGE`).
5. **Visibilidad**: alcance por sucursal del usuario (`MembershipBranch`, mismo criterio que `SaleVisibilityService` en `sales/sales/sales-history.service.ts`). Costos y márgenes solo con `inventory.costs.view` (decisión #54): sin el permiso la API **omite** las columnas, no las enmascara en el front.
6. **Rendimiento**: `SET LOCAL statement_timeout = '15s'` en la transacción de lectura de cada reporte; índices nuevos solo si el `EXPLAIN` de cada bloque los pide (migración solo de índices).

### 1.2 Permisos (`libs/domain/src/lib/permissions.ts`)
`reports.view` es hoy el único. Se reemplaza por permisos por área, para que p. ej. un vendedor jefe vea Ventas sin ver Finanzas:

| Clave | Etiqueta (UI) | Roles por defecto |
|---|---|---|
| `reports.sales.view` | Ver reportes de ventas | management, accountant |
| `reports.inventory.view` | Ver reportes de inventario | management, accountant, warehouse |
| `reports.purchasing.view` | Ver reportes de compras | management, accountant |
| `reports.finance.view` | Ver reportes financieros | management, accountant |
| `reports.fiscal.view` | Ver reportes fiscales | management, accountant |
| `audit.view` (existe) | Ver auditoría | management, admin |

Migración de datos: `syncPermissions` (`apps/api/src/common/access/permission-sync.ts`) otorga las 5 claves nuevas a todo rol que tenía `reports.view` y luego retira `reports.view`. `NAV_MODULE_PERMISSIONS` (`reports: 'reports.'`) sigue funcionando; se agrega `audit.view` para que el menú aparezca también solo con auditoría.

### 1.3 API — `apps/api/src/modules/reports/`
```
reports.module.ts
reports-validation.pipe.ts · reports.errors.ts
common/report-query.ts        # parse/valida from/to/branchId/compare, rango máx, scope de sucursal
common/report-sql.ts          # helpers: Prisma.sql de rango La Paz, filtro sucursal, comparación
sales/       sales-report.controller.ts · sales-report.service.ts · sales-report-export.service.ts · daily-report.service.ts
inventory/   inventory-report.*
purchasing/  purchasing-report.*
finance/     finance-report.*  (cash-flow, gross-profit; CxC/CxP delegan)
fiscal/      fiscal-report.*   (anuladas, contingencias; libros IVA delegan)
audit/       audit-log.controller.ts · audit-log.service.ts
```
Rutas: `GET /reports/<área>/<reporte>` y `GET /reports/<área>/<reporte>/export?format=xlsx|pdf`, cada una con `@RequirePermissions('reports.<área>.view')`.

**Kit de exportación compartido** (refactor previo, bloque A): mover de `apps/api/src/modules/accounting/books/book-pdf.ts` a `apps/api/src/common/export/`:
`createReportPdf` (hoy `createBookPdf`), `createStreamingWorkbook`, `addXlsxTitle`, `addStreamedRow`, `reportFilename`, `dmy`, más `XLSX_TYPE` y `safeText` (hoy duplicados en 8 y 3 sitios). `accounting/books` pasa a importarlos; sin cambio de comportamiento. Descarga con el patrón `@Res({ passthrough: true })` + `StreamableFile` (`BooksController.file()`).

**Reutilización (hub)**: `ReportsModule` importa los módulos dueños y delega:
- CxC aging → `accounting/receivables/receivables.service.ts`
- CxP aging → `purchasing/payables` + `payablesAging` (`libs/domain/.../purchasing-payables.ts`)
- Libros IVA → `invoicing/vat-books.service.ts` + `VatBookExportService`
- Bitácora → modelo `AuditLog` (`schema.prisma:2115`)
Para delegar, esos servicios se exportan desde sus módulos; si su permiso propio es distinto, el endpoint de reportes exige `reports.<área>.view` y llama al servicio directamente.

### 1.4 Dominio — `libs/domain/src/lib/reports.ts`
Tipos de filtros/respuestas por reporte y funciones puras con `Decimal`, cada una con unit test:
`groupPaymentMethods` (efectivo / digital / crédito, REP-07 AC1), `periodDelta` (variación absoluta y %, división por cero → `null`), `inventoryTurnover` (costo de ventas / inventario promedio y días de inventario), `grossProfit` (venta neta − costo de ventas, margen %), `previousRange` (período anterior de igual duración / mes anterior).

### 1.5 ERP — `apps/erp/src/app/features/reports/`
Mismo patrón que `features/accounting/`:
`reports-tabs.ts` (área → permiso) · `reports-permission.guard.ts` · `reports.routes.ts` · `reports-layout.page.ts/.html` (`rs-sub-nav` + `router-outlet`) · `reports-api.service.ts` (blobs → `saveBlob` de `core/file-download.ts`) · `shared/report-page.ts` (estado con signals `idle|loading|ready|error|forbidden`, filtros sincronizados con la URL como `books/ledger.page.ts`, `problemOf()` de `core/api-error.ts`) · una carpeta por área.
`app.routes.ts:128`: placeholder → `loadChildren: () => import('./features/reports/reports.routes')`. Ruta de impresión fuera del shell: `/reports/sales/daily/print` (patrón `*/print`).

### 1.6 `libs/ui` — componentes nuevos (no hay gráficos ni librería de charts)
Decisión: **SVG propio con tokens**, sin dependencia externa (libs/ui es la fuente de verdad del diseño; necesitamos pocos tipos). Cada uno en archivos separados `.ts/.html/.scss/.spec.ts`, OnPush, `input()`:
- `rs-bar-chart` — barras horizontales (ranking top N) y verticales (series por mes), con serie de comparación opcional.
- `rs-line-chart` — serie temporal (flujo de caja, ventas diarias) con período anterior punteado.
- `rs-share-bar` — barra de proporción apilada + leyenda (medios de pago, composición de stock).
- `rs-export-menu` — botón "Exportar" con Excel / PDF / Imprimir (reusar dropdown/menú existente si lo hay).
Tokens nuevos en `libs/ui/src/styles/_tokens.scss`: `--chart-1…6`, `--chart-grid`, `--chart-axis`, `--chart-compare`, válidos en claro y oscuro. Seguir el skill `dataviz` al construirlos. Accesibilidad: `role="img"` + `aria-label` con resumen; la tabla debajo es la alternativa textual.

### 1.7 Dashboard — arquitectura (bloque F)
**Principio:** el dashboard **no calcula cifras propias**; cada widget llama a un servicio dueño o a un servicio de Reportes. Una cifra del Inicio siempre coincide con su reporte o pantalla de detalle (test de reconciliación).

**Contrato** en `libs/domain/src/lib/dashboard.ts`:
```ts
interface DashboardWidget {
  key: string; kind: 'kpi' | 'task' | 'list';
  label: string;
  value?: string;                       // Decimal o conteo
  unit?: 'BOB' | 'count';
  previous?: string;
  severity?: 'info' | 'warning' | 'danger';
  href: string;
}
interface PendingTask { key: string; label: string; count: number; severity: 'info' | 'warning' | 'danger'; href: string; }
```

**API nueva** `apps/api/src/modules/dashboard/`:
- `GET /dashboard/home` → los widgets que el usuario puede ver. **Sin permiso nuevo**: cada widget se filtra por el permiso que ya protege su pantalla de origen (ventas → `reports.sales.view` / `sales.*`, caja → `sales.cash-register.*`, stock → `inventory.products.view`, facturas → `invoicing.invoices.view`; costos solo con `inventory.costs.view`). Alcance = sucursal activa del selector (HU-BC-06) o todas las del usuario (`MembershipBranch`).
- `GET /dashboard/tasks` (HU-BC-08) → `PendingTasksService` con un proveedor por fuente, cada uno con su permiso; un proveedor que falla se omite y se registra en el log (el panel no cae entero).
- Registro de proveedores con un token `DASHBOARD_PROVIDERS` para que cada módulo aporte widgets sin que `dashboard` conozca sus tablas.

**Fuentes reutilizadas** (servicios existentes, se exportan desde su módulo):

| Widget / tarea | Fuente |
|---|---|
| Ventas de hoy, Nº, ticket, Δ vs ayer | `reports/sales` (bloque B) |
| Caja abierta / turnos por revisar | `sales/cash/cash-shifts.service.ts`, `sales/cash/cash-shift-review.service.ts` |
| Productos bajo mínimo | `inventory/stock-queries.service.ts` (`StockThreshold`) |
| Transferencias por recibir | `Transfer` en `IN_TRANSIT` / `PARTIALLY_RECEIVED` hacia almacenes de la sucursal (permiso `inventory.transfers.receive`) |
| Facturas pendientes / rechazadas, estado SIAT | `invoicing/invoice-queries.service.ts` (`InvoiceStatus` `PENDING`, `REJECTED`), `invoicing/siat-system-status.service.ts` |
| Aprobaciones pendientes | `sales/approvals/approvals-inbox.service.ts` (ya filtra por los tipos que el usuario puede decidir) |
| Pedidos por despachar | `SalesOrder` pendientes (`sales/orders`) |
| Pedidos web | **Oculto** hasta que exista la tienda (HU-TIE): `SaleOrigin` solo tiene `POS` y `ORDER` |
| Cuentas por vencer (CxC / CxP, 7 días) | `accounting/receivables/receivables.service.ts` (`accounting.receivables.view`), `purchasing/payables/payables.service.ts` (`purchasing.payables.view`) |

**Resumen contable (HU-CON-35)** en `apps/api/src/modules/accounting/summary/` — `GET /accounting/summary`, permiso `accounting.reports.view`:
- Caja y bancos: saldos de las cuentas de efectivo/banco del libro mayor (`accounting/books/account-balances.ts`, `accounting/banks/bank-accounts.service.ts`).
- Cuentas por cobrar (vencido): `ReceivablesService`. Cuentas por pagar: `PayablesService`.
- IVA estimado del mes: `invoicing/vat-periods.service.ts` y libros IVA, sin recalcular.
- Resultado del mes: `accounting/statements/statements.service.ts` (`incomeStatement`).
- Próximos vencimientos: `accounting/taxes/tax-calendar.service.ts` (`pending()`).
- Eventos en espera: `accounting/pending-postings/pending-postings.service.ts` (`WAITING`); borradores: `accounting/entries/entries.service.ts`.
- Estado del cierre del mes: `accounting/closings/closings.service.ts`.
- Un indicador cuya fuente aún no existe se omite, no se inventa.

**Rendimiento:** cada widget ≤ 300 ms; `Promise.allSettled` en paralelo; sin caché en v1 (igual que §5.6).

---

## 2. Experiencia de usuario (visión UI/UX)

### 2.1 Navegación
`Reportes` (menú "Canales y control") → sub-nav por área: **Ventas · Inventario · Compras · Finanzas · Fiscal · Auditoría**, filtrada por permiso; la ruta raíz redirige a la primera área permitida (patrón `accountingHomeRedirect`). Dentro de cada área, `rs-tabs` con sus reportes (p. ej. Ventas: Resumen · Por medio de pago · Por sucursal y mes · Reporte diario).

### 2.2 Anatomía única de una pantalla de reporte
```
┌ Page header: título · descripción corta · [Exportar ▾] [Imprimir]
├ Filtros (rs-filter-bar): rango (rs-date-range-picker con presets Hoy/Semana/Mes/Mes anterior/Año)
│   · Sucursal · filtros propios del reporte · Agrupar por · ☐ Comparar con período anterior
├ KPIs (3–4 rs-kpi-card, trend positivo/negativo vs período anterior)
├ Gráfico (uno solo, elegido por la pregunta que responde)
├ Tabla detalle (rs-doc-table: orden, fila de totales, paginación, celdas con enlace al documento)
└ Pie: "Datos al 10/12/2026 14:32 · Montos en Bs"
```
Reglas:
- **Filtros en la URL** → un reporte se comparte copiando el enlace; F5 conserva la vista.
- **Sin carga automática costosa**: abre con "Mes actual" y la sucursal del usuario; cambios de filtro recargan con debounce.
- **Drill-down**: producto → ficha de producto; cliente → ficha CRM; venta/factura → su detalle; proveedor → ficha de proveedor.
- **Estados**: skeleton en KPIs/gráfico/tabla; vacío ilustrado ("No hay ventas en este período" + botón "Cambiar rango"); error con reintentar; sin permiso → nota y redirección (guard).
- **Costos**: sin `inventory.costs.view` desaparecen columnas y KPIs de costo/margen (no se muestran "—").
- **Responsive**: KPIs en 2 columnas en tablet, 1 en móvil; gráfico arriba de la tabla; tabla con scroll horizontal.
- **Impresión**: hoja carta, sin navegación, encabezado empresa/NIT/rango (mismo look que el PDF).
- **Textos en español de Bolivia**; montos con formato `Bs 1.234,56`.

### 2.3 Pantallas por reporte (gráfico + tabla)
| Área | Reporte | KPIs | Gráfico | Tabla |
|---|---|---|---|---|
| Ventas | Resumen (agrupar por sucursal/vendedor/producto/marca/sector/cliente) | Venta neta, Nº ventas, Ticket promedio, Margen bruto* | Barras horizontales top 10 | Ranking: dimensión, ventas, unidades, % participación, Δ vs anterior, margen* |
| Ventas | Por medio de pago | Efectivo, Digital, Crédito | Share bar | Método · nº · monto · % |
| Ventas | Por sucursal y mes | Total mes, Δ vs mes anterior | Barras verticales agrupadas (mes actual vs anterior) | Sucursal × mes |
| Ventas | Reporte diario | Venta del día, Nº, cobrado por medio | — | Ventas del día; imprimible/PDF |
| Inventario | Stock valorizado* | Valor total, Nº ítems, Ítems bajo mínimo | Share bar por categoría | Producto · almacén · cantidad · costo prom. · valor |
| Inventario | Rotación | Rotación, Días de inventario | Barras top/bottom | Producto · costo de ventas · inv. promedio · rotación |
| Inventario | Sin movimiento (≥ N días, default 90) | Ítems, Valor inmovilizado* | — | Producto · último movimiento · días · stock |
| Inventario | Quiebres | Ítems en 0, bajo mínimo | — | Producto · almacén · stock · mínimo · por recibir |
| Compras | Por proveedor | Total comprado, Nº facturas, Proveedores | Barras top 10 | Proveedor · facturas · total · % · Δ |
| Compras | Por recibir | Ítems pendientes, Valor pendiente | — | OC · proveedor · producto · pedido · recibido · pendiente · fecha esperada |
| Finanzas | CxC / CxP | Total, vencido, % vencido | Barras por tramo de antigüedad | Delegado al aging existente |
| Finanzas | Flujo de caja | Ingresos, Egresos, Neto | Línea/barras por semana o mes | Concepto × período |
| Finanzas | Utilidad bruta* | Venta neta, Costo de ventas, Utilidad, Margen % | Barras por mes | Período/sucursal/categoría |
| Fiscal | Libros IVA | — | — | Delegado a libros IVA existentes (Compras/Ventas) |
| Fiscal | Anuladas | Nº, monto | — | Factura · fecha · cliente · monto · motivo · usuario |
| Fiscal | Contingencias | Pendientes de regularizar | — | Factura · fecha · evento · estado de envío |
| Auditoría | Bitácora | — | — | Fecha · usuario · acción · entidad · IP; drawer con antes/después |
\* requiere `inventory.costs.view`.

### 2.4 Dashboard — UX (bloque F)
- **Inicio** (`/`): saludo + sucursal (ya existe) → fila de KPIs (`rs-kpi-card`, tendencia vs ayer / mes anterior) → "Tareas de hoy" (lista con conteo, severidad y enlace) → un gráfico pequeño "Ventas últimos 14 días" (`rs-line-chart` del bloque A) solo si el usuario ve ventas. El contenido cambia según el rol porque cada widget sigue su permiso: el cajero ve su caja y las ventas del turno; almacén, stock y transferencias; Gerencia, todo. Sin widgets visibles → `rs-note` con accesos rápidos.
- **Alertas** (campana del topbar, hoy `comingSoon` en `layout/shell.component.ts`): badge con el total de tareas; abre un drawer (`libs/ui/src/lib/drawer`) con la misma lista de `/dashboard/tasks`; vacío «Todo al día». Se refresca al navegar y cada 60 s mientras la pestaña está visible.
- **Contabilidad › Resumen** (CN-01): primera pestaña de `apps/erp/src/app/features/accounting/accounting-tabs.ts` (permiso `accounting.reports.view`); KPIs arriba, "Próximos vencimientos" y "Eventos en espera" en dos columnas, tarjeta del estado del cierre del mes con enlace a "Cierres".
- **Estados**: skeleton por widget, error por widget con "Reintentar" (no de toda la página), montos `Bs 1.234,56`, textos es-BO.
- **`libs/ui`**: reutilizar `rs-kpi-card`, `rs-note`, `rs-drawer`, `rs-skeleton`; nuevo solo `rs-task-list` (ítem con conteo + severidad + enlace) si ningún componente actual sirve. El Inicio (`features/home/home.page.ts`, hoy con plantilla y estilos en línea) pasa a `.html` / `.scss` separados.

---

## 3. Criterios de aceptación propuestos (REP-01…06) → `docs/backlog/reports.md`
- **REP-01 Ventas**: (1) agrupa por sucursal, vendedor, producto, marca, sector y cliente; (2) venta neta = ventas confirmadas − devoluciones/notas de crédito del período, sin anuladas; (3) compara con el período anterior; (4) filtra por origen (POS / pedido, `origin` de HU-VEN-20); (5) margen solo con `inventory.costs.view`; (6) exporta Excel/PDF; el total coincide con el historial de ventas del mismo filtro.
- **REP-02 Inventario**: (1) stock valorizado a costo promedio por almacén/categoría/marca y su total cuadra con el kardex; (2) rotación y días de inventario por producto; (3) productos sin movimiento en N días (configurable); (4) quiebres: stock ≤ 0 o bajo `StockThreshold`, con cantidad por recibir; (5) valores solo con `inventory.costs.view`.
- **REP-03 Compras**: (1) compras por proveedor y período desde facturas de compra; (2) mercadería por recibir = cantidad en OC − recibida, por OC y producto, con fecha esperada; (3) exporta.
- **REP-04 Finanzas**: (1) CxC y CxP por antigüedad (reutiliza aging); (2) flujo de caja por semana/mes desde cobros, pagos a proveedores, movimientos de caja y banco; (3) utilidad bruta por mes/sucursal/categoría; (4) solo `reports.finance.view`.
- **REP-05 Fiscal**: (1) acceso a libros IVA compras/ventas (existentes); (2) facturas anuladas con motivo y usuario; (3) facturas emitidas en contingencia y su estado de regularización; (4) exporta.
- **REP-06 Auditoría**: (1) filtra por usuario, entidad, acción y rango; (2) muestra antes/después; (3) solo `audit.view`; (4) solo lectura, paginada.
- **REP-07** (ya definida en la Sheet): medios de pago efectivo/digital/crédito; sucursal vs mes anterior; reporte diario imprimible/PDF enlazado desde el cierre de caja; lista de precios exportada sin costos salvo Gerencia/Contabilidad.

### Dashboard (bloque F)
- **HU-BC-05 Inicio** (Sheet): (1) indicadores y tareas del día según el rol: ventas, caja, stock bajo, facturas pendientes, pedidos web; (2) funciona con una o varias sucursales. *Propuestos:* cada cifra coincide con su reporte o pantalla de origen; cada widget aparece solo si el usuario tiene el permiso de su origen; respeta la sucursal activa (HU-BC-06); cada tarea enlaza a la pantalla que la resuelve; pedidos web ocultos hasta que exista la tienda; un widget que falla no tumba el resto.
- **HU-BC-08 Alertas y tareas** (Sheet): (1) panel con aprobaciones, transferencias por recibir, facturas rechazadas y cuentas por vencer; (2) sin pendientes → «todo al día». *Propuestos:* badge en la campana con el total; solo cuenta lo que el usuario puede resolver; se refresca al navegar y cada 60 s; un proveedor que falla se omite y se registra.
- **HU-CON-35 Resumen contable** (`docs/backlog/accounting.md`): KPIs Caja y bancos, Cuentas por cobrar (vencido), Cuentas por pagar, IVA estimado del mes, Resultado del mes; próximos vencimientos tributarios (HU-CON-24); "Eventos en espera" y borradores por revisar; estado del cierre del mes. *Propuestos:* cada cifra coincide con su libro o reporte; solo con `accounting.reports.view`; un indicador sin fuente se omite.

---

## 4. Entrega por bloques
| Bloque | Contenido | Historias | Depende de |
|---|---|---|---|
| **A · Fundaciones** | `docs/backlog/reports.md`; permisos + sync; kit `common/export` (refactor de `book-pdf.ts`); `ReportsModule` vacío + `report-query`; shell ERP (layout, tabs, guard, rutas, `report-page`); `rs-bar-chart`, `rs-line-chart`, `rs-share-bar`, `rs-export-menu` + tokens | — | — |
| **B · Ventas** | Resumen por dimensión, medios de pago, sucursal × mes, reporte diario + `/print` + enlace desde cierre de caja, columna de costo condicionada en export de lista de precios (HU-VEN-26) | REP-01, REP-07 | A |
| **C · Inventario** | Valorizado, rotación, sin movimiento, quiebres | REP-02 | A |
| **D · Compras y Finanzas** | Por proveedor, por recibir, CxC/CxP (delegado), flujo de caja, utilidad bruta | REP-03, REP-04 | A (utilidad bruta reutiliza costo de ventas de C) |
| **E · Fiscal y Auditoría** | Libros IVA (delegado), anuladas, contingencias, bitácora | REP-05, REP-06 | A |
| **F1 · Inicio y alertas** | `DashboardModule`, proveedores, `/dashboard/home` y `/dashboard/tasks`, Inicio real, drawer de alertas | HU-BC-05, HU-BC-08 | A, B (KPIs de ventas) |
| **F2 · Resumen contable** | `/accounting/summary`, pestaña Resumen | HU-CON-35 | A |

Orden global: A → (B, C, E, F2 en paralelo) → D, F1. Tras A, los bloques B, C, E y F2 son independientes y pueden ir en sesiones paralelas (D después de C; F1 después de B). Cada commit menciona sus HU (HU-REP, HU-BC o HU-CON).

## 5. Decisiones tomadas por defecto (confirmar con el cliente)
1. Moneda de reporte: Bs; montos en USD se convierten con `ExchangeRate` del día del documento.
2. Costo de ventas = costo unitario registrado en el `StockMovement` de salida de cada venta (verificar en el plan del bloque B/C; si no existe snapshot, se usa costo promedio a la fecha).
3. "Digital" = QR, transferencia y tarjeta; "Crédito" = pagos con `dueDate`.
4. "Sin movimiento" por defecto 90 días.
5. Rango máximo 366 días; reporte diario = un día de negocio La Paz.
6. Sin caché en Redis en la primera versión; se agrega solo si un reporte supera 2 s con datos reales.
7. Pantallas VP-26/27/28 de REP-07 no están mapeadas en la Sheet: se implementan con la anatomía de la sección 2 (libs/ui es la fuente de verdad, no Figma).

## 6. Riesgos
- Volumen de `sale_items`/`stock_movements` → índices por `(company_id, created_at)` validados con `EXPLAIN` en cada bloque.
- SQL crudo sin filtro de tenant automático → test de integración por reporte que verifica aislamiento entre dos empresas.
- Cifras que no cuadran con otros módulos → cada reporte tiene un test de reconciliación (p. ej. venta neta = historial de ventas; stock valorizado = kardex).
- Fiscal: no recalcular libros IVA, solo delegar, para no tener dos verdades.

## 7. Archivos clave
- Nuevos: `libs/domain/src/lib/reports.ts`; `apps/api/src/modules/reports/**`; `apps/api/src/common/export/**`; `apps/erp/src/app/features/reports/**`; `libs/ui/src/lib/{bar-chart,line-chart,share-bar,export-menu}/**`; `docs/backlog/reports.md`; `docs/plans/reports/*.md`.
- Nuevos (bloque F): `libs/domain/src/lib/dashboard.ts`; `apps/api/src/modules/dashboard/**`; `apps/api/src/modules/accounting/summary/**`; `apps/erp/src/app/features/accounting/summary/**`; `rs-task-list` en `libs/ui` (si hace falta).
- Modificados (bloque F): `apps/erp/src/app/features/home/**`; `apps/erp/src/app/layout/shell.component.ts` (campana → drawer); `apps/erp/src/app/features/accounting/accounting-tabs.ts` (pestaña Resumen); `apps/api/src/app.module.ts`; módulos dueños que exportan servicios a los proveedores (sales/cash, sales/approvals, inventory, invoicing, purchasing/payables, accounting).
- Modificados: `libs/domain/src/lib/permissions.ts`; `apps/api/src/common/access/permission-sync.ts`; `apps/api/src/app.module.ts`; `apps/api/src/modules/accounting/books/book-pdf.ts` (re-export); módulos dueños para exportar servicios (receivables, payables, vat-books); `apps/erp/src/app/app.routes.ts`; `apps/erp/src/app/layout/navigation.ts`; `libs/ui/src/styles/_tokens.scss`; barrels de `libs/ui`; pantalla de cierre de caja (enlace al reporte diario).

## 8. Verificación
- Por bloque: `pnpm nx affected -t lint typecheck test` sin errores.
- Unit (domain): funciones de `reports.ts` con casos de borde (división por cero, períodos vacíos, redondeo Decimal).
- Integración (Postgres `rodasoft_test`): por reporte, fixtures con dos empresas y dos sucursales → totales esperados, aislamiento de tenant, scope de sucursal, columnas de costo ausentes sin permiso, 403 sin `reports.<área>.view`, `REPORT_RANGE_TOO_LARGE`, reconciliación con el módulo dueño.
- Export: el xlsx abre y su total coincide con la API; el PDF tiene encabezado y folios; la exportación queda en `AuditLog`.
- ERP specs: guard por área, filtros ↔ URL, estados vacío/error, ocultamiento de costos; specs de los charts en `libs/ui`.
- Dashboard (bloque F): test de integración por proveedor (permiso ausente → widget ausente; aislamiento de empresa y de sucursal; cifra = reporte o servicio dueño); un proveedor que lanza → los demás responden; spec del Inicio por rol (cajero, almacén, Gerencia, sin widgets); spec del drawer de alertas con «Todo al día»; spec de la pestaña Resumen (permiso, estados por widget).
- Revisión: agentes `reviewer` (criterios de aceptación + CLAUDE.md) y `ui-checker` (tokens, textos, estados) antes de cerrar cada bloque.
- Manual: levantar ERP + API (skill `run`), recorrer cada área con usuario Gerencia y con usuario sin costos, exportar e imprimir el reporte diario desde el cierre de caja.

## 9. Ejecución tras aprobar
1. Guardar este plan como `docs/plans/reports/00-master-plan.md` y crear `docs/backlog/reports.md` con los criterios de la sección 3 (y actualizar la Sheet si el usuario lo pide).
2. `/story-plan` del bloque A → aprobar → construir en sesión worktree → commit/MR → marcar "Desarrollado" en la Sheet.
3. Repetir para B, C y E en paralelo; luego D.
