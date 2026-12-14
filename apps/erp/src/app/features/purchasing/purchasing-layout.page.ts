import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { NoteComponent, SubNavComponent, SubNavItem } from '@rodasoft/ui';
import { ContextStore } from '../../core/context.store';
import { canSeePurchasingTab, PURCHASING_TABS } from './purchasing-tabs';

/** Purchasing section: sub-navigation (Figma SubNav) + the active tab. Each tab shows only to those who hold its permission. */
@Component({
  selector: 'rs-purchasing-layout-page',
  imports: [NoteComponent, RouterOutlet, SubNavComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (noAccess()) {
      <rs-note type="warning" title="Sin acceso a compras">
        Tu rol no tiene permisos para ninguna sección de compras. Pide acceso a un administrador.
      </rs-note>
    } @else {
      <rs-sub-nav [items]="tabs()" label="Secciones de compras" />
      <router-outlet />
    }
  `,
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-6); }
  `,
})
export class PurchasingLayoutPage {
  private readonly ctx = inject(ContextStore);

  /** The context is loaded and the role holds no purchasing permission: there is nothing to show. */
  protected readonly noAccess = computed(() => !!this.ctx.context() && this.tabs().length === 0);

  protected readonly tabs = computed<SubNavItem[]>(() =>
    PURCHASING_TABS.filter((tab) => canSeePurchasingTab(tab, (p) => this.ctx.can(p))).map((tab) => ({
      key: tab.key,
      label: tab.label,
      route: `/purchasing/${tab.path}`,
    })),
  );
}
