import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import {
  ActionBarComponent,
  BREAKPOINTS,
  BreakpointService,
  ButtonComponent,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  FilterBarProductsComponent,
  FormLayoutComponent,
  KpiCardComponent,
  ModalComponent,
  NavGroup,
  PageHeaderComponent,
  PaginationComponent,
  SidebarComponent,
  SubNavComponent,
  SubNavItem,
  TabComponent,
  TabsComponent,
} from '@rodasoft/ui';

/** Showcase "Responsive": breakpoint scale, layout utilities and the responsive behavior of the shell and list components. */
@Component({
  selector: 'rs-responsive-section',
  imports: [
    ActionBarComponent,
    ButtonComponent,
    DocTableCellDirective,
    DocTableComponent,
    FilterBarProductsComponent,
    FormLayoutComponent,
    KpiCardComponent,
    ModalComponent,
    PageHeaderComponent,
    PaginationComponent,
    SidebarComponent,
    SubNavComponent,
    TabComponent,
    TabsComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="ds-section">
      <h2>Responsive</h2>
      <p class="note">
        Mobile-first: el estilo base sirve al móvil y <code>up()</code> añade el de escritorio. Redimensiona la ventana (o usa el emulador del navegador) para ver
        cada patrón. Viewport actual: <strong>{{ viewportName() }}</strong>.
      </p>

      <h3>Escala de breakpoints</h3>
      <div class="scale">
        @for (bp of scale; track bp.name) {
          <div class="scale-item" [style.--w]="bp.px + 'px'">
            <strong>{{ bp.name }}</strong>
            <span>{{ bp.px }} px · {{ bp.target }}</span>
          </div>
        }
      </div>

      <h3>Utilidades · .rs-page, .rs-grid-auto, .rs-form-grid</h3>
      <div class="rs-grid-auto demo-box" style="--rs-grid-min: 12rem">
        @for (n of [1, 2, 3, 4, 5]; track n) {
          <div class="cell">rs-grid-auto {{ n }}</div>
        }
      </div>
      <div class="rs-form-grid demo-box" data-cols="3">
        @for (n of [1, 2, 3, 4, 5, 6]; track n) {
          <div class="cell">rs-form-grid {{ n }}</div>
        }
      </div>

      <h3>Sidebar · expanded | rail</h3>
      <div class="row">
        <div class="frame"><rs-sidebar [groups]="groups" brandName="Rodalaser" navLabel="Módulos" mode="expanded" /></div>
        <div class="frame"><rs-sidebar [groups]="groups" brandName="Rodalaser" navLabel="Módulos" mode="rail" /></div>
      </div>
      <p class="note">El modo <code>overlay</code> (menú con scrim) se ve en el ERP por debajo de 1024 px con la hamburguesa del header.</p>

      <h3>Page header · acciones secundarias en menú (&lt; md)</h3>
      <rs-page-header title="Ventas" description="La acción principal siempre visible" moreLabel="Más acciones">
        <button rsActionsMore rsButton variant="secondary">Exportar</button>
        <button rsActionsMore rsButton variant="secondary">Importar</button>
        <button rsActions rsButton>Nueva venta</button>
      </rs-page-header>

      <h3>Tabs y SubNav con scroll horizontal</h3>
      <div class="narrow-box">
        <rs-tabs label="Detalle">
          @for (t of manyTabs; track t) {
            <rs-tab [value]="t" [label]="'Pestaña ' + t">Contenido {{ t }}</rs-tab>
          }
        </rs-tabs>
        <rs-sub-nav [items]="subNav" activeKey="d" label="Módulo" />
      </div>

      <h3>DocTable · cards en móvil (&lt; md), scroll con primera columna fija</h3>
      <rs-doc-table [columns]="columns" [rows]="rows" tableLabel="Facturas" rowClickable (rowClick)="lastClick.set($event.id)">
        <ng-template rsDocCell="actions" let-row><button rsButton size="sm" variant="ghost">Ver</button></ng-template>
        <div slot="footer"><rs-pagination [(page)]="page" [pageCount]="12" label="Paginación" previousLabel="Anterior" nextLabel="Siguiente" /></div>
      </rs-doc-table>
      @if (lastClick()) {
        <p class="note">Fila pulsada: {{ lastClick() }}</p>
      }

      <h3>FilterBar con panel de filtros (&lt; md)</h3>
      <rs-filter-bar-products
        inline
        searchPlaceholder="Buscar"
        clearLabel="Limpiar"
        filtersLabel="Filtros"
        filtersApplyLabel="Aplicar"
        filtersCloseLabel="Cerrar"
        [filterCount]="1"
      >
        <label rsFilters class="filter">Estado <select><option>Todos</option><option>Emitida</option></select></label>
        <label rsFilters class="filter">Sucursal <select><option>Central</option></select></label>
      </rs-filter-bar-products>

      <h3>KPI · valor reducido en contenedor angosto (container query)</h3>
      <div class="row">
        <rs-kpi-card class="kpi-wide" label="Ventas del mes" value="Bs 128.450,00" />
        <rs-kpi-card class="kpi-narrow" label="Ventas del mes" value="Bs 128.450,00" />
      </div>

      <h3>Form layout + Action bar</h3>
      <rs-form-layout asideLabel="Resumen">
        <div rsFormMain class="rs-form-grid">
          <div class="cell">Campo A</div>
          <div class="cell">Campo B</div>
          <div class="cell rs-span-all">Campo ancho</div>
        </div>
        <div rsFormAside class="cell aside">Total Bs 120,00</div>
      </rs-form-layout>
      <rs-action-bar>
        <span rsActionBarInfo>Total: Bs 120,00</span>
        <button rsButton variant="secondary">Cancelar</button>
        <button rsButton>Guardar</button>
      </rs-action-bar>

      <h3>Modal · pantalla completa en móvil (&lt; md)</h3>
      <button rsButton variant="secondary" (click)="modalOpen.set(true)">Abrir modal</button>
      <rs-modal [(open)]="modalOpen" heading="Confirmar cobro" variant="form" closeLabel="Cerrar">
        Con el teclado virtual abierto el cuerpo se desplaza y el pie queda a la vista.
        <div slot="footer">
          <button rsButton variant="secondary" (click)="modalOpen.set(false)">Cancelar</button>
          <button rsButton (click)="modalOpen.set(false)">Cobrar</button>
        </div>
      </rs-modal>
    </section>
  `,
  styles: `
    :host {
      display: block;
    }
    .ds-section {
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
    }
    h3 {
      margin-top: var(--space-4);
      color: var(--text-muted);
      font-size: var(--body-md-size);
      line-height: var(--body-md-line-height);
      font-weight: var(--body-md-strong-weight);
    }
    .note {
      margin: 0;
      color: var(--text-muted);
      font-size: var(--body-sm-size);
    }
    .row {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-6);
      align-items: flex-start;
    }
    .scale {
      display: grid;
      gap: var(--space-2);
    }
    .scale-item {
      display: flex;
      gap: var(--space-3);
      width: min(100%, var(--w));
      padding: var(--space-2) var(--space-3);
      border-radius: var(--radius-sm);
      background: var(--brand-primary-soft);
    }
    .demo-box {
      padding: var(--space-4);
      border: var(--stroke-default) dashed var(--border-control);
      border-radius: var(--radius-md);
    }
    .cell {
      padding: var(--space-3);
      border-radius: var(--radius-sm);
      background: var(--bg-surface-2);
    }
    .frame {
      height: 24rem;
    }
    .narrow-box {
      max-width: var(--size-card-lg);
    }
    .kpi-wide {
      width: var(--size-card-lg);
    }
    .kpi-narrow {
      width: var(--size-card-sm);
    }
    .filter {
      display: grid;
      gap: var(--space-1);
    }
  `,
})
export class ResponsiveSection {
  private readonly breakpoints = inject(BreakpointService);

  protected readonly scale = [
    { name: 'sm', px: BREAKPOINTS.sm, target: 'móvil grande / landscape' },
    { name: 'md', px: BREAKPOINTS.md, target: 'tablet vertical' },
    { name: 'lg', px: BREAKPOINTS.lg, target: 'tablet horizontal / laptop chica' },
    { name: 'xl', px: BREAKPOINTS.xl, target: 'desktop' },
    { name: '2xl', px: BREAKPOINTS['2xl'], target: 'desktop ancho' },
  ];

  protected viewportName(): string {
    if (this.breakpoints.isMobile()) return 'móvil (< md)';
    if (this.breakpoints.isTablet()) return 'tablet (md–lg)';
    return 'escritorio (≥ lg)';
  }

  protected readonly groups: NavGroup[] = [
    {
      label: 'Operación diaria',
      items: [
        { label: 'Inicio', icon: 'home', route: '/design-system', current: true },
        { label: 'Inventario', icon: 'inventory', route: '/inventory', badge: 3 },
        { label: 'Ventas', icon: 'cart', route: '/sales' },
      ],
    },
  ];

  protected readonly manyTabs = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  protected readonly subNav: SubNavItem[] = ['Productos', 'Equivalencias', 'Almacenes', 'Transferencias', 'Ajustes', 'Kardex'].map((label, i) => ({
    key: 'abcdef'[i],
    label,
    badge: i === 1 ? 4 : undefined,
  }));

  protected readonly columns: DocTableColumn[] = [
    { key: 'number', label: 'Número', primary: true },
    { key: 'customer', label: 'Cliente', secondary: true },
    { key: 'date', label: 'Fecha' },
    { key: 'branch', label: 'Sucursal', hideBelow: 'lg' },
    { key: 'total', label: 'Total', type: 'number' },
    { key: 'state', label: 'Estado', type: 'status' },
    { key: 'actions', label: 'Acciones', type: 'custom', action: true },
  ];
  protected readonly rows: DocTableRow[] = [
    { id: 'F-0001', cells: { number: 'F-0001', customer: 'Juan Pérez', date: '01/12/2026', branch: 'Central', total: '1.200,00', state: { label: 'Emitida', status: 'success' } } },
    { id: 'F-0002', cells: { number: 'F-0002', customer: 'Rodamientos del Sur S.R.L.', date: '02/12/2026', branch: 'Norte', total: '840,50', state: { label: 'Pendiente', status: 'warning' } } },
  ];
  protected readonly page = signal(3);
  protected readonly lastClick = signal('');
  protected readonly modalOpen = signal(false);
}
