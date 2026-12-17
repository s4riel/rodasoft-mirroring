import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { NoteComponent, SubNavComponent, SubNavItem } from '@rodasoft/ui';
import { ContextStore } from '../../core/context.store';
import { SETTINGS_TABS, canSeeSettingsTab } from './settings-tabs';
import { PendingRequestsStore } from './users/pending-requests.store';

/** Settings section: sub-navigation + the active tab. Each tab shows only to those who hold its permission. */
@Component({
  selector: 'rs-settings-layout-page',
  imports: [NoteComponent, RouterOutlet, SubNavComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './settings-layout.page.html',
  styleUrl: './settings-layout.page.scss',
})
export class SettingsLayoutPage {
  private readonly ctx = inject(ContextStore);
  private readonly pending = inject(PendingRequestsStore);

  constructor() {
    // the badge of the Usuarios tab: only for whoever may see the users
    if (this.ctx.can('settings.users.view') || this.ctx.can('settings.users.manage')) this.pending.refresh();
  }

  /** The context is loaded and the role holds no Settings permission: there is nothing to show. */
  protected readonly noAccess = computed(() => !!this.ctx.context() && this.tabs().length === 0);

  protected readonly tabs = computed<SubNavItem[]>(() =>
    SETTINGS_TABS.filter((tab) => canSeeSettingsTab(tab, (p) => this.ctx.can(p))).map((tab) => ({
      key: tab.key,
      label: tab.label,
      route: `/settings/${tab.path}`,
      ...(tab.key === 'users' && this.pending.count() > 0 ? { badge: this.pending.count() } : {}),
    })),
  );
}
