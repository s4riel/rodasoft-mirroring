import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { NoteComponent, SubNavComponent, SubNavItem, ToastOutletComponent } from '@rodasoft/ui';
import { ContextStore } from '../../core/context.store';
import { SETTINGS_TABS, canSeeSettingsTab } from './settings-tabs';

/** Settings section: sub-navigation + the active tab. Each tab shows only to those who hold its permission. */
@Component({
  selector: 'rs-settings-layout-page',
  imports: [NoteComponent, RouterOutlet, SubNavComponent, ToastOutletComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './settings-layout.page.html',
  styleUrl: './settings-layout.page.scss',
})
export class SettingsLayoutPage {
  private readonly ctx = inject(ContextStore);

  /** The context is loaded and the role holds no Settings permission: there is nothing to show. */
  protected readonly noAccess = computed(() => !!this.ctx.context() && this.tabs().length === 0);

  protected readonly tabs = computed<SubNavItem[]>(() =>
    SETTINGS_TABS.filter((tab) => canSeeSettingsTab(tab, (p) => this.ctx.can(p))).map((tab) => ({
      key: tab.key,
      label: tab.label,
      route: `/settings/${tab.path}`,
    })),
  );
}
