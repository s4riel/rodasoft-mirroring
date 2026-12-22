import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { DrawerComponent, IconComponent } from '@rodasoft/ui';
import { ShellSceneService } from '../core/shell-scene.service';

/**
 * Site/Header: logo on the left, links next to it, search and cart on the right (from `lg`). On the Home it becomes transparent glass over the hero scene (`scene`). Below `lg` a hamburger opens the links in a drawer;
 * below `md` a bottom bar (Inicio, Productos, Buscar, Carrito, Contacto) is fixed to the screen, with the safe area respected.
 */
@Component({
  selector: 'rs-site-header',
  imports: [RouterLink, RouterLinkActive, IconComponent, DrawerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.scene]': 'scene.active()' },
  templateUrl: './site-header.component.html',
  styleUrl: './site-header.component.scss',
})
export class SiteHeaderComponent {
  readonly brand = input('Rodalaser');
  protected readonly menuOpen = signal(false);
  protected readonly scene = inject(ShellSceneService);
  protected readonly links = [
    { path: '/productos', label: 'Productos' },
    { path: '/marcas', label: 'Marcas' },
    { path: '/sectores', label: 'Sectores' },
    { path: '/ofertas', label: 'Ofertas' },
    { path: '/nosotros', label: 'Nosotros' },
    { path: '/contacto', label: 'Contacto' },
  ];
}
