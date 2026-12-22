import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, GlassPanelComponent, StoreStateComponent } from '@rodasoft/ui';

/** Placeholder of the sections that are not built yet. */
@Component({
  selector: 'rs-section-page',
  imports: [ButtonComponent, GlassPanelComponent, RouterLink, StoreStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './section.page.html',
  styleUrl: './section.page.scss',
})
export class SectionPage {
  readonly title = input('Sección');
}
