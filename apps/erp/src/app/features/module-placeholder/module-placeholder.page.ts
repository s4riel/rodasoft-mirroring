import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, CanDirective, NoteComponent, PageHeaderComponent } from '@rodasoft/ui';

/** A screen of the module that already exists. */
export interface PlaceholderLink {
  label: string;
  path: string;
  permission: string;
}

/** Placeholder for a module not yet implemented. Receives title and sprint from the route `data`. */
@Component({
  selector: 'rs-module-placeholder-page',
  imports: [ButtonComponent, CanDirective, NoteComponent, PageHeaderComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rs-page-header [title]="title()" [breadcrumbs]="[{ label: 'Inicio', link: '/' }, { label: title() }]" />
    <rs-note type="warning" [title]="'Llega en ' + sprint()">
      Este módulo se construye según el plan de implementación. El diseño de referencia está en Figma.
    </rs-note>
    @for (link of links(); track link.path) {
      <a *rsCan="link.permission" rsButton variant="secondary" [routerLink]="link.path">{{ link.label }}</a>
    }
  `,
})
export class ModulePlaceholderPage {
  readonly title = input('Módulo');
  readonly sprint = input('un próximo sprint');
  readonly links = input<PlaceholderLink[]>([]);
}
