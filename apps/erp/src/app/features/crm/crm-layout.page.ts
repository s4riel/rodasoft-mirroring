import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { NoteComponent, SubNavComponent, SubNavItem } from '@rodasoft/ui';
import { ContextStore } from '../../core/context.store';
import { CrmPendingBadgeService } from './activities/crm-pending-badge.service';
import { canSeeCrmTab, CRM_TABS } from './crm-tabs';

/** CRM section: sub-navigation (Figma SubNav) + the active tab. Each tab shows only to those who hold its permission. */
@Component({
  selector: 'rs-crm-layout-page',
  imports: [NoteComponent, RouterOutlet, SubNavComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './crm-layout.page.html',
  styleUrl: './crm-layout.page.scss',
})
export class CrmLayoutPage {
  private readonly ctx = inject(ContextStore);
  private readonly pending = inject(CrmPendingBadgeService);

  /** The context is loaded and the role holds no CRM permission: there is nothing to show. */
  protected readonly noAccess = computed(() => !!this.ctx.context() && this.tabs().length === 0);

  protected readonly tabs = computed<SubNavItem[]>(() =>
    CRM_TABS.filter((tab) => canSeeCrmTab(tab, (p) => this.ctx.can(p))).map((tab) => ({
      key: tab.key,
      label: tab.label,
      route: `/crm/${tab.path}`,
      ...(tab.key === 'follow-up' && (this.pending.count()?.total ?? 0) > 0 ? { badge: this.pending.count()?.total } : {}),
    })),
  );
}
