import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { NoteComponent, SectionNavComponent, type SectionNavGroup } from '@rodasoft/ui';
import { ContextStore } from '../../core/context.store';
import { canSeeReportsArea, REPORTS_AREAS, REPORTS_PAGES } from './reports-tabs';

/**
 * Reports section: a menu with every area and its reports (one click to any report, the current one marked) beside the active report.
 * An area shows only to those who hold its permission, and a report that needs one more (gross profit: costs) only with it.
 */
@Component({
  selector: 'rs-reports-layout-page',
  imports: [NoteComponent, RouterOutlet, SectionNavComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './reports-layout.page.html',
  styleUrl: './reports-layout.page.scss',
})
export class ReportsLayoutPage {
  private readonly ctx = inject(ContextStore);

  protected readonly groups = computed<SectionNavGroup[]>(() => {
    const can = (p: string) => this.ctx.can(p);
    return REPORTS_AREAS.filter((area) => canSeeReportsArea(area, can))
      .map((area) => ({
        key: area.key,
        label: area.label,
        icon: area.icon,
        items: (REPORTS_PAGES[area.key] ?? []).filter((page) => !page.permission || can(page.permission)).map((page) => ({ key: page.path, label: page.label, route: `/reports/${page.path}` })),
      }))
      .filter((group) => group.items.length > 0);
  });

  /** The context is loaded and the role holds no reports permission: there is nothing to show. */
  protected readonly noAccess = computed(() => !!this.ctx.context() && this.groups().length === 0);
}
