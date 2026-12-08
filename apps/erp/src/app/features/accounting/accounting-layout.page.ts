import { ChangeDetectionStrategy, Component, computed, effect, inject, untracked } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { NoteComponent, SubNavComponent, SubNavItem, ToastOutletComponent } from '@rodasoft/ui';
import { ContextStore } from '../../core/context.store';
import { ACCOUNTING_TABS, canSeeAccountingTab } from './accounting-tabs';
import { PendingCountStore } from './vouchers/pending-count.store';

/** Accounting section: sub-navigation + the active tab. Each tab shows only to those who hold its permission. */
@Component({
  selector: 'rs-accounting-layout-page',
  imports: [NoteComponent, RouterOutlet, SubNavComponent, ToastOutletComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './accounting-layout.page.html',
  styleUrl: './accounting-layout.page.scss',
})
export class AccountingLayoutPage {
  private readonly ctx = inject(ContextStore);
  private readonly pending = inject(PendingCountStore);

  constructor() {
    // the badge of "En espera" counts the documents that could not become an entry yet
    effect(() => {
      if (this.ctx.context() && this.ctx.can('accounting.entries.view')) untracked(() => this.pending.refresh());
    });
  }

  /** The context is loaded and the role holds no accounting permission: there is nothing to show. */
  protected readonly noAccess = computed(() => !!this.ctx.context() && this.tabs().length === 0);

  protected readonly tabs = computed<SubNavItem[]>(() =>
    ACCOUNTING_TABS.filter((tab) => canSeeAccountingTab(tab, (p) => this.ctx.can(p))).map((tab) => ({
      key: tab.key,
      label: tab.label,
      route: `/accounting/${tab.path}`,
      ...(tab.key === 'pending' && this.pending.waiting() > 0 ? { badge: this.pending.waiting() } : {}),
    })),
  );
}
