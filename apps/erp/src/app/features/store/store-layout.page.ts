import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { NoteComponent, SubNavComponent, SubNavItem } from '@rodasoft/ui';
import { ContextStore } from '../../core/context.store';
import { STORE_TABS } from './store-tabs';

/** Online store section: sub-navigation and the active tab. Each tab shows only to those who hold its permission. */
@Component({
  selector: 'rs-store-layout-page',
  imports: [NoteComponent, RouterOutlet, SubNavComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (noAccess()) {
      <rs-note type="warning" title="Sin acceso a la tienda">
        Tu rol no tiene permisos para ninguna sección de la tienda. Pide acceso a un administrador.
      </rs-note>
    } @else {
      <rs-sub-nav [items]="tabs()" label="Secciones de la tienda" />
      <router-outlet />
    }
  `,
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-6); }
  `,
})
export class StoreLayoutPage {
  private readonly ctx = inject(ContextStore);

  protected readonly tabs = computed<SubNavItem[]>(() =>
    STORE_TABS.filter((tab) => this.ctx.can(tab.permission)).map((tab) => ({ key: tab.key, label: tab.label, route: `/store/${tab.path}` })),
  );
  protected readonly noAccess = computed(() => !!this.ctx.context() && this.tabs().length === 0);
}
