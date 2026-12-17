import { ChangeDetectionStrategy, Component } from '@angular/core';
import { EmptyStateComponent, IconComponent } from '@rodasoft/ui';

/** What an area of the reports shows until its block is built. */
@Component({
  selector: 'rs-reports-coming-soon-page',
  imports: [EmptyStateComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<rs-empty-state heading="Disponible próximamente" description="Estamos preparando los reportes de esta área."><rs-icon slot="icon" name="reports" [size]="24" /></rs-empty-state>`,
})
export class ComingSoonPage {}
