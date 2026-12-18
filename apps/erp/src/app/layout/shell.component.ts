import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { BreakpointService, HeaderComponent, NavBack, NavGroup, RowMenuItem, SidebarComponent, StatusPillComponent, ToastOutletComponent, ToastService } from '@rodasoft/ui';
import { AlertsStore } from '../core/alerts.store';
import { AuthService } from '../core/auth/auth.service';
import { ContextStore } from '../core/context.store';
import { InvoicingStatusStore } from '../core/invoicing-status.store';
import { TenantService } from '../core/tenant.service';
import { CrmPendingBadgeService } from '../features/crm/activities/crm-pending-badge.service';
import { AlertsDrawerComponent } from './alerts-drawer.component';
import { reportsNavGroups } from '../features/reports/reports-tabs';
import { ERP_NAV, navItemVisible } from './navigation';

const SIDEBAR_KEY = 'rs.sidebar';

function readPreference(): 'expanded' | 'rail' | null {
  try {
    const v = localStorage.getItem(SIDEBAR_KEY);
    return v === 'expanded' || v === 'rail' ? v : null;
  } catch {
    return null;
  }
}

/**
 * Base template 1 · Shell: Sidebar + Header + content (max 1440 px). Responsive sidebar: expanded (248 px) from `xl`, rail (72 px) from `lg`,
 * off-canvas overlay below `lg` (hamburger in the header). From `lg` the hamburger collapses/expands it and the choice is remembered.
 */
@Component({
  selector: 'rs-shell',
  imports: [RouterOutlet, SidebarComponent, HeaderComponent, StatusPillComponent, ToastOutletComponent, AlertsDrawerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-sidebar]': 'sidebarMode()' },
  template: `
    <rs-sidebar [groups]="navGroups()" [back]="navBack()" [brandName]="tenant.name()" [navLabel]="inReports() ? 'Reportes' : 'Módulos'" [mode]="sidebarMode()" [(open)]="menuOpen">
      <div rsSidebarFooter class="siat">
        <span class="rs-eyebrow">SIAT</span>
        <rs-status-pill [status]="siat().status" [tooltip]="siat().hint" data-testid="siat-pill">{{ siat().label }}</rs-status-pill>
      </div>
    </rs-sidebar>
    <div class="main">
      <rs-header
        [branches]="ctx.branches()"
        [allowAll]="ctx.canViewAll()"
        [branchId]="ctx.branchId()"
        (branchIdChange)="ctx.setBranch($event)"
        menuLabel="Menú de navegación"
        [menuExpanded]="menuExpanded()"
        searchCloseLabel="Cerrar búsqueda"
        (menuToggle)="toggleMenu()"
        branchLabel="Sucursal"
        allLabel="Todas las sucursales"
        searchLabel="Búsqueda global"
        searchPlaceholder="Buscar productos, clientes, documentos…"
        helpLabel="Ayuda"
        [notificationsLabel]="alertsLabel()"
        [notificationCount]="alerts.total()"
        [userName]="auth.user()?.name ?? ''"
        [userRole]="ctx.context()?.role?.name ?? ''"
        [userAvatarUrl]="auth.user()?.avatarUrl"
        userMenuLabel="Menú de usuario"
        [userMenuItems]="userMenu"
        (userMenuSelect)="onUserMenu($event)"
        (searchClick)="comingSoon('La búsqueda global')"
        (helpClick)="comingSoon('La ayuda')"
        (notificationsClick)="alertsOpen.set(true)" />
      <main class="content"><router-outlet /></main>
    </div>
    <rs-alerts-drawer [(open)]="alertsOpen" />
    <rs-toast-outlet closeLabel="Cerrar" />
  `,
  styleUrl: './shell.component.scss',
})
export class ShellComponent {
  protected readonly auth = inject(AuthService);
  protected readonly ctx = inject(ContextStore);
  protected readonly tenant = inject(TenantService);
  private readonly toast = inject(ToastService);
  private readonly invoicingStatus = inject(InvoicingStatusStore);
  private readonly crmPending = inject(CrmPendingBadgeService);
  protected readonly alerts = inject(AlertsStore);
  protected readonly alertsOpen = signal(false);
  protected readonly alertsLabel = computed(() => {
    const n = this.alerts.total();
    return n > 0 ? `Alertas: ${n} ${n === 1 ? 'pendiente' : 'pendientes'}` : 'Alertas';
  });
  private readonly breakpoints = inject(BreakpointService);
  private readonly router = inject(Router);
  private readonly desktop = this.breakpoints.isDesktop;
  private readonly wide = this.breakpoints.up('xl');

  /** The user's choice from `lg` up (null: follow the width). Remembered between visits. */
  private readonly preference = signal<'expanded' | 'rail' | null>(readPreference());
  protected readonly userMenu: readonly RowMenuItem[] = [
    { key: 'account', label: 'Mi cuenta', icon: 'user' },
    { key: 'logout', label: 'Cerrar sesión', icon: 'logout', separated: true },
  ];
  protected readonly menuOpen = signal(false);
  protected readonly sidebarMode = computed<'expanded' | 'rail' | 'overlay'>(() => {
    if (!this.desktop()) return 'overlay';
    return this.preference() ?? (this.wide() ? 'expanded' : 'rail');
  });
  protected readonly menuExpanded = computed(() => (this.sidebarMode() === 'overlay' ? this.menuOpen() : this.sidebarMode() === 'expanded'));

  protected toggleMenu(): void {
    const mode = this.sidebarMode();
    if (mode === 'overlay') {
      this.menuOpen.update((v) => !v);
      return;
    }
    const next = mode === 'expanded' ? 'rail' : 'expanded';
    this.preference.set(next);
    try {
      localStorage.setItem(SIDEBAR_KEY, next);
    } catch {
      /* storage unavailable: the choice lasts for the session */
    }
  }

  /** The current URL, kept by the navigation listener below. */
  private readonly url = signal(this.router.url);
  /** In Reportes the menu lists its areas and reports instead of the modules (with a way back to Inicio). */
  protected readonly inReports = computed(() => /^\/reports(\/|\?|$)/.test(this.url()));
  protected readonly navBack = computed<NavBack | null>(() => (this.inReports() ? { label: 'Salir de Reportes', route: '/' } : null));

  /** The "Facturación" item carries the count of invoices the SIAT has not accepted (not issued + rejected). */
  protected readonly navGroups = computed<NavGroup[]>(() => {
    if (this.inReports()) return reportsNavGroups((p) => this.ctx.can(p));
    const s = this.invoicingStatus.status();
    const pending = s ? s.notIssued + s.rejected : 0;
    // the "CRM" item carries the activities that are due today or late (HU-CRM-10)
    const due = this.crmPending.count()?.total ?? 0;
    // each item shows only to a role that holds some permission of its module (HU-CFG-02)
    const permissions = this.ctx.context() ? this.ctx.permissions() : null;
    return ERP_NAV.map((group) => ({
      ...group,
      items: group.items
        .filter((item) => navItemVisible(item.key, permissions))
        .map((item) => {
          if (item.key === 'invoicing' && pending > 0) return { ...item, badge: pending };
          if (item.key === 'crm' && due > 0) return { ...item, badge: due };
          return item;
        }),
    })).filter((group) => group.items.length > 0);
  });

  protected readonly siat = computed(() => {
    const s = this.invoicingStatus.status();
    if (!s || s.connection === 'UNKNOWN') return { status: 'idle' as const, label: 'Sin configurar', hint: null };
    if (s.connection === 'ONLINE') return { status: 'success' as const, label: 'SIAT en línea', hint: null };
    const n = s.notIssued;
    return {
      status: 'danger' as const,
      label: 'SIAT sin conexión',
      hint: n > 0 ? `${n} ${n === 1 ? 'factura queda' : 'facturas quedan'} sin emitir hasta que vuelva` : 'Las ventas se facturan cuando vuelva',
    };
  });

  protected onUserMenu(key: string): void {
    if (key === 'account') void this.router.navigateByUrl('/account');
    else if (key === 'logout') void this.auth.logout();
  }

  protected comingSoon(feature: string): void {
    this.toast.info(`${feature} se implementará próximamente`);
  }

  constructor() {
    // following a link closes the overlay menu
    // a navigation also refreshes the alerts: what the user just did may have resolved a task (or created one)
    this.router.events.pipe(takeUntilDestroyed()).subscribe((e) => {
      if (!(e instanceof NavigationEnd)) return;
      this.url.set(e.urlAfterRedirects);
      this.menuOpen.set(false);
      this.alerts.refreshOnNavigation();
    });
    // the bell follows the branch of the selector
    let lastBranch = this.ctx.branchId();
    effect(() => {
      const branch = this.ctx.branchId();
      if (branch === lastBranch) return;
      lastBranch = branch;
      untracked(() => this.alerts.refresh());
    });
    // leaving the overlay mode (the window grew) must not leave it open
    effect(() => {
      if (this.sidebarMode() !== 'overlay') this.menuOpen.set(false);
    });
    this.invoicingStatus.start();
    this.crmPending.start();
    this.alerts.start();
    // the shell goes away with the session (logout), and the polling with it
    inject(DestroyRef).onDestroy(() => {
      this.invoicingStatus.stop();
      this.crmPending.stop();
      this.alerts.stop();
    });
  }
}
