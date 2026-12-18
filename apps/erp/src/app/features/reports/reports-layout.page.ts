import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { NoteComponent, SubNavComponent, SubNavItem } from '@rodasoft/ui';
import { ContextStore } from '../../core/context.store';
import { canSeeReportsArea, REPORTS_AREAS } from './reports-tabs';

/** Reports section: sub-navigation + the active area. Each area shows only to those who hold its permission. */
@Component({
  selector: 'rs-reports-layout-page',
  imports: [NoteComponent, RouterOutlet, SubNavComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './reports-layout.page.html',
  styleUrl: './reports-layout.page.scss',
})
export class ReportsLayoutPage {
  private readonly ctx = inject(ContextStore);

  protected readonly tabs = computed<SubNavItem[]>(() =>
    REPORTS_AREAS.filter((area) => canSeeReportsArea(area, (p) => this.ctx.can(p))).map((area) => ({ key: area.key, label: area.label, route: `/reports/${area.path}` })),
  );

  /** The context is loaded and the role holds no reports permission: there is nothing to show. */
  protected readonly noAccess = computed(() => !!this.ctx.context() && this.tabs().length === 0);
}
