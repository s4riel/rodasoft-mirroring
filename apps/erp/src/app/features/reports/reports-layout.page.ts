import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { NoteComponent } from '@rodasoft/ui';
import { ContextStore } from '../../core/context.store';
import { reportsNavGroups } from './reports-tabs';

/**
 * Reports section: the active report. Its areas and reports are listed by the app sidebar, which shows them instead of the modules
 * while the user is in Reportes (see the shell). Each area shows only to those who hold its permission.
 */
@Component({
  selector: 'rs-reports-layout-page',
  imports: [NoteComponent, RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './reports-layout.page.html',
  styleUrl: './reports-layout.page.scss',
})
export class ReportsLayoutPage {
  private readonly ctx = inject(ContextStore);

  /** The context is loaded and the role holds no reports permission: there is nothing to show. */
  protected readonly noAccess = computed(() => !!this.ctx.context() && reportsNavGroups((p) => this.ctx.can(p)).length === 0);
}
